// Google Drive MIDI Sync & Offline Library for Stage Rhythm Box
// Architecture modeled after SoulCiety Stage Console (Cloudflare Worker CORS proxy + IndexedDB offline cache)

export const DRIVE_SYNC_API = 'https://rhythm-box-drive-sync.krumum-piano.workers.dev';
const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,80}$/;
const LS_CATALOG_KEY = 'rhythm_box_drive_catalog_v1';
const LS_PREFS_KEY = 'rhythm_box_drive_prefs_v1';

export function parseDriveInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  // 1. Single file link: /file/d/<ID> or /uc?id=<ID>
  const fileMatch = text.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
  if (fileMatch) return { kind: 'file', id: fileMatch[1] };

  // 2. Folder link: /folders/<ID>
  const folderMatch = text.match(/\/folders\/([a-zA-Z0-9_-]{10,80})/);
  if (folderMatch) return { kind: 'folder', id: folderMatch[1] };

  // 3. Query parameter ?id=<ID>
  try {
    const u = new URL(text);
    const idParam = (u.searchParams.get('id') || '').trim();
    if (VALID_DRIVE_ID_RE.test(idParam)) {
      const isFileUrl = /\/uc|\/download|\/open/i.test(u.pathname) && !/embeddedfolderview/i.test(u.pathname);
      return { kind: isFileUrl ? 'file' : 'folder', id: idParam };
    }
    return null;
  } catch (_) {}

  const idFallback = text.match(/[?&]id=([a-zA-Z0-9_-]{10,80})/);
  if (idFallback) return { kind: 'folder', id: idFallback[1] };

  // 4. Raw Google Drive Folder ID
  if (/^[a-zA-Z0-9_-]{15,80}$/.test(text)) {
    return { kind: 'folder', id: text };
  }
  return null;
}

export function formatByteSize(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return '0 KB';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function isMidiHeader(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 14) return false;
  const v = new Uint8Array(arrayBuffer, 0, 4);
  return v[0] === 0x4d && v[1] === 0x54 && v[2] === 0x68 && v[3] === 0x64; // "MThd"
}

function parseFilenameFromDisposition(headerVal, fallbackId) {
  if (headerVal) {
    const utf8Match = headerVal.match(/filename\*=UTF-8''([^;\r\n]+)/i);
    if (utf8Match) {
      try { return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, '')); } catch (_) {}
    }
    const plainMatch = headerVal.match(/filename="?([^";\r\n]+)"?/i);
    if (plainMatch) return plainMatch[1].trim();
  }
  return `Drive_${fallbackId.slice(0, 8)}.mid`;
}

async function requestPersistentStorage() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (!already) await navigator.storage.persist();
    }
  } catch (_) {}
}

export class DriveMidiManager {
  constructor({ storage, onPlayMidi, isAudioPlaying, notify, getActiveId, onOpenSetup }) {
    this.storage = storage;
    this.onPlayMidi = onPlayMidi;
    this.isAudioPlaying = isAudioPlaying;
    this.notify = notify;
    this.getActiveId = getActiveId || (() => null);
    this.onOpenSetup = onOpenSetup || (() => {});

    this.state = {
      folderUrl: '',
      folderId: '',
      files: [],           // Catalog entries from Drive folder + single-file imports
      cachedIds: new Set(),
      cachedSizeById: new Map(),
      orphanIds: [],
      downloadingIds: new Set(),
      downloadingPromises: new Map(),
      filterMode: 'all',   // 'all' | 'offline' | 'cloud'
      syncing: false,
      autoCacheEnabled: false, // Default OFF for 1,200+ MIDI folders so user controls bulk download; 1-tap "โหลดทั้งหมด" or toggle ON
      bgRunning: false,
      manualDownloadActive: false,
      quotaHit: false,
      lastSyncedAt: null
    };
  }

  async init() {
    this.bindUI();
    await this.restoreState();
    await this.refreshCachedSet();
    this.render();

    if (navigator.onLine && this.state.folderId) {
      this.syncCatalog(false);
    }

    window.addEventListener('online', () => {
      this.state.quotaHit = false;
      this.updateBadges();
      if (this.state.folderId) {
        this.syncCatalog(false);
      }
    });
    window.addEventListener('offline', () => {
      this.updateBadges();
      this.notify('โหมดออฟไลน์ — เล่นไฟล์ MIDI ที่โหลดเก็บไว้ในเครื่องได้ทันที', 'info');
    });
  }

