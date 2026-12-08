// StageRhythm Pro — PWA Update Notifier & Forced iPad Home Screen Install Gate
// Modeled after SoulCiety Stage Console's live-safe update architecture.

export const APP_NAME = 'StageRhythm Pro';
export const APP_VERSION = '1.0.4';

const LOCAL_FALLBACK_MANIFEST = {
  name: APP_NAME,
  version: APP_VERSION,
  releaseDate: '2026-12-08',
  summary: 'เปิดตัว StageRhythm Pro v1.0.0 พร้อมชุดเสียงกลอง 6 ชุด, Auto-Balance มิกเซอร์ และโหมดออฟไลน์บน iPad',
  changelog: [
    {
      version: APP_VERSION,
      date: '2026-12-08',
      added: [
        'ชุดเสียงกลอง 6 ชุดครบทั้ง 15 แชนเนล: Standard, Acoustic, Jazz, Rock, Soul, Electronic',
        'ระบบ Auto-Balance มิกเซอร์อัตโนมัติ (อ้างอิง Ballad / Soft Acoustic)',
        'ระบบแจ้งเตือนอัปเดตอัตโนมัติและโหมดออฟไลน์ 100% บน iPad'
      ],
      fixed: [
        'ปรับลูกส่ง Ska Beat, Reggae One Drop และ Swing Reggae ให้เข้ากับจังหวะ',
        'แก้ปุ่ม CUT เป็น 1-bar cut ไม่ลบโน้ต และตรวจสอบบัคทั้งระบบ'
      ]
    }
  ]
};

let swRegistrationRef = null;
let latestVersionManifest = null;
let lastUpdateCheckTs = 0;
let lastNotifiedUpdateVersion = '';
let dismissedUpdateBannerVersion = '';
let isApplyingUpdate = false;

function compareSemVer(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isRunningStandalonePwa() {
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.navigator.standalone === true
  );
}

export function isIOSorIPadOS() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with touch points > 1
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  return false;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchLatestVersionManifest() {
  const url = `./version.json?t=${Date.now()}`;
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  latestVersionManifest = data;
  return data;
}

function showUpdateNoticeBanner(remote) {
  if (!remote || dismissedUpdateBannerVersion === remote.version) return;
  const banner = document.getElementById('updateNoticeBanner');
  if (!banner) return;
  const titleEl = document.getElementById('updateBannerTitle');
  const summaryEl = document.getElementById('updateBannerSummary');
  if (titleEl) titleEl.textContent = `มีเวอร์ชันใหม่ v${remote.version} (ปัจจุบัน v${APP_VERSION})`;
  if (summaryEl) summaryEl.textContent = remote.summary || '';
  banner.classList.add('show');
}

function hideUpdateNoticeBanner() {
  const banner = document.getElementById('updateNoticeBanner');
  if (banner) banner.classList.remove('show');
}

function openUpdateModal(manifestData, hasUpdate) {
  const backdrop = document.getElementById('updateModalBackdrop');
  const badgeEl = document.getElementById('updateModalBadge');
  const bodyEl = document.getElementById('updateModalBody');
  const applyBtn = document.getElementById('applyAppUpdateBtn');
  if (!backdrop || !bodyEl) return;

  const data = manifestData || LOCAL_FALLBACK_MANIFEST;
  if (badgeEl) {
    badgeEl.textContent = hasUpdate
      ? `v${APP_VERSION} → v${data.version}`
      : `v${APP_VERSION} (ล่าสุด)`;
  }
  if (applyBtn) {
    applyBtn.style.display = hasUpdate ? '' : 'none';
    applyBtn.disabled = false;
    applyBtn.textContent = `⬇ อัปเดตเป็น v${data.version} ตอนนี้`;
  }

  const items = Array.isArray(data.changelog) ? data.changelog : [];
  bodyEl.innerHTML = items.map((item) => {
    const isCurrent = compareSemVer(item.version, APP_VERSION) === 0;
    const isNewer = compareSemVer(item.version, APP_VERSION) > 0;
    const tag = isNewer
      ? '<span class="upd-tag is-new">NEW</span>'
      : isCurrent
        ? '<span class="upd-tag is-cur">INSTALLED</span>'
        : '';
    const addedHtml = (item.added || []).map((t) => `<li class="upd-li-add">+ ${escapeHtml(t)}</li>`).join('');
    const fixedHtml = (item.fixed || []).map((t) => `<li class="upd-li-fix">✓ ${escapeHtml(t)}</li>`).join('');
    return `
      <div class="upd-entry">
        <div class="upd-entry-head">
          <strong>v${escapeHtml(item.version)}</strong>
          ${tag}
          <span class="upd-date">${escapeHtml(item.date || '')}</span>
        </div>
        <ul class="upd-list">${addedHtml}${fixedHtml}</ul>
      </div>
    `;
  }).join('') || `<p class="dim-txt">${escapeHtml(data.summary || '')}</p>`;

  backdrop.classList.add('open');
}