  bindUI() {
    const linkInput = document.getElementById('driveMidiLinkInput');
    const saveBtn = document.getElementById('btnDriveMidiSaveSync');
    const clearBtn = document.getElementById('btnDriveMidiClear');
    const syncBtn = document.getElementById('btnDriveMidiSyncNow');
    const dlAllBtn = document.getElementById('btnDriveMidiDownloadAll');
    const autoBtn = document.getElementById('btnDriveMidiAutoCache');
    const orphanBtn = document.getElementById('btnDriveMidiCleanOrphans');
    const searchEl = document.getElementById('driveMidiSearchInput');
    const toggleWrapBtn = document.getElementById('btnToggleDriveMidiPanel');
    const panelBody = document.getElementById('driveMidiPanelBody');

    if (toggleWrapBtn && panelBody) {
      toggleWrapBtn.addEventListener('click', () => {
        const collapsed = panelBody.classList.toggle('collapsed');
        toggleWrapBtn.setAttribute('aria-expanded', String(!collapsed));
        toggleWrapBtn.textContent = collapsed ? '▸ เปิด' : '▾ ซ่อน';
      });
    }

    const applyLink = async () => {
      const raw = (linkInput?.value || '').trim();
      const parsed = parseDriveInput(raw);
      if (!parsed) {
        this.notify('ลิ้งก์ Google Drive ไม่ถูกต้อง — วางลิ้งก์โฟลเดอร์หรือลิ้งก์ไฟล์ .mid', 'error');
        return;
      }

      if (parsed.kind === 'file') {
        if (!navigator.onLine) {
          this.notify('ต้องเชื่อมต่ออินเทอร์เน็ตเพื่อดาวน์โหลดไฟล์ .mid จากลิ้งก์นี้', 'error');
          return;
        }
        this.notify('กำลังดาวน์โหลดไฟล์ .mid จาก Google Drive...', 'info');
        const rec = await this.downloadSingleFileLink(parsed.id);
        if (rec) {
          if (linkInput) linkInput.value = '';
          this.onPlayMidi(rec.id, rec.buffer, rec.name);
          this.render();
          this.notify(`โหลดออฟไลน์ "${rec.title}" สำเร็จและพร้อมเล่น ✓`, 'success');
        }
        return;
      }

      // Folder link
      const canonicalUrl = raw.startsWith('http') ? raw : `https://drive.google.com/drive/folders/${parsed.id}`;
      const folderChanged = this.state.folderId && this.state.folderId !== parsed.id;
      this.state.folderId = parsed.id;
      this.state.folderUrl = canonicalUrl;
      this.state.quotaHit = false;
      if (folderChanged) {
        this.state.files = [];
        this.state.lastSyncedAt = null;
      }
      if (linkInput) linkInput.value = canonicalUrl;
      await this.savePrefs();
      this.updateBadges();

      if (navigator.onLine) {
        await this.syncCatalog(true);
      } else {
        this.notify('บันทึกลิ้งก์โฟลเดอร์แล้ว — จะซิงก์เมื่อเชื่อมต่ออินเทอร์เน็ต', 'info');
        this.render();
      }
    };

    saveBtn?.addEventListener('click', applyLink);
    linkInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyLink();
      }
    });

    clearBtn?.addEventListener('click', async () => {
      this.state.folderId = '';
      this.state.folderUrl = '';
      this.state.files = [];
      this.state.lastSyncedAt = null;
      this.state.manualDownloadActive = false;
      if (linkInput) linkInput.value = '';
      await this.savePrefs();
      try { await this.storage.saveSetting('drive_midi_catalog_v1', { folderId: '', folderUrl: '', syncedAt: null, files: [] }); } catch (_) {}
      try { localStorage.removeItem(LS_CATALOG_KEY); } catch (_) {}
      await this.refreshCachedSet();
      this.render();
      this.notify('ล้างลิ้งก์ Google Drive แล้ว (ไฟล์ที่โหลดออฟไลน์ไว้ยังอยู่ในเครื่อง)', 'info');
    });

    syncBtn?.addEventListener('click', () => {
      if (!this.state.folderId) {
        this.notify('กรุณาวางลิ้งก์โฟลเดอร์ Google Drive แล้วกด "บันทึก & ซิงก์" ก่อน', 'error');
        return;
      }
      if (!navigator.onLine) {
        this.notify('ขณะนี้ออฟไลน์ — เชื่อมต่อเน็ตเพื่อซิงก์รายชื่อใหม่', 'error');
        return;
      }
      this.syncCatalog(true);
    });

    dlAllBtn?.addEventListener('click', async () => {
      if (this.state.bgRunning) {
        this.state.manualDownloadActive = false;
        this.state.autoCacheEnabled = false;
        this.syncAutoCacheBtnUI();
        await this.savePrefs();
        this.notify('หยุดดาวน์โหลดชั่วคราว (ไฟล์ที่โหลดแล้วเล่นออฟไลน์ได้ปกติ)', 'info');
        return;
      }
      if (!this.state.folderId) {
        this.notify('กรุณาวางลิ้งก์โฟลเดอร์ Google Drive ก่อน', 'error');
        return;
      }
      if (!navigator.onLine) {
        this.notify('ขณะนี้ออฟไลน์ — ต้องเชื่อมต่อเน็ตเพื่อดาวน์โหลดลงเครื่อง', 'error');
        return;
      }
      this.state.quotaHit = false;
      if (!this.state.files.length) await this.syncCatalog(true);
      this.runBackgroundCache(true);
    });

    autoBtn?.addEventListener('click', async () => {
      this.state.quotaHit = false;
      this.state.autoCacheEnabled = !this.state.autoCacheEnabled;
      this.syncAutoCacheBtnUI();
      await this.savePrefs();
      if (this.state.autoCacheEnabled && this.state.folderId) {
        this.runBackgroundCache(false);
      }
    });

    orphanBtn?.addEventListener('click', async () => {
      const targets = [...this.state.orphanIds];
      if (!targets.length) return;
      for (const sid of targets) {
        try { await this.storage.deleteDriveMidi(sid); } catch (_) {}
      }
      await this.refreshCachedSet();
      this.render();
      this.notify(`ล้างแคชเก่าแล้ว (${targets.length} ไฟล์)`, 'success');
    });

    searchEl?.addEventListener('input', () => this.render());

    const quickSearchEl = document.getElementById('driveQuickSearchInput');
    quickSearchEl?.addEventListener('input', () => this.renderQuickList());

    const openSetupBtn = document.getElementById('btnOpenDriveSetup');
    openSetupBtn?.addEventListener('click', () => this.onOpenSetup());

    document.querySelectorAll('[data-drive-midi-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.filterMode = btn.dataset.driveMidiFilter || 'all';
        document.querySelectorAll('[data-drive-midi-filter]').forEach((b) => {
          b.classList.toggle('btn-teal', b === btn);
        });
        this.render();
      });
    });
  }

  syncAutoCacheBtnUI() {
    const btn = document.getElementById('btnDriveMidiAutoCache');
    if (!btn) return;
    btn.classList.toggle('btn-teal', this.state.autoCacheEnabled);
    btn.setAttribute('aria-pressed', String(this.state.autoCacheEnabled));
    btn.textContent = this.state.quotaHit
      ? 'AUTO: FULL'
      : (this.state.autoCacheEnabled ? 'AUTO: ON' : 'AUTO: OFF');
  }

  async savePrefs() {
    const prefs = {
      folderId: this.state.folderId,
      folderUrl: this.state.folderUrl,
      autoCacheEnabled: this.state.autoCacheEnabled
    };
    try { await this.storage.saveSetting('drive_midi_prefs_v1', prefs); } catch (_) {}
    try { localStorage.setItem(LS_PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
  }

  async restoreState() {
    let prefs = null;
    try { prefs = await this.storage.loadSetting('drive_midi_prefs_v1'); } catch (_) {}
    if (!prefs) {
      try {
        const raw = localStorage.getItem(LS_PREFS_KEY);
        if (raw) prefs = JSON.parse(raw);
      } catch (_) {}
    }
    if (prefs) {
      this.state.folderId = prefs.folderId || '';
      this.state.folderUrl = prefs.folderUrl || '';
      if (typeof prefs.autoCacheEnabled === 'boolean') {
        this.state.autoCacheEnabled = prefs.autoCacheEnabled;
      }
    }

    let savedCat = null;
    try { savedCat = await this.storage.loadSetting('drive_midi_catalog_v1'); } catch (_) {}
    if (!savedCat) {
      try {
        const raw = localStorage.getItem(LS_CATALOG_KEY);
        if (raw) savedCat = JSON.parse(raw);
      } catch (_) {}
    }
    if (!this.state.folderId && savedCat?.folderId) {
      this.state.folderId = savedCat.folderId;
      this.state.folderUrl = savedCat.folderUrl || `https://drive.google.com/drive/folders/${savedCat.folderId}`;
    }
    if (savedCat && Array.isArray(savedCat.files) && (!savedCat.folderId || savedCat.folderId === this.state.folderId)) {
      this.state.files = savedCat.files;
      this.state.lastSyncedAt = savedCat.syncedAt || null;
    }

    const linkInput = document.getElementById('driveMidiLinkInput');
    if (linkInput && (this.state.folderUrl || this.state.folderId)) {
      linkInput.value = this.state.folderUrl || `https://drive.google.com/drive/folders/${this.state.folderId}`;
    }
    this.syncAutoCacheBtnUI();
  }

  async refreshCachedSet() {
    try {
      const metas = await this.storage.getAllDriveMidiMeta();
      const nextIds = new Set();
      const nextSizes = new Map();
      const catalogIds = new Set(this.state.files.map((f) => `gdrive_${f.id}`));
      const orphans = [];

      // Also include any standalone offline-cached files (from single-file links or offline boot without catalog)
      const standaloneItems = [];
      for (const m of metas) {
        if (!m || !m.hasBuffer) continue;
        nextIds.add(m.id);
        nextSizes.set(m.id, m.fileSizeBytes || 0);
        if (this.state.files.length > 0 && !catalogIds.has(m.id)) {
          if (m.folderId === 'single_file') {
            standaloneItems.push({ id: m.driveFileId, name: m.name, title: m.title });
          } else {
            orphans.push(m.id);
          }
        } else if (this.state.files.length === 0) {
          standaloneItems.push({ id: m.driveFileId || m.id.replace(/^gdrive_/, ''), name: m.name, title: m.title });
        }
      }

      if (standaloneItems.length) {
        const existing = new Set(this.state.files.map((f) => f.id));
        for (const s of standaloneItems) {
          if (!existing.has(s.id)) {
            this.state.files.push(s);
            existing.add(s.id);
          }
        }
        this.state.files.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
      }

      this.state.cachedIds = nextIds;
      this.state.cachedSizeById = nextSizes;
      this.state.orphanIds = orphans;
    } catch (_) {}
  }

  updateProgressUI(active, label = '', done = 0, total = 0) {
    const wrap = document.getElementById('driveMidiProgressWrap');
    const lblEl = document.getElementById('driveMidiProgressLabel');
    const pctEl = document.getElementById('driveMidiProgressPct');
    const barEl = document.getElementById('driveMidiProgressBar');
    if (!wrap) return;
    if (!active || total <= 0) {
      wrap.style.display = 'none';
      return;
    }
    const pct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    wrap.style.display = 'flex';
    if (lblEl) lblEl.textContent = label || `กำลังโหลดออฟไลน์ (${done}/${total})`;
    if (pctEl) pctEl.textContent = `${done}/${total} (${pct}%)`;
    if (barEl) barEl.style.transform = `scaleX(${pct / 100})`;
  }

  updateBadges() {
    const cntEl = document.getElementById('driveMidiCountBadge');
    const offEl = document.getElementById('driveMidiOfflineBadge');
    const szEl = document.getElementById('driveMidiStorageBadge');
    const metaEl = document.getElementById('driveMidiMetaText');
    const orphanBtn = document.getElementById('btnDriveMidiCleanOrphans');

    const total = this.state.files.length;
    let cachedCount = 0;
    let totalBytes = 0;
    for (const f of this.state.files) {
      const sid = `gdrive_${f.id}`;
      if (this.state.cachedIds.has(sid)) {
        cachedCount++;
        totalBytes += this.state.cachedSizeById.get(sid) || 0;
      }
    }
    if (cntEl) cntEl.textContent = String(total);
    if (offEl) {
      offEl.textContent = `OFFLINE ${cachedCount}/${total}`;
      offEl.classList.toggle('is-ready', total > 0 && cachedCount === total);
    }
    const qCnt = document.getElementById('driveQuickCount');
    const qOff = document.getElementById('driveQuickOfflineBadge');
    if (qCnt) qCnt.textContent = String(total);
    if (qOff) {
      qOff.textContent = `OFFLINE ${cachedCount}/${total}`;
      qOff.classList.toggle('is-ready', total > 0 && cachedCount === total);
    }
    if (szEl) szEl.textContent = formatByteSize(totalBytes);
    if (orphanBtn) {
      const n = this.state.orphanIds.length;
      orphanBtn.style.display = n > 0 ? '' : 'none';
      if (n > 0) orphanBtn.textContent = `ล้างเก่า (${n})`;
    }
    if (metaEl) {
      if (!this.state.folderId && !total) {
        metaEl.textContent = 'วางลิ้งก์โฟลเดอร์หรือไฟล์ .mid จาก Google Drive (แชร์แบบ: ทุกคนที่มีลิ้งก์ดูได้) เพื่อโหลดเล่นออฟไลน์';
      } else if (!this.state.folderId && total > 0) {
        metaEl.textContent = `มีไฟล์ .mid ออฟไลน์ ${cachedCount} เพลงในเครื่อง · ${navigator.onLine ? 'ออนไลน์' : 'โหมดออฟไลน์'}`;
      } else {
        const syncStr = this.state.lastSyncedAt
          ? `ซิงก์ล่าสุด ${new Date(this.state.lastSyncedAt).toLocaleTimeString('th-TH', { hour12: false })}`
          : 'พร้อมซิงก์';
        const netStr = navigator.onLine ? 'ออนไลน์' : 'ออฟไลน์ (เล่นเพลงที่โหลดแล้วได้ทันที)';
        metaEl.textContent = `Folder ${this.state.folderId.slice(0, 10)}… · ${syncStr} · ${netStr}`;
      }
    }
  }

  async fetchMidiBuffer(fileId) {
    let resp = null;
    let workerErrMsg = '';
    try {
      resp = await fetch(`${DRIVE_SYNC_API}/download?id=${encodeURIComponent(fileId)}`);
      if (!resp.ok) {
        try {
          const errJson = await resp.json();
          if (errJson?.error) workerErrMsg = String(errJson.error);
        } catch (_) {}
        throw new Error(workerErrMsg || `HTTP ${resp.status}`);
      }
    } catch (err) {
      throw new Error(workerErrMsg || err?.message || 'ไม่สามารถดาวน์โหลดไฟล์จาก Google Drive ได้');
    }
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) throw new Error('Google Drive ไม่ได้เปิดสิทธิ์แชร์สาธารณะ');
    const disp = resp.headers.get('content-disposition') || '';
    const buf = await resp.arrayBuffer();
    if (!isMidiHeader(buf)) throw new Error('ไฟล์ที่ดาวน์โหลดไม่ใช่ไฟล์ MIDI (.mid) ที่ถูกต้อง');
    return { buf, disp };
  }

  async downloadSingleFileLink(fileId) {
    const songId = `gdrive_${fileId}`;
    try {
      const existing = await this.storage.getDriveMidi(songId);
      if (existing && existing.buffer && isMidiHeader(existing.buffer)) {
        this.state.cachedIds.add(songId);
        this.state.cachedSizeById.set(songId, existing.buffer.byteLength);
        if (!this.state.files.some((f) => f.id === fileId)) {
          this.state.files.unshift({ id: fileId, name: existing.name || `${fileId}.mid`, title: existing.title || existing.name || fileId });
        }
        this.updateBadges();
        return existing;
      }
      const { buf, disp } = await this.fetchMidiBuffer(fileId);
      const name = parseFilenameFromDisposition(disp, fileId);
      const title = name.replace(/\.[^/.]+$/, '').trim() || name;
      const record = {
        id: songId,
        driveFileId: fileId,
        folderId: 'single_file',
        name,
        title,
        fileSizeBytes: buf.byteLength,
        syncedAt: Date.now(),
        buffer: buf
      };
      await requestPersistentStorage();
      await this.storage.saveDriveMidi(record);
      this.state.cachedIds.add(songId);
      this.state.cachedSizeById.set(songId, buf.byteLength);
      if (!this.state.files.some((f) => f.id === fileId)) {
        this.state.files.unshift({ id: fileId, name, title });
      }
      this.updateBadges();
      return record;
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        this.state.quotaHit = true;
        this.notify('พื้นที่จัดเก็บในเครื่องเต็ม (Quota Exceeded) — ลบแคชบางส่วนเพื่อโหลดเพิ่ม', 'error');
      } else {
        this.notify(`ดาวน์โหลดไม่สำเร็จ: ${err.message}`, 'error');
      }
      return null;
    }
  }

  async downloadFileToDB(item, silent = false) {
    const songId = `gdrive_${item.id}`;
    if (this.state.downloadingPromises.has(item.id)) {
      return this.state.downloadingPromises.get(item.id);
    }
    this.state.downloadingIds.add(item.id);
    if (!silent) this.render();

    const task = (async () => {
      try {
        const existing = await this.storage.getDriveMidi(songId);
        if (existing && existing.buffer && isMidiHeader(existing.buffer)) {
          this.state.cachedIds.add(songId);
          this.state.cachedSizeById.set(songId, existing.buffer.byteLength);
          return existing;
        }
        const { buf } = await this.fetchMidiBuffer(item.id);
        const record = {
          id: songId,
          driveFileId: item.id,
          folderId: this.state.folderId || '',
          name: item.name,
          title: item.title || item.name.replace(/\.[^/.]+$/, ''),
          fileSizeBytes: buf.byteLength,
          syncedAt: Date.now(),
          buffer: buf
        };
        await requestPersistentStorage();
        await this.storage.saveDriveMidi(record);
        this.state.cachedIds.add(songId);
        this.state.cachedSizeById.set(songId, buf.byteLength);
        this.updateBadges();
        return record;
      } catch (err) {
        if (err && err.name === 'QuotaExceededError') {
          this.state.quotaHit = true;
          this.state.autoCacheEnabled = false;
          this.state.manualDownloadActive = false;
          this.syncAutoCacheBtnUI();
          this.notify('พื้นที่แคชบนอุปกรณ์เต็ม — เพลงที่โหลดแล้วเล่นออฟไลน์ได้ปกติ', 'error');
        } else if (!silent) {
          this.notify(`โหลด "${item.title}" ไม่สำเร็จ: ${err.message}`, 'error');
        }
        return null;
      } finally {
        this.state.downloadingIds.delete(item.id);
        this.state.downloadingPromises.delete(item.id);
        this.render();
      }
    })();

    this.state.downloadingPromises.set(item.id, task);
    return task;
  }

  async runBackgroundCache(forceManual = false) {
    if (this.state.bgRunning || this.state.quotaHit || !navigator.onLine) return;
    if (!this.state.files.length) return;
    if (forceManual) this.state.manualDownloadActive = true;
    if (!this.state.autoCacheEnabled && !this.state.manualDownloadActive) return;

    this.state.bgRunning = true;
    await requestPersistentStorage();
    const attempted = new Set();
    const dlAllBtn = document.getElementById('btnDriveMidiDownloadAll');
    if (dlAllBtn) dlAllBtn.textContent = '⏸ หยุดโหลด';

    try {
      while ((this.state.autoCacheEnabled || this.state.manualDownloadActive) && !this.state.quotaHit && navigator.onLine) {
        const total = this.state.files.length;
        let cachedCount = 0;
        for (const f of this.state.files) {
          if (this.state.cachedIds.has(`gdrive_${f.id}`)) cachedCount++;
        }
        const item = this.state.files.find((f) => !this.state.cachedIds.has(`gdrive_${f.id}`) && !attempted.has(f.id));
        if (!item) {
          this.updateProgressUI(false);
          if (this.state.manualDownloadActive) {
            this.notify(`โหลด MIDI ออฟไลน์ครบแล้ว (${cachedCount}/${total} เพลง) ✓`, 'success');
          }
          break;
        }

        this.updateProgressUI(true, `กำลังเก็บลงเครื่อง: ${item.title}`, cachedCount, total);

        // Pause downloading while live drums/MIDI are playing to guarantee zero audio stutter
        while (this.isAudioPlaying() && (this.state.autoCacheEnabled || this.state.manualDownloadActive) && navigator.onLine) {
          this.updateProgressUI(true, 'พักการดาวน์โหลดชั่วคราวขณะเล่นสด...', cachedCount, total);
          await new Promise((r) => setTimeout(r, 1200));
        }
        if ((!this.state.autoCacheEnabled && !this.state.manualDownloadActive) || this.state.quotaHit || !navigator.onLine) break;

        attempted.add(item.id);
        await this.downloadFileToDB(item, true);
        await new Promise((r) => setTimeout(r, 120));
      }
    } finally {
      this.state.bgRunning = false;
      this.state.manualDownloadActive = false;
      this.updateProgressUI(false);
      if (dlAllBtn) dlAllBtn.textContent = '⬇ โหลดทั้งหมด';
      await this.refreshCachedSet();
      this.render();
    }
  }

  async syncCatalog(forceNoCache = false) {
    const reqFolderId = this.state.folderId;
    const reqFolderUrl = this.state.folderUrl;
    if (!reqFolderId) {
      if (forceNoCache) this.notify('กรุณาวางลิ้งก์โฟลเดอร์ Google Drive ก่อนกดซิงก์', 'error');
      this.render();
      return;
    }
    if (!navigator.onLine) return;
    if (this.state.syncing && this._syncingFolderId === reqFolderId && !forceNoCache) return;

    const myGen = (this._syncGen = (this._syncGen || 0) + 1);
    this._syncingFolderId = reqFolderId;
    this.state.syncing = true;
    const syncBtn = document.getElementById('btnDriveMidiSyncNow');
    if (syncBtn) syncBtn.textContent = '↻ ...';

    try {
      const url = `${DRIVE_SYNC_API}/list?folderId=${encodeURIComponent(reqFolderId)}${forceNoCache ? '&nocache=1' : ''}`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      // Discard stale response if folder changed, was cleared, or a newer sync started
      if (this._syncGen !== myGen || this.state.folderId !== reqFolderId) return;
      if (Array.isArray(data.files)) {
        this.state.files = data.files;
        this.state.lastSyncedAt = Date.now();
        const payload = {
          folderId: reqFolderId,
          folderUrl: reqFolderUrl,
          syncedAt: this.state.lastSyncedAt,
          files: data.files
        };
        try { await this.storage.saveSetting('drive_midi_catalog_v1', payload); } catch (_) {}
        try { localStorage.setItem(LS_CATALOG_KEY, JSON.stringify(payload)); } catch (_) {}
        await this.refreshCachedSet();
        this.render();
        if (forceNoCache) {
          this.notify(`ซิงก์ Google Drive สำเร็จ: พบ ${data.files.length} ไฟล์ .mid ✓`, 'success');
        }
        if (this.state.autoCacheEnabled) {
          this.runBackgroundCache(false);
        }
      }
    } catch (err) {
      if (forceNoCache && this._syncGen === myGen) {
        this.notify('ซิงก์ไม่สำเร็จ — ตรวจสอบลิ้งก์และตั้งค่าแชร์เป็น "ทุกคนที่มีลิ้งก์ดูได้"', 'error');
      }
    } finally {
      if (this._syncGen === myGen) {
        this.state.syncing = false;
        this._syncingFolderId = '';
        if (syncBtn) syncBtn.textContent = '↻ SYNC';
        this.render();
      }
    }
  }

  render() {
    const listEl = document.getElementById('driveMidiList');
    if (listEl) {
      this.renderSetupList(listEl);
    }
    this.updateBadges();
    this.renderQuickList();
  }

  renderSetupList(listEl) {
    const q = (document.getElementById('driveMidiSearchInput')?.value || '').trim().toLowerCase();
    listEl.innerHTML = '';

    if (!this.state.folderId && !this.state.files.length) {
      const empty = document.createElement('div');
      empty.className = 'drive-midi-empty';
      empty.textContent = 'ยังไม่ได้เชื่อมลิ้งก์ Google Drive — วางลิ้งก์โฟลเดอร์หรือไฟล์ .mid ด้านบนแล้วกด "บันทึก & ซิงก์"';
      listEl.appendChild(empty);
      return;
    }

    if (!this.state.files.length) {
      const empty = document.createElement('div');
      empty.className = 'drive-midi-empty';
      empty.textContent = navigator.onLine
        ? (this.state.syncing ? 'กำลังดึงรายชื่อไฟล์ .mid จาก Google Drive...' : 'กด ↻ SYNC เพื่อดึงรายชื่อเพลง .mid จากโฟลเดอร์ Google Drive')
        : 'ออฟไลน์ — ยังไม่มีรายชื่อเพลงในแคช (ต่อเน็ตแล้วกด ↻ SYNC ครั้งแรก)';
      listEl.appendChild(empty);
      return;
    }

    let filtered = this.state.files;
    if (this.state.filterMode === 'offline') {
      filtered = filtered.filter((f) => this.state.cachedIds.has(`gdrive_${f.id}`));
    } else if (this.state.filterMode === 'cloud') {
      filtered = filtered.filter((f) => !this.state.cachedIds.has(`gdrive_${f.id}`));
    }
    if (q) {
      filtered = filtered.filter((f) => f.title.toLowerCase().includes(q) || f.name.toLowerCase().includes(q));
    }

    const MAX_VISIBLE = 150;
    const slice = filtered.slice(0, MAX_VISIBLE);

    if (!slice.length) {
      const none = document.createElement('div');
      none.className = 'drive-midi-empty';
      none.textContent = q
        ? `ไม่พบเพลงที่ตรงกับ "${q}"`
        : (this.state.filterMode === 'offline' ? 'ยังไม่มีเพลงที่โหลดเก็บออฟไลน์ไว้' : 'โหลดออฟไลน์ครบทุกเพลงแล้ว ✓');
      listEl.appendChild(none);
      return;
    }

    const activeId = this.getActiveId();

    slice.forEach((item) => {
      const songId = `gdrive_${item.id}`;
      const isCached = this.state.cachedIds.has(songId);
      const isDl = this.state.downloadingIds.has(item.id);
      const szBytes = this.state.cachedSizeById.get(songId) || 0;

      const row = document.createElement('div');
      row.className = `drive-midi-row${isCached ? ' offline-ready' : ''}${activeId === songId ? ' current' : ''}`;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'drive-midi-main-btn';
      const statusHtml = isDl
        ? '<span class="dm-st loading">⬇ LOADING...</span>'
        : isCached
          ? `<span class="dm-st offline">✓ OFFLINE${szBytes > 0 ? ` · ${formatByteSize(szBytes)}` : ''}</span>`
          : '<span class="dm-st cloud">☁ DRIVE</span>';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'dm-title';
      titleSpan.textContent = item.title;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'dm-meta';
      metaSpan.innerHTML = statusHtml;
      playBtn.append(titleSpan, metaSpan);

      playBtn.addEventListener('click', async () => {
        if (!isCached && !navigator.onLine) {
          this.notify('เพลงนี้ยังไม่ได้โหลดลงเครื่อง — ต้องต่ออินเทอร์เน็ตก่อน', 'error');
          return;
        }
        const rec = await this.downloadFileToDB(item, false);
        if (!rec || !rec.buffer) return;
        this.onPlayMidi(rec.id, rec.buffer, rec.name);
        this.render();
      });

      const actions = document.createElement('div');
      actions.className = 'drive-midi-actions';

      if (!isCached && !isDl) {
        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn-sm';
        dlBtn.textContent = '⬇';
        dlBtn.title = 'ดาวน์โหลดเก็บไว้เล่นออฟไลน์';
        dlBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (!navigator.onLine) {
            this.notify('ขณะนี้ออฟไลน์ — ต่อเน็ตเพื่อดาวน์โหลด', 'error');
            return;
          }
          const rec = await this.downloadFileToDB(item, false);
          if (rec) this.notify(`เก็บออฟไลน์ "${item.title}" แล้ว ✓`, 'success');
        });
        actions.appendChild(dlBtn);
      }

      if (isCached) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-midi-del';
        delBtn.textContent = '✕';
        delBtn.title = 'ลบแคชออฟไลน์ของเพลงนี้';
        delBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          try { await this.storage.deleteDriveMidi(songId); } catch (_) {}
          this.state.cachedIds.delete(songId);
          this.state.cachedSizeById.delete(songId);
          this.render();
          this.notify(`ลบแคชออฟไลน์ "${item.title}" แล้ว`, 'info');
        });
        actions.appendChild(delBtn);
      }

      row.append(playBtn, actions);
      listEl.appendChild(row);
    });

    if (filtered.length > MAX_VISIBLE) {
      const more = document.createElement('div');
      more.className = 'drive-midi-empty';
      more.textContent = `แสดง ${MAX_VISIBLE} จาก ${filtered.length} เพลง — พิมพ์ค้นหาด้านบนเพื่อกรอง`;
      listEl.appendChild(more);
    }
  }

  renderQuickList() {
    const listEl = document.getElementById('driveQuickList');
    if (!listEl) return;
    const q = (document.getElementById('driveQuickSearchInput')?.value || '').trim().toLowerCase();
    listEl.innerHTML = '';

    if (!this.state.files.length) {
      const empty = document.createElement('div');
      empty.className = 'drive-midi-empty';
      empty.textContent = 'ยังไม่มีเพลงจาก Google Drive — กด "⚙ ตั้งค่า" เพื่อวางลิ้งก์โฟลเดอร์';
      listEl.appendChild(empty);
      return;
    }

    // In offline mode, prioritize offline-cached files first
    let filtered = this.state.files;
    if (q) {
      filtered = filtered.filter((f) => f.title.toLowerCase().includes(q) || f.name.toLowerCase().includes(q));
    }
    const sorted = [...filtered].sort((a, b) => {
      const ac = this.state.cachedIds.has(`gdrive_${a.id}`) ? 0 : 1;
      const bc = this.state.cachedIds.has(`gdrive_${b.id}`) ? 0 : 1;
      if (ac !== bc) return ac - bc;
      return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
    });

    const MAX_QUICK = 120;
    const slice = sorted.slice(0, MAX_QUICK);
    if (!slice.length) {
      const none = document.createElement('div');
      none.className = 'drive-midi-empty';
      none.textContent = `ไม่พบเพลง "${q}"`;
      listEl.appendChild(none);
      return;
    }

    const activeId = this.getActiveId();
    slice.forEach((item) => {
      const songId = `gdrive_${item.id}`;
      const isCached = this.state.cachedIds.has(songId);
      const isDl = this.state.downloadingIds.has(item.id);

      const row = document.createElement('div');
      row.className = `drive-midi-row${isCached ? ' offline-ready' : ''}${activeId === songId ? ' current' : ''}`;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'drive-midi-main-btn';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'dm-title';
      titleSpan.textContent = item.title;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'dm-meta';
      metaSpan.innerHTML = isDl
        ? '<span class="dm-st loading">⬇ LOADING...</span>'
        : isCached
          ? '<span class="dm-st offline">✓ OFFLINE · TAP TO PLAY</span>'
          : '<span class="dm-st cloud">☁ DRIVE · TAP TO LOAD</span>';
      playBtn.append(titleSpan, metaSpan);

      playBtn.addEventListener('click', async () => {
        if (!isCached && !navigator.onLine) {
          this.notify('เพลงนี้ยังไม่ได้โหลดลงเครื่อง — ต้องต่ออินเทอร์เน็ตก่อน', 'error');
          return;
        }
        const rec = await this.downloadFileToDB(item, false);
        if (!rec || !rec.buffer) return;
        this.onPlayMidi(rec.id, rec.buffer, rec.name);
        this.render();
      });

      row.appendChild(playBtn);
      listEl.appendChild(row);
    });

    if (sorted.length > MAX_QUICK) {
      const more = document.createElement('div');
      more.className = 'drive-midi-empty';
      more.textContent = `แสดง ${MAX_QUICK} จาก ${sorted.length} เพลง — พิมพ์ค้นหาด้านบน`;
      listEl.appendChild(more);
    }
  }
}