function closeUpdateModal() {
  document.getElementById('updateModalBackdrop')?.classList.remove('open');
}

async function applyAppUpdateNow() {
  if (isApplyingUpdate) return;
  isApplyingUpdate = true;

  try {
    if (swRegistrationRef) {
      await swRegistrationRef.update().catch(() => {});
      if (swRegistrationRef.waiting) {
        swRegistrationRef.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (_) {}

  // Force clean reload bypassing cache
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('v', String(Date.now()));
  window.location.replace(nextUrl.toString());
}

export function initPwaAndUpdater({ isLivePlaying = () => false, notify = () => {} } = {}) {
  // 1. Update version labels in UI
  const verBadge = document.getElementById('appVersionBadge');
  if (verBadge) verBadge.textContent = `v${APP_VERSION}`;
  const verSettingLabel = document.getElementById('settingsAppVersionLabel');
  if (verSettingLabel) verSettingLabel.textContent = `${APP_NAME} · v${APP_VERSION}`;

  // 2. Enforce iPad / iOS Home Screen App Installation Gate
  const ipadGate = document.getElementById('ipadInstallGate');
  if (ipadGate && isIOSorIPadOS() && !isRunningStandalonePwa()) {
    ipadGate.classList.add('open');
    document.body.classList.add('install-gate-locked');
  }

  // 3. Register Service Worker for 100% offline iPad operation
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', async () => {
      try {
        const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
        swRegistrationRef = reg;

        const offlineBadge = document.getElementById('offlineReadyBadge');
        const markReady = () => {
          if (offlineBadge) {
            offlineBadge.textContent = 'OFFLINE READY ✓';
            offlineBadge.classList.add('is-ready');
          }
        };
        if (navigator.serviceWorker.controller || reg.active) markReady();
        navigator.serviceWorker.ready.then(markReady);

        // Reload cleanly once user explicitly triggers SKIP_WAITING
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (isApplyingUpdate) window.location.reload();
        });

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              checkForAppUpdate(false);
            }
          });
        });
        if (reg.waiting && navigator.serviceWorker.controller) {
          setTimeout(() => checkForAppUpdate(false), 1200);
        }
      } catch (_) {}

      if (navigator.storage?.persist) {
        navigator.storage.persist().catch(() => {});
      }
    });
  }

  // 4. Update checker logic
  async function checkForAppUpdate(manualTrigger = false) {
    const statusEl = document.getElementById('appUpdateStatusText');
    const btnEl = document.getElementById('btnCheckAppUpdate');
    const pillEl = document.getElementById('updateAvailablePill');

    if (!navigator.onLine) {
      if (manualTrigger) {
        if (statusEl) statusEl.textContent = 'ขณะนี้ออฟไลน์อยู่ — เชื่อมต่ออินเทอร์เน็ตเพื่อตรวจสอบอัปเดต';
        notify('ขณะนี้ออฟไลน์อยู่ — เชื่อมต่ออินเทอร์เน็ตเพื่อตรวจสอบอัปเดต', 'info');
      }
      return;
    }

    lastUpdateCheckTs = Date.now();
    if (manualTrigger) {
      if (statusEl) statusEl.textContent = 'กำลังตรวจสอบเวอร์ชันล่าสุด...';
      if (btnEl) btnEl.disabled = true;
    }

    try {
      if (swRegistrationRef) swRegistrationRef.update().catch(() => {});
      const remote = await fetchLatestVersionManifest();
      const isNewer = compareSemVer(remote.version, APP_VERSION) > 0;

      if (isNewer) {
        if (pillEl) {
          pillEl.textContent = `🔔 อัปเดต v${remote.version}`;
          pillEl.classList.add('show');
        }
        if (statusEl) {
          statusEl.textContent = `🔔 พบเวอร์ชันใหม่ v${remote.version} (ปัจจุบัน v${APP_VERSION})`;
          statusEl.style.color = '#fbbf24';
        }
        showUpdateNoticeBanner(remote);

        if (manualTrigger) {
          openUpdateModal(remote, true);
        } else if (lastNotifiedUpdateVersion !== remote.version) {
          lastNotifiedUpdateVersion = remote.version;
          if (!isLivePlaying()) {
            notify(`🔔 มีอัปเดตใหม่ v${remote.version} — กด "⬇ อัปเดตตอนนี้" ด้านบนได้เลย`, 'info', 6000);
          }
        }
      } else {
        if (pillEl) pillEl.classList.remove('show');
        hideUpdateNoticeBanner();
        if (statusEl) {
          statusEl.textContent = `✓ คุณใช้เวอร์ชันล่าสุดแล้ว (v${APP_VERSION})`;
          statusEl.style.color = '#4ade80';
        }
        if (manualTrigger) {
          notify(`✓ คุณใช้เวอร์ชันล่าสุดแล้ว (v${APP_VERSION})`, 'success');
        }
      }
    } catch (_) {
      if (statusEl) statusEl.textContent = 'ตรวจสอบอัปเดตไม่สำเร็จ ลองใหม่อีกครั้ง';
      if (manualTrigger) {
        notify('ไม่สามารถตรวจสอบเวอร์ชันล่าสุดได้ในขณะนี้', 'error');
      }
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  // 5. Bind UI buttons
  document.getElementById('btnCheckAppUpdate')?.addEventListener('click', () => checkForAppUpdate(true));
  document.getElementById('btnViewReleaseNotes')?.addEventListener('click', async () => {
    let data = latestVersionManifest;
    if (!data && navigator.onLine) {
      try { data = await fetchLatestVersionManifest(); } catch (_) {}
    }
    const hasUpdate = Boolean(data && compareSemVer(data.version, APP_VERSION) > 0);
    openUpdateModal(data || LOCAL_FALLBACK_MANIFEST, hasUpdate);
  });
  document.getElementById('updateAvailablePill')?.addEventListener('click', () => {
    const hasUpdate = Boolean(latestVersionManifest && compareSemVer(latestVersionManifest.version, APP_VERSION) > 0);
    openUpdateModal(latestVersionManifest || LOCAL_FALLBACK_MANIFEST, hasUpdate);
  });
  document.getElementById('applyAppUpdateBtn')?.addEventListener('click', applyAppUpdateNow);
  document.getElementById('updateModalCloseBtn')?.addEventListener('click', closeUpdateModal);
  document.getElementById('updateModalLaterBtn')?.addEventListener('click', closeUpdateModal);
  const modalBd = document.getElementById('updateModalBackdrop');
  if (modalBd) {
    modalBd.addEventListener('click', (e) => {
      if (e.target === modalBd) closeUpdateModal();
    });
  }

  const bannerApplyBtn = document.getElementById('updateBannerApplyBtn');
  if (bannerApplyBtn) {
    bannerApplyBtn.addEventListener('click', () => {
      bannerApplyBtn.disabled = true;
      bannerApplyBtn.textContent = 'กำลังอัปเดต...';
      applyAppUpdateNow();
    });
  }
  document.getElementById('updateBannerNotesBtn')?.addEventListener('click', () => {
    const hasUpdate = Boolean(latestVersionManifest && compareSemVer(latestVersionManifest.version, APP_VERSION) > 0);
    openUpdateModal(latestVersionManifest || LOCAL_FALLBACK_MANIFEST, hasUpdate);
  });
  document.getElementById('updateBannerDismissBtn')?.addEventListener('click', () => {
    if (latestVersionManifest?.version) dismissedUpdateBannerVersion = latestVersionManifest.version;
    hideUpdateNoticeBanner();
  });

  // 6. Automatic update checks (launch + reconnect + visibility + 5-min interval)
  setTimeout(() => {
    if (navigator.onLine) checkForAppUpdate(false);
  }, 2000);

  setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine && (Date.now() - lastUpdateCheckTs > 4.5 * 60 * 1000)) {
      checkForAppUpdate(false);
    }
  }, 5 * 60 * 1000);

  window.addEventListener('online', () => {
    setTimeout(() => {
      if (navigator.onLine) checkForAppUpdate(false);
    }, 1500);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      if (swRegistrationRef) swRegistrationRef.update().catch(() => {});
      if (Date.now() - lastUpdateCheckTs > 2 * 60 * 1000) {
        checkForAppUpdate(false);
      }
    }
  });
}
