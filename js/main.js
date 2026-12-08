import {
  StorageManager,
  createDefaultRhythm,
  createDefaultMixerPreset,
  createDefaultEq4,
  ensureChannelEq,
  ensureRhythmSections,
  GM_DRUM_LANES,
  SECTION_KEYS,
  getStepsPerBar,
  getBeatStepInterval,
  formatMeterLabel
} from './storage.js';
import { RHYTHM_BANK } from './imported-rhythms.js';
import { RhythmAudioEngine } from './audio-engine.js';
import { initPwaAndUpdater } from './pwa-updater.js';
import {
  DEFAULT_ANALOG_BUS_STATE,
  ANALOG_BUS_PRESETS,
  COMP_PRESETS,
  EQ_PRESETS,
  createEmptyInsertChainState,
  normalizeAnalogBusState
} from './analog-bus.js';
import {
  applyEzGrooveFormula,
  parseAndSliceMidi,
  inspectMidiFile,
  classifyEzSectionFromPath
} from './midi-groove.js';
import {
  buildDrummerPattern,
  generateStyleFill,
  generateStyleIntro,
  generateStyleEnding,
  applyPowerHand,
  adjustLaneAmount
} from './drummer-style.js';
import { PedalController } from './pedal-control.js';
import { FullMidiPlayer } from './midi-player.js';
import { DriveMidiManager } from './drive-midi.js';
import { showPromptModal, showSelectModal, showConfirmModal, showToast } from './ui-modal.js';
import {
  VELOCITY_PRESET_OFF_ID,
  VELOCITY_STEP_LABELS,
  BUILTIN_VELOCITY_PRESETS,
  clampVelocity,
  cloneVelocityPreset,
  loadCustomVelocityPresets,
  saveCustomVelocityPresets,
  loadActiveVelocityPresetId,
  saveActiveVelocityPresetId,
  loadAutoBalanceEnabled,
  saveAutoBalanceEnabled,
  getAllVelocityPresets,
  findVelocityPresetById,
  getVelocityTierClass
} from './velocity-presets.js';

const storage = new StorageManager();
const engine = new RhythmAudioEngine();
const midiPlayer = new FullMidiPlayer(engine);
let driveMidi = null;

// Scales every note's velocity in a section to create weight/dynamic builds.
// Ghost notes and light hits follow the same multiplier but stay quiet because
// they start low and are re-clamped to a sane drum velocity range.
function scaleSectionVelocity(notes, factor) {
  if (factor === 1 || !notes || !notes.length) return notes;
  return notes.map((n) => ({
    ...n,
    vel: Math.max(20, Math.min(127, Math.round(n.vel * factor)))
  }));
}

// Builds a true genre-specific drum groove (not just a renamed default pattern).
// Each Main Variation A→D is generated with progressively higher density so the
// drummer actually intensifies across sections, and swing/humanize/pocket are set per style.
function buildSeedRhythm(id, name, bpm, styleId, beats = 4, opts = {}) {
  const r = createDefaultRhythm(id, name, bpm, beats);
  r.styleId = styleId;
  if (opts.category) r.category = opts.category;
  r.swing = opts.swing ?? 50;
  // Presets start strictly on-grid (quantized). Add a human feel per song via
  // the Studio HUMANIZE control at runtime if desired.
  r.humanizeMs = 0;

  const densities = opts.densities || [0.55, 0.7, 0.85, 1.0];
  // Variations must crescendo in *weight* (velocity), not just density, so the
  // drummer audibly builds from A -> D. Ghost notes stay quiet (clamped low).
  const buildVelScale = [0.9, 0.96, 1.05, 1.14];
  const VAR_BARS = 4; // each variation plays 4 bars
  ['var1', 'var2', 'var3', 'var4'].forEach((sec, i) => {
    r.sections[sec].beats = beats;
    r.sections[sec].bars = VAR_BARS;
    r.sections[sec].notes = scaleSectionVelocity(
      buildDrummerPattern([], styleId, beats, densities[i], true, VAR_BARS),
      buildVelScale[i]
    );
  });

  // Style-appropriate intros, fills & endings across all meters (2/4, 3/4, 4/4, 5/4, 6/8)
  [1, 2, 3, 4].forEach((lv) => {
    r.sections['intro' + lv].beats = beats;
    r.sections['intro' + lv].bars = 1;
    r.sections['intro' + lv].notes = generateStyleIntro(styleId, beats, lv, 1);

    r.sections['fill' + lv].beats = beats;
    r.sections['fill' + lv].bars = 1;
    r.sections['fill' + lv].notes = generateStyleFill(styleId, beats, lv, 'fill' + lv, 1);

    r.sections['ending' + lv].beats = beats;
    r.sections['ending' + lv].bars = 1;
    r.sections['ending' + lv].notes = generateStyleEnding(styleId, beats, lv, 1);
  });

  ensureRhythmSections(r);
  return r;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const initialRhythms = RHYTHM_BANK;

let appState = {
  seedVersion: 21,
  rhythms: initialRhythms,
  activeRhythmId: 'r1',
  editingSection: 'var1',
  setlists: [
    { id: 'sl1', name: 'Gig Mix (Main Set)', items: ['r1', 'r7', 'r11', 'r2'] },
    { id: 'sl2', name: 'Party Mix', items: ['r1', 'r8', 'r11', 'r5'] }
  ],
  activeSetlistId: 'sl1',
  setlistIndex: 0,
  mixerPresets: [
    createDefaultMixerPreset('mp_default', 'Studio Default', initialRhythms[0])
  ],
  activeMixerPresetId: 'mp_default',
  activeKitId: 'ad2_gm_live',
  globalStageMix: null,
  sampleMeta: {},
  busGroups: [],
  fxReverb: { returnVol: 0.35, decaySec: 1.6, muted: false },
  analogMasterBus: normalizeAnalogBusState(DEFAULT_ANALOG_BUS_STATE, true),
  pedalBindings: {}
};

let activeRailTab = 'bank'; // 'bank' | 'setlist' | 'midi'
const midiPlaylist = []; // [{ id, name, buffer, song }]
let activeMidiSongId = null;
let syncStartArmed = false;
let rhythmSearchQuery = '';
let rhythmCategoryFilter = 'all';
const studioUndoStack = [];
const MAX_STUDIO_UNDO = 15;

function getActiveRhythm() {
  const r = appState.rhythms.find((item) => item.id === appState.activeRhythmId) || appState.rhythms[0];
  return ensureRhythmSections(r);
}

function getActiveSetlist() {
  if (!Array.isArray(appState.setlists) || !appState.setlists.length) {
    appState.setlists = [{ id: 'sl1', name: 'Gig Mix (Main Set)', items: [] }];
    appState.activeSetlistId = 'sl1';
  }
  return appState.setlists.find((s) => s.id === appState.activeSetlistId) || appState.setlists[0];
}

function getNextSongInSetlist() {
  const sl = getActiveSetlist();
  if (!sl || !sl.items.length) return null;
  const nextIdx = (appState.setlistIndex + 1) % sl.items.length;
  const rhythmId = sl.items[nextIdx];
  return { index: nextIdx, rhythm: appState.rhythms.find((r) => r.id === rhythmId) || null };
}

// Wake Lock (keep screen awake during live performance)
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    await navigator.wakeLock.request('screen');
  } catch {}
}
requestWakeLock();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestWakeLock();
    if (engine.ctx && (engine.ctx.state === 'suspended' || engine.ctx.state === 'interrupted')) {
      engine.ctx.resume().catch(() => {});
    }
  }
});

// Debounced IndexedDB save
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storage.saveAppState(appState).catch(() => {});
  }, 350);
}
function saveStateNow() {
  clearTimeout(saveTimer);
  storage.saveAppState(appState).catch(() => {});
}

const pageLive = document.getElementById('pageLive');
const pageMixer = document.getElementById('pageMixer');
const pageStudio = document.getElementById('pageStudio');
const navLive = document.getElementById('navLive');
const navMixer = document.getElementById('navMixer');
const navStudio = document.getElementById('navStudio');

function switchPage(target) {
  const isLive = target === 'live';
  const isMixer = target === 'mixer';
  const isStudio = target === 'studio';

  pageLive.classList.toggle('active', isLive);
  if (pageMixer) pageMixer.classList.toggle('active', isMixer);
  pageStudio.classList.toggle('active', isStudio);

  navLive.classList.toggle('active', isLive);
  if (navMixer) navMixer.classList.toggle('active', isMixer);
  navStudio.classList.toggle('active', isStudio);

  navLive.setAttribute('aria-selected', String(isLive));
  if (navMixer) navMixer.setAttribute('aria-selected', String(isMixer));
  navStudio.setAttribute('aria-selected', String(isStudio));

  if (isMixer) {
    engine.loopEditingSection = false;
    renderMixerTopControls();
    renderMixer();
    renderAnalogBusUI();
    syncMasterVolumeControls(engine.masterDrumVol);
  } else if (isStudio) {
    const isGridActive = document.getElementById('sub_grid')?.classList.contains('active');
    engine.loopEditingSection = Boolean(isGridActive);
    renderStudioEditor();
  } else {
    engine.loopEditingSection = false;
  }
}

function selectSetupSubtab(targetSub) {
  document.querySelectorAll('.subtab').forEach((t) => {
    const active = t.dataset.sub === targetSub;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.subview').forEach((v) => v.classList.remove('active'));
  const targetPane = document.getElementById(`sub_${targetSub}`);
  if (targetPane) targetPane.classList.add('active');

  const patternTools = document.getElementById('studioPatternTools');
  if (patternTools) {
    patternTools.classList.toggle('is-hidden', targetSub === 'mixer' || targetSub === 'settings');
  }
  if (targetSub === 'mixer') {
    engine.loopEditingSection = false;
    renderMixer();
  } else if (targetSub === 'grid') {
    engine.loopEditingSection = true;
    engine.currentSection = appState.editingSection;
    engine.currentBarInSection = 0;
    renderStudioEditor();
  } else {
    engine.loopEditingSection = false;
  }
}

navLive.onclick = () => switchPage('live');
if (navMixer) navMixer.onclick = () => switchPage('mixer');
navStudio.onclick = () => {
  switchPage('studio');
  selectSetupSubtab('settings');
};

// Studio One-style F3 shortcut to toggle Mix Console
window.addEventListener('keydown', (e) => {
  if (e.key === 'F3') {
    e.preventDefault();
    const isMixerOpen = pageMixer?.classList.contains('active');
    switchPage(isMixerOpen ? 'live' : 'mixer');
  }
});

document.getElementById('btnStageLock').onclick = (e) => {
  const btn = e.currentTarget;
  const locked = document.body.classList.toggle('stage-locked');
  btn.classList.toggle('locked', locked);
  const lbl = btn.querySelector('.btn-label');
  if (lbl) lbl.textContent = locked ? 'LOCKED' : 'STAGE LOCK';
};

// Left Bay Tabs: STYLES vs SETLIST vs MIDI / SEQ
const LEFT_BAY_META = {
  bank: { title: 'STYLE BANK', theme: 'styles' },
  setlist: { title: 'SETLIST', theme: 'setlist' },
  midi: { title: 'MIDI / SEQ', theme: 'midi' }
};

document.querySelectorAll('.rail-tab').forEach((tab) => {
  tab.onclick = () => {
    const target = tab.dataset.rail;
    activeRailTab = target;
    document.querySelectorAll('.rail-tab').forEach((t) => {
      const isSelected = t === tab;
      t.classList.toggle('active', isSelected);
      t.setAttribute('aria-selected', String(isSelected));
    });
    document.getElementById('railBankView').classList.toggle('active', target === 'bank');
    document.getElementById('railSetlistView').classList.toggle('active', target === 'setlist');
    document.getElementById('railMidiView').classList.toggle('active', target === 'midi');
    const meta = LEFT_BAY_META[target] || LEFT_BAY_META.bank;
    const titleEl = document.getElementById('leftBayTitle');
    if (titleEl) titleEl.textContent = meta.title;
    const leftBay = document.getElementById('leftConsoleBay');
    if (leftBay) leftBay.setAttribute('data-mode-theme', meta.theme);
    syncTransportUI();
  };
});

document.getElementById('btnToggleSetlistEdit').onclick = () => {
  document.getElementById('setlistEditTools').classList.toggle('collapsed');
};

// ===== SETLIST CONTROLS =====
const btnNextSong = document.getElementById('btnNextSong');
const btnPrevSong = document.getElementById('btnPrevSong');

function renderSetlistUI() {
  const sl = getActiveSetlist();
  const sel = document.getElementById('setlistSelect');
  sel.innerHTML = '';
  appState.setlists.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    if (s.id === sl.id) opt.selected = true;
    sel.appendChild(opt);
  });

  const nextObj = getNextSongInSetlist();
  const nextNameEl = document.getElementById('nextSongName');
  nextNameEl.textContent = nextObj?.rhythm ? `${nextObj.rhythm.name} (${nextObj.rhythm.bpm} BPM)` : '- empty -';

  const chipsEl = document.getElementById('setlistItems');
  chipsEl.innerHTML = '';
  sl.items.forEach((rId, idx) => {
    const r = appState.rhythms.find((item) => item.id === rId);
    if (!r) return;
    const chip = document.createElement('button');
    const isCurrent = idx === appState.setlistIndex;
    const isNext = nextObj && idx === nextObj.index;
    chip.className = `song-chip ${isCurrent ? 'current' : ''} ${isNext ? 'next-up' : ''}`;
    chip.innerHTML = `<span class="song-chip-title">${idx + 1}. ${escapeHtml(r.name)}</span><span class="song-chip-meta">${escapeHtml(r.bpm)} BPM</span>`;
    chip.onclick = () => {
      appState.setlistIndex = idx;
      appState.activeRhythmId = r.id;
      engine.setRhythm(ensureRhythmSections(r));
      renderAll();
      saveStateNow();
    };
    chipsEl.appendChild(chip);
  });
}

document.getElementById('setlistSelect').onchange = (e) => {
  appState.activeSetlistId = e.target.value;
  appState.setlistIndex = 0;
  renderSetlistUI();
  saveStateNow();
};

document.getElementById('btnNewSetlist').onclick = async () => {
  const name = await showPromptModal({
    title: 'Name new setlist',
    defaultValue: `Gig set ${appState.setlists.length + 1}`
  });
  if (!name || !name.trim()) return;
  const newSl = { id: 'sl_' + Date.now(), name: name.trim(), items: [appState.activeRhythmId] };
  appState.setlists.push(newSl);
  appState.activeSetlistId = newSl.id;
  appState.setlistIndex = 0;
  renderSetlistUI();
  saveStateNow();
  showToast(`Created set "${newSl.name}"`, 'success');
};

document.getElementById('btnAddCurrentToSetlist').onclick = () => {
  const sl = getActiveSetlist();
  sl.items.push(appState.activeRhythmId);
  renderSetlistUI();
  saveStateNow();
  showToast(`Added "${getActiveRhythm().name}" to queue`, 'success');
};

document.getElementById('btnMoveSongUp').onclick = () => {
  const sl = getActiveSetlist();
  const idx = appState.setlistIndex;
  if (!sl || idx <= 0) return;
  [sl.items[idx - 1], sl.items[idx]] = [sl.items[idx], sl.items[idx - 1]];
  appState.setlistIndex = idx - 1;
  renderSetlistUI();
  saveStateNow();
};

document.getElementById('btnMoveSongDown').onclick = () => {
  const sl = getActiveSetlist();
  const idx = appState.setlistIndex;
  if (!sl || idx >= sl.items.length - 1) return;
  [sl.items[idx + 1], sl.items[idx]] = [sl.items[idx], sl.items[idx + 1]];
  appState.setlistIndex = idx + 1;
  renderSetlistUI();
  saveStateNow();
};

document.getElementById('btnRemoveSongFromSetlist').onclick = () => {
  const sl = getActiveSetlist();
  if (!sl || !sl.items.length) return;
  sl.items.splice(appState.setlistIndex, 1);
  appState.setlistIndex = Math.max(0, Math.min(appState.setlistIndex, sl.items.length - 1));
  if (sl.items[appState.setlistIndex]) {
    appState.activeRhythmId = sl.items[appState.setlistIndex];
    engine.setRhythm(getActiveRhythm());
  }
  renderAll();
  saveStateNow();
};

btnNextSong.onclick = () => {
  const nextObj = getNextSongInSetlist();
  if (!nextObj || !nextObj.rhythm) return;

  appState.setlistIndex = nextObj.index;
  if (engine.isPlaying) {
    engine.queueNextRhythm(ensureRhythmSections(nextObj.rhythm));
    btnNextSong.classList.add('armed');
    btnPrevSong.classList.remove('armed');
    renderRhythmList();
    showToast(`Queued "${nextObj.rhythm.name}" for bar 1`, 'info', 1800);
  } else {
    appState.activeRhythmId = nextObj.rhythm.id;
    engine.setRhythm(ensureRhythmSections(nextObj.rhythm));
    renderAll();
  }
  renderSetlistUI();
  saveStateNow();
};

function triggerPreviousSong() {
  const sl = getActiveSetlist();
  if (!sl || !sl.items.length) return;

  const prevIdx = (appState.setlistIndex - 1 + sl.items.length) % sl.items.length;
  const rhythmId = sl.items[prevIdx];
  const prevRhythm = appState.rhythms.find((r) => r.id === rhythmId);
  if (!prevRhythm) return;

  appState.setlistIndex = prevIdx;
  if (engine.isPlaying) {
    engine.queueNextRhythm(ensureRhythmSections(prevRhythm));
    btnPrevSong.classList.add('armed');
    btnNextSong.classList.remove('armed');
    renderRhythmList();
    showToast(`Queued "${prevRhythm.name}" for bar 1`, 'info', 1800);
  } else {
    appState.activeRhythmId = prevRhythm.id;
    engine.setRhythm(ensureRhythmSections(prevRhythm));
    renderAll();
  }
  renderSetlistUI();
  saveStateNow();
}
btnPrevSong.onclick = triggerPreviousSong;

engine.onRhythmSwitchCallback = (switchedRhythm) => {
  btnNextSong.classList.remove('armed');
  btnPrevSong.classList.remove('armed');
  appState.activeRhythmId = switchedRhythm.id;
  renderAll();
};

engine.onAssetsRestoredCallback = () => {
  renderMixerTopControls();
  if (pageMixer.classList.contains('active')) {
    renderMixer();
  }
};

// ===== RENAME MODE =====
let isRenamingMode = false;
const btnRename = document.getElementById('btnRenameButtons');

if (btnRename) {
  btnRename.onclick = () => {
    isRenamingMode = !isRenamingMode;
    document.body.classList.toggle('renaming-mode', isRenamingMode);
    btnRename.classList.toggle('active-rename', isRenamingMode);
    btnRename.textContent = isRenamingMode ? 'เสร็จสิ้นการเปลี่ยนชื่อ' : 'เปลี่ยนชื่อปุ่ม Pad';
    if (isRenamingMode) {
      switchPage('live');
      showToast('แตะปุ่ม Pad ที่ต้องการเปลี่ยนชื่อได้เลย (กดเสร็จสิ้นในหน้า SETUP)', 'info', 3000);
    }
  };
}

// ===== LEFT BAY: SEARCHABLE STYLE BANK WITH CATEGORIES & ACTION MENU =====
// Maps legacy category values (created under the old 8-category system) onto the
// Korg Pa-style category set so user-built rhythms keep filtering correctly.
function normalizeCategory(cat) {
  if (!cat || cat === 'all') return 'other';
  if (cat === 'lukthung' || cat === 'ramwong') return 'thai';
  if (cat === 'jazz') return 'ballroom';
  if (cat === 'hiphop') return 'dance';
  return cat;
}

function inferRhythmCategory(r) {
  if (r.category) return normalizeCategory(r.category);
  const n = (r.name || '').toLowerCase();
  if (/ลูกทุ่ง|หมอลำ|ลุกทุ่ง|jogae|mor lam|lukthung/.test(n)) return 'thai';
  if (/รำวง|ซำเซา|ซ่ำเซา|ramwong|samcha/.test(n)) return 'thai';
  if (/\bpop\b|ป๊อป|สตริง/.test(n)) return 'pop';
  if (/บัลลาด|ballad|เพลงช้า/.test(n)) return 'ballad';
  if (/ฮิปฮอป|hip.?hop|แทร็ป|trap|r&b|โฟร์.?ออน|four.?on|house|edm|ดิสโก้|disco|trance|เร้กเกตอง/.test(n)) return 'dance';
  if (/ร็อค|rock|เมทัล|metal|พังก์|punk/.test(n)) return 'rock';
  if (/ฟังก์|funk|โซล|soul|มอทาวน์|motown/.test(n)) return 'funksoul';
  if (/วอลทซ์|waltz|ฟ็อกซ์|foxtrot|ควิกสเตป|quickstep|แทงโก้|tango|บูกี้|boogie|บิ๊ก.?แบนด์|big.?band|แจ๊ส|jazz|สวิง|swing|บลูส์|blues|ชัฟเฟิล|shuffle|twist|pasodoble|พาโซ/.test(n)) return 'ballroom';
  if (/คันทรี|country|บลูแกรส|bluegrass|โฟล์ก|folk|train/.test(n)) return 'country';
  if (/บอสซ่า|bossa|แซมบ้า|samba|ซัลซ่า|salsa|มัมโบ้|mambo|โบเลโร่|bolero|ชา.?ชา|cha.?cha|latin|ลาติน/.test(n)) return 'latin';
  if (/เร้กเกตอง|reggaeton|เมเรงเก้|merengue|บาคาต้า|bachata|reggaeton/.test(n)) return 'latindance';
  if (/เร้กเก้|reggae|สกา|ska|ฟลาเมงโก|oriental/.test(n)) return 'world';
  if (/โปลก้า|polka|มาร์ช|march|เยอรมัน|german|musette|มิวเซต/.test(n)) return 'traditional';
  if (/โรงหนัง|movie|film|บรอดเวย์|broadway|hollywood/.test(n)) return 'movie';
  return 'other';
}

const rhythmSearchInput = document.getElementById('rhythmSearchInput');
if (rhythmSearchInput) {
  rhythmSearchInput.oninput = (e) => {
    rhythmSearchQuery = (e.target.value || '').trim().toLowerCase();
    renderRhythmList();
  };
}

document.querySelectorAll('#rhythmCategoryBar .cat-pill').forEach((pill) => {
  pill.onclick = () => {
    rhythmCategoryFilter = pill.dataset.cat || 'all';
    document.querySelectorAll('#rhythmCategoryBar .cat-pill').forEach((p) => {
      p.classList.toggle('active', p === pill);
    });
    renderRhythmList();
  };
});

async function openRhythmActionMenu(r) {
  const action = await showSelectModal({
    title: `Manage rhythm "${r.name}"`,
    label: 'Choose an action:',
    options: [
      { value: 'edit', label: 'แก้ไขแพทเทิร์น (Pattern Editor)' },
      { value: 'rename', label: 'Rename rhythm' },
      { value: 'duplicate', label: 'Duplicate' },
      { value: 'delete', label: 'Delete rhythm' }
    ]
  });
  if (!action) return;

  if (action === 'edit') {
    appState.activeRhythmId = r.id;
    appState.editingSection = 'var1';
    engine.setRhythm(r, { preserveTempo: engine.tempoLock });
    renderAll();
    switchPage('studio');
    selectSetupSubtab('grid');
    showToast(`กำลังแก้ไขแพทเทิร์น "${r.name}"`, 'info');
  } else if (action === 'rename') {
    const nextName = await showPromptModal({
      title: 'Rename rhythm',
      defaultValue: r.name
    });
    if (nextName && nextName.trim()) {
      r.name = nextName.trim();
      renderAll();
      saveStateNow();
    }
  } else if (action === 'duplicate') {
    const copy = JSON.parse(JSON.stringify(r));
    copy.id = 'r_' + Date.now();
    copy.name = `${r.name} (copy)`;
    appState.rhythms.push(copy);
    appState.activeRhythmId = copy.id;
    if (!engine.isPlaying) engine.setRhythm(ensureRhythmSections(copy));
    renderAll();
    saveStateNow();
    showToast(`Duplicated "${copy.name}"`, 'success');
  } else if (action === 'delete') {
    if (appState.rhythms.length <= 1) {
      showToast('You must keep at least 1 rhythm', 'error');
      return;
    }
    const ok = await showConfirmModal({
      title: `Delete rhythm "${r.name}"?`,
      message: 'The notes and mix of this rhythm will be permanently deleted'
    });
    if (!ok) return;
    appState.rhythms = appState.rhythms.filter((item) => item.id !== r.id);
    appState.setlists.forEach((sl) => {
      sl.items = sl.items.filter((id) => id !== r.id);
    });
    if (appState.activeRhythmId === r.id) {
      appState.activeRhythmId = appState.rhythms[0].id;
      engine.setRhythm(getActiveRhythm());
    }
    renderAll();
    saveStateNow();
    showToast(`Deleted rhythm "${r.name}"`, 'info');
  }
}

function renderRhythmList() {
  const container = document.getElementById('rhythmList');
  container.innerHTML = '';

  const filtered = appState.rhythms.filter((rawR) => {
    const matchesSearch = !rhythmSearchQuery || (rawR.name || '').toLowerCase().includes(rhythmSearchQuery);
    const matchesCat = rhythmCategoryFilter === 'all' || inferRhythmCategory(rawR) === rhythmCategoryFilter;
    return matchesSearch && matchesCat;
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="dim-txt" style="grid-column:1/-1;padding:12px;text-align:center;">No matching rhythms</div>`;
    return;
  }

  filtered.forEach((rawR) => {
    const r = ensureRhythmSections(rawR);
    const origIdx = appState.rhythms.findIndex((x) => x.id === r.id);
    const padNum = String(origIdx + 1).padStart(2, '0');
    const mainMeter = formatMeterLabel(r.sections.var1?.beats || 4);
    const isQueued = engine.queuedRhythm?.id === r.id;
    const isActive = r.id === appState.activeRhythmId;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mpc-pad rhythm-mpc-pad ${isActive ? 'active' : ''} ${isQueued ? 'queued' : ''}`;
    btn.dataset.padColor = 'steel';
    btn.innerHTML = `
      <div class="pad-top-row">
        <span class="pad-tag">S${padNum}</span>
        <span class="rhythm-menu-btn" role="button" tabindex="0" title="Manage rhythm">⋯</span>
      </div>
      <span class="pad-title">${escapeHtml(r.name)}</span>
      <span class="pad-meta">${escapeHtml(r.bpm)} BPM · ${escapeHtml(mainMeter)}${isQueued ? ' · queued' : ''}</span>
      <span class="hold-bar"></span>
    `;

    const menuBtn = btn.querySelector('.rhythm-menu-btn');
    menuBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (document.body.classList.contains('stage-locked')) return;
      openRhythmActionMenu(r);
    });

    btn.addEventListener('click', async () => {
      if (isRenamingMode) {
        const nextName = await showPromptModal({
          title: 'Rename rhythm',
          defaultValue: r.name
        });
        if (nextName && nextName.trim()) {
          r.name = nextName.trim();
          renderAll();
          saveStateNow();
        }
        return;
      }

      if (engine.isPlaying) {
        if (engine.queuedRhythm?.id === r.id) {
          engine.cancelQueuedRhythm();
          renderRhythmList();
          showToast('Cancelled rhythm queue', 'info', 1400);
          return;
        }
        if (r.id === appState.activeRhythmId) return;
        engine.queueNextRhythm(r, { useIntro: false });
        renderRhythmList();
        showToast(
          engine.tempoLock
            ? `Queued "${r.name}" for bar 1 (locked ${engine.bpm} BPM)`
            : `Queued "${r.name}" for bar 1`,
          'info',
          1800
        );
      } else {
        appState.activeRhythmId = r.id;
        engine.setRhythm(r, { preserveTempo: engine.tempoLock });
        renderAll();
        saveStateNow();
      }
    });

    container.appendChild(btn);
  });
}

document.getElementById('btnNewRhythm').onclick = async () => {
  const name = await showPromptModal({
    title: 'Name new rhythm',
    defaultValue: 'New rhythm'
  });
  if (!name || !name.trim()) return;
  const newR = createDefaultRhythm('r_' + Date.now(), name.trim(), 120, 4);
  if (appState.globalStageMix) {
    newR.mixer = JSON.parse(JSON.stringify(appState.globalStageMix.mixer));
    newR.laneKitOverride = JSON.parse(JSON.stringify(appState.globalStageMix.laneKitOverride || {}));
  }
  appState.rhythms.push(newR);
  appState.activeRhythmId = newR.id;
  engine.setRhythm(newR);
  renderAll();
  saveStateNow();
  showToast(`Created rhythm "${newR.name}"`, 'success');
};

function updateSectionLabels() {
  const r = getActiveRhythm();
  document.getElementById('currentRhythmTitle').textContent = r.name;
  document.getElementById('bpmValue').textContent = engine.tempoLock ? engine.bpm : r.bpm;

  const activeSec = r.sections[engine.currentSection] || r.sections.var1;
  document.getElementById('liveMeterBadge').textContent = formatMeterLabel(activeSec.beats || 4);
  const barBadge = document.getElementById('liveBarBadge');
  if (barBadge && !engine.isPlaying) {
    barBadge.textContent = `BAR 1/${Math.max(1, activeSec.bars || 1)}`;
    barBadge.classList.remove('is-countin', 'is-break');
  }

  SECTION_KEYS.forEach((sec) => {
    const lbl = document.getElementById(`lbl_${sec}`);
    const meta = document.getElementById(`meta_${sec}`);
    const padBtn = document.querySelector(`.pad-btn[data-section="${sec}"]`);
    const sObj = r.sections[sec];
    const isEmpty = !sObj || !sObj.notes || sObj.notes.length === 0;
    if (lbl && sObj) lbl.textContent = sObj.label;
    if (meta && sObj) {
      if (isEmpty) {
        meta.textContent = 'empty';
      } else {
        const barsTxt = (sObj.bars || 1) > 1 ? ` · ${sObj.bars}B` : '';
        meta.textContent = `${formatMeterLabel(sObj.beats || 4)}${barsTxt}`;
      }
    }
    if (padBtn) {
      padBtn.classList.toggle('is-empty', isEmpty);
    }
  });

  updateGigHud();
}

function sectionRoleTag(sec) {
  const VAR_LETTERS = { var1: 'MAIN A', var2: 'MAIN B', var3: 'MAIN C', var4: 'MAIN D' };
  if (VAR_LETTERS[sec]) return VAR_LETTERS[sec];
  const m = /^(intro|ending|fill)(\d)$/.exec(sec);
  if (m) return ({ intro: 'INTRO', ending: 'ENDING', fill: 'FILL' })[m[1]] + ' ' + m[2];
  return sec.toUpperCase();
}

function updateGigHud() {
  const r = getActiveRhythm();
  const sec = engine.currentSection;
  const sObj = (r.sections && r.sections[sec]) || r.sections.var1;

  const roleEl = document.getElementById('gigHudRole');
  if (roleEl) roleEl.textContent = sectionRoleTag(sec);

  const secEl = document.getElementById('gigHudSection');
  if (secEl) secEl.textContent = (sObj && sObj.label) || sec;

  const barBadge = document.getElementById('liveBarBadge');
  const barEl = document.getElementById('gigHudBar');
  if (barEl && barBadge) barEl.textContent = barBadge.textContent;

  const bpmEl = document.getElementById('gigHudBpm');
  const bpmVal = document.getElementById('bpmValue');
  if (bpmEl && bpmVal) bpmEl.textContent = bpmVal.textContent;
}

// ===== AUTO-FILL ROUTING (4 VAR + 4 ENDING) =====
const AUTO_FILL_TARGETS = [
  'var1', 'var2', 'var3', 'var4',
  'ending1', 'ending2', 'ending3', 'ending4'
];

function ensureAutoFillMap(r) {
  if (!r.autoFillMap) {
    r.autoFillMap = {
      var1: 'fill1',
      var2: 'fill2',
      var3: 'fill3',
      var4: 'fill4',
      ending1: 'none',
      ending2: 'fill2',
      ending3: 'fill3',
      ending4: 'fill4'
    };
  }
  return r.autoFillMap;
}

function pickAutoFillSection(fromSec, toSec) {
  const r = getActiveRhythm();
  const map = ensureAutoFillMap(r);
  const configured = map[toSec] || 'auto';

  if (configured === 'none') return null;

  let chosen = configured;
  if (configured === 'auto') {
    chosen = 'fill2';
    if (toSec === 'var4' || toSec === 'ending4') chosen = 'fill4';
    else if (toSec === 'var3' || toSec === 'ending3') chosen = 'fill3';
    else if (toSec === 'var2' || toSec === 'ending2') chosen = 'fill2';
    else if (toSec === 'var1') chosen = (fromSec === 'var3' || fromSec === 'var4') ? 'fill2' : 'fill1';
    else if (toSec === 'ending1') chosen = 'fill1';
  }

  const candidateOrder = [chosen, 'fill2', 'fill3', 'fill1', 'fill4'];
  const validFill = candidateOrder.find((k) => r.sections[k]?.notes?.length > 0);
  return validFill || chosen;
}

function renderAutoFillMapUI() {
  const r = getActiveRhythm();
  const map = ensureAutoFillMap(r);
  const grid = document.getElementById('autoFillMapGrid');
  if (!grid) return;
  grid.innerHTML = '';

  const fillChoices = [
    { val: 'auto', text: 'Auto (Smart)' },
    { val: 'fill1', text: r.sections.fill1?.label || 'Fill 1' },
    { val: 'fill2', text: r.sections.fill2?.label || 'Fill 2' },
    { val: 'fill3', text: r.sections.fill3?.label || 'Fill 3' },
    { val: 'fill4', text: r.sections.fill4?.label || 'Fill 4' },
    { val: 'none', text: 'No fill' }
  ];

  AUTO_FILL_TARGETS.forEach((targetKey) => {
    const targetLabel = r.sections[targetKey]?.label || targetKey;
    const item = document.createElement('div');
    item.className = 'autofill-item';

    const title = document.createElement('span');
    title.textContent = `to → ${targetLabel}`;

    const select = document.createElement('select');
    fillChoices.forEach((ch) => {
      const opt = document.createElement('option');
      opt.value = ch.val;
      opt.textContent = ch.text;
      if ((map[targetKey] || 'auto') === ch.val) opt.selected = true;
      select.appendChild(opt);
    });

    select.onchange = (e) => {
      map[targetKey] = e.target.value;
      saveStateNow();
    };

    item.appendChild(title);
    item.appendChild(select);
    grid.appendChild(item);
  });
}

const btnToggleAutoFill = document.getElementById('btnToggleAutoFillMap');
if (btnToggleAutoFill) {
  btnToggleAutoFill.onclick = () => {
    document.getElementById('autoFillDrawer')?.classList.toggle('collapsed');
  };
}
const btnCloseAutoFill = document.getElementById('btnCloseAutoFillDrawer');
if (btnCloseAutoFill) {
  btnCloseAutoFill.onclick = () => {
    document.getElementById('autoFillDrawer')?.classList.add('collapsed');
  };
}

// ===== RIGHT BAY: 4x4 LIVE MPC PADS =====
document.querySelectorAll('.pad-btn').forEach((btn) => {
  const sec = btn.dataset.section;
  let holdTimer = null;
  let didLongPress = false;

  const startHold = () => {
    // Allow long-press on any pad to edit its pattern (guarded only when stage-locked or renaming)
    if (document.body.classList.contains('stage-locked') || isRenamingMode) return;
    didLongPress = false;
    btn.classList.add('holding');
    holdTimer = setTimeout(() => {
      didLongPress = true;
      btn.classList.remove('holding');
      appState.editingSection = sec;
      engine.currentSection = sec;
      engine.currentBarInSection = 0;
      engine.loopEditingSection = true;
      switchPage('studio');
      selectSetupSubtab('grid');
      const r = getActiveRhythm();
      const label = r.sections[sec]?.label || sec;
      showToast(`กำลังแก้ไขแพทเทิร์น: ${label}`, 'info', 2200);
    }, 550);
  };

  const cancelHold = () => {
    clearTimeout(holdTimer);
    btn.classList.remove('holding');
  };

  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('pointerdown', startHold);
  btn.addEventListener('pointerup', cancelHold);
  btn.addEventListener('pointerleave', cancelHold);
  btn.addEventListener('pointercancel', cancelHold);

  btn.addEventListener('click', async () => {
    if (didLongPress) return;
    if (isRenamingMode) {
      const r = getActiveRhythm();
      const curLabel = r.sections[sec].label;
      const nextLabel = await showPromptModal({
        title: `Rename pad "${curLabel}"`,
        defaultValue: curLabel
      });
      if (nextLabel && nextLabel.trim()) {
        r.sections[sec].label = nextLabel.trim();
        updateSectionLabels();
        renderAutoFillMapUI();
        saveStateNow();
      }
      return;
    }
    triggerSectionChange(sec);
  });
});

function triggerSectionChange(sec) {
  const r = getActiveRhythm();
  const sObj = r.sections[sec];
  const isEmpty = !sObj || !sObj.notes || sObj.notes.length === 0;
  const autoFill = document.getElementById('chkAutoFill').checked;

  // Guard against triggering empty silent Intro/Ending pads accidentally
  if (isEmpty && (sec.startsWith('intro') || sec.startsWith('ending'))) {
    showToast(`"${sObj?.label || sec}" ยังไม่มีโน้ต (กดปุ่มนี้ค้างไว้เพื่อแก้ไขแพทเทิร์น)`, 'info', 2200);
    return;
  }

  if (!engine.isPlaying) {
    engine.currentSection = sec;
    engine.currentBarInSection = 0;
    if (sec.startsWith('var')) {
      engine.returnVariation = sec;
    }
    updateSectionLabels();
    highlightSectionPads();

    // Arranger SYNC START: tapping Intro or Main Variation immediately starts on beat 1!
    if (syncStartArmed && (sec.startsWith('intro') || sec.startsWith('var'))) {
      syncStartArmed = false;
      updateArrangerButtonsUI();
      if (midiPlayer.isPlaying) midiPlayer.pause();
      engine.start();
      syncTransportUI();
      highlightSectionPads();
    }
    return;
  }

  // Cancellable queued ENDING or queued section on re-tap
  if (sec.startsWith('ending') && engine.queuedSection === sec) {
    engine.queuedSection = null;
    highlightSectionPads();
    showToast('Cancelled Ending queue', 'info', 1400);
    return;
  }

  const isTargetTransitionSection = sec.startsWith('var') || sec.startsWith('ending');

  if (
    autoFill &&
    isTargetTransitionSection &&
    engine.currentSection !== sec &&
    !engine.currentSection.startsWith('fill')
  ) {
    const autoFillSec = pickAutoFillSection(engine.currentSection, sec);
    if (sec.startsWith('var')) {
      engine.returnVariation = sec;
    }
    if (autoFillSec) {
      // Immediate fill cut-in from the current beat (user requirement: a fill can
      // be triggered from any beat). Beat-aware truncation keeps it in time.
      engine.currentSection = autoFillSec;
      engine.currentBarInSection = 0;
      engine.queuedSection = sec;
    } else {
      engine.queuedSection = sec;
    }
  } else if (sec.startsWith('fill') || sec.startsWith('intro')) {
    // Immediate fill cut-in from the current beat position (beat-aware truncation).
    engine.currentSection = sec;
    engine.currentBarInSection = 0;
    engine.queuedSection = engine.returnVariation;
  } else {
    if (sec.startsWith('var')) {
      engine.returnVariation = sec;
    }
    engine.queuedSection = sec;
  }
  highlightSectionPads();
}

function updateArrangerButtonsUI() {
  const btnBreak = document.getElementById('btnBreak');
  const btnSync = document.getElementById('btnSyncStart');
  const btnFade = document.getElementById('btnFadeOut');
  const btnTempoLock = document.getElementById('btnTempoLock');

  if (btnBreak) btnBreak.classList.toggle('active-state', Boolean(engine.isBreakActive));
  if (btnSync) btnSync.classList.toggle('active-state', Boolean(syncStartArmed));
  if (btnFade) btnFade.classList.toggle('active-state', Boolean(engine.isFadingOut));
  if (btnTempoLock) {
    btnTempoLock.classList.toggle('locked', Boolean(engine.tempoLock));
    btnTempoLock.textContent = engine.tempoLock ? 'LOCKED' : 'LOCK';
  }
}

document.getElementById('btnBreak').onclick = () => {
  if (!engine.isPlaying) {
    showToast('Press START before using BREAK', 'info', 1600);
    return;
  }
  const active = engine.triggerBreak();
  updateArrangerButtonsUI();
  if (active) showToast('BREAK (drums muted 1 bar)', 'info', 1200);
};

document.getElementById('btnSyncStart').onclick = () => {
  if (engine.isPlaying) {
    showToast('Already playing (SYNC START is used when stopped)', 'info', 1800);
    return;
  }
  syncStartArmed = !syncStartArmed;
  updateArrangerButtonsUI();
  if (syncStartArmed) {
    showToast('SYNC START armed — tap INTRO or MAIN A-D to start', 'success', 2200);
  }
};

document.getElementById('btnFadeOut').onclick = () => {
  if (!engine.isPlaying) return;
  const started = engine.triggerFadeOut(3.2);
  updateArrangerButtonsUI();
  showToast(started ? 'Fading out...' : 'Fade out cancelled', 'info', 1800);
};

document.getElementById('btnTempoLock').onclick = () => {
  engine.tempoLock = !engine.tempoLock;
  updateArrangerButtonsUI();
  showToast(
    engine.tempoLock ? `Tempo locked at ${engine.bpm} BPM (for medley)` : 'Tempo unlocked',
    'info',
    1800
  );
};

function updateCutButtonsUI() {
  document.querySelectorAll('.cut-btn').forEach((b) => {
    const bVal = parseInt(b.dataset.cut, 10);
    b.classList.toggle('queued', engine.queuedCutBeats === bVal);
    b.classList.remove('active');
  });
}

function highlightSectionPads() {
  document.querySelectorAll('.pad-btn').forEach((b) => {
    const s = b.dataset.section;
    b.classList.toggle('active', s === engine.currentSection);
    b.classList.toggle('queued', s === engine.queuedSection);
  });
  updateCutButtonsUI();
}

// Queues a non-destructive 1-bar meter cut on the next bar boundary (never deletes rhythm notes).
function triggerCutBar(beats) {
  if (engine.queuedCutBeats === beats) {
    engine.queuedCutBeats = null;
    updateCutButtonsUI();
    showToast('Cut cancelled', 'info', 1400);
    return;
  }
  engine.queuedCutBeats = beats;
  updateCutButtonsUI();
  showToast(`Cut ${formatMeterLabel(beats)} queued (1 bar)`, 'info', 1600);
}

document.querySelectorAll('.cut-btn').forEach((btn) => {
  btn.onclick = () => {
    const beats = parseInt(btn.dataset.cut, 10);
    triggerCutBar(beats);
  };
});

// ===== PERSISTENT GLOBAL START / STOP TRANSPORT (FOOLPROOF EMERGENCY STOP) =====
const btnStartStop = document.getElementById('btnStartStop');
const engineStatusDot = document.getElementById('engineStatusDot');
const btnMidiPlayPause = document.getElementById('btnMidiPlayPause');

function syncTransportUI() {
  const anyPlaying = engine.isPlaying || midiPlayer.isPlaying;
  btnStartStop.textContent = anyPlaying ? 'STOP' : 'START';
  btnStartStop.classList.toggle('playing', anyPlaying);
  if (engineStatusDot) {
    engineStatusDot.classList.toggle('playing', anyPlaying);
    engineStatusDot.textContent = engine.isPlaying ? 'LIVE' : midiPlayer.isPlaying ? 'MIDI' : 'READY';
  }
  if (btnMidiPlayPause) {
    btnMidiPlayPause.textContent = midiPlayer.isPlaying ? '⏸ PAUSE' : '▶ PLAY';
    btnMidiPlayPause.classList.toggle('playing', midiPlayer.isPlaying);
  }
  updateArrangerButtonsUI();
}

function clearGridPlayhead() {
  document.querySelectorAll('.step-cell.playhead').forEach((td) => td.classList.remove('playhead'));
}

btnStartStop.onclick = () => {
  // Emergency STOP ALWAYS stops any running audio engine regardless of active tab!
  if (engine.isPlaying || midiPlayer.isPlaying) {
    if (engine.isPlaying) engine.stop();
    if (midiPlayer.isPlaying) midiPlayer.pause();
    syncStartArmed = false;
    clearGridPlayhead();
    syncTransportUI();
    highlightSectionPads();
    updateSectionLabels();
    return;
  }

  // If currently in Left Bay MIDI / SEQ tab on Live Stage with a loaded MIDI file, start MIDI Ch.10 playback
  if (pageLive.classList.contains('active') && activeRailTab === 'midi' && midiPlayer.song) {
    syncStartArmed = false;
    midiPlayer.play();
    syncTransportUI();
    return;
  }

  // If currently in Setup > Pattern Editor (Grid), loop-audition the selected Intro / Fill / Ending / Variation!
  if (pageStudio.classList.contains('active') && document.getElementById('sub_grid')?.classList.contains('active')) {
    engine.currentSection = appState.editingSection;
    engine.currentBarInSection = 0;
    engine.loopEditingSection = true;
  } else {
    engine.loopEditingSection = false;
  }

  // Otherwise start the Live Rhythm Arranger
  syncStartArmed = false;
  engine.start();
  syncTransportUI();
  highlightSectionPads();
};

if (btnMidiPlayPause) {
  btnMidiPlayPause.onclick = () => {
    if (!midiPlayer.song) {
      showToast('Please load a .mid file before playing', 'error');
      return;
    }
    if (midiPlayer.isPlaying) {
      midiPlayer.pause();
    } else {
      if (engine.isPlaying) engine.stop();
      midiPlayer.play();
    }
    syncTransportUI();
  };
}

const btnMidiStop = document.getElementById('btnMidiStop');
if (btnMidiStop) {
  btnMidiStop.onclick = () => {
    midiPlayer.stop();
    syncTransportUI();
  };
}

document.getElementById('selCountIn').onchange = (e) => {
  engine.countInBars = parseInt(e.target.value, 10);
};

function changeBpm(delta) {
  if (midiPlayer.isPlaying && midiPlayer.song) {
    midiPlayer.setLiveBpm(midiPlayer.getCurrentBpm() + delta);
    syncMidiTempoUI();
    return;
  }
  const nextBpm = Math.max(40, Math.min(240, engine.bpm + delta));
  engine.bpm = nextBpm;
  if (!engine.tempoLock) {
    const r = getActiveRhythm();
    r.bpm = nextBpm;
    saveState();
  }
  document.getElementById('bpmValue').textContent = nextBpm;
}
document.getElementById('btnBpmDown').onclick = () => changeBpm(-1);
document.getElementById('btnBpmUp').onclick = () => changeBpm(1);

// 4-Tap Moving Average Tap Tempo
const tapTimes = [];
const btnTapTempo = document.getElementById('btnTapTempo');
btnTapTempo.onclick = () => {
  const now = performance.now();
  if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > 2000) {
    tapTimes.length = 0;
  }
  tapTimes.push(now);
  if (tapTimes.length > 4) tapTimes.shift();

  btnTapTempo.classList.add('active-toggle');
  setTimeout(() => btnTapTempo.classList.remove('active-toggle'), 110);

  if (tapTimes.length >= 2) {
    let sum = 0;
    for (let i = 1; i < tapTimes.length; i++) {
      sum += tapTimes[i] - tapTimes[i - 1];
    }
    const avgMs = sum / (tapTimes.length - 1);
    const newBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
    if (midiPlayer.isPlaying && midiPlayer.song) {
      midiPlayer.setLiveBpm(newBpm);
      syncMidiTempoUI();
      return;
    }
    engine.bpm = newBpm;
    if (!engine.tempoLock) {
      const r = getActiveRhythm();
      r.bpm = newBpm;
      saveState();
    }
    document.getElementById('bpmValue').textContent = newBpm;
  }
};

let lastRenderedBeatCount = 4;
engine.onStepCallback = (stepInBar, beatsInBar, sectionStep, meta = {}) => {
  document.getElementById('liveMeterBadge').textContent = formatMeterLabel(beatsInBar);
  const barBadge = document.getElementById('liveBarBadge');
  if (barBadge) {
    if (meta.remainingCountInBars > 0) {
      barBadge.textContent = `COUNT-IN ${meta.remainingCountInBars}`;
      barBadge.classList.add('is-countin');
      barBadge.classList.remove('is-break');
    } else if (meta.isBreakActive) {
      barBadge.textContent = 'BREAK';
      barBadge.classList.add('is-break');
      barBadge.classList.remove('is-countin');
    } else {
      barBadge.textContent = `BAR ${(meta.barIndex || 0) + 1}/${meta.secBars || 1}`;
      barBadge.classList.remove('is-countin', 'is-break');
    }
  }

  updateGigHud();

  const beatInterval = getBeatStepInterval(beatsInBar);
  if (stepInBar % beatInterval === 0) {
    const beat = Math.floor(stepInBar / beatInterval);
    const ledsBox = document.getElementById('beatLeds');
    if (lastRenderedBeatCount !== beatsInBar || ledsBox.children.length !== beatsInBar) {
      ledsBox.innerHTML = '';
      for (let i = 0; i < beatsInBar; i++) {
        const span = document.createElement('span');
        span.className = `led ${i === 0 ? 'downbeat' : ''}`;
        span.textContent = i + 1;
        ledsBox.appendChild(span);
      }
      lastRenderedBeatCount = beatsInBar;
    }
    Array.from(ledsBox.children).forEach((el, idx) => {
      el.classList.toggle('active', idx === beat);
    });
  }

  if (pageStudio.classList.contains('active') && document.getElementById('sub_grid')?.classList.contains('active')) {
    clearGridPlayhead();
    if (engine.currentSection === appState.editingSection) {
      document.querySelectorAll(`.step-cell[data-step="${sectionStep}"]`).forEach((td) => {
        td.classList.add('playhead');
      });
    }
  }
};

engine.onSectionChangeCallback = (_sec, stopped) => {
  if (stopped) {
    syncTransportUI();
  } else {
    updateArrangerButtonsUI();
  }
  updateSectionLabels();
  highlightSectionPads();
};

// ===== LEFT BAY MIDI DRUM SEQUENCER (CH.10 ONLY) =====
function formatTimeMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function syncMidiTempoUI() {
  const bpmEl = document.getElementById('midiLiveBpmBadge');
  const origEl = document.getElementById('midiOrigBpmTag');
  const speedEl = document.getElementById('rngMidiSpeed');
  const valSpeedEl = document.getElementById('valMidiSpeed');
  const origBtn = document.getElementById('btnMidiTempoOrig');
  const song = midiPlayer.song;
  if (!song) {
    if (bpmEl) bpmEl.textContent = '--';
    if (origEl) origEl.textContent = 'ORIG --';
    if (valSpeedEl) valSpeedEl.textContent = '100%';
    if (speedEl) speedEl.value = '100';
    if (origBtn) origBtn.classList.add('btn-teal');
    return;
  }
  const liveBpm = midiPlayer.getCurrentBpm();
  const pct = Math.round(midiPlayer.tempoRatio * 100);
  const isOrig = Math.abs(midiPlayer.tempoRatio - 1.0) < 0.005;
  if (bpmEl) bpmEl.textContent = String(liveBpm);
  if (origEl) origEl.textContent = `ORIG ${song.initialBpm}`;
  if (valSpeedEl) valSpeedEl.textContent = `${pct}%`;
  if (speedEl) speedEl.value = String(Math.max(50, Math.min(150, pct)));
  if (origBtn) origBtn.classList.toggle('btn-teal', isOrig);
}

function updateMidiHeaderUI(song) {
  const titleEl = document.getElementById('midiPlayerTitle');
  const summaryEl = document.getElementById('midiChannelSummary');
  if (!song) {
    if (titleEl) titleEl.textContent = 'No .mid file loaded';
    if (summaryEl) summaryEl.textContent = 'Load any multi-channel .mid file — plays Channel 10 Drums only';
    syncMidiTempoUI();
    return;
  }
  if (titleEl) {
    titleEl.textContent = `${song.fileName}`;
  }
  const chCount = song.detectedChannels?.length || 0;
  const hasDrums = (song.drumNoteCount || 0) > 0;
  const rep = midiPlayer.processReport;
  if (summaryEl) {
    if (hasDrums) {
      const cleanedTotal = rep
        ? (rep.strippedJunkCount + rep.removedDuplicates + rep.strippedLowVelCount + rep.strippedUnmappedDrumCount)
        : 0;
      const gridTxt = midiPlayer.quantizeMode === 'off'
        ? 'RAW'
        : (rep?.effectiveGrid === '12' ? '1/8T' : `1/${rep?.effectiveGrid || '16'}`);
      const chNum = (song.activeDrumChannel ?? 9) + 1;
      const chBadge = song.drumChannelAutoFallback ? `Ch.${chNum}→Drums` : 'Ch.10';
      const mapBadge = (song.drumMapProfile || 'gm').toUpperCase();
      const extras = [];
      if (rep?.leadInBarsTrimmed > 0) extras.push(`Trim -${rep.leadInBarsTrimmed}b`);
      if (rep?.gapHiHatCount > 0) extras.push(`Gap HH +${rep.gapHiHatCount}`);
      if (rep?.timingShiftTicks) extras.push(`Align ${rep.timingShiftTicks > 0 ? '-' : '+'}${Math.abs(rep.timingShiftTicks)}t`);
      if (rep?.normalizedGainPct && Math.abs(rep.normalizedGainPct - 100) >= 6) extras.push(`Gain ${rep.normalizedGainPct}%`);
      if (rep?.phaseOffsetBeats > 0) extras.push(`Phase +${rep.phaseOffsetBeats}b`);
      if (cleanedTotal > 0) extras.push(`Clean ${cleanedTotal}`);
      const extraStr = extras.length ? ` · ${extras.join(' · ')}` : '';
      summaryEl.textContent = `${chBadge} [${mapBadge}] · ${midiPlayer.playbackEvents.length} hits · ${song.tsNum}/${song.tsDenom} · ${gridTxt}${extraStr}`;
    } else {
      summaryEl.textContent = `SMF ${song.midiFormat ?? 1} · ${chCount} ch detected — No drum notes found`;
    }
  }
  syncMidiTempoUI();
}

const LANE_TO_LED_GROUP = {
  kick: 'kick',
  snare: 'snare',
  rim: 'snare',
  hhc: 'hat',
  hho: 'hat',
  hhp: 'hat',
  tom1: 'tom',
  tom2: 'tom',
  tom3: 'tom',
  crash: 'cymbal',
  crash1: 'cymbal',
  crash2: 'cymbal',
  ride: 'cymbal',
  cowbell: 'perc',
  tambourine: 'perc',
  congas: 'perc',
  bongos: 'perc',
  shaker: 'perc'
};
const drumLedTimers = {};

function pulseMidiDrumLed(laneId) {
  const group = LANE_TO_LED_GROUP[laneId];
  if (!group) return;
  const el = document.querySelector(`#midiDrumLeds .drum-led[data-drum-group="${group}"]`);
  if (!el) return;
  el.classList.add('hit');
  clearTimeout(drumLedTimers[group]);
  drumLedTimers[group] = setTimeout(() => el.classList.remove('hit'), 110);
}

function renderMidiPlaylist() {
  const listEl = document.getElementById('midiSongList');
  const countEl = document.getElementById('midiPlaylistCount');
  if (!listEl || !countEl) return;
  countEl.textContent = `${midiPlaylist.length} ${midiPlaylist.length === 1 ? 'file' : 'files'}`;
  listEl.innerHTML = '';

  if (!midiPlaylist.length) {
    const empty = document.createElement('div');
    empty.className = 'midi-empty-state';
    empty.innerHTML = '<strong>Drop .mid files here or tap + Load .MID</strong><span>Multi-channel files supported — plays Channel 10 Drums through active Kit &amp; Mixer</span>';
    listEl.appendChild(empty);
    return;
  }

  midiPlaylist.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'midi-song-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `song-chip ${item.id === activeMidiSongId ? 'current' : ''}`;
    const chLabel = (item.song.drumNoteCount || 0) > 0
      ? `Ch.10 (${item.song.mappedDrumNoteCount})`
      : 'No Ch.10';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'song-chip-title';
    titleSpan.textContent = `${idx + 1}. ${item.name}`;
    const metaSpan = document.createElement('span');
    metaSpan.className = 'song-chip-meta';
    metaSpan.textContent = `${chLabel} · ${item.song.initialBpm} BPM · ${formatTimeMMSS(item.song.durationSec)}`;
    btn.append(titleSpan, metaSpan);
    btn.onclick = () => {
      activeMidiSongId = item.id;
      const song = midiPlayer.loadSong(item.buffer, item.name);
      updateMidiHeaderUI(song);
      renderMidiPlaylist();
      driveMidi?.render();
      if (engine.isPlaying) engine.stop();
      midiPlayer.play();
    };

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-midi-del';
    delBtn.title = `Remove ${item.name}`;
    delBtn.textContent = '✕';
    delBtn.onclick = (ev) => {
      ev.stopPropagation();
      const wasActive = item.id === activeMidiSongId;
      const removeIdx = midiPlaylist.findIndex((x) => x.id === item.id);
      if (removeIdx >= 0) midiPlaylist.splice(removeIdx, 1);
      storage.deleteMidiSong(item.id).catch(() => {});
      if (wasActive) {
        midiPlayer.stop();
        if (midiPlaylist.length) {
          const next = midiPlaylist[Math.min(removeIdx, midiPlaylist.length - 1)];
          activeMidiSongId = next.id;
          const song = midiPlayer.loadSong(next.buffer, next.name);
          updateMidiHeaderUI(song);
        } else {
          activeMidiSongId = null;
          midiPlayer.unloadSong();
          updateMidiHeaderUI(null);
          document.getElementById('midiPlayerBarBadge').textContent = 'BAR 0 / 0';
          document.getElementById('midiPlayerTimeBadge').textContent = '00:00 / 00:00';
          document.getElementById('rngMidiSeek').value = '0';
        }
      }
      renderMidiPlaylist();
      syncTransportUI();
    };

    row.appendChild(btn);
    row.appendChild(delBtn);
    listEl.appendChild(row);
  });
}

async function loadMidiFilesList(files) {
  if (!files.length) return;
  let loadedCount = 0;
  let lastSong = null;

  for (const f of files) {
    if (!/\.(mid|midi)$/i.test(f.name)) continue;
    try {
      const ab = await f.arrayBuffer();
      const song = midiPlayer.loadSong(ab, f.name);
      const id = 'ms_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      midiPlaylist.push({ id, name: f.name, buffer: ab, song });
      activeMidiSongId = id;
      storage.saveMidiSong(id, ab, f.name).catch(() => {});
      lastSong = song;
      loadedCount++;
    } catch (err) {
      showToast(`Could not read ${f.name}: ${err.message}`, 'error');
    }
  }

  if (lastSong) updateMidiHeaderUI(lastSong);
  renderMidiPlaylist();
  driveMidi?.render();
  if (loadedCount > 0) {
    if (lastSong && lastSong.drumNoteCount === 0) {
      showToast(`Loaded ${loadedCount} file(s), but no Channel 10 drum notes were found`, 'error');
    } else {
      showToast(`Loaded ${loadedCount} MIDI file(s) — Channel 10 Drums ready`, 'success');
    }
  }
}

document.getElementById('fileMidiSongInput').onchange = async (e) => {
  const files = Array.from(e.target.files || []);
  await loadMidiFilesList(files);
  e.target.value = '';
};

const midiDropZone = document.getElementById('midiDropZone');
if (midiDropZone) {
  midiDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    midiDropZone.classList.add('drag-over');
  });
  midiDropZone.addEventListener('dragleave', () => {
    midiDropZone.classList.remove('drag-over');
  });
  midiDropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    midiDropZone.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer?.files || []);
    await loadMidiFilesList(files);
  });
}

const rngMidiSeek = document.getElementById('rngMidiSeek');
let isSeekingMidi = false;
const releaseMidiSeek = () => { isSeekingMidi = false; };
rngMidiSeek.addEventListener('pointerdown', () => { isSeekingMidi = true; });
rngMidiSeek.addEventListener('pointercancel', releaseMidiSeek);
window.addEventListener('pointerup', releaseMidiSeek);
window.addEventListener('blur', releaseMidiSeek);
rngMidiSeek.oninput = (e) => {
  if (!midiPlayer.song) return;
  const dur = midiPlayer.getEffectiveDurationSec();
  const ratio = parseInt(e.target.value, 10) / 1000;
  const previewSec = ratio * dur;
  document.getElementById('midiPlayerTimeBadge').textContent =
    `${formatTimeMMSS(previewSec)} / ${formatTimeMMSS(dur)}`;
};
rngMidiSeek.onchange = (e) => {
  isSeekingMidi = false;
  if (!midiPlayer.song) return;
  const ratio = parseInt(e.target.value, 10) / 1000;
  midiPlayer.seek(ratio * midiPlayer.getEffectiveDurationSec());
};

document.getElementById('btnMidiRewind').onclick = () => {
  midiPlayer.seek(0);
};

document.getElementById('btnMidiLoop').onclick = (e) => {
  midiPlayer.loop = !midiPlayer.loop;
  e.currentTarget.textContent = midiPlayer.loop ? 'LOOP: ON' : 'LOOP: OFF';
  e.currentTarget.classList.toggle('btn-teal', midiPlayer.loop);
};

document.getElementById('btnMidiMuteDrums').onclick = (e) => {
  midiPlayer.setMuteDrums(!midiPlayer.muteDrums);
  e.currentTarget.textContent = midiPlayer.muteDrums ? 'CH.10: MUTED' : 'CH.10: ON';
  e.currentTarget.classList.toggle('btn-stop', midiPlayer.muteDrums);
};

document.getElementById('rngMidiSpeed').oninput = (e) => {
  const pct = parseInt(e.target.value, 10);
  midiPlayer.setTempoRatio(pct / 100);
  syncMidiTempoUI();
};

const btnMidiBpmDown = document.getElementById('btnMidiBpmDown');
if (btnMidiBpmDown) {
  btnMidiBpmDown.onclick = () => {
    if (!midiPlayer.song) return;
    midiPlayer.setLiveBpm(midiPlayer.getCurrentBpm() - 1);
    syncMidiTempoUI();
  };
}

const btnMidiBpmUp = document.getElementById('btnMidiBpmUp');
if (btnMidiBpmUp) {
  btnMidiBpmUp.onclick = () => {
    if (!midiPlayer.song) return;
    midiPlayer.setLiveBpm(midiPlayer.getCurrentBpm() + 1);
    syncMidiTempoUI();
  };
}

const btnMidiTempoOrig = document.getElementById('btnMidiTempoOrig');
if (btnMidiTempoOrig) {
  btnMidiTempoOrig.onclick = () => {
    midiPlayer.resetToOriginalTempo();
    syncMidiTempoUI();
  };
}

const btnMidiAutoClean = document.getElementById('btnMidiAutoClean');
if (btnMidiAutoClean) {
  btnMidiAutoClean.onclick = () => {
    midiPlayer.setProcessingOptions({ autoClean: !midiPlayer.autoClean });
    btnMidiAutoClean.textContent = midiPlayer.autoClean ? 'CLEAN: ON' : 'CLEAN: OFF';
    btnMidiAutoClean.classList.toggle('btn-smart-on', midiPlayer.autoClean);
    updateMidiHeaderUI(midiPlayer.song);
  };
}

const btnMidiCountIn = document.getElementById('btnMidiCountIn');
if (btnMidiCountIn) {
  btnMidiCountIn.onclick = () => {
    midiPlayer.setProcessingOptions({ autoCountIn: !midiPlayer.autoCountIn });
    btnMidiCountIn.textContent = midiPlayer.autoCountIn ? 'COUNT-IN: ON' : 'COUNT-IN: OFF';
    btnMidiCountIn.classList.toggle('btn-smart-on', midiPlayer.autoCountIn);
  };
}

const btnMidiGapHiHat = document.getElementById('btnMidiGapHiHat');
if (btnMidiGapHiHat) {
  btnMidiGapHiHat.onclick = () => {
    midiPlayer.setProcessingOptions({ autoGapHiHat: !midiPlayer.autoGapHiHat });
    btnMidiGapHiHat.textContent = midiPlayer.autoGapHiHat ? 'GAP HH: ON' : 'GAP HH: OFF';
    btnMidiGapHiHat.classList.toggle('btn-smart-on', midiPlayer.autoGapHiHat);
    updateMidiHeaderUI(midiPlayer.song);
  };
}

const btnMidiAutoTrim = document.getElementById('btnMidiAutoTrim');
if (btnMidiAutoTrim) {
  btnMidiAutoTrim.onclick = () => {
    midiPlayer.setProcessingOptions({ autoTrimLeadIn: !midiPlayer.autoTrimLeadIn });
    btnMidiAutoTrim.textContent = midiPlayer.autoTrimLeadIn ? 'TRIM: ON' : 'TRIM: OFF';
    btnMidiAutoTrim.classList.toggle('btn-smart-on', midiPlayer.autoTrimLeadIn);
    updateMidiHeaderUI(midiPlayer.song);
  };
}

const selMidiQuantize = document.getElementById('selMidiQuantize');
if (selMidiQuantize) {
  selMidiQuantize.onchange = (e) => {
    midiPlayer.setProcessingOptions({ quantizeMode: e.target.value });
    updateMidiHeaderUI(midiPlayer.song);
  };
}

const btnMidiSmartVel = document.getElementById('btnMidiSmartVel');
function syncMidiSmartVelButton() {
  if (!btnMidiSmartVel) return;
  if (liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID) {
    btnMidiSmartVel.textContent = 'FORMULA: ON';
    btnMidiSmartVel.classList.add('btn-midi-formula-lock');
    btnMidiSmartVel.classList.add('btn-smart-on');
    btnMidiSmartVel.title = `Fixed Velocity Formula active: ${liveVelocityPreset.name} (click to open editor)`;
  } else {
    btnMidiSmartVel.textContent = midiPlayer.smartVelocity ? 'NORM VEL: ON' : 'NORM VEL: OFF';
    btnMidiSmartVel.classList.remove('btn-midi-formula-lock');
    btnMidiSmartVel.classList.toggle('btn-smart-on', midiPlayer.smartVelocity);
    btnMidiSmartVel.title = 'Auto-normalize loudness, balance drum kit & humanize velocity';
  }
}

if (btnMidiSmartVel) {
  btnMidiSmartVel.onclick = () => {
    if (liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID) {
      openVelocityModal();
      return;
    }
    midiPlayer.setProcessingOptions({ smartVelocity: !midiPlayer.smartVelocity });
    syncMidiSmartVelButton();
    updateMidiHeaderUI(midiPlayer.song);
  };
}

// ===== FIXED GRID VELOCITY FORMULA PRESETS (GLOBAL FOR STYLES + MIDI) =====
let customVelocityPresets = loadCustomVelocityPresets();
let activeVelocityPresetId = loadActiveVelocityPresetId();
let liveVelocityPreset = findVelocityPresetById(activeVelocityPresetId, customVelocityPresets);
let velAutoBalanceEnabled = loadAutoBalanceEnabled();
let velModalDirty = false;
let lastAuditionVelByLane = {};

function formatAutoBalanceBadge(laneId) {
  const active = Boolean(velAutoBalanceEnabled && liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID);
  if (!active) return { text: '', cls: 'is-off', title: '' };
  const trim = engine.velocityBalanceTrims?.[laneId];
  const db = trim ? trim.db : 0;
  if (Math.abs(db) < 0.05) {
    return {
      text: 'BAL 0.0',
      cls: 'is-anchor',
      title: 'Anchored to Ballad / Soft Acoustic (0.0 dB)'
    };
  }
  const sign = db > 0 ? '+' : '';
  return {
    text: `BAL ${sign}${db.toFixed(1)}`,
    cls: db < 0 ? 'is-cut' : 'is-boost',
    title: `Auto-Balance trim ${sign}${db.toFixed(1)} dB (relative to Ballad / Soft Acoustic)`
  };
}

function updateMixerAutoBalanceUI() {
  const btn = document.getElementById('btnAutoBalanceMix');
  if (btn) {
    btn.textContent = velAutoBalanceEnabled ? 'AUTO-BAL: ON' : 'AUTO-BAL: OFF';
    btn.classList.toggle('btn-eq-on', velAutoBalanceEnabled);
  }
  document.querySelectorAll('.auto-bal-badge[data-bal-lane]').forEach((el) => {
    const info = formatAutoBalanceBadge(el.dataset.balLane);
    el.textContent = info.text;
    el.className = `auto-bal-badge ${info.cls}`;
    el.title = info.title;
  });
}

function populateVelocityPresetSelects() {
  const allPresets = getAllVelocityPresets(customVelocityPresets);
  const selects = [
    document.getElementById('selVelocityPreset'),
    document.getElementById('selVelModalPreset')
  ];
  selects.forEach((sel) => {
    if (!sel) return;
    sel.innerHTML = '';
    const optOff = document.createElement('option');
    optOff.value = VELOCITY_PRESET_OFF_ID;
    optOff.textContent = 'Vel: Off (ค่าเดิม)';
    sel.appendChild(optOff);

    const grpBuilt = document.createElement('optgroup');
    grpBuilt.label = 'Built-in Formulas';
    allPresets.filter((p) => p.builtin).forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      grpBuilt.appendChild(opt);
    });
    sel.appendChild(grpBuilt);

    const customs = allPresets.filter((p) => !p.builtin);
    if (customs.length > 0) {
      const grpCustom = document.createElement('optgroup');
      grpCustom.label = 'Custom Formulas';
      customs.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `★ ${p.name}`;
        grpCustom.appendChild(opt);
      });
      sel.appendChild(grpCustom);
    }

    sel.value = activeVelocityPresetId;
  });
}

function updateVelocityModalHeaderState() {
  const badge = document.getElementById('velModalStatusBadge');
  const desc = document.getElementById('velModalDesc');
  const btnDelete = document.getElementById('btnVelDelete');
  const btnSave = document.getElementById('btnVelSave');
  const btnSaveAs = document.getElementById('btnVelSaveAs');
  const btnReset = document.getElementById('btnVelReset');
  const isActive = Boolean(liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID);

  if (badge) {
    badge.textContent = isActive
      ? (velModalDirty ? 'ACTIVE · UNSAVED' : 'ACTIVE · STRICT 100%')
      : 'OFF (ORIGINAL VELOCITY)';
    badge.classList.toggle('is-active', isActive);
  }
  if (desc) {
    desc.textContent = isActive
      ? `${liveVelocityPreset.description || 'สูตรเวโลซิตี้กำหนดเอง'} — บังคับใช้ทั้งจังหวะ (Styles) และไฟล์ MIDI 100%`
      : 'เลือกพรีเซ็ทด้านบนเพื่อบังคับใช้สูตรเวโลซิตี้ตายตัวกับทั้งระบบจังหวะ (Styles) และระบบเล่นไฟล์ MIDI';
  }
  if (btnDelete) btnDelete.disabled = !isActive || Boolean(liveVelocityPreset?.builtin);
  if (btnSave) btnSave.disabled = !isActive;
  if (btnSaveAs) btnSaveAs.disabled = !isActive;
  if (btnReset) btnReset.disabled = !isActive;
}

function renderVelocityMatrixTable() {
  const wrap = document.getElementById('velMatrixWrap');
  if (!wrap) return;
  updateVelocityModalHeaderState();

  if (!liveVelocityPreset || liveVelocityPreset.id === VELOCITY_PRESET_OFF_ID) {
    wrap.innerHTML = `
      <div class="vel-matrix-off-note">
        <p style="margin:0 0 10px;font-weight:700;">ปิดสูตรเวโลซิตี้อยู่ (Off)</p>
        <p class="dim-txt" style="margin:0 0 12px;">ระบบกำลังเล่นตามค่าเวโลซิตี้เดิมของจังหวะและไฟล์ MIDI · เลือกพรีเซ็ทด้านบนเพื่อเปิดใช้งานตารางสูตร 16 ช่อง</p>
        <button type="button" id="btnVelQuickEnablePop" class="btn-sm btn-teal">เปิดใช้สูตร Pop / Live Balanced</button>
      </div>
    `;
    const quickBtn = document.getElementById('btnVelQuickEnablePop');
    if (quickBtn) {
      quickBtn.onclick = () => applyActiveVelocityPreset('pop_live', { notify: true });
    }
    return;
  }

  const table = document.createElement('table');
  table.className = 'vel-matrix-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const thLane = document.createElement('th');
  thLane.className = 'vel-col-lane';
  thLane.textContent = 'DRUM PIECE';
  headRow.appendChild(thLane);

  VELOCITY_STEP_LABELS.forEach((lbl, idx) => {
    const th = document.createElement('th');
    if (idx % 4 === 0) th.className = 'vel-col-beat';
    th.textContent = lbl;
    headRow.appendChild(th);
  });

  const thRowAct = document.createElement('th');
  thRowAct.textContent = 'ROW';
  thRowAct.title = 'Fill entire row with one velocity';
  headRow.appendChild(thRowAct);
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  GM_DRUM_LANES.forEach((lane) => {
    const tr = document.createElement('tr');
    const rowVals = liveVelocityPreset.grid[lane.id];

    const tdLane = document.createElement('td');
    const laneBox = document.createElement('div');
    laneBox.className = 'vel-lane-cell';

    const btnAud = document.createElement('button');
    btnAud.type = 'button';
    btnAud.className = 'vel-audition-btn';
    btnAud.textContent = '▶';
    btnAud.title = `Audition ${lane.name}`;
    btnAud.onclick = () => {
      engine.initAudio();
      const v = clampVelocity(lastAuditionVelByLane[lane.id] ?? rowVals[0], 95);
      engine.triggerDrum(lane.id, v / 127, engine.ctx.currentTime);
    };

    const nameSpan = document.createElement('span');
    nameSpan.className = 'vel-lane-name';
    nameSpan.textContent = lane.name;

    laneBox.appendChild(btnAud);
    laneBox.appendChild(nameSpan);
    tdLane.appendChild(laneBox);
    tr.appendChild(tdLane);

    for (let s = 0; s < 16; s++) {
      const td = document.createElement('td');
      if (s % 4 === 0) td.className = 'vel-cell-beat';
      const val = clampVelocity(rowVals[s], 90);

      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '1';
      inp.max = '127';
      inp.step = '1';
      inp.value = String(val);
      inp.className = `vel-input ${getVelocityTierClass(val)}`;
      inp.setAttribute('aria-label', `${lane.name} step ${s + 1}`);

      inp.onfocus = () => {
        inp.select();
        lastAuditionVelByLane[lane.id] = clampVelocity(inp.value, val);
      };

      const commitCell = () => {
        const clamped = clampVelocity(inp.value, val);
        inp.value = String(clamped);
        rowVals[s] = clamped;
        lastAuditionVelByLane[lane.id] = clamped;
        inp.className = `vel-input ${getVelocityTierClass(clamped)}`;
        velModalDirty = true;
        updateVelocityModalHeaderState();
        // Recompute auto-balance trims live and rebuild MIDI buffer velocities if loaded
        engine.setVelocityPreset(liveVelocityPreset);
        updateMixerAutoBalanceUI();
        if (midiPlayer.song) midiPlayer.rebuildPlaybackEvents();
      };

      inp.oninput = () => {
        const rawNum = Number(inp.value);
        if (Number.isFinite(rawNum) && rawNum >= 1 && rawNum <= 127) {
          const rounded = Math.round(rawNum);
          rowVals[s] = rounded;
          lastAuditionVelByLane[lane.id] = rounded;
          inp.className = `vel-input ${getVelocityTierClass(rounded)}`;
          velModalDirty = true;
          updateVelocityModalHeaderState();
        }
      };
      inp.onchange = commitCell;

      td.appendChild(inp);
      tr.appendChild(td);
    }

    const tdFill = document.createElement('td');
    const btnFill = document.createElement('button');
    btnFill.type = 'button';
    btnFill.className = 'vel-row-fill-btn';
    btnFill.textContent = '=';
    btnFill.title = `ตั้งค่าเวโลซิตี้คงที่ทั้ง 16 ช่องสำหรับ ${lane.name}`;
    btnFill.onclick = async () => {
      const ans = await showPromptModal({
        title: `ตั้งค่าทั้งแถว: ${lane.name} (1–127)`,
        defaultValue: String(rowVals[0]),
        placeholder: '1 - 127'
      });
      if (ans === null) return;
      const v = clampVelocity(ans, rowVals[0]);
      for (let i = 0; i < 16; i++) rowVals[i] = v;
      velModalDirty = true;
      engine.setVelocityPreset(liveVelocityPreset);
      updateMixerAutoBalanceUI();
      if (midiPlayer.song) midiPlayer.rebuildPlaybackEvents();
      renderVelocityMatrixTable();
    };
    tdFill.appendChild(btnFill);
    tr.appendChild(tdFill);

    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  wrap.innerHTML = '';
  wrap.appendChild(table);
}

function applyActiveVelocityPreset(presetId, { notify = false } = {}) {
  const targetId = presetId || VELOCITY_PRESET_OFF_ID;
  const found = findVelocityPresetById(targetId, customVelocityPresets);
  activeVelocityPresetId = found ? found.id : VELOCITY_PRESET_OFF_ID;
  liveVelocityPreset = found ? cloneVelocityPreset(found) : null;
  velModalDirty = false;
  saveActiveVelocityPresetId(activeVelocityPresetId);

  engine.setVelocityPreset(liveVelocityPreset);
  midiPlayer.setVelocityPreset(liveVelocityPreset);
  updateMixerAutoBalanceUI();

  populateVelocityPresetSelects();

  const btnVel = document.getElementById('btnOpenVelocityModal');
  if (btnVel) {
    btnVel.classList.toggle('is-active', Boolean(liveVelocityPreset));
  }
  syncMidiSmartVelButton();
  if (midiPlayer.song) updateMidiHeaderUI(midiPlayer.song);

  const backdrop = document.getElementById('velocityPresetBackdrop');
  if (backdrop && backdrop.classList.contains('open')) {
    renderVelocityMatrixTable();
  }

  if (notify) {
    if (liveVelocityPreset) {
      showToast(`ใช้สูตรเวโลซิตี้ "${liveVelocityPreset.name}" (Styles + MIDI 100%)`, 'success', 2600);
    } else {
      showToast('ปิดสูตรเวโลซิตี้ — กลับไปใช้ค่าเดิมของจังหวะ/MIDI', 'info', 2200);
    }
  }
}

function openVelocityModal() {
  const backdrop = document.getElementById('velocityPresetBackdrop');
  if (!backdrop) return;
  populateVelocityPresetSelects();
  renderVelocityMatrixTable();
  backdrop.classList.add('open');
}

function closeVelocityModal() {
  const backdrop = document.getElementById('velocityPresetBackdrop');
  if (backdrop) backdrop.classList.remove('open');
}

function initVelocityFormulaUI() {
  const selTop = document.getElementById('selVelocityPreset');
  const selModal = document.getElementById('selVelModalPreset');
  const btnOpen = document.getElementById('btnOpenVelocityModal');
  const btnClose = document.getElementById('btnCloseVelModal');
  const btnDone = document.getElementById('btnVelModalDone');
  const btnSave = document.getElementById('btnVelSave');
  const btnSaveAs = document.getElementById('btnVelSaveAs');
  const btnReset = document.getElementById('btnVelReset');
  const btnDelete = document.getElementById('btnVelDelete');
  const backdrop = document.getElementById('velocityPresetBackdrop');

  if (selTop) {
    selTop.onchange = (e) => applyActiveVelocityPreset(e.target.value, { notify: true });
  }
  if (selModal) {
    selModal.onchange = (e) => applyActiveVelocityPreset(e.target.value, { notify: false });
  }
  if (btnOpen) btnOpen.onclick = () => openVelocityModal();
  if (btnClose) btnClose.onclick = () => closeVelocityModal();
  if (btnDone) btnDone.onclick = () => closeVelocityModal();
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeVelocityModal();
    });
  }

  const saveAsCustom = async () => {
    if (!liveVelocityPreset) return;
    const defaultName = liveVelocityPreset.builtin
      ? `${liveVelocityPreset.name} (Custom)`
      : `${liveVelocityPreset.name} Copy`;
    const name = await showPromptModal({
      title: 'บันทึกสูตรเวโลซิตี้ใหม่ (Save As)',
      defaultValue: defaultName,
      placeholder: 'ชื่อสูตรเวโลซิตี้...'
    });
    if (!name || !name.trim()) return;
    const newId = `vel_custom_${Date.now()}`;
    const saved = {
      id: newId,
      name: name.trim(),
      builtin: false,
      description: 'สูตรเวโลซิตี้กำหนดเอง',
      grid: cloneVelocityPreset(liveVelocityPreset).grid
    };
    customVelocityPresets.push(saved);
    saveCustomVelocityPresets(customVelocityPresets);
    applyActiveVelocityPreset(newId, { notify: false });
    showToast(`บันทึกสูตร "${saved.name}" เรียบร้อยแล้ว`, 'success');
  };

  if (btnSave) {
    btnSave.onclick = async () => {
      if (!liveVelocityPreset) return;
      if (liveVelocityPreset.builtin) {
        await saveAsCustom();
        return;
      }
      const idx = customVelocityPresets.findIndex((p) => p.id === liveVelocityPreset.id);
      if (idx >= 0) {
        customVelocityPresets[idx] = cloneVelocityPreset(liveVelocityPreset);
        saveCustomVelocityPresets(customVelocityPresets);
        velModalDirty = false;
        updateVelocityModalHeaderState();
        showToast(`อัปเดตสูตร "${liveVelocityPreset.name}" แล้ว`, 'success');
      }
    };
  }

  if (btnSaveAs) btnSaveAs.onclick = () => saveAsCustom();

  if (btnReset) {
    btnReset.onclick = () => {
      if (!liveVelocityPreset) return;
      applyActiveVelocityPreset(activeVelocityPresetId, { notify: false });
      showToast('คืนค่าตารางกลับเป็นค่าที่บันทึกไว้แล้ว', 'info');
    };
  }

  if (btnDelete) {
    btnDelete.onclick = async () => {
      if (!liveVelocityPreset || liveVelocityPreset.builtin) return;
      const ok = await showConfirmModal({
        title: 'ลบสูตรเวโลซิตี้',
        message: `ต้องการลบสูตร "${liveVelocityPreset.name}" ใช่หรือไม่?`
      });
      if (!ok) return;
      customVelocityPresets = customVelocityPresets.filter((p) => p.id !== liveVelocityPreset.id);
      saveCustomVelocityPresets(customVelocityPresets);
      applyActiveVelocityPreset(VELOCITY_PRESET_OFF_ID, { notify: false });
      showToast('ลบสูตรเวโลซิตี้เรียบร้อยแล้ว', 'info');
    };
  }

  const btnAutoBal = document.getElementById('btnAutoBalanceMix');
  if (btnAutoBal) {
    btnAutoBal.onclick = () => {
      velAutoBalanceEnabled = !velAutoBalanceEnabled;
      saveAutoBalanceEnabled(velAutoBalanceEnabled);
      engine.setVelocityAutoBalance(velAutoBalanceEnabled);
      updateMixerAutoBalanceUI();
      showToast(
        velAutoBalanceEnabled
          ? 'เปิด Auto-Balance มิกเซอร์อัตโนมัติ (อ้างอิง Ballad / Soft Acoustic)'
          : 'ปิด Auto-Balance มิกเซอร์ (ใช้ระดับเสียงดิบตามพรีเซ็ท)',
        'info',
        2400
      );
    };
  }

  // Apply persisted active preset & auto-balance immediately on startup to both engines
  engine.setVelocityAutoBalance(velAutoBalanceEnabled);
  applyActiveVelocityPreset(activeVelocityPresetId, { notify: false });
}

initVelocityFormulaUI();

midiPlayer.onDrumHitCallback = (laneId) => {
  pulseMidiDrumLed(laneId);
};

midiPlayer.onBeatCallback = ({ beatIndex, beatsPerBar, bar, totalBars, isCountIn, countInBeat, countInTotal, tsNum, tsDenom }) => {
  const meterEl = document.getElementById('liveMeterBadge');
  if (meterEl) meterEl.textContent = `${tsNum}/${tsDenom}`;
  const barBadge = document.getElementById('liveBarBadge');
  if (barBadge) {
    if (isCountIn) {
      barBadge.textContent = `COUNT-IN ${countInBeat}/${countInTotal}`;
      barBadge.classList.add('is-countin');
      barBadge.classList.remove('is-break');
    } else {
      barBadge.textContent = `BAR ${bar}/${totalBars}`;
      barBadge.classList.remove('is-countin', 'is-break');
    }
  }
  const ledsBox = document.getElementById('beatLeds');
  if (ledsBox) {
    if (lastRenderedBeatCount !== beatsPerBar || ledsBox.children.length !== beatsPerBar) {
      ledsBox.innerHTML = '';
      for (let i = 0; i < beatsPerBar; i++) {
        const span = document.createElement('span');
        span.className = `led ${i === 0 ? 'downbeat' : ''}`;
        span.textContent = i + 1;
        ledsBox.appendChild(span);
      }
      lastRenderedBeatCount = beatsPerBar;
    }
    Array.from(ledsBox.children).forEach((el, idx) => {
      el.classList.toggle('active', idx === beatIndex);
    });
  }
};

midiPlayer.onProgressCallback = ({ posSec, durationSec, bar, totalBars, bpm, isCountIn, countInBeat, countInTotal }) => {
  document.getElementById('midiPlayerBarBadge').textContent = isCountIn
    ? `COUNT-IN ${countInBeat}/${countInTotal}`
    : `BAR ${bar} / ${totalBars}`;
  document.getElementById('midiPlayerTimeBadge').textContent = `${formatTimeMMSS(posSec)} / ${formatTimeMMSS(durationSec)}`;
  const bpmEl = document.getElementById('midiLiveBpmBadge');
  if (bpmEl && midiPlayer.song) bpmEl.textContent = String(bpm);
  if (!isSeekingMidi && durationSec > 0) {
    rngMidiSeek.value = String(Math.round((posSec / durationSec) * 1000));
  }
};

midiPlayer.onStateChangeCallback = () => {
  syncTransportUI();
};

// Render initial empty state for MIDI playlist
renderMidiPlaylist();

// ===== STUDIO 15-STEP UNDO STACK =====
const btnStudioUndo = document.getElementById('btnStudioUndo');

function updateUndoButtonUI() {
  if (!btnStudioUndo) return;
  btnStudioUndo.disabled = studioUndoStack.length === 0;
  btnStudioUndo.textContent = studioUndoStack.length > 0 ? `↶ Undo (${studioUndoStack.length})` : '↶ Undo';
}

function pushStudioUndo(label = 'Edit') {
  const r = getActiveRhythm();
  const secKey = appState.editingSection;
  const secObj = r.sections[secKey];
  if (!secObj) return;
  studioUndoStack.push({
    rhythmId: r.id,
    secKey,
    label,
    snapshot: JSON.parse(JSON.stringify(secObj))
  });
  if (studioUndoStack.length > MAX_STUDIO_UNDO) studioUndoStack.shift();
  updateUndoButtonUI();
}

function performStudioUndo() {
  if (!studioUndoStack.length) return;
  const entry = studioUndoStack.pop();
  const r = appState.rhythms.find((item) => item.id === entry.rhythmId);
  if (r && r.sections[entry.secKey]) {
    r.sections[entry.secKey] = entry.snapshot;
    appState.activeRhythmId = r.id;
    appState.editingSection = entry.secKey;
    if (pageStudio.classList.contains('active') && document.getElementById('sub_grid')?.classList.contains('active')) {
      engine.currentSection = entry.secKey;
      engine.currentBarInSection = 0;
    }
    updateSectionLabels();
    renderStudioEditor();
    saveStateNow();
    showToast(`Undo: ${entry.label}`, 'info', 1500);
  }
  updateUndoButtonUI();
}

if (btnStudioUndo) {
  btnStudioUndo.onclick = performStudioUndo;
}

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && pageStudio.classList.contains('active')) {
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    e.preventDefault();
    performStudioUndo();
  }
});

// ===== PAGE 3: SETUP & PATTERN EDITOR =====
document.querySelectorAll('.subtab').forEach((tab) => {
  tab.onclick = () => {
    selectSetupSubtab(tab.dataset.sub);
  };
});

function renderStudioEditor() {
  const r = getActiveRhythm();
  if (!SECTION_KEYS.includes(appState.editingSection)) {
    appState.editingSection = 'var1';
  }
  const selSec = document.getElementById('editSectionSelect');
  selSec.innerHTML = '';
  SECTION_KEYS.forEach((k) => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = `${r.sections[k].label} (${k})`;
    if (k === appState.editingSection) opt.selected = true;
    selSec.appendChild(opt);
  });

  const secObj = r.sections[appState.editingSection];
  secObj.bars = secObj.bars || 1;
  document.getElementById('editSectionMeter').value = String(secObj.beats || 4);
  document.getElementById('editSectionBars').value = String(secObj.bars);
  document.getElementById('rngSwing').value = r.swing;
  document.getElementById('valSwing').textContent = `${r.swing}%`;
  document.getElementById('rngPocket').value = r.pocketMs;
  document.getElementById('valPocket').textContent = `${r.pocketMs}ms`;
  document.getElementById('rngHumanize').value = r.humanizeMs ?? 0;
  document.getElementById('valHumanize').textContent = `${r.humanizeMs ?? 0}ms`;

  const selStyle = document.getElementById('selDrummerStyle');
  if (selStyle && selStyle.querySelector(`option[value="${r.styleId}"]`)) {
    selStyle.value = r.styleId;
  }

  renderDrumGrid();
  renderMixerTopControls();
  renderMixer();
}

document.getElementById('editSectionSelect').onchange = (e) => {
  appState.editingSection = e.target.value;
  engine.currentSection = appState.editingSection;
  engine.currentBarInSection = 0;
  engine.queuedSection = null;
  engine.loopEditingSection = true;
  renderStudioEditor();
  highlightSectionPads();
};

document.getElementById('editSectionMeter').onchange = (e) => {
  pushStudioUndo('Change meter');
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  secObj.beats = parseInt(e.target.value, 10);
  const maxStep = getStepsPerBar(secObj.beats) * (secObj.bars || 1);
  secObj.notes = secObj.notes.filter((n) => n.step < maxStep);
  if (engine.currentSection === appState.editingSection) {
    engine.activeBeatsInBar = secObj.beats;
    engine.currentStep = engine.currentStep % getStepsPerBar(secObj.beats);
  }
  updateSectionLabels();
  renderDrumGrid();
  saveStateNow();
};

document.getElementById('editSectionBars').onchange = (e) => {
  pushStudioUndo('Change bars');
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  secObj.bars = parseInt(e.target.value, 10);
  const maxStep = getStepsPerBar(secObj.beats || 4) * secObj.bars;
  secObj.notes = secObj.notes.filter((n) => n.step < maxStep);
  if (engine.currentSection === appState.editingSection && engine.currentBarInSection >= secObj.bars) {
    engine.currentBarInSection = 0;
  }
  updateSectionLabels();
  renderDrumGrid();
  saveStateNow();
};

document.getElementById('btnCopySection').onclick = async () => {
  const r = getActiveRhythm();
  const targetKey = appState.editingSection;
  const options = SECTION_KEYS.filter((k) => k !== targetKey).map((k) => ({
    value: k,
    label: `${r.sections[k].label} (${formatMeterLabel(r.sections[k].beats)} · ${r.sections[k].bars || 1}B · ${r.sections[k].notes.length} notes)`
  }));
  const srcKey = await showSelectModal({
    title: `Copy notes into section "${r.sections[targetKey].label}"`,
    label: 'Choose source section:',
    options
  });
  if (!srcKey) return;
  pushStudioUndo('Copy section');
  const srcSec = r.sections[srcKey];
  const dstSec = r.sections[targetKey];
  dstSec.beats = srcSec.beats;
  dstSec.bars = srcSec.bars || 1;
  dstSec.notes = JSON.parse(JSON.stringify(srcSec.notes));
  updateSectionLabels();
  renderStudioEditor();
  saveStateNow();
  showToast(`Copied from "${srcSec.label}"`, 'success');
};

document.getElementById('btnClearPattern').onclick = async () => {
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const ok = await showConfirmModal({
    title: 'Clear all notes in this section?',
    message: `All notes in "${secObj.label}" will be cleared (you can Undo)`
  });
  if (!ok) return;
  pushStudioUndo('Clear notes');
  secObj.notes = [];
  updateSectionLabels();
  renderDrumGrid();
  saveStateNow();
};

function renderDrumGrid() {
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const beats = secObj.beats || 4;
  const bars = secObj.bars || 1;
  const stepsPerBar = getStepsPerBar(beats);
  const beatInterval = getBeatStepInterval(beats);
  const totalSteps = stepsPerBar * bars;

  const table = document.getElementById('drumGridTable');
  table.innerHTML = '';

  const thead = document.createElement('tr');
  thead.innerHTML = `<th class="lane-name">Drum (GM MIDI)</th>`;
  for (let s = 0; s < totalSteps; s++) {
    const barIdx = Math.floor(s / stepsPerBar) + 1;
    const stepInBar = s % stepsPerBar;
    let label = '';
    if (stepInBar === 0) {
      label = bars > 1 ? `M${barIdx}` : 'B1';
    } else if (stepInBar % beatInterval === 0) {
      label = `B${Math.floor(stepInBar / beatInterval) + 1}`;
    } else {
      label = String((stepInBar % beatInterval) + 1);
    }
    thead.innerHTML += `<th>${label}</th>`;
  }
  table.appendChild(thead);

  GM_DRUM_LANES.forEach((lane) => {
    const tr = document.createElement('tr');
    const nameTd = document.createElement('th');
    nameTd.className = 'lane-name';
    nameTd.textContent = lane.name;
    nameTd.onclick = () => engine.previewSample(lane.id, 0.9);
    tr.appendChild(nameTd);

    for (let s = 0; s < totalSteps; s++) {
      const stepInBar = s % stepsPerBar;
      const td = document.createElement('td');
      const existing = secObj.notes.find((n) => n.step === s && n.laneId === lane.id);
      const isBarStart = s > 0 && stepInBar === 0;
      const isBeatStart = stepInBar % beatInterval === 0;
      td.className = `step-cell ${isBarStart ? 'bar-start' : isBeatStart ? 'beat-start' : ''} ${existing ? 'on' : ''} ${existing?.isGhost ? 'ghost' : ''}`;
      td.dataset.step = s;
      if (existing) td.style.opacity = Math.max(0.4, existing.vel / 127);

      td.onclick = () => {
        pushStudioUndo('Edit notes');
        const idx = secObj.notes.findIndex((n) => n.step === s && n.laneId === lane.id);
        if (idx >= 0) {
          secObj.notes.splice(idx, 1);
        } else {
          secObj.notes.push({ step: s, laneId: lane.id, vel: 110, offsetMs: 0 });
          engine.previewSample(lane.id, 0.85);
        }
        updateSectionLabels();
        renderDrumGrid();
        saveState();
      };
      tr.appendChild(td);
    }
    table.appendChild(tr);
  });
}

document.getElementById('rngDrummerDensity').oninput = (e) => {
  document.getElementById('valDrummerDensity').textContent = `${e.target.value}%`;
};

function runDrummerStyleAction(replaceBase) {
  pushStudioUndo(replaceBase ? 'Rebuild groove' : 'Add ghost notes');
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const styleId = document.getElementById('selDrummerStyle').value;
  const density = parseInt(document.getElementById('rngDrummerDensity').value, 10) / 100;

  secObj.notes = buildDrummerPattern(
    secObj.notes,
    styleId,
    secObj.beats || 4,
    density,
    replaceBase,
    secObj.bars || 1
  );

  updateSectionLabels();
  renderDrumGrid();
  saveStateNow();
}

document.getElementById('btnAddGhostAndNotes').onclick = () => runDrummerStyleAction(false);
document.getElementById('btnBuildStyleGroove').onclick = () => runDrummerStyleAction(true);

document.getElementById('btnGenerateStyleFill').onclick = () => {
  pushStudioUndo('Generate section pattern');
  const r = getActiveRhythm();
  const secKey = appState.editingSection;
  const secObj = r.sections[secKey];
  const styleId = document.getElementById('selDrummerStyle').value;
  const beats = secObj.beats || 4;

  const introMatch = secKey.match(/^intro([1-4])$/);
  const endingMatch = secKey.match(/^ending([1-4])$/);
  const fillMatch = secKey.match(/^fill([1-4])$/);

  if (introMatch) {
    const level = parseInt(introMatch[1], 10);
    secObj.bars = secObj.bars || 1;
    secObj.notes = generateStyleIntro(styleId, beats, level, secObj.bars);
  } else if (endingMatch) {
    const level = parseInt(endingMatch[1], 10);
    secObj.bars = secObj.bars || 1;
    secObj.notes = generateStyleEnding(styleId, beats, level, secObj.bars);
  } else {
    const intensity = fillMatch ? parseInt(fillMatch[1], 10) : 2;
    // A fill is always exactly 1 bar so the crash lands on beat 1 of the next bar.
    secObj.bars = fillMatch ? 1 : secObj.bars || 1;
    secObj.notes = generateStyleFill(styleId, beats, intensity, secKey, secObj.bars);
  }
  if (engine.currentSection === secKey && engine.currentBarInSection >= secObj.bars) {
    engine.currentBarInSection = 0;
  }
  updateSectionLabels();
  renderStudioEditor();
  saveStateNow();
};

document.getElementById('rngSwing').oninput = (e) => {
  const r = getActiveRhythm();
  r.swing = parseInt(e.target.value, 10);
  document.getElementById('valSwing').textContent = `${r.swing}%`;
  saveState();
};

document.getElementById('rngPocket').oninput = (e) => {
  const r = getActiveRhythm();
  r.pocketMs = parseInt(e.target.value, 10);
  document.getElementById('valPocket').textContent = `${r.pocketMs}ms`;
  saveState();
};

document.getElementById('rngHumanize').oninput = (e) => {
  const r = getActiveRhythm();
  const val = parseFloat(e.target.value);
  r.humanizeMs = val;
  engine.humanizeMs = val;
  document.getElementById('valHumanize').textContent = `${val}ms`;
  saveState();
};

document.getElementById('btnApplyGroove').onclick = () => {
  pushStudioUndo('Apply velocity formula');
  const r = getActiveRhythm();
  const formula = document.getElementById('selVelFormula').value;
  const secObj = r.sections[appState.editingSection];
  secObj.notes = applyEzGrooveFormula(secObj.notes, formula, r.pocketMs, secObj.beats || 4);
  renderDrumGrid();
  saveStateNow();
  if (liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID) {
    showToast(`Applied micro-timing (หมายเหตุ: Global Velocity "${liveVelocityPreset.name}" ยังคุมความดังอยู่)`, 'info', 3400);
  } else {
    showToast('Applied velocity & micro-timing formula', 'success');
  }
};

// EZdrummer 3-inspired Edit Play Style: Power Hand & Per-Lane Amount (+/-)
document.getElementById('btnApplyPowerHand').onclick = () => {
  pushStudioUndo('Move power hand');
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const targetLane = document.getElementById('selPowerHand').value;
  secObj.notes = applyPowerHand(secObj.notes, targetLane);
  renderDrumGrid();
  saveStateNow();
  showToast(`Moved power hand to ${targetLane.toUpperCase()}`, 'success');
};

document.querySelectorAll('.btn-lane-amount').forEach((btn) => {
  btn.onclick = () => {
    const laneGroup = btn.dataset.amountLane;
    const delta = parseInt(btn.dataset.amountDelta, 10);
    pushStudioUndo(`Adjust amount ${laneGroup} ${delta > 0 ? '+' : '-'}`);
    const r = getActiveRhythm();
    const secObj = r.sections[appState.editingSection];
    const styleId = document.getElementById('selDrummerStyle').value;
    secObj.notes = adjustLaneAmount(
      secObj.notes,
      laneGroup,
      delta,
      styleId,
      secObj.beats || 4,
      secObj.bars || 1
    );
    renderDrumGrid();
    saveStateNow();
  };
});

let loadedMidiBuffer = null;
document.getElementById('fileMidiInput').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  loadedMidiBuffer = await file.arrayBuffer();
  try {
    const info = inspectMidiFile(loadedMidiBuffer);
    document.getElementById('midiFileInfo').textContent =
      `Loaded: ${file.name} (${formatMeterLabel(info.detectedBeats)} · ${info.detectedBpm} BPM · ${info.totalBars} bars · ${info.noteCount} notes)`;
    const endInput = document.getElementById('midiEndBar');
    if (endInput) {
      endInput.value = String(Math.min(Math.max(1, info.totalBars), 2));
    }
  } catch (err) {
    document.getElementById('midiFileInfo').textContent = `Loaded: ${file.name} (${err.message})`;
  }
};

document.getElementById('btnImportMidiSlice').onclick = () => {
  if (!loadedMidiBuffer) {
    showToast('Please select a .mid file first', 'error');
    return;
  }
  try {
    const startBar = parseInt(document.getElementById('midiStartBar').value, 10);
    const endBar = parseInt(document.getElementById('midiEndBar').value, 10);
    const quantize = parseInt(document.getElementById('midiQuantize').value, 10);
    const drumChannelOnly = document.getElementById('chkMidiDrumChOnly').checked;
    const preserveFeel = document.getElementById('chkMidiPreserveFeel').checked;

    const sliced = parseAndSliceMidi(loadedMidiBuffer, startBar, endBar, quantize, {
      drumChannelOnly,
      preserveFeel
    });
    pushStudioUndo('Import MIDI');
    const r = getActiveRhythm();
    const secObj = r.sections[appState.editingSection];
    secObj.beats = sliced.detectedBeats;
    secObj.bars = sliced.bars === 3 ? 4 : sliced.bars;
    secObj.notes = sliced.notes;

    updateSectionLabels();
    renderStudioEditor();
    saveStateNow();
    showToast(
      `Imported ${sliced.notes.length} notes (${formatMeterLabel(secObj.beats)} · ${secObj.bars} bars${preserveFeel ? ' · preserved micro-timing' : ''}) into "${secObj.label}"!`,
      'success',
      3500
    );
  } catch (err) {
    showToast(`MIDI import failed: ${err.message}`, 'error');
  }
};

// EZdrummer 3 Batch Import: auto-assign multiple .mid files into intro/var/fill/ending slots
document.getElementById('fileEzBatchMidiInput').onchange = async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;

  const statusEl = document.getElementById('ezBatchMidiStatus');
  const quantize = parseInt(document.getElementById('midiQuantize').value, 10);
  const drumChannelOnly = document.getElementById('chkMidiDrumChOnly').checked;
  const preserveFeel = document.getElementById('chkMidiPreserveFeel').checked;

  const slotQueues = {
    intro: ['intro1', 'intro2', 'intro3', 'intro4'],
    var1: ['var1', 'var2', 'var3', 'var4'],
    var2: ['var2', 'var3', 'var4', 'var1'],
    var3: ['var3', 'var4', 'var2', 'var1'],
    var4: ['var4', 'var3', 'var2', 'var1'],
    fill: ['fill1', 'fill2', 'fill3', 'fill4'],
    ending: ['ending1', 'ending2', 'ending3', 'ending4']
  };
  const usedSlots = new Set();

  pushStudioUndo('Import MIDI set (EZ3 batch)');
  const r = getActiveRhythm();
  let importedCount = 0;
  let firstDetectedBpm = null;

  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const info = inspectMidiFile(buf);
      const group = classifyEzSectionFromPath(file.webkitRelativePath || file.name);
      const candidates = slotQueues[group] || slotQueues.var1;
      const targetKey = candidates.find((k) => !usedSlots.has(k));
      if (!targetKey) continue;

      const sliceBars = Math.min(Math.max(1, info.totalBars), 4);
      const sliced = parseAndSliceMidi(buf, 1, sliceBars, quantize, {
        drumChannelOnly,
        preserveFeel
      });
      if (!sliced.notes.length) continue;

      usedSlots.add(targetKey);
      const secObj = r.sections[targetKey];
      secObj.beats = sliced.detectedBeats;
      secObj.bars = sliced.bars === 3 ? 4 : sliced.bars;
      secObj.notes = sliced.notes;
      if (!firstDetectedBpm && sliced.detectedBpm) {
        firstDetectedBpm = sliced.detectedBpm;
      }
      importedCount++;
    } catch {
      // Skip invalid or non-MIDI files in batch
    }
  }

  if (importedCount > 0) {
    if (firstDetectedBpm) {
      r.bpm = firstDetectedBpm;
      engine.setBpm(firstDetectedBpm);
    }
    updateSectionLabels();
    renderStudioEditor();
    saveStateNow();
    statusEl.textContent = `Imported ${importedCount}/${files.length} files (${usedSlots.size} sections${firstDetectedBpm ? ` · ${firstDetectedBpm} BPM` : ''})`;
    showToast(`Imported ${importedCount} EZ3 sections!`, 'success', 3500);
  } else {
    statusEl.textContent = 'No supported drum notes found in selected files';
    showToast('Could not import these .mid files', 'error');
  }

  e.target.value = '';
};

// ===== MIXER & REALISTIC KITS =====
function syncGlobalMixToAllRhythms(sourceRhythm) {
  appState.globalStageMix = {
    kitId: engine.activeKitId,
    mixer: JSON.parse(JSON.stringify(sourceRhythm.mixer)),
    sampleMeta: JSON.parse(JSON.stringify(engine.sampleMeta)),
    laneKitOverride: JSON.parse(JSON.stringify(sourceRhythm.laneKitOverride || {}))
  };

  appState.rhythms.forEach((item) => {
    item.mixer = JSON.parse(JSON.stringify(sourceRhythm.mixer));
    item.laneKitOverride = JSON.parse(JSON.stringify(sourceRhythm.laneKitOverride || {}));
  });
}

function renderMixerTopControls() {
  const selKit = document.getElementById('selActiveKit');
  selKit.innerHTML = '';
  Object.entries(engine.kitsLibrary).forEach(([kId, kObj]) => {
    const opt = document.createElement('option');
    opt.value = kId;
    opt.textContent = kObj.name;
    if (kId === engine.activeKitId) opt.selected = true;
    selKit.appendChild(opt);
  });

  // Keep the always-visible live kit selector (top bar) in sync with the mixer kit.
  const selLiveKit = document.getElementById('selLiveKit');
  if (selLiveKit) {
    selLiveKit.innerHTML = '';
    Object.entries(engine.kitsLibrary).forEach(([kId, kObj]) => {
      const opt = document.createElement('option');
      opt.value = kId;
      opt.textContent = kObj.name;
      if (kId === engine.activeKitId) opt.selected = true;
      selLiveKit.appendChild(opt);
    });
  }

  const selPreset = document.getElementById('selMixerPreset');
  selPreset.innerHTML = '';
  appState.mixerPresets.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === appState.activeMixerPresetId) opt.selected = true;
    selPreset.appendChild(opt);
  });

  document.getElementById('chkGlobalMixAllSongs').checked = Boolean(appState.globalStageMix);
}

async function selectActiveKit(kitId, { showToastFeedback = false } = {}) {
  appState.activeKitId = kitId;
  engine.activeKitId = kitId;
  await ensureBundledKitLoaded(kitId, { silent: false });
  engine.applyKit(kitId);
  if (document.getElementById('chkGlobalMixAllSongs')?.checked) {
    syncGlobalMixToAllRhythms(getActiveRhythm());
  }
  renderMixerTopControls();
  renderMixer();
  saveStateNow();
  if (showToastFeedback) {
    showToast(`Kit → ${engine.kitsLibrary[kitId]?.name || kitId}`, 'success', 1600);
  }
}

document.getElementById('selActiveKit').onchange = (e) => {
  selectActiveKit(e.target.value, { showToastFeedback: false });
};

// Quick kit selector + master drum volume on the live stage (always visible top bar)
document.getElementById('selLiveKit').onchange = (e) => {
  selectActiveKit(e.target.value, { showToastFeedback: true });
};

function syncMasterVolumeControls(val) {
  const safeVal = Math.max(0, Math.min(1.5, Number(val) || 0));
  const live = document.getElementById('rngLiveMaster');
  const set = document.getElementById('rngMasterDrum');
  const mix = document.getElementById('rngMixerMasterFader');
  const dbLbl = document.getElementById('valMixerMasterDb');
  if (live) live.value = String(safeVal);
  if (set) set.value = String(safeVal);
  if (mix) mix.value = String(safeVal);
  if (dbLbl) dbLbl.textContent = formatGainToDb(safeVal);
}

document.getElementById('rngLiveMaster').oninput = (e) => {
  engine.masterDrumVol = parseFloat(e.target.value);
  engine.applyRouting();
  syncMasterVolumeControls(engine.masterDrumVol);
};

document.getElementById('fileImportKit').onchange = async (e) => {
  if (!e.target.files?.length) return;
  try {
    const { kitId, kitName, assetRecord } = await engine.importRealisticKit(e.target.files);
    appState.activeKitId = kitId;
    await storage.saveKitAsset(kitId, assetRecord);
    renderMixerTopControls();
    renderMixer();
    saveStateNow();
    showToast(`Loaded and saved kit "${kitName}"!`, 'success');
  } catch (err) {
    showToast(`Kit load failed: ${err.message}`, 'error');
  }
};

document.getElementById('selMixerPreset').onchange = (e) => {
  const preset = appState.mixerPresets.find((p) => p.id === e.target.value);
  if (!preset) return;
  appState.activeMixerPresetId = preset.id;
  engine.applyFullMixerState(preset.mixer, preset.sampleMeta);
  if (document.getElementById('chkGlobalMixAllSongs').checked) {
    syncGlobalMixToAllRhythms(getActiveRhythm());
  }
  renderMixer();
  saveStateNow();
};

document.getElementById('btnSaveMixerPreset').onclick = async () => {
  const name = await showPromptModal({
    title: 'Name mixer preset',
    defaultValue: 'New live preset'
  });
  if (!name || !name.trim()) return;
  const r = getActiveRhythm();
  const newPreset = createDefaultMixerPreset('mp_' + Date.now(), name.trim(), r);
  newPreset.kitId = engine.activeKitId;
  newPreset.sampleMeta = JSON.parse(JSON.stringify(engine.sampleMeta));
  appState.mixerPresets.push(newPreset);
  appState.activeMixerPresetId = newPreset.id;
  renderMixerTopControls();
  saveStateNow();
  showToast(`Saved preset "${newPreset.name}"`, 'success');
};

document.getElementById('btnDeleteMixerPreset').onclick = () => {
  if (appState.mixerPresets.length <= 1) {
    showToast('You must keep at least 1 preset', 'error');
    return;
  }
  appState.mixerPresets = appState.mixerPresets.filter((p) => p.id !== appState.activeMixerPresetId);
  appState.activeMixerPresetId = appState.mixerPresets[0].id;
  renderMixerTopControls();
  saveStateNow();
};

document.getElementById('chkGlobalMixAllSongs').onchange = (e) => {
  if (e.target.checked) {
    syncGlobalMixToAllRhythms(getActiveRhythm());
  } else {
    appState.globalStageMix = null;
  }
  saveStateNow();
};

document.getElementById('rngRevDecay').oninput = (e) => {
  const val = parseFloat(e.target.value);
  document.getElementById('valRevDecay').textContent = `${val.toFixed(1)}s`;
  if (!appState.fxReverb) appState.fxReverb = { returnVol: engine.reverbReturnVol, decaySec: val, muted: false };
  appState.fxReverb.decaySec = val;
  engine.setReverbParams({ decaySec: val });
  saveState();
};

document.getElementById('rngRevReturn').oninput = (e) => {
  const val = parseFloat(e.target.value);
  document.getElementById('valRevReturn').textContent = `${Math.round(val * 100)}%`;
  if (!appState.fxReverb) appState.fxReverb = { returnVol: val, decaySec: engine.reverbDecaySec, muted: false };
  appState.fxReverb.returnVol = val;
  engine.setReverbParams({ returnVol: val });
  saveState();
};

document.getElementById('btnRevPresetSnareTom').onclick = () => {
  const r = getActiveRhythm();
  GM_DRUM_LANES.forEach((lane) => {
    const send =
      lane.id === 'kick' ? 0.0 :
      (lane.id === 'snare' || lane.id === 'rim' || lane.id.startsWith('tom')) ? 0.45 :
      (lane.id === 'crash' || lane.id === 'hho') ? 0.35 : 0.15;
    r.mixer[lane.id].reverbSend = send;
    engine.setChannelReverbSend(lane.id, send);
  });
  if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
  renderMixer();
  saveStateNow();
  showToast('Applied snare/tom reverb preset', 'success');
};

function formatPanText(panVal) {
  if (Math.abs(panVal) < 0.05) return 'C';
  return panVal < 0 ? `L${Math.round(Math.abs(panVal) * 100)}` : `R${Math.round(panVal * 100)}`;
}

function formatDbText(dbVal) {
  const rounded = Math.round(dbVal * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

function formatGainToDb(gainLin) {
  if (gainLin <= 0.001) return '-∞ dB';
  const db = 20 * Math.log10(gainLin);
  return `${db > 0.05 ? '+' : ''}${db.toFixed(1)} dB`;
}

function formatFreqText(hz) {
  if (hz >= 1000) return `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz`;
  return `${Math.round(hz)} Hz`;
}

// Logarithmic slider mapping [0..1000] <-> [20Hz..20000Hz]
function sliderToFreq(pos) {
  const norm = Math.max(0, Math.min(1, pos / 1000));
  return Math.round(20 * Math.pow(1000, norm));
}

function freqToSlider(hz) {
  const clamped = Math.max(20, Math.min(20000, hz));
  return Math.round((Math.log(clamped / 20) / Math.log(1000)) * 1000);
}

const EQ_BAND_META = [
  { name: 'LOW',    color: '#38bdf8' },
  { name: 'LO-MID', color: '#2dd4bf' },
  { name: 'HI-MID', color: '#fbbf24' },
  { name: 'HIGH',   color: '#f472b6' }
];

const EQ_FILTER_TYPES = [
  { value: 'peaking',   label: 'Bell (Peak)' },
  { value: 'lowshelf',  label: 'Low Shelf' },
  { value: 'highshelf', label: 'High Shelf' },
  { value: 'highpass',  label: 'HPF (Low Cut)' },
  { value: 'lowpass',   label: 'LPF (High Cut)' },
  { value: 'notch',     label: 'Notch' }
];

const SHORT_LANE_LABELS = {
  kick: 'Kick',
  snare: 'Snare',
  rim: 'Rim',
  hhc: 'HH Cls',
  hho: 'HH Opn',
  tom1: 'Tom 1',
  tom2: 'Tom 2',
  tom3: 'Floor',
  crash: 'Crash',
  ride: 'Ride',
  cowbell: 'Cowbell',
  tambourine: 'Tamb',
  congas: 'Cga Hi',
  conga_hi_m: 'Cga HM',
  conga_lo: 'Cga Lo',
  conga_lo_m: 'Cga LM',
  bongos: 'Bgo Hi',
  bongo_hi_m: 'Bgo HM',
  bongo_lo: 'Bgo Lo',
  bongo_lo_m: 'Bgo LM',
  shaker: 'Shaker',
  ching: 'ฉิ่ง',
  chub: 'ฉับ',
  chab: 'ฉาบไทย',
  gong: 'ฆ้อง'
};

let selectedMixerLane = 'kick';

function isChannelEqModified(ch) {
  ensureChannelEq(ch);
  if (ch.eqBypass) return false;
  return ch.eq.some((b) => {
    if (!b.enabled) return false;
    if (b.type === 'highpass' || b.type === 'lowpass' || b.type === 'notch') return true;
    return Math.abs(b.gain || 0) >= 0.2;
  });
}

let lastEqAuditionTs = 0;

// Ready-to-hear EQ presets so the mixer actually shows an audible result instantly.
function buildEqPreset(name) {
  const eq = createDefaultEq4();
  try {
    if (name === 'Bright') {
      eq[0] = { ...eq[0], gain: 3 };
      eq[1] = { ...eq[1], gain: -1 };
      eq[2] = { ...eq[2], gain: 4 };
      eq[3] = { ...eq[3], gain: 3 };
    } else if (name === 'Punchy') {
      eq[0] = { ...eq[0], gain: 5 };
      eq[1] = { ...eq[1], gain: 2.5, freq: 250 };
      eq[2] = { ...eq[2], gain: 1.5 };
      eq[3] = { ...eq[3], gain: -1 };
    } else if (name === 'Warm') {
      eq[0] = { ...eq[0], gain: 5, freq: 120 };
      eq[1] = { ...eq[1], gain: 2, freq: 400 };
      eq[2] = { ...eq[2], gain: -2 };
      eq[3] = { ...eq[3], gain: -3 };
    }
  } catch {
    /* keep defaults on failure */
  }
  eq.forEach((b) => (b.enabled = true));
  return eq;
}

// Exact RBJ Biquad magnitude response (dB) matching Web Audio BiquadFilterNode
function computeBiquadMagDb(band, freqHz, sampleRate = 48000) {
  if (!band || !band.enabled) return 0;
  const f0 = Math.max(20, Math.min(20000, band.freq || 1000));
  const Q = Math.max(0.2, Math.min(12, band.q || 1.0));
  const dB = Math.max(-18, Math.min(18, band.gain || 0));
  const type = band.type || 'peaking';

  if ((type === 'peaking' || type === 'lowshelf' || type === 'highshelf') && Math.abs(dB) < 0.01) {
    return 0;
  }

  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Q);
  const A = Math.pow(10, dB / 40);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  if (type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cosw0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosw0;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const beta = Math.sqrt(A) / Q;
    b0 = A * ((A + 1) - (A - 1) * cosw0 + beta * sinw0);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosw0);
    b2 = A * ((A + 1) - (A - 1) * cosw0 - beta * sinw0);
    a0 = (A + 1) + (A - 1) * cosw0 + beta * sinw0;
    a1 = -2 * ((A - 1) + (A + 1) * cosw0);
    a2 = (A + 1) + (A - 1) * cosw0 - beta * sinw0;
  } else if (type === 'highshelf') {
    const beta = Math.sqrt(A) / Q;
    b0 = A * ((A + 1) + (A - 1) * cosw0 + beta * sinw0);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosw0);
    b2 = A * ((A + 1) + (A - 1) * cosw0 - beta * sinw0);
    a0 = (A + 1) - (A - 1) * cosw0 + beta * sinw0;
    a1 = 2 * ((A - 1) - (A + 1) * cosw0);
    a2 = (A + 1) - (A - 1) * cosw0 - beta * sinw0;
  } else if (type === 'highpass') {
    b0 = (1 + cosw0) / 2;
    b1 = -(1 + cosw0);
    b2 = (1 + cosw0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  } else if (type === 'lowpass') {
    b0 = (1 - cosw0) / 2;
    b1 = 1 - cosw0;
    b2 = (1 - cosw0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  } else if (type === 'notch') {
    b0 = 1;
    b1 = -2 * cosw0;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  }

  const w = (2 * Math.PI * freqHz) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2w = Math.cos(2 * w);
  const s2w = Math.sin(2 * w);

  const numRe = (b0 + b1 * cw + b2 * c2w) / a0;
  const numIm = (-b1 * sw - b2 * s2w) / a0;
  const denRe = (a0 + a1 * cw + a2 * c2w) / a0;
  const denIm = (-a1 * sw - a2 * s2w) / a0;

  const mag2 = (numRe * numRe + numIm * numIm) / Math.max(1e-12, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-6, mag2));
}

function drawEqCurve(ch) {
  const canvas = document.getElementById('eqCurveCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ensureChannelEq(ch);
  const W = canvas.width;
  const H = canvas.height;
  const padL = 28;
  const padR = 10;
  const padT = 12;
  const padB = 18;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxDb = 15;

  const freqToX = (hz) => padL + (Math.log(Math.max(20, Math.min(20000, hz)) / 20) / Math.log(1000)) * plotW;
  const dbToY = (db) => padT + ((maxDb - Math.max(-maxDb, Math.min(maxDb, db))) / (2 * maxDb)) * plotH;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#090a0b';
  ctx.fillRect(0, 0, W, H);

  // Horizontal dB grid
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  [-12, -6, 0, 6, 12].forEach((db) => {
    const y = dbToY(db);
    ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
    ctx.lineWidth = db === 0 ? 1.2 : 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillStyle = db === 0 ? '#b8bec7' : '#6b7280';
    ctx.fillText(`${db > 0 ? '+' : ''}${db}`, padL - 4, y);
  });

  // Vertical frequency grid
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((hz) => {
    const x = freqToX(hz);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#6b7280';
    ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, x, padT + plotH + 4);
  });

  const bypassed = Boolean(ch.eqBypass);
  const points = [];
  const samples = 140;
  for (let i = 0; i <= samples; i++) {
    const hz = 20 * Math.pow(1000, i / samples);
    let totalDb = 0;
    if (!bypassed) {
      for (let b = 0; b < 4; b++) {
        totalDb += computeBiquadMagDb(ch.eq[b], hz);
      }
    }
    points.push({ x: freqToX(hz), y: dbToY(totalDb) });
  }

  // Fill area under EQ curve relative to 0 dB
  const zeroY = dbToY(0);
  ctx.beginPath();
  ctx.moveTo(points[0].x, zeroY);
  points.forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.lineTo(points[points.length - 1].x, zeroY);
  ctx.closePath();
  ctx.fillStyle = bypassed ? 'rgba(148,163,184,0.08)' : 'rgba(240,161,58,0.16)';
  ctx.fill();

  // Combined EQ curve stroke
  ctx.beginPath();
  points.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.strokeStyle = bypassed ? '#64748b' : '#f0a13a';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Band control dots
  ch.eq.forEach((band, idx) => {
    const x = freqToX(band.freq);
    const showGain = band.type === 'highpass' || band.type === 'lowpass' || band.type === 'notch' ? 0 : band.gain;
    const y = dbToY(bypassed || !band.enabled ? 0 : showGain);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = bypassed || !band.enabled ? '#363a42' : EQ_BAND_META[idx].color;
    ctx.fill();
    ctx.strokeStyle = '#090a0b';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
}

function renderSelectedChannelInspector() {
  const r = getActiveRhythm();
  const lane = GM_DRUM_LANES.find((l) => l.id === selectedMixerLane) || GM_DRUM_LANES[0];
  selectedMixerLane = lane.id;
  const ch = ensureChannelEq(r.mixer[lane.id]);

  const titleEl = document.getElementById('dspSelectedTitle');
  if (titleEl) titleEl.textContent = lane.name;

  const btnToggle = document.getElementById('btnDspEqToggle');
  if (btnToggle) {
    btnToggle.textContent = ch.eqBypass ? 'EQ: BYPASS' : 'EQ: ON';
    btnToggle.classList.toggle('btn-eq-on', !ch.eqBypass);
    btnToggle.classList.toggle('btn-eq-bypass', ch.eqBypass);
    btnToggle.onclick = () => {
      engine.initAudio();
      ch.eqBypass = !ch.eqBypass;
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      renderSelectedChannelInspector();
      updateChannelStripEqLed(lane.id, ch);
      saveStateNow();
    };
  }

  const btnFlat = document.getElementById('btnDspEqFlat');
  if (btnFlat) {
    btnFlat.onclick = () => {
      engine.initAudio();
      ch.eq = createDefaultEq4();
      ch.eqBypass = false;
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      renderSelectedChannelInspector();
      updateChannelStripEqLed(lane.id, ch);
      saveStateNow();
      showToast(`Reset EQ for ${lane.name} to flat`, 'success');
    };
  }

  ['Bright', 'Punchy', 'Warm'].forEach((name) => {
    const btnPre = document.getElementById('btnEqPreset' + name);
    if (btnPre) {
      btnPre.onclick = () => {
        engine.initAudio();
        ch.eq = buildEqPreset(name);
        ch.eqBypass = false;
        engine.updateChannelMixer(lane.id, ch);
        if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
        renderSelectedChannelInspector();
        updateChannelStripEqLed(lane.id, ch);
        saveStateNow();
        showToast(`${name} EQ applied to ${lane.name}`, 'success', 1400);
      };
    }
  });

  const btnAudition = document.getElementById('btnDspAudition');
  if (btnAudition) {
    btnAudition.onclick = () => engine.previewSample(lane.id, 0.92);
  }

  drawEqCurve(ch);

  // Render Selected Channel Sample & Sound Override Panel
  const samplePanel = document.getElementById('mixerChannelSamplePanel');
  if (samplePanel) {
    const meta = engine.sampleMeta[lane.id] || { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
    engine.sampleMeta[lane.id] = meta;
    const kitOptionsHtml = Object.entries(engine.kitsLibrary)
      .map(([kId, kObj]) => `<option value="${escapeHtml(kId)}">${escapeHtml(kObj.name)}</option>`)
      .join('');

    samplePanel.innerHTML = `
      <span class="section-label">VOICE &amp; SAMPLE</span>
      <div class="eq-param">
        <label>Channel sound</label>
        <select class="eq-band-type sel-lane-sound">
          <option value="__default__">Main kit (default)</option>
          ${kitOptionsHtml}
        </select>
      </div>
      <div class="eq-param">
        <label>PITCH <b class="val-pit">${meta.pitchSemitones > 0 ? '+' : ''}${meta.pitchSemitones} st</b></label>
        <input type="range" min="-12" max="12" step="1" value="${meta.pitchSemitones}" data-s="pitchSemitones" data-center="true" />
      </div>
      <div class="eq-param">
        <label>TRIM START <b class="val-ts">${Math.round(meta.trimStart * 100)}%</b></label>
        <input type="range" min="0" max="0.8" step="0.02" value="${meta.trimStart}" data-s="trimStart" />
      </div>
      <div class="eq-param">
        <label>TRIM END <b class="val-te">${Math.round(meta.trimEnd * 100)}%</b></label>
        <input type="range" min="0.2" max="1" step="0.02" value="${meta.trimEnd}" data-s="trimEnd" />
      </div>
      <label class="btn-like" style="text-align:center;font-size:0.72rem;padding:5px 8px;">
        Load WAV for this channel
        <input type="file" accept="audio/*" class="sample-upload" hidden />
      </label>
    `;

    const selLaneSound = samplePanel.querySelector('.sel-lane-sound');
    selLaneSound.value = r.laneKitOverride?.[lane.id] || '__default__';
    selLaneSound.onchange = (e) => {
      const chosenKit = e.target.value;
      if (!r.laneKitOverride) r.laneKitOverride = {};
      r.laneKitOverride[lane.id] = chosenKit === '__default__' ? null : chosenKit;
      engine.setLaneSoundOverride(lane.id, chosenKit);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      saveStateNow();
    };

    samplePanel.querySelectorAll('input[data-s]').forEach((inp) => {
      inp.oninput = (e) => {
        const key = e.target.dataset.s;
        const val = parseFloat(e.target.value);
        meta[key] = val;
        if (key === 'trimStart') samplePanel.querySelector('.val-ts').textContent = `${Math.round(val * 100)}%`;
        if (key === 'trimEnd') samplePanel.querySelector('.val-te').textContent = `${Math.round(val * 100)}%`;
        if (key === 'pitchSemitones') samplePanel.querySelector('.val-pit').textContent = `${val > 0 ? '+' : ''}${val} st`;
        saveState();
      };
    });

    samplePanel.querySelector('.sample-upload').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        await engine.loadUserSample(lane.id, buf);
        await storage.saveUserSampleAsset(lane.id, buf, f.name);
        showToast(`Saved sample "${f.name}" to channel ${lane.name}`, 'success');
      } catch (err) {
        showToast(`Audio load failed: ${err.message}`, 'error');
      }
    };
  }
}

function updateChannelStripEqLed(laneId, ch) {
  const active = isChannelEqModified(ch);
  const led = document.querySelector(`.fader-strip[data-lane="${laneId}"] .eq-led`);
  if (led) led.classList.toggle('is-active', active);
  const eqBtn = document.querySelector(`.fader-strip[data-lane="${laneId}"] .s1-ch-eq-btn`);
  if (eqBtn) eqBtn.classList.toggle('is-active', active);
}

function ensureChannelInserts(ch) {
  if (!ch || typeof ch !== 'object') return ch;
  ch.inserts = normalizeAnalogBusState(ch.inserts || createEmptyInsertChainState(), false);
  if (!ch.outputBus) ch.outputBus = 'main';
  if (typeof ch.reverbMuted !== 'boolean') ch.reverbMuted = false;
  return ch;
}

function getInsertChainState(targetType, targetId) {
  if (targetType === 'main') {
    appState.analogMasterBus = normalizeAnalogBusState(appState.analogMasterBus, true);
    return appState.analogMasterBus;
  }
  if (targetType === 'bus') {
    const bus = (appState.busGroups || []).find((b) => b.id === targetId);
    if (!bus) return null;
    bus.inserts = normalizeAnalogBusState(bus.inserts || createEmptyInsertChainState(), false);
    return bus.inserts;
  }
  if (targetType === 'channel') {
    const r = getActiveRhythm();
    const ch = r?.mixer?.[targetId];
    if (!ch) return null;
    ensureChannelInserts(ch);
    return ch.inserts;
  }
  return null;
}

function getTargetDisplayName(targetType, targetId) {
  if (targetType === 'main') return 'MAIN OUT';
  if (targetType === 'bus') {
    const bus = (appState.busGroups || []).find((b) => b.id === targetId);
    return bus ? bus.name : 'BUS';
  }
  const lane = GM_DRUM_LANES.find((l) => l.id === targetId);
  return lane ? (SHORT_LANE_LABELS[lane.id] || lane.name) : targetId;
}

const DRUM_LANE_ICONS = {
  kick:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M7 19l-2 3m12-3l2 3"/></svg>`,
  snare: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="8" rx="8" ry="3"/><path d="M4 8v7c0 1.7 3.6 3 8 3s8-1.3 8-3V8"/><path d="M8 11v6m4-5v6m4-7v6" opacity="0.6"/></svg>`,
  rim:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="13" rx="8" ry="3.5"/><path d="M4 5l15 7" stroke-width="2.4"/></svg>`,
  hhc:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10h18M4 13h16M12 4v16"/></svg>`,
  hho:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h18M4 14h16M12 4v16"/></svg>`,
  tom1:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="7" rx="6" ry="2.5"/><path d="M6 7v8c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7"/></svg>`,
  tom2:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="7" rx="7" ry="2.8"/><path d="M5 7v9c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V7"/></svg>`,
  tom3:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v10c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M6 18l-1 4m13-4l1 4"/></svg>`,
  crash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l18 4"/><path d="M12 11v10M8 21h8"/></svg>`,
  ride:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="10" rx="9" ry="3"/><circle cx="12" cy="9.5" r="1.5" fill="currentColor"/><path d="M12 13v8"/></svg>`,
  cowbell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 5h8l3 14H5L8 5z"/><path d="M10 5V3h4v2"/></svg>`,
  tambourine: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="4.5" r="1.3" fill="currentColor"/><circle cx="18.5" cy="9" r="1.3" fill="currentColor"/><circle cx="18.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="5.5" cy="9" r="1.3" fill="currentColor"/><circle cx="5.5" cy="15.5" r="1.3" fill="currentColor"/></svg>`,
  congas: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 3v6a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V3"/><path d="M7 11v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8"/></svg>`,
  conga_hi_m: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 3v6a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V3"/><path d="M7 11v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8"/><path d="M4 4l16 16" opacity="0.6"/></svg>`,
  conga_lo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V3"/><path d="M6 12v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7"/></svg>`,
  conga_lo_m: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V3"/><path d="M6 12v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7"/><path d="M4 4l16 16" opacity="0.6"/></svg>`,
  bongos: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v5a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V3"/><path d="M12 3v5a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V3"/></svg>`,
  bongo_hi_m: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v5a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V3"/><path d="M12 3v5a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V3"/><path d="M4 16h16" opacity="0.6"/></svg>`,
  bongo_lo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 4v6a3.5 3.5 0 0 0 3.5 3.5h0A3.5 3.5 0 0 0 12 10V4"/><path d="M12 4v6a3.5 3.5 0 0 0 3.5 3.5h0A3.5 3.5 0 0 0 19 10V4"/></svg>`,
  bongo_lo_m: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 4v6a3.5 3.5 0 0 0 3.5 3.5h0A3.5 3.5 0 0 0 12 10V4"/><path d="M12 4v6a3.5 3.5 0 0 0 3.5 3.5h0A3.5 3.5 0 0 0 19 10V4"/><path d="M4 18h16" opacity="0.6"/></svg>`,
  shaker: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 10l6-4 5 8-6 4z"/><circle cx="8" cy="8" r="7"/></svg>`,
  ching: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 11c2-4 14-4 16 0"/><path d="M4 15c2 4 14 4 16 0"/></svg>`,
  chub: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12c2-3 14-3 16 0"/><path d="M4 12c2 3 14 3 16 0"/></svg>`,
  chab: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="10" rx="9" ry="2.5"/><ellipse cx="12" cy="14" rx="9" ry="2.5"/></svg>`,
  gong: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>`
};

const BUS_GROUP_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 10h10M7 14h6"/></svg>`;

let activeMixerTarget = { type: 'main', id: 'main' }; // 'main' | 'bus' | 'channel'

function selectMixerTarget(type, id) {
  if (type === 'bus' && !(appState.busGroups || []).some((b) => b.id === id)) {
    activeMixerTarget = { type: 'main', id: 'main' };
  } else {
    activeMixerTarget = { type, id };
  }
  analogVuNeedleGr = 0;

  document.querySelectorAll('#mixerChannels .fader-strip').forEach((el) => {
    el.classList.toggle('is-selected', activeMixerTarget.type === 'channel' && el.dataset.lane === activeMixerTarget.id);
  });
  document.querySelectorAll('#mixerBusChannels .s1-bus-strip').forEach((el) => {
    el.classList.toggle('is-selected', activeMixerTarget.type === 'bus' && el.dataset.busId === activeMixerTarget.id);
  });
  const masterEl = document.getElementById('s1MasterStrip');
  if (masterEl) {
    masterEl.classList.toggle('is-selected', activeMixerTarget.type === 'main');
  }

  renderTopDualRack();
}

function renderTopDualRack() {
  const { type, id } = activeMixerTarget;
  const st = getInsertChainState(type, id);
  if (!st) return;

  const targetLabel = getTargetDisplayName(type, id);
  const pillName = document.getElementById('s1ActiveTargetName');
  const eqTag = document.getElementById('topEqTargetTag');
  const compTag = document.getElementById('topCompTargetTag');
  if (pillName) pillName.textContent = targetLabel;
  if (eqTag) eqTag.textContent = targetLabel;
  if (compTag) compTag.textContent = targetLabel;

  // --- LEFT: ANALOG EQ ---
  const eqActive = Boolean(st.enabled && st.eq.inserted && st.eq.enabled);
  const eqPanel = document.getElementById('topEqPanel');
  if (eqPanel) eqPanel.classList.toggle('mod-off', !eqActive);

  const btnEq = document.getElementById('btnTopEqToggle');
  if (btnEq) {
    btnEq.textContent = eqActive ? 'EQ: ON' : 'EQ: OFF';
    btnEq.classList.toggle('btn-eq-on', eqActive);
    btnEq.classList.toggle('btn-eq-bypass', !eqActive);
  }

  const elLowF = document.getElementById('selTopEqLowFreq');
  if (elLowF) elLowF.value = String(st.eq.lowFreq);
  const elHighF = document.getElementById('selTopEqHighFreq');
  if (elHighF) elHighF.value = String(st.eq.highFreq);

  const elLowB = document.getElementById('rngTopEqLowBoost');
  if (elLowB) elLowB.value = String(st.eq.lowBoost);
  const valLowB = document.getElementById('valTopEqLowBoost');
  if (valLowB) valLowB.textContent = formatSignedDb(st.eq.lowBoost, 1);

  const elLowA = document.getElementById('rngTopEqLowAtten');
  if (elLowA) elLowA.value = String(st.eq.lowAtten);
  const valLowA = document.getElementById('valTopEqLowAtten');
  if (valLowA) valLowA.textContent = `-${(Number(st.eq.lowAtten) || 0).toFixed(1)} dB`;

  const elMidF = document.getElementById('rngTopEqMidFreq');
  if (elMidF) elMidF.value = String(st.eq.midFreq);
  const valMidF = document.getElementById('valTopEqMidFreq');
  if (valMidF) valMidF.textContent = formatFreqLabel(st.eq.midFreq);

  const elMidG = document.getElementById('rngTopEqMidGain');
  if (elMidG) elMidG.value = String(st.eq.midGain);
  const valMidG = document.getElementById('valTopEqMidGain');
  if (valMidG) valMidG.textContent = formatSignedDb(st.eq.midGain, 1);

  const elHighG = document.getElementById('rngTopEqHighGain');
  if (elHighG) elHighG.value = String(st.eq.highGain);
  const valHighG = document.getElementById('valTopEqHighGain');
  if (valHighG) valHighG.textContent = formatSignedDb(st.eq.highGain, 1);

  // Inline Analog Color (Console/Tube/Tape)
  const colorActive = Boolean(st.enabled && st.color.inserted && st.color.enabled);
  const btnClr = document.getElementById('btnTopColorToggle');
  if (btnClr) {
    btnClr.textContent = colorActive ? 'COLOR: ON' : 'COLOR: OFF';
    btnClr.classList.toggle('btn-eq-on', colorActive);
    btnClr.classList.toggle('btn-eq-bypass', !colorActive);
  }
  const selClr = document.getElementById('selTopColorMode');
  if (selClr) selClr.value = st.color.mode || 'console';
  const rngClr = document.getElementById('rngTopColorDrive');
  if (rngClr) rngClr.value = String(st.color.drive ?? 25);

  // --- RIGHT: ANALOG COMPRESSOR ---
  const compActive = Boolean(st.enabled && st.comp.inserted && st.comp.enabled);
  const compPanel = document.getElementById('topCompPanel');
  if (compPanel) compPanel.classList.toggle('mod-off', !compActive);

  const btnComp = document.getElementById('btnTopCompToggle');
  if (btnComp) {
    btnComp.textContent = compActive ? 'COMP: ON' : 'COMP: OFF';
    btnComp.classList.toggle('btn-eq-on', compActive);
    btnComp.classList.toggle('btn-eq-bypass', !compActive);
  }

  const elThresh = document.getElementById('rngTopCompThresh');
  if (elThresh) elThresh.value = String(st.comp.threshold);
  const valThresh = document.getElementById('valTopCompThresh');
  if (valThresh) valThresh.textContent = `${Math.round(st.comp.threshold)} dB`;

  const elKnee = document.getElementById('rngTopCompKnee');
  if (elKnee) elKnee.value = String(st.comp.knee);
  const valKnee = document.getElementById('valTopCompKnee');
  if (valKnee) valKnee.textContent = `${Math.round(st.comp.knee)} dB`;

  const elMakeup = document.getElementById('rngTopCompMakeup');
  if (elMakeup) elMakeup.value = String(st.comp.makeupDb);
  const valMakeup = document.getElementById('valTopCompMakeup');
  if (valMakeup) valMakeup.textContent = formatSignedDb(st.comp.makeupDb, 1);

  const elMix = document.getElementById('rngTopCompMix');
  if (elMix) elMix.value = String(st.comp.mix);
  const valMix = document.getElementById('valTopCompMix');
  if (valMix) valMix.textContent = `${Math.round(st.comp.mix)}%`;

  document.querySelectorAll('#grpTopCompRatio .analog-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.val) === Number(st.comp.ratio));
  });
  document.querySelectorAll('#grpTopCompAttack .analog-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.val) === Number(st.comp.attackMs));
  });
  document.querySelectorAll('#grpTopCompRelease .analog-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.val) === Number(st.comp.releaseMs));
  });

  drawAnalogVuMeter(analogVuNeedleGr, 'topCompVuCanvas');
}

function updateStripQuickFxChips(targetType, targetId) {
  const st = getInsertChainState(targetType, targetId);
  if (!st) return;
  const eqOn = Boolean(st.enabled && st.eq.inserted && st.eq.enabled);
  const compOn = Boolean(st.enabled && st.comp.inserted && st.comp.enabled);

  if (targetType === 'main') {
    const bEq = document.getElementById('btnMasterQuickEq');
    const bComp = document.getElementById('btnMasterQuickComp');
    const bPwr = document.getElementById('btnMasterStripPower');
    if (bEq) bEq.classList.toggle('is-on', eqOn);
    if (bComp) bComp.classList.toggle('is-on', compOn);
    if (bPwr) {
      bPwr.classList.toggle('is-on', st.enabled);
      bPwr.textContent = st.enabled ? 'ON' : 'OFF';
    }
    return;
  }

  const sel = targetType === 'bus'
    ? `.s1-bus-strip[data-bus-id="${targetId}"]`
    : `.fader-strip[data-lane="${targetId}"]`;
  const strip = document.querySelector(sel);
  if (!strip) return;
  const cEq = strip.querySelector('.chip-eq');
  const cComp = strip.querySelector('.chip-comp');
  if (cEq) cEq.classList.toggle('is-on', eqOn);
  if (cComp) cComp.classList.toggle('is-on', compOn);
}

function commitInsertChainUpdate(targetType, targetId, persist = true) {
  engine.initAudio();
  if (targetType === 'main') {
    appState.analogMasterBus = normalizeAnalogBusState(appState.analogMasterBus, true);
    engine.setAnalogBusState(appState.analogMasterBus);
  } else if (targetType === 'bus') {
    engine.syncBusGroups(appState.busGroups);
  } else if (targetType === 'channel') {
    const r = getActiveRhythm();
    const ch = r?.mixer?.[targetId];
    if (ch) {
      ensureChannelInserts(ch);
      engine.updateChannelMixer(targetId, ch);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
    }
  }
  updateStripQuickFxChips(targetType, targetId);
  if (activeMixerTarget.type === targetType && activeMixerTarget.id === targetId) {
    renderTopDualRack();
  }
  if (persist) saveState();
}

const INSERT_LABELS = {
  eq: () => 'Pultec EQ',
  comp: () => 'VCA/FET Comp',
  color: (st) => {
    const m = st?.color?.mode || 'console';
    return m === 'tube' ? 'Tube Color' : m === 'tape' ? 'Tape Color' : 'Console Clr';
  }
};

function renderInsertsStack(container, targetType, targetId) {
  if (!container) return;
  const st = getInsertChainState(targetType, targetId);
  if (!st) return;

  container.innerHTML = '';
  const mods = ['eq', 'comp', 'color'].filter((m) => st[m]?.inserted);

  if (mods.length === 0) {
    const empty = document.createElement('div');
    empty.className = 's1-ins-empty';
    empty.textContent = 'No inserts';
    container.appendChild(empty);
    return;
  }

  mods.forEach((mod) => {
    const isOn = Boolean(st.enabled && st[mod].enabled);
    const slot = document.createElement('div');
    slot.className = `s1-insert-slot${isOn ? ' is-on' : ''}`;
    slot.innerHTML = `
      <button type="button" class="s1-slot-pwr" title="Bypass ${INSERT_LABELS[mod](st)}" aria-label="Toggle ${mod}"></button>
      <span class="s1-slot-name">${INSERT_LABELS[mod](st)}</span>
      <button type="button" class="s1-slot-del" title="Remove insert" aria-label="Remove ${mod}">×</button>
    `;

    slot.querySelector('.s1-slot-pwr').onclick = (e) => {
      e.stopPropagation();
      st[mod].enabled = !st[mod].enabled;
      commitInsertChainUpdate(targetType, targetId, true);
    };

    slot.querySelector('.s1-slot-del').onclick = (e) => {
      e.stopPropagation();
      st[mod].inserted = false;
      commitInsertChainUpdate(targetType, targetId, true);
      if (activeVst && activeVst.targetType === targetType && activeVst.targetId === targetId && activeVst.mod === mod) {
        closeVstPluginWindow();
      }
    };

    slot.onclick = () => openVstPluginWindow(targetType, targetId, mod);
    container.appendChild(slot);
  });
}

async function promptAddInsert(targetType, targetId) {
  const st = getInsertChainState(targetType, targetId);
  if (!st) return;
  const available = [
    { value: 'comp', label: 'VCA / FET Compressor (SSL / 1176 + VU Meter)' },
    { value: 'eq', label: 'Pultec / Console Analog EQ' },
    { value: 'color', label: 'Analog Color (Console / Tube / Tape 4x)' }
  ].filter((opt) => !st[opt.value]?.inserted);

  if (available.length === 0) {
    showToast('All 3 Analog plugins are already inserted on this channel', 'info', 1800);
    return;
  }

  const chosen = await showSelectModal({
    title: `Insert Plugin → ${getTargetDisplayName(targetType, targetId)}`,
    options: available
  });
  if (!chosen) return;

  st[chosen].inserted = true;
  st[chosen].enabled = true;
  st.enabled = true;
  commitInsertChainUpdate(targetType, targetId, true);
  openVstPluginWindow(targetType, targetId, chosen);
}

function getDrumChannelGroup(laneId) {
  if (laneId === 'kick' || laneId === 'snare' || laneId === 'rim') return 'core';
  if (laneId === 'hhc' || laneId === 'hho' || laneId === 'crash' || laneId === 'ride') return 'cymbal';
  if (laneId === 'tom1' || laneId === 'tom2' || laneId === 'tom3') return 'tom';
  return 'perc';
}

function renderBusGroups() {
  const container = document.getElementById('mixerBusChannels');
  if (!container) return;
  container.innerHTML = '';

  const buses = Array.isArray(appState.busGroups) ? appState.busGroups : [];
  buses.forEach((bus) => {
    bus.inserts = normalizeAnalogBusState(bus.inserts || createEmptyInsertChainState(), false);
    const revVal = Number(bus.reverbSend) || 0;
    const eqOn = Boolean(bus.inserts.enabled && bus.inserts.eq.inserted && bus.inserts.eq.enabled);
    const compOn = Boolean(bus.inserts.enabled && bus.inserts.comp.inserted && bus.inserts.comp.enabled);
    const isSel = activeMixerTarget.type === 'bus' && activeMixerTarget.id === bus.id;

    const strip = document.createElement('div');
    strip.className = `s1-bus-strip${isSel ? ' is-selected' : ''}`;
    strip.dataset.busId = bus.id;

    const safeBusName = escapeHtml(bus.name);
    strip.innerHTML = `
      <div class="s1-ch-identity s1-id-bus" title="Select ${safeBusName} for EQ & Compressor">
        <span class="s1-ch-icon" aria-hidden="true">${BUS_GROUP_ICON}</span>
        <span class="s1-ch-name-top">${safeBusName}</span>
      </div>

      <div class="s1-bus-actions">
        <span class="s1-master-kicker" style="color:#c4a5ff;">GROUP</span>
        <div class="s1-head-btns">
          <button type="button" class="s1-mini-icon-btn btn-bus-rename" title="Rename Bus">✎</button>
          <button type="button" class="s1-mini-icon-btn btn-bus-del" title="Delete Bus">×</button>
        </div>
      </div>

      <div class="s1-quick-fx-row">
        <button type="button" class="s1-fx-chip chip-eq${eqOn ? ' is-on' : ''}" title="Toggle/Edit Bus EQ">EQ</button>
        <button type="button" class="s1-fx-chip chip-comp${compOn ? ' is-on' : ''}" title="Toggle/Edit Bus Compressor">COMP</button>
      </div>

      <div class="s1-section-box">
        <div class="s1-send-row">
          <div class="s1-send-top">
            <button type="button" class="s1-send-pwr${!bus.reverbMuted && revVal > 0 ? ' is-on' : ''}" title="Toggle Reverb Send"></button>
            <span>REV</span>
            <b class="val-bus-rev">${Math.round(revVal * 100)}%</b>
          </div>
          <input type="range" class="rng-bus-rev" min="0" max="1" step="0.05" value="${revVal}" />
        </div>
      </div>

      <div class="strip-mini-ctrl">
        <span>PAN <b class="val-bus-pan">${formatPanText(bus.pan || 0)}</b></span>
        <input type="range" class="rng-bus-pan" min="-1" max="1" step="0.05" value="${bus.pan || 0}" data-center="true" title="Double-click to center" />
      </div>

      <div class="strip-ms-row">
        <button type="button" class="btn-mute${bus.mute ? ' is-muted' : ''}" title="Mute Bus">M</button>
        <button type="button" class="btn-solo${bus.solo ? ' is-solo' : ''}" title="Solo Bus">S</button>
      </div>

      <div class="v-fader-well">
        <div class="v-fader-scale">
          <span>+3</span><span>0</span><span>-6</span><span>-12</span><span>-∞</span>
        </div>
        <input type="range" class="v-fader-input rng-bus-gain" min="0" max="1.5" step="0.02" value="${bus.gain ?? 1.0}" data-unity="true" aria-label="Fader ${safeBusName}" />
      </div>

      <div class="fader-db-readout val-bus-gain">${formatGainToDb(bus.gain ?? 1.0)}</div>
      <div class="s1-bus-scribble" title="Select ${safeBusName} for EQ & Compressor">${safeBusName}</div>
    `;

    strip.querySelector('.s1-ch-identity').onclick = () => selectMixerTarget('bus', bus.id);
    strip.querySelector('.s1-bus-scribble').onclick = () => selectMixerTarget('bus', bus.id);

    strip.querySelector('.chip-eq').onclick = () => {
      if (activeMixerTarget.type === 'bus' && activeMixerTarget.id === bus.id) {
        bus.inserts.eq.inserted = true;
        bus.inserts.eq.enabled = !bus.inserts.eq.enabled;
        commitInsertChainUpdate('bus', bus.id, true);
      } else {
        selectMixerTarget('bus', bus.id);
      }
    };

    strip.querySelector('.chip-comp').onclick = () => {
      if (activeMixerTarget.type === 'bus' && activeMixerTarget.id === bus.id) {
        bus.inserts.comp.inserted = true;
        bus.inserts.comp.enabled = !bus.inserts.comp.enabled;
        commitInsertChainUpdate('bus', bus.id, true);
      } else {
        selectMixerTarget('bus', bus.id);
      }
    };

    strip.querySelector('.btn-bus-rename').onclick = async () => {
      const nextName = await showPromptModal({
        title: 'Rename Bus Group',
        defaultValue: bus.name,
        placeholder: 'e.g. Drum Bus, Shells, Cymbals...'
      });
      if (!nextName || !nextName.trim()) return;
      bus.name = nextName.trim();
      renderMixer();
      renderTopDualRack();
      saveStateNow();
    };

    strip.querySelector('.btn-bus-del').onclick = async () => {
      const ok = await showConfirmModal({
        title: `Delete "${bus.name}"?`,
        message: 'Channels routed to this bus will return to MAIN OUT.'
      });
      if (!ok) return;
      appState.busGroups = appState.busGroups.filter((b) => b.id !== bus.id);
      const r = getActiveRhythm();
      GM_DRUM_LANES.forEach((lane) => {
        if (r.mixer[lane.id]?.outputBus === bus.id) {
          r.mixer[lane.id].outputBus = 'main';
        }
      });
      if (activeMixerTarget.type === 'bus' && activeMixerTarget.id === bus.id) {
        activeMixerTarget = { type: 'main', id: 'main' };
      }
      engine.syncBusGroups(appState.busGroups);
      renderMixer();
      saveStateNow();
    };

    const sendPwr = strip.querySelector('.s1-send-pwr');
    sendPwr.onclick = () => {
      bus.reverbMuted = !bus.reverbMuted;
      sendPwr.classList.toggle('is-on', !bus.reverbMuted && (bus.reverbSend || 0) > 0);
      engine.syncBusGroups(appState.busGroups);
      saveState();
    };

    strip.querySelector('.rng-bus-rev').oninput = (e) => {
      bus.reverbSend = parseFloat(e.target.value);
      bus.reverbMuted = false;
      strip.querySelector('.val-bus-rev').textContent = `${Math.round(bus.reverbSend * 100)}%`;
      sendPwr.classList.toggle('is-on', bus.reverbSend > 0);
      engine.syncBusGroups(appState.busGroups);
      saveState();
    };

    const panEl = strip.querySelector('.rng-bus-pan');
    panEl.oninput = (e) => {
      bus.pan = parseFloat(e.target.value);
      strip.querySelector('.val-bus-pan').textContent = formatPanText(bus.pan);
      engine.syncBusGroups(appState.busGroups);
      saveState();
    };
    panEl.ondblclick = () => {
      bus.pan = 0;
      panEl.value = '0';
      strip.querySelector('.val-bus-pan').textContent = formatPanText(0);
      engine.syncBusGroups(appState.busGroups);
      saveStateNow();
    };

    const gainEl = strip.querySelector('.rng-bus-gain');
    gainEl.oninput = (e) => {
      bus.gain = parseFloat(e.target.value);
      strip.querySelector('.val-bus-gain').textContent = formatGainToDb(bus.gain);
      engine.syncBusGroups(appState.busGroups);
      saveState();
    };
    gainEl.ondblclick = () => {
      bus.gain = 1.0;
      gainEl.value = '1';
      strip.querySelector('.val-bus-gain').textContent = formatGainToDb(1.0);
      engine.syncBusGroups(appState.busGroups);
      saveStateNow();
    };

    strip.querySelector('.btn-mute').onclick = () => {
      bus.mute = !bus.mute;
      engine.syncBusGroups(appState.busGroups);
      renderBusGroups();
      saveStateNow();
    };

    strip.querySelector('.btn-solo').onclick = () => {
      bus.solo = !bus.solo;
      engine.syncBusGroups(appState.busGroups);
      renderBusGroups();
      saveStateNow();
    };

    container.appendChild(strip);
  });
}

function renderMainInsertsUI() {
  updateStripQuickFxChips('main', 'main');
  renderTopDualRack();
}

function renderMixer() {
  const r = getActiveRhythm();
  const rack = document.getElementById('mixerChannels');
  if (!rack) return;
  rack.innerHTML = '';

  const buses = Array.isArray(appState.busGroups) ? appState.busGroups : [];

  GM_DRUM_LANES.forEach((lane) => {
    const ch = ensureChannelInserts(ensureChannelEq(r.mixer[lane.id]));
    const revSendVal = ch.reverbSend ?? (lane.id === 'kick' ? 0.05 : 0.25);
    ch.reverbSend = revSendVal;
    if (ch.outputBus !== 'main' && !buses.some((b) => b.id === ch.outputBus)) {
      ch.outputBus = 'main';
    }

    const eqOn = Boolean(ch.inserts.enabled && ch.inserts.eq.inserted && ch.inserts.eq.enabled);
    const compOn = Boolean(ch.inserts.enabled && ch.inserts.comp.inserted && ch.inserts.comp.enabled);
    const isSel = activeMixerTarget.type === 'channel' && activeMixerTarget.id === lane.id;
    const shortName = SHORT_LANE_LABELS[lane.id] || lane.id;

    const outOpts = [
      `<option value="main"${ch.outputBus === 'main' ? ' selected' : ''}>GRP: MAIN</option>`,
      ...buses.map((b) => `<option value="${escapeHtml(b.id)}"${ch.outputBus === b.id ? ' selected' : ''}>GRP: ${escapeHtml(b.name)}</option>`)
    ].join('');

    const strip = document.createElement('div');
    strip.className = `fader-strip${isSel ? ' is-selected' : ''}`;
    strip.dataset.lane = lane.id;
    strip.dataset.group = getDrumChannelGroup(lane.id);

    strip.innerHTML = `
      <div class="s1-ch-identity" title="Select ${lane.name} for EQ & Compressor">
        <span class="s1-ch-icon" aria-hidden="true">${DRUM_LANE_ICONS[lane.id] || ''}</span>
        <span class="s1-ch-name-top">${shortName}</span>
      </div>

      <select class="s1-out-select" aria-label="Group routing for ${lane.name}" title="Send channel to Bus Group or Main">${outOpts}</select>

      <div class="s1-quick-fx-row">
        <button type="button" class="s1-fx-chip chip-eq${eqOn ? ' is-on' : ''}" title="Edit/Toggle EQ for ${shortName}">EQ</button>
        <button type="button" class="s1-fx-chip chip-comp${compOn ? ' is-on' : ''}" title="Edit/Toggle Compressor for ${shortName}">COMP</button>
      </div>

      <div class="s1-section-box">
        <div class="s1-send-row">
          <div class="s1-send-top">
            <button type="button" class="s1-send-pwr${!ch.reverbMuted && revSendVal > 0 ? ' is-on' : ''}" title="Toggle Reverb Send"></button>
            <span>REV</span>
            <b class="val-rev">${Math.round(revSendVal * 100)}%</b>
          </div>
          <input type="range" min="0" max="1" step="0.05" value="${revSendVal}" data-param="reverbSend" aria-label="Reverb send ${lane.name}" />
        </div>
      </div>

      <div class="strip-mini-ctrl">
        <span>PAN <b class="val-pan">${formatPanText(ch.pan)}</b></span>
        <input type="range" min="-1" max="1" step="0.05" value="${ch.pan}" data-param="pan" data-center="true" title="Double-click to center" />
      </div>

      <div class="strip-ms-row">
        <button type="button" class="btn-mute${ch.mute ? ' is-muted' : ''}" title="Mute">M</button>
        <button type="button" class="btn-solo${ch.solo ? ' is-solo' : ''}" title="Solo">S</button>
      </div>

      <div class="v-fader-well">
        <div class="v-fader-scale">
          <span>+3</span><span>0</span><span>-6</span><span>-12</span><span>-∞</span>
        </div>
        <input type="range" class="v-fader-input" min="0" max="1.5" step="0.02" value="${ch.gain}" data-param="gain" data-unity="true" aria-label="Fader ${lane.name}" />
        <div class="ch-v-meter" data-ch-meter="${lane.id}" aria-hidden="true">
          <div class="ch-v-meter-fill"></div>
          <div class="ch-v-meter-peak"></div>
        </div>
      </div>

      <div class="fader-db-readout val-gain">${formatGainToDb(ch.gain)}</div>
      <div class="auto-bal-badge ${formatAutoBalanceBadge(lane.id).cls}" data-bal-lane="${lane.id}" title="${escapeHtml(formatAutoBalanceBadge(lane.id).title)}">${formatAutoBalanceBadge(lane.id).text}</div>

      <div class="s1-scribble-row">
        <button type="button" class="scribble-strip" title="Tap to select ${lane.name} and audition">${shortName}</button>
        <button type="button" class="s1-mini-icon-btn btn-ch-sample" title="Sample Trim / Pitch / Kit Override">⚙</button>
      </div>
    `;

    strip.querySelector('.s1-ch-identity').onclick = () => {
      selectedMixerLane = lane.id;
      selectMixerTarget('channel', lane.id);
    };

    strip.querySelector('.chip-eq').onclick = () => {
      selectedMixerLane = lane.id;
      if (activeMixerTarget.type === 'channel' && activeMixerTarget.id === lane.id) {
        ch.inserts.eq.inserted = true;
        ch.inserts.eq.enabled = !ch.inserts.eq.enabled;
        commitInsertChainUpdate('channel', lane.id, true);
      } else {
        selectMixerTarget('channel', lane.id);
      }
    };

    strip.querySelector('.chip-comp').onclick = () => {
      selectedMixerLane = lane.id;
      if (activeMixerTarget.type === 'channel' && activeMixerTarget.id === lane.id) {
        ch.inserts.comp.inserted = true;
        ch.inserts.comp.enabled = !ch.inserts.comp.enabled;
        commitInsertChainUpdate('channel', lane.id, true);
      } else {
        selectMixerTarget('channel', lane.id);
      }
    };

    strip.querySelector('.s1-out-select').onchange = (e) => {
      ch.outputBus = e.target.value;
      engine.initAudio();
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      saveStateNow();
    };

    strip.querySelector('.btn-ch-sample').onclick = () => {
      selectedMixerLane = lane.id;
      openVstPluginWindow('channel', lane.id, 'sample');
    };

    strip.querySelector('.scribble-strip').onclick = () => {
      selectedMixerLane = lane.id;
      selectMixerTarget('channel', lane.id);
      engine.previewSample(lane.id, 0.92);
    };

    const sendPwr = strip.querySelector('.s1-send-pwr');
    sendPwr.onclick = () => {
      ch.reverbMuted = !ch.reverbMuted;
      sendPwr.classList.toggle('is-on', !ch.reverbMuted && (ch.reverbSend || 0) > 0);
      engine.initAudio();
      engine.updateChannelMixer(lane.id, ch);
      saveState();
    };

    strip.querySelectorAll('input[data-param]').forEach((rng) => {
      rng.oninput = (e) => {
        const param = e.target.dataset.param;
        const val = parseFloat(e.target.value);
        ch[param] = val;
        if (param === 'gain') strip.querySelector('.val-gain').textContent = formatGainToDb(val);
        if (param === 'pan') strip.querySelector('.val-pan').textContent = formatPanText(val);
        if (param === 'reverbSend') {
          ch.reverbMuted = false;
          strip.querySelector('.val-rev').textContent = `${Math.round(val * 100)}%`;
          sendPwr.classList.toggle('is-on', val > 0);
        }
        engine.updateChannelMixer(lane.id, ch);
        if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
        saveState();
      };
    });

    const panInp = strip.querySelector('input[data-param="pan"]');
    if (panInp) {
      panInp.ondblclick = () => {
        ch.pan = 0;
        panInp.value = '0';
        strip.querySelector('.val-pan').textContent = formatPanText(0);
        engine.updateChannelMixer(lane.id, ch);
        if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
        saveStateNow();
      };
    }

    const faderInp = strip.querySelector('.v-fader-input');
    faderInp.ondblclick = () => {
      ch.gain = 1.0;
      faderInp.value = '1';
      strip.querySelector('.val-gain').textContent = formatGainToDb(1.0);
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      saveStateNow();
    };

    strip.querySelector('.btn-mute').onclick = () => {
      ch.mute = !ch.mute;
      engine.updateAllChannelMixers();
      if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
      renderMixer();
      saveStateNow();
    };

    strip.querySelector('.btn-solo').onclick = () => {
      ch.solo = !ch.solo;
      engine.updateAllChannelMixers();
      renderMixer();
      saveStateNow();
    };

    rack.appendChild(strip);
  });

  renderBusGroups();
  renderMainInsertsUI();
  syncMasterVolumeControls(engine.masterDrumVol);
}

document.getElementById('btnResetAllMix').onclick = async () => {
  const ok = await showConfirmModal({
    title: 'Reset all mixer channels?',
    message: 'Volume, pan, 4-band EQ, reverb and pitch of every drum will be reset to defaults'
  });
  if (!ok) return;
  const r = getActiveRhythm();
  GM_DRUM_LANES.forEach((lane) => {
    r.mixer[lane.id] = {
      gain: 1.0,
      pan: 0,
      low: 0,
      mid: 0,
      high: 0,
      eqBypass: false,
      eq: createDefaultEq4(),
      reverbSend: lane.id === 'kick' ? 0.05 : 0.25,
      mute: false,
      solo: false
    };
    engine.sampleMeta[lane.id] = { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
  });
  engine.updateAllChannelMixers();
  if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
  renderMixer();
  saveStateNow();
  showToast('Reset all mixer channels', 'info');
};

document.querySelectorAll('input[name="routingMode"]').forEach((radio) => {
  radio.onchange = (e) => {
    engine.routingMode = e.target.value;
    engine.applyRouting();
  };
});
document.getElementById('rngMasterDrum').oninput = (e) => {
  engine.masterDrumVol = parseFloat(e.target.value);
  engine.applyRouting();
  syncMasterVolumeControls(engine.masterDrumVol);
};

const rngMixerMasterFader = document.getElementById('rngMixerMasterFader');
if (rngMixerMasterFader) {
  rngMixerMasterFader.oninput = (e) => {
    engine.masterDrumVol = parseFloat(e.target.value);
    engine.applyRouting();
    syncMasterVolumeControls(engine.masterDrumVol);
  };
  rngMixerMasterFader.ondblclick = () => {
    engine.masterDrumVol = 1.0;
    engine.applyRouting();
    syncMasterVolumeControls(1.0);
  };
}
document.getElementById('rngMasterClick').oninput = (e) => {
  engine.masterClickVol = parseFloat(e.target.value);
  engine.applyRouting();
};

document.getElementById('btnExportBackup').onclick = () => {
  const blob = new Blob([JSON.stringify(appState, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `StageRhythm_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  showToast('Downloaded backup file', 'success');
};

document.getElementById('fileImportBackup').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const text = await f.text();
    const parsed = JSON.parse(text);
    if (!parsed.rhythms?.length) throw new Error('Invalid backup file');
    appState = { ...appState, ...parsed };
    appState.rhythms = appState.rhythms.map(ensureRhythmSections);
    if (!Array.isArray(appState.setlists) || !appState.setlists.length) {
      appState.setlists = [{ id: 'sl1', name: 'Gig Mix (Main Set)', items: [] }];
      appState.activeSetlistId = 'sl1';
    }
    if (!Array.isArray(appState.busGroups)) appState.busGroups = [];
    if (!appState.fxReverb) appState.fxReverb = { returnVol: 0.35, decaySec: 1.6, muted: false };
    appState.analogMasterBus = normalizeAnalogBusState(appState.analogMasterBus, true);
    if (appState.sampleMeta && typeof appState.sampleMeta === 'object') {
      engine.sampleMeta = JSON.parse(JSON.stringify(appState.sampleMeta));
    }
    if (appState.pedalBindings) {
      pedal.bindings = { ...pedal.bindings, ...appState.pedalBindings };
    }
    if (appState.activeKitId) engine.applyKit(appState.activeKitId);
    engine.setAnalogBusState(appState.analogMasterBus);
    engine.syncBusGroups(appState.busGroups);
    engine.setReverbParams(appState.fxReverb);
    engine.setRhythm(getActiveRhythm());
    renderAll();
    saveStateNow();
    showToast('All data restored!', 'success');
  } catch (err) {
    showToast(`Restore failed: ${err.message}`, 'error');
  }
};

// ===== FOOT PEDAL ACTIONS =====
const PEDAL_ACTIONS = [
  { id: 'start_stop', label: 'Start / Stop' },
  { id: 'trigger_fill', label: 'Fill (Fill 2)' },
  { id: 'trigger_break', label: 'Break (1 bar)' },
  { id: 'trigger_fade_out', label: 'Fade out' },
  { id: 'next_var', label: 'Next variation (A→D)' },
  { id: 'go_var1', label: 'Go Main A (Var 1)' },
  { id: 'go_var2', label: 'Go Main B (Var 2)' },
  { id: 'go_var3', label: 'Go Main C (Var 3)' },
  { id: 'go_var4', label: 'Go Main D (Var 4)' },
  { id: 'go_intro1', label: 'Go Intro 1' },
  { id: 'trigger_ending', label: 'End song (Ending 1)' },
  { id: 'cut_2_4', label: 'Cut 2/4 (1 bar)' },
  { id: 'cut_3_4', label: 'Cut 3/4 (1 bar)' },
  { id: 'cut_5_4', label: 'Cut 5/4 (1 bar)' },
  { id: 'next_song', label: 'Next song in setlist' },
  { id: 'previous_song', label: 'Previous song' }
];

const pedal = new PedalController((action) => {
  if (action === 'start_stop') btnStartStop.click();
  else if (action === 'trigger_fill') triggerSectionChange('fill2');
  else if (action === 'trigger_break') document.getElementById('btnBreak').click();
  else if (action === 'trigger_fade_out') document.getElementById('btnFadeOut').click();
  else if (action === 'go_var1') triggerSectionChange('var1');
  else if (action === 'go_var2') triggerSectionChange('var2');
  else if (action === 'go_var3') triggerSectionChange('var3');
  else if (action === 'go_var4') triggerSectionChange('var4');
  else if (action === 'go_intro1') triggerSectionChange('intro1');
  else if (action === 'trigger_ending') triggerSectionChange('ending1');
  else if (action === 'cut_2_4') { triggerCutBar(2); }
  else if (action === 'cut_3_4') { triggerCutBar(3); }
  else if (action === 'cut_5_4') { triggerCutBar(5); }
  else if (action === 'next_song') { btnNextSong.click(); }
  else if (action === 'previous_song') { triggerPreviousSong(); }
  else if (action === 'next_var') {
    const vars = ['var1', 'var2', 'var3', 'var4'];
    const next = vars[(vars.indexOf(engine.returnVariation) + 1) % vars.length];
    triggerSectionChange(next);
  }
});

function renderPedalSettings() {
  const box = document.getElementById('pedalBindings');
  if (!box) return;
  box.innerHTML = '';

  PEDAL_ACTIONS.forEach((act) => {
    const row = document.createElement('div');
    row.className = 'pedal-row';

    const info = document.createElement('div');
    const boundVal = pedal.bindings[act.id] || 'not assigned';
    info.innerHTML = `<strong>${escapeHtml(act.label)}</strong><br><span class="pedal-sig" id="bind_${escapeHtml(act.id)}">${escapeHtml(boundVal)}</span>`;

    const actionsWrap = document.createElement('div');
    actionsWrap.style.display = 'flex';
    actionsWrap.style.gap = '6px';

    const btnLearn = document.createElement('button');
    btnLearn.className = 'btn-sm';
    btnLearn.textContent = 'Learn';

    btnLearn.onclick = () => {
      document.querySelectorAll('#pedalBindings button.learning').forEach((b) => {
        b.classList.remove('learning');
        b.textContent = 'Learn';
      });
      btnLearn.classList.add('learning');
      btnLearn.textContent = 'Waiting for switch...';

      pedal.startLearn(act.id, (_sig, updatedBindings) => {
        appState.pedalBindings = updatedBindings;
        saveStateNow();
        renderPedalSettings();
        showToast(`Bound "${act.label}"`, 'success');
      });
    };

    const btnClear = document.createElement('button');
    btnClear.className = 'btn-sm btn-stop';
    btnClear.textContent = 'Clear';
    btnClear.onclick = () => {
      pedal.clearBinding(act.id);
      appState.pedalBindings = { ...pedal.bindings };
      saveStateNow();
      renderPedalSettings();
    };

    actionsWrap.appendChild(btnLearn);
    actionsWrap.appendChild(btnClear);
    row.appendChild(info);
    row.appendChild(actionsWrap);
    box.appendChild(row);
  });
}

function renderAll() {
  renderSetlistUI();
  renderRhythmList();
  updateSectionLabels();
  renderAutoFillMapUI();
  highlightSectionPads();
  renderPedalSettings();
  renderAnalogBusUI();
}

// =========================================================================
// FLOATING VST PLUGIN WINDOW (PER-CHANNEL / BUS / MAIN INSERTS & VU METER)
// =========================================================================
let analogVuNeedleGr = 0;
let mainStripGr = 0;
let analogVuRafId = null;
let activeVst = null; // { targetType: 'channel'|'bus'|'main', targetId, mod: 'comp'|'eq'|'color'|'sample' }

function formatSignedDb(val, digits = 1) {
  const n = Number(val) || 0;
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)} dB`;
}

function formatFreqLabel(hz) {
  const n = Number(hz) || 0;
  return n >= 1000 ? `${(n / 1000).toFixed(1)} kHz` : `${Math.round(n)} Hz`;
}

function renderAnalogBusUI() {
  renderMainInsertsUI();
}

function closeVstPluginWindow() {
  activeVst = null;
  const bd = document.getElementById('vstPluginBackdrop');
  if (bd) bd.classList.remove('open');
}

function openVstPluginWindow(targetType, targetId, mod) {
  activeVst = { targetType, targetId, mod };
  analogVuNeedleGr = 0;
  const bd = document.getElementById('vstPluginBackdrop');
  if (bd) bd.classList.add('open');
  renderVstPluginWindow();
}

function renderVstPluginWindow() {
  if (!activeVst) return;
  const { targetType, targetId, mod } = activeVst;
  const kicker = document.getElementById('vstPluginKicker');
  const title = document.getElementById('vstPluginTitle');
  const selPreset = document.getElementById('selVstPreset');
  const btnPower = document.getElementById('btnVstPower');
  const body = document.getElementById('vstPluginBody');
  if (!body) return;

  const targetName = getTargetDisplayName(targetType, targetId);
  if (kicker) kicker.textContent = `${targetType.toUpperCase()} · ${targetName}`;

  // Sample editor mode for drum channels
  if (mod === 'sample' && targetType === 'channel') {
    if (title) title.textContent = `SAMPLE & KIT OVERRIDE`;
    if (selPreset) selPreset.style.display = 'none';
    if (btnPower) btnPower.style.display = 'none';

    const r = getActiveRhythm();
    const lane = GM_DRUM_LANES.find((l) => l.id === targetId);
    const meta = engine.sampleMeta[targetId] || { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
    engine.sampleMeta[targetId] = meta;
    const curOverride = r.laneKitOverride?.[targetId] || '';

    const kitOpts = [
      `<option value="">Use main kit</option>`,
      ...Object.entries(engine.kitsLibrary).map(
        ([kId, kObj]) => `<option value="${escapeHtml(kId)}"${curOverride === kId ? ' selected' : ''}>${escapeHtml(kObj.name)}</option>`
      )
    ].join('');

    body.innerHTML = `
      <div class="analog-mod-grid">
        <button type="button" id="vstBtnAudition" class="btn-sm btn-teal">▶ Audition ${lane?.name || targetId}</button>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>SOUND SOURCE / KIT OVERRIDE</span></span>
          <select id="vstSelLaneKit">${kitOpts}</select>
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>PITCH</span><b id="vstValPitch">${meta.pitchSemitones > 0 ? '+' : ''}${meta.pitchSemitones} st</b></span>
          <input type="range" id="vstRngPitch" min="-12" max="12" step="1" value="${meta.pitchSemitones}" data-center="true" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>TRIM START</span><b id="vstValTrimS">${Math.round(meta.trimStart * 100)}%</b></span>
          <input type="range" id="vstRngTrimS" min="0" max="0.6" step="0.02" value="${meta.trimStart}" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>TRIM END</span><b id="vstValTrimE">${Math.round(meta.trimEnd * 100)}%</b></span>
          <input type="range" id="vstRngTrimE" min="0.2" max="1" step="0.02" value="${meta.trimEnd}" />
        </label>
        <label class="btn-like" style="text-align:center;">
          + Load custom .wav/.mp3 sample
          <input type="file" id="vstFileSample" accept="audio/*" hidden />
        </label>
      </div>
    `;

    document.getElementById('vstBtnAudition').onclick = () => engine.previewSample(targetId, 0.92);
    document.getElementById('vstSelLaneKit').onchange = async (e) => {
      const val = e.target.value || null;
      if (!r.laneKitOverride) r.laneKitOverride = {};
      r.laneKitOverride[targetId] = val;
      if (val) {
        await ensureBundledKitLoaded(val, { silent: false });
      }
      engine.setLaneSoundOverride(targetId, val);
      saveStateNow();
    };
    document.getElementById('vstRngPitch').oninput = (e) => {
      meta.pitchSemitones = parseInt(e.target.value, 10);
      if (!appState.sampleMeta) appState.sampleMeta = {};
      appState.sampleMeta[targetId] = { ...meta };
      document.getElementById('vstValPitch').textContent = `${meta.pitchSemitones > 0 ? '+' : ''}${meta.pitchSemitones} st`;
      saveState();
    };
    document.getElementById('vstRngTrimS').oninput = (e) => {
      meta.trimStart = parseFloat(e.target.value);
      if (!appState.sampleMeta) appState.sampleMeta = {};
      appState.sampleMeta[targetId] = { ...meta };
      document.getElementById('vstValTrimS').textContent = `${Math.round(meta.trimStart * 100)}%`;
      saveState();
    };
    document.getElementById('vstRngTrimE').oninput = (e) => {
      meta.trimEnd = parseFloat(e.target.value);
      if (!appState.sampleMeta) appState.sampleMeta = {};
      appState.sampleMeta[targetId] = { ...meta };
      document.getElementById('vstValTrimE').textContent = `${Math.round(meta.trimEnd * 100)}%`;
      saveState();
    };
    document.getElementById('vstFileSample').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        await engine.loadUserSample(targetId, buf);
        await storage.saveUserSampleAsset(targetId, buf, f.name);
        engine.previewSample(targetId, 0.92);
        showToast(`Saved sample "${f.name}" to ${targetName}`, 'success');
      } catch (err) {
        showToast(`Audio load failed: ${err.message}`, 'error');
      }
    };
    return;
  }

  const st = getInsertChainState(targetType, targetId);
  if (!st || !st[mod]) return;
  const modState = st[mod];

  if (btnPower) {
    btnPower.style.display = '';
    btnPower.textContent = modState.enabled ? 'ON' : 'BYPASS';
    btnPower.classList.toggle('btn-eq-on', modState.enabled);
    btnPower.classList.toggle('btn-eq-bypass', !modState.enabled);
    btnPower.onclick = () => {
      modState.enabled = !modState.enabled;
      commitInsertChainUpdate(targetType, targetId, true);
      renderVstPluginWindow();
    };
  }

  if (mod === 'comp') {
    if (title) title.textContent = 'VCA / FET ANALOG COMPRESSOR';
    if (selPreset) {
      selPreset.style.display = '';
      selPreset.innerHTML = `<option value="">-- Preset --</option>` +
        Object.entries(COMP_PRESETS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('');
      selPreset.onchange = (e) => {
        const p = COMP_PRESETS[e.target.value];
        if (!p) return;
        Object.assign(st.comp, p);
        st.comp.inserted = true;
        st.comp.enabled = true;
        commitInsertChainUpdate(targetType, targetId, true);
        renderVstPluginWindow();
      };
    }

    body.innerHTML = `
      <div class="analog-mod-head">
        <span class="analog-mod-title">GAIN REDUCTION METER</span>
        <span class="analog-gr-readout" id="vstValGr">GR 0.0 dB</span>
      </div>
      <div class="analog-vu-bezel">
        <canvas id="vstVuCanvas" width="440" height="86" aria-label="Compressor VU Meter"></canvas>
      </div>
      <div class="analog-mod-grid">
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>THRESHOLD</span><b id="vstValThresh">${Math.round(modState.threshold)} dB</b></span>
          <input type="range" id="vstRngThresh" min="-36" max="0" step="1" value="${modState.threshold}" />
        </label>
        <div class="analog-step-row">
          <span class="analog-step-lbl">RATIO</span>
          <div class="analog-pills" id="vstGrpRatio">
            ${[2, 4, 8, 10].map((v) => `<button type="button" class="analog-pill${Number(modState.ratio) === v ? ' active' : ''}" data-val="${v}">${v}:1</button>`).join('')}
          </div>
        </div>
        <div class="analog-step-row">
          <span class="analog-step-lbl">ATTACK</span>
          <div class="analog-pills" id="vstGrpAttack">
            ${[0.5, 3, 10, 30].map((v) => `<button type="button" class="analog-pill${Number(modState.attackMs) === v ? ' active' : ''}" data-val="${v}">${v}ms</button>`).join('')}
          </div>
        </div>
        <div class="analog-step-row">
          <span class="analog-step-lbl">RELEASE</span>
          <div class="analog-pills" id="vstGrpRelease">
            ${[50, 100, 300, 600].map((v) => `<button type="button" class="analog-pill${Number(modState.releaseMs) === v ? ' active' : ''}" data-val="${v}">${v}ms</button>`).join('')}
          </div>
        </div>
        <div class="analog-row-3">
          <label class="analog-ctrl">
            <span class="analog-ctrl-top"><span>KNEE</span><b id="vstValKnee">${Math.round(modState.knee)} dB</b></span>
            <input type="range" id="vstRngKnee" min="0" max="18" step="1" value="${modState.knee}" />
          </label>
          <label class="analog-ctrl">
            <span class="analog-ctrl-top"><span>MAKEUP</span><b id="vstValMakeup">${formatSignedDb(modState.makeupDb, 1)}</b></span>
            <input type="range" id="vstRngMakeup" min="0" max="12" step="0.5" value="${modState.makeupDb}" />
          </label>
          <label class="analog-ctrl">
            <span class="analog-ctrl-top"><span>MIX</span><b id="vstValMix">${Math.round(modState.mix)}%</b></span>
            <input type="range" id="vstRngMix" min="0" max="100" step="5" value="${modState.mix}" />
          </label>
        </div>
      </div>
    `;

    drawAnalogVuMeter(0, 'vstVuCanvas');

    const bindR = (id, key, lblId, fmt) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.oninput = (e) => {
        modState[key] = parseFloat(e.target.value);
        const l = document.getElementById(lblId);
        if (l) l.textContent = fmt(modState[key]);
        commitInsertChainUpdate(targetType, targetId, false);
      };
      el.onchange = () => saveState();
    };
    bindR('vstRngThresh', 'threshold', 'vstValThresh', (v) => `${Math.round(v)} dB`);
    bindR('vstRngKnee', 'knee', 'vstValKnee', (v) => `${Math.round(v)} dB`);
    bindR('vstRngMakeup', 'makeupDb', 'vstValMakeup', (v) => formatSignedDb(v, 1));
    bindR('vstRngMix', 'mix', 'vstValMix', (v) => `${Math.round(v)}%`);

    const bindP = (grpId, key) => {
      document.querySelectorAll(`#${grpId} .analog-pill`).forEach((btn) => {
        btn.onclick = () => {
          modState[key] = parseFloat(btn.dataset.val);
          document.querySelectorAll(`#${grpId} .analog-pill`).forEach((b) => b.classList.toggle('active', b === btn));
          commitInsertChainUpdate(targetType, targetId, true);
        };
      });
    };
    bindP('vstGrpRatio', 'ratio');
    bindP('vstGrpAttack', 'attackMs');
    bindP('vstGrpRelease', 'releaseMs');
    return;
  }

  if (mod === 'eq') {
    if (title) title.textContent = 'PULTEC / CONSOLE ANALOG EQ';
    if (selPreset) {
      selPreset.style.display = '';
      selPreset.innerHTML = `<option value="">-- Preset --</option>` +
        Object.entries(EQ_PRESETS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('');
      selPreset.onchange = (e) => {
        const p = EQ_PRESETS[e.target.value];
        if (!p) return;
        Object.assign(st.eq, p);
        st.eq.inserted = true;
        st.eq.enabled = true;
        commitInsertChainUpdate(targetType, targetId, true);
        renderVstPluginWindow();
      };
    }

    body.innerHTML = `
      <div class="analog-mod-grid">
        <div class="analog-row-split">
          <label class="analog-ctrl">
            <span class="analog-ctrl-top"><span>LOW FREQ</span></span>
            <select id="vstSelLowFreq">
              ${[30, 60, 100].map((f) => `<option value="${f}"${Number(modState.lowFreq) === f ? ' selected' : ''}>${f} Hz</option>`).join('')}
            </select>
          </label>
          <label class="analog-ctrl">
            <span class="analog-ctrl-top"><span>AIR FREQ</span></span>
            <select id="vstSelHighFreq">
              ${[6000, 10000, 14000].map((f) => `<option value="${f}"${Number(modState.highFreq) === f ? ' selected' : ''}>${f / 1000} kHz</option>`).join('')}
            </select>
          </label>
        </div>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>LOW BOOST (PULTEC)</span><b id="vstValLowBoost">${formatSignedDb(modState.lowBoost, 1)}</b></span>
          <input type="range" id="vstRngLowBoost" min="0" max="12" step="0.5" value="${modState.lowBoost}" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>LOW ATTEN (MUD CARVE)</span><b id="vstValLowAtten">-${(Number(modState.lowAtten) || 0).toFixed(1)} dB</b></span>
          <input type="range" id="vstRngLowAtten" min="0" max="10" step="0.5" value="${modState.lowAtten}" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>MID FREQ</span><b id="vstValMidFreq">${formatFreqLabel(modState.midFreq)}</b></span>
          <input type="range" id="vstRngMidFreq" min="300" max="5000" step="50" value="${modState.midFreq}" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>MID GAIN (PROPORTIONAL-Q)</span><b id="vstValMidGain">${formatSignedDb(modState.midGain, 1)}</b></span>
          <input type="range" id="vstRngMidGain" min="-10" max="10" step="0.5" value="${modState.midGain}" data-center="true" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>HIGH AIR SHELF</span><b id="vstValHighGain">${formatSignedDb(modState.highGain, 1)}</b></span>
          <input type="range" id="vstRngHighGain" min="-8" max="10" step="0.5" value="${modState.highGain}" data-center="true" />
        </label>
      </div>
    `;

    document.getElementById('vstSelLowFreq').onchange = (e) => {
      modState.lowFreq = parseFloat(e.target.value);
      commitInsertChainUpdate(targetType, targetId, true);
    };
    document.getElementById('vstSelHighFreq').onchange = (e) => {
      modState.highFreq = parseFloat(e.target.value);
      commitInsertChainUpdate(targetType, targetId, true);
    };
    const bindEqR = (id, key, lblId, fmt) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.oninput = (e) => {
        modState[key] = parseFloat(e.target.value);
        const l = document.getElementById(lblId);
        if (l) l.textContent = fmt(modState[key]);
        commitInsertChainUpdate(targetType, targetId, false);
      };
      el.onchange = () => saveState();
    };
    bindEqR('vstRngLowBoost', 'lowBoost', 'vstValLowBoost', (v) => formatSignedDb(v, 1));
    bindEqR('vstRngLowAtten', 'lowAtten', 'vstValLowAtten', (v) => `-${v.toFixed(1)} dB`);
    bindEqR('vstRngMidFreq', 'midFreq', 'vstValMidFreq', formatFreqLabel);
    bindEqR('vstRngMidGain', 'midGain', 'vstValMidGain', (v) => formatSignedDb(v, 1));
    bindEqR('vstRngHighGain', 'highGain', 'vstValHighGain', (v) => formatSignedDb(v, 1));
    return;
  }

  if (mod === 'color') {
    if (title) title.textContent = 'ANALOG COLOR (4X SATURATION)';
    if (selPreset) selPreset.style.display = 'none';

    body.innerHTML = `
      <div class="analog-mod-grid">
        <div class="analog-step-row">
          <span class="analog-step-lbl">CIRCUIT</span>
          <div class="analog-pills" id="vstGrpColorMode">
            ${[
              { val: 'console', lbl: 'CONSOLE (Neve)' },
              { val: 'tube', lbl: 'TUBE (Triode)' },
              { val: 'tape', lbl: 'TAPE (Magnetic)' }
            ].map((c) => `<button type="button" class="analog-pill${modState.mode === c.val ? ' active' : ''}" data-val="${c.val}">${c.lbl}</button>`).join('')}
          </div>
        </div>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>HARMONIC DRIVE</span><b id="vstValDrive">${Math.round(modState.drive)}%</b></span>
          <input type="range" id="vstRngDrive" min="0" max="100" step="1" value="${modState.drive}" />
        </label>
        <label class="analog-ctrl">
          <span class="analog-ctrl-top"><span>OUTPUT TRIM</span><b id="vstValOutTrim">${formatSignedDb(modState.outputDb, 1)}</b></span>
          <input type="range" id="vstRngOutTrim" min="-6" max="6" step="0.5" value="${modState.outputDb}" data-center="true" />
        </label>
      </div>
    `;

    document.querySelectorAll('#vstGrpColorMode .analog-pill').forEach((btn) => {
      btn.onclick = () => {
        modState.mode = btn.dataset.val;
        document.querySelectorAll('#vstGrpColorMode .analog-pill').forEach((b) => b.classList.toggle('active', b === btn));
        commitInsertChainUpdate(targetType, targetId, true);
      };
    });
    const drv = document.getElementById('vstRngDrive');
    drv.oninput = (e) => {
      modState.drive = parseFloat(e.target.value);
      document.getElementById('vstValDrive').textContent = `${Math.round(modState.drive)}%`;
      commitInsertChainUpdate(targetType, targetId, false);
    };
    drv.onchange = () => saveState();

    const trim = document.getElementById('vstRngOutTrim');
    trim.oninput = (e) => {
      modState.outputDb = parseFloat(e.target.value);
      document.getElementById('vstValOutTrim').textContent = formatSignedDb(modState.outputDb, 1);
      commitInsertChainUpdate(targetType, targetId, false);
    };
    trim.onchange = () => saveState();
  }
}

function drawAnalogVuMeter(grDb, canvasId = 'vstVuCanvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(w * 0.5, h * 0.95, 10, w * 0.5, h * 0.5, w * 0.72);
  bg.addColorStop(0, '#3a2b14');
  bg.addColorStop(0.65, '#241a0d');
  bg.addColorStop(1, '#140f08');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 1.48;
  const r = h * 1.24;

  const startAngle = -Math.PI * 0.74;
  const endAngle = -Math.PI * 0.26;
  ctx.strokeStyle = 'rgba(240, 185, 95, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 10, startAngle, endAngle);
  ctx.stroke();

  const redEnd = startAngle + (endAngle - startAngle) * (1 - 8 / 20);
  ctx.strokeStyle = 'rgba(232, 84, 84, 0.75)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 10, startAngle, redEnd);
  ctx.stroke();

  const ticks = [-20, -12, -8, -4, -2, 0];
  ctx.font = '600 10px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ticks.forEach((db) => {
    const t = 1 - Math.abs(db) / 20;
    const ang = startAngle + (endAngle - startAngle) * t;
    ctx.strokeStyle = db <= -8 ? '#e85454' : '#f2c879';
    ctx.lineWidth = db === 0 ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * (r - 15), cy + Math.sin(ang) * (r - 15));
    ctx.lineTo(cx + Math.cos(ang) * (r - 6), cy + Math.sin(ang) * (r - 6));
    ctx.stroke();

    ctx.fillStyle = db <= -8 ? '#fca5a5' : '#f2c879';
    ctx.fillText(db === 0 ? '0' : String(db), cx + Math.cos(ang) * (r - 26), cy + Math.sin(ang) * (r - 26) + 3);
  });

  ctx.fillStyle = 'rgba(242, 200, 121, 0.55)';
  ctx.font = '700 10px ui-monospace, Consolas, monospace';
  ctx.fillText('GR dB', cx, h - 10);

  const clampedGr = Math.max(-20, Math.min(0, grDb));
  const norm = 1 - Math.abs(clampedGr) / 20;
  const needleAng = startAngle + (endAngle - startAngle) * norm;

  ctx.save();
  ctx.strokeStyle = '#ffdf9e';
  ctx.shadowColor = 'rgba(255, 190, 80, 0.5)';
  ctx.shadowBlur = 4;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(needleAng) * (r * 0.45), cy + Math.sin(needleAng) * (r * 0.45));
  ctx.lineTo(cx + Math.cos(needleAng) * (r - 6), cy + Math.sin(needleAng) * (r - 6));
  ctx.stroke();
  ctx.restore();
}

function tickAnalogMeters() {
  const mixerPageActive = pageMixer?.classList.contains('active');

  if (mixerPageActive) {
    const mainM = engine.getAnalogBusMeters();
    const mCoeff = mainM.grDb < mainStripGr ? 0.45 : 0.16;
    mainStripGr += (mainM.grDb - mainStripGr) * mCoeff;
    if (Math.abs(mainStripGr) < 0.03) mainStripGr = 0;

    const pct = Math.max(0, Math.min(100, ((mainM.outDb + 48) / 48) * 100));
    const grPct = Math.max(0, Math.min(100, (Math.abs(mainStripGr) / 16) * 100));

    const mL = document.getElementById('s1MasterMeterL');
    const mR = document.getElementById('s1MasterMeterR');
    const s1Gr = document.getElementById('s1MasterGrFill');
    if (mL) mL.style.height = `${pct.toFixed(1)}%`;
    if (mR) mR.style.height = `${pct.toFixed(1)}%`;
    if (s1Gr) s1Gr.style.width = `${grPct.toFixed(1)}%`;

    // Live VU Needle for the Top-Right Compressor panel (reflects active channel / bus / main)
    const activeM = engine.getInsertChainMeters(activeMixerTarget.type, activeMixerTarget.id);
    const vCoeff = activeM.grDb < analogVuNeedleGr ? 0.45 : 0.16;
    analogVuNeedleGr += (activeM.grDb - analogVuNeedleGr) * vCoeff;
    if (Math.abs(analogVuNeedleGr) < 0.03) analogVuNeedleGr = 0;

    drawAnalogVuMeter(analogVuNeedleGr, 'topCompVuCanvas');
    const topGrEl = document.getElementById('valTopCompGr');
    if (topGrEl) topGrEl.textContent = `GR ${analogVuNeedleGr.toFixed(1)} dB`;

    // Live Per-Channel LED VU Meters & Activity Glow on each Mixer strip
    const nowMs = performance.now();
    document.querySelectorAll('.ch-v-meter[data-ch-meter]').forEach((meterEl) => {
      const laneId = meterEl.dataset.chMeter;
      const st = engine.laneHitLevels?.[laneId];
      const fillEl = meterEl.firstElementChild;
      const peakEl = meterEl.lastElementChild;
      const scribbleEl = meterEl.closest('.fader-strip')?.querySelector('.scribble-strip');
      if (!st) {
        if (fillEl) fillEl.style.height = '0%';
        if (peakEl) peakEl.style.opacity = '0';
        if (scribbleEl) scribbleEl.classList.remove('is-hit');
        return;
      }
      const lvlPct = Math.max(0, Math.min(100, st.level * 100));
      const peakPct = Math.max(0, Math.min(98, st.peak * 100));
      if (fillEl) fillEl.style.height = `${lvlPct.toFixed(1)}%`;
      if (peakEl) {
        peakEl.style.bottom = `${peakPct.toFixed(1)}%`;
        peakEl.style.opacity = st.peak > 0.04 ? '1' : '0';
      }
      if (scribbleEl) scribbleEl.classList.toggle('is-hit', st.level > 0.08);

      // Smooth ballistic decay (~180ms falloff, ~420ms peak hold)
      st.level *= 0.84;
      if (st.level < 0.01) st.level = 0;
      if (nowMs - st.peakAt > 420) {
        st.peak *= 0.90;
        if (st.peak < 0.01) st.peak = 0;
      }
    });
  }

  analogVuRafId = requestAnimationFrame(tickAnalogMeters);
}

function initStudioOneConsoleControls() {
  const btnAddBus = document.getElementById('btnAddBusGroup');
  if (btnAddBus) {
    btnAddBus.onclick = async () => {
      const num = (appState.busGroups?.length || 0) + 1;
      const name = await showPromptModal({
        title: 'Create New Bus Group',
        defaultValue: `BUS ${num}`,
        placeholder: 'e.g. Drum Bus, Shells, Cymbals...'
      });
      if (!name || !name.trim()) return;
      if (!Array.isArray(appState.busGroups)) appState.busGroups = [];
      appState.busGroups.push({
        id: 'bus_' + Date.now(),
        name: name.trim(),
        gain: 1.0,
        pan: 0,
        mute: false,
        solo: false,
        reverbSend: 0,
        reverbMuted: false,
        inserts: createEmptyInsertChainState()
      });
      engine.initAudio();
      engine.syncBusGroups(appState.busGroups);
      renderMixer();
      saveStateNow();
      showToast(`Created Bus Group "${name.trim()}"`, 'success', 1600);
    };
  }

  // Select MAIN OUT strip for Top EQ & Comp
  const masterIdHead = document.querySelector('#s1MasterStrip .s1-ch-identity');
  const btnSelMaster = document.getElementById('btnSelectMasterStrip');
  const btnMasterQEq = document.getElementById('btnMasterQuickEq');
  const btnMasterQComp = document.getElementById('btnMasterQuickComp');
  if (masterIdHead) masterIdHead.onclick = () => selectMixerTarget('main', 'main');
  if (btnSelMaster) btnSelMaster.onclick = () => selectMixerTarget('main', 'main');

  if (btnMasterQEq) {
    btnMasterQEq.onclick = () => {
      if (activeMixerTarget.type === 'main') {
        appState.analogMasterBus.eq.inserted = true;
        appState.analogMasterBus.eq.enabled = !appState.analogMasterBus.eq.enabled;
        commitInsertChainUpdate('main', 'main', true);
      } else {
        selectMixerTarget('main', 'main');
      }
    };
  }
  if (btnMasterQComp) {
    btnMasterQComp.onclick = () => {
      if (activeMixerTarget.type === 'main') {
        appState.analogMasterBus.comp.inserted = true;
        appState.analogMasterBus.comp.enabled = !appState.analogMasterBus.comp.enabled;
        commitInsertChainUpdate('main', 'main', true);
      } else {
        selectMixerTarget('main', 'main');
      }
    };
  }

  const btnMasterStripPwr = document.getElementById('btnMasterStripPower');
  if (btnMasterStripPwr) {
    btnMasterStripPwr.onclick = () => {
      appState.analogMasterBus.enabled = !appState.analogMasterBus.enabled;
      commitInsertChainUpdate('main', 'main', true);
    };
  }

  // --- TOP 2-COLUMN LIVE EQ & COMPRESSOR BINDINGS ---
  const mutateActiveTarget = (mod, fn, persist = false) => {
    const { type, id } = activeMixerTarget;
    const st = getInsertChainState(type, id);
    if (!st || !st[mod]) return;
    st.enabled = true;
    st[mod].inserted = true;
    st[mod].enabled = true;
    fn(st[mod], st);
    commitInsertChainUpdate(type, id, persist);
  };

  const btnTopEq = document.getElementById('btnTopEqToggle');
  if (btnTopEq) {
    btnTopEq.onclick = () => {
      const { type, id } = activeMixerTarget;
      const st = getInsertChainState(type, id);
      if (!st) return;
      const currentlyOn = Boolean(st.enabled && st.eq.inserted && st.eq.enabled);
      st.enabled = true;
      st.eq.inserted = true;
      st.eq.enabled = !currentlyOn;
      commitInsertChainUpdate(type, id, true);
    };
  }

  const selTopEqPre = document.getElementById('selTopEqPreset');
  if (selTopEqPre) {
    selTopEqPre.onchange = (e) => {
      const p = EQ_PRESETS[e.target.value];
      if (!p) return;
      mutateActiveTarget('eq', (eq) => Object.assign(eq, p), true);
      e.target.value = '';
    };
  }

  const bindTopSelect = (elId, mod, key, isNum = true) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.onchange = (e) => {
      mutateActiveTarget(mod, (m) => {
        m[key] = isNum ? parseFloat(e.target.value) : e.target.value;
      }, true);
    };
  };

  const bindTopRange = (elId, mod, key) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.oninput = (e) => {
      mutateActiveTarget(mod, (m) => {
        m[key] = parseFloat(e.target.value);
      }, false);
    };
    el.onchange = () => saveState();
  };

  bindTopSelect('selTopEqLowFreq', 'eq', 'lowFreq', true);
  bindTopSelect('selTopEqHighFreq', 'eq', 'highFreq', true);
  bindTopRange('rngTopEqLowBoost', 'eq', 'lowBoost');
  bindTopRange('rngTopEqLowAtten', 'eq', 'lowAtten');
  bindTopRange('rngTopEqMidFreq', 'eq', 'midFreq');
  bindTopRange('rngTopEqMidGain', 'eq', 'midGain');
  bindTopRange('rngTopEqHighGain', 'eq', 'highGain');

  const btnTopClr = document.getElementById('btnTopColorToggle');
  if (btnTopClr) {
    btnTopClr.onclick = () => {
      const { type, id } = activeMixerTarget;
      const st = getInsertChainState(type, id);
      if (!st) return;
      const currentlyOn = Boolean(st.enabled && st.color.inserted && st.color.enabled);
      st.enabled = true;
      st.color.inserted = true;
      st.color.enabled = !currentlyOn;
      commitInsertChainUpdate(type, id, true);
    };
  }
  bindTopSelect('selTopColorMode', 'color', 'mode', false);
  bindTopRange('rngTopColorDrive', 'color', 'drive');

  const btnTopComp = document.getElementById('btnTopCompToggle');
  if (btnTopComp) {
    btnTopComp.onclick = () => {
      const { type, id } = activeMixerTarget;
      const st = getInsertChainState(type, id);
      if (!st) return;
      const currentlyOn = Boolean(st.enabled && st.comp.inserted && st.comp.enabled);
      st.enabled = true;
      st.comp.inserted = true;
      st.comp.enabled = !currentlyOn;
      commitInsertChainUpdate(type, id, true);
    };
  }

  const selTopCompPre = document.getElementById('selTopCompPreset');
  if (selTopCompPre) {
    selTopCompPre.onchange = (e) => {
      const p = COMP_PRESETS[e.target.value];
      if (!p) return;
      mutateActiveTarget('comp', (comp) => Object.assign(comp, p), true);
      e.target.value = '';
    };
  }

  bindTopRange('rngTopCompThresh', 'comp', 'threshold');
  bindTopRange('rngTopCompKnee', 'comp', 'knee');
  bindTopRange('rngTopCompMakeup', 'comp', 'makeupDb');
  bindTopRange('rngTopCompMix', 'comp', 'mix');

  const bindTopPills = (grpId, key) => {
    document.querySelectorAll(`#${grpId} .analog-pill`).forEach((btn) => {
      btn.onclick = () => {
        mutateActiveTarget('comp', (comp) => {
          comp[key] = parseFloat(btn.dataset.val);
        }, true);
      };
    });
  };
  bindTopPills('grpTopCompRatio', 'ratio');
  bindTopPills('grpTopCompAttack', 'attackMs');
  bindTopPills('grpTopCompRelease', 'releaseMs');

  const btnFxMute = document.getElementById('btnFxReverbMute');
  if (btnFxMute) {
    btnFxMute.onclick = () => {
      if (!appState.fxReverb) appState.fxReverb = { returnVol: engine.reverbReturnVol, decaySec: engine.reverbDecaySec, muted: false };
      appState.fxReverb.muted = !appState.fxReverb.muted;
      btnFxMute.classList.toggle('is-muted', appState.fxReverb.muted);
      engine.setReverbParams({ muted: appState.fxReverb.muted });
      saveStateNow();
    };
  }

  const btnVstClose = document.getElementById('btnVstClose');
  if (btnVstClose) btnVstClose.onclick = closeVstPluginWindow;

  const vstBd = document.getElementById('vstPluginBackdrop');
  if (vstBd) {
    vstBd.onclick = (e) => {
      if (e.target === vstBd) closeVstPluginWindow();
    };
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeVst) closeVstPluginWindow();
  });

  if (!analogVuRafId) {
    analogVuRafId = requestAnimationFrame(tickAnalogMeters);
  }
}

initStudioOneConsoleControls();

const BUNDLED_KITS = [
  { id: 'ad2_gm_live',    name: 'Standard Kit',   basePath: './kits/ad2-gm-live',    version: 7 },
  { id: 'ad2_acoustic',   name: 'Acoustic Kit',   basePath: './kits/ad2-acoustic',   version: 3 },
  { id: 'ad2_jazz',       name: 'Jazz Kit',       basePath: './kits/ad2-jazz',       version: 3 },
  { id: 'ad2_rock',       name: 'Rock Kit',       basePath: './kits/ad2-rock',       version: 3 },
  { id: 'ad2_soul',       name: 'Soul Kit',       basePath: './kits/ad2-soul',       version: 3 },
  { id: 'ad2_electronic', name: 'Electronic Kit', basePath: './kits/ad2-electronic', version: 3 }
];

let cachedAudioAssets = [];
const pendingBundledKitLoads = new Map();

async function loadBundledKitRecord(kitId, basePath, fallbackName = 'Standard Kit') {
  try {
    const manifestRes = await fetch(`${basePath}/kit-manifest.json`);
    if (!manifestRes.ok) return null;
    const manifest = await manifestRes.json();

    const uniqueFiles = new Set();
    Object.values(manifest.lanes || {}).forEach((laneCfg) => {
      (laneCfg.layers || []).forEach((layer) => {
        (layer.files || []).forEach((fn) => uniqueFiles.add(fn));
      });
    });

    const filesMap = {};
    await Promise.all(
      Array.from(uniqueFiles).map(async (fileName) => {
        const fetchUrl = fileName.startsWith('../')
          ? `./kits/${fileName.slice(3)}`
          : `${basePath}/${encodeURIComponent(fileName)}`;
        const res = await fetch(fetchUrl);
        if (res.ok) {
          filesMap[fileName] = await res.arrayBuffer();
        }
      })
    );

    if (Object.keys(filesMap).length === 0) return null;
    return {
      type: 'kit',
      kitId,
      name: manifest.kitName || fallbackName,
      manifest,
      files: filesMap
    };
  } catch {
    return null;
  }
}

async function ensureBundledKitLoaded(kitId, { silent = false } = {}) {
  const kitDef = BUNDLED_KITS.find((k) => k.id === kitId);
  if (!kitDef) return true;

  const existingIdx = cachedAudioAssets.findIndex((a) => a.type === 'kit' && a.kitId === kitId);
  const existingAsset = existingIdx >= 0 ? cachedAudioAssets[existingIdx] : null;
  const existingVer = existingAsset?.manifest?.version || 0;
  const hasLayers = Object.keys(engine.kitsLibrary[kitId]?.layers || {}).length > 0;

  if (existingAsset && existingVer >= kitDef.version && existingAsset.name === kitDef.name) {
    if (!hasLayers && engine.ctx && existingAsset.manifest && existingAsset.files) {
      const decodedLayers = await engine.decodeKitManifest(existingAsset.manifest, existingAsset.files);
      engine.kitsLibrary[kitId] = { name: kitDef.name, layers: decodedLayers };
    }
    return true;
  }

  if (pendingBundledKitLoads.has(kitId)) {
    return pendingBundledKitLoads.get(kitId);
  }

  const loadPromise = (async () => {
    if (!silent) {
      showToast(`Loading ${kitDef.name}...`, 'info', 2200);
    }
    const bundled = await loadBundledKitRecord(kitDef.id, kitDef.basePath, kitDef.name);
    if (!bundled) {
      if (!silent) showToast(`Failed to load ${kitDef.name}`, 'error', 2600);
      return false;
    }
    try {
      await storage.saveKitAsset(kitDef.id, bundled);
    } catch {}
    const idx = cachedAudioAssets.findIndex((a) => a.type === 'kit' && a.kitId === kitDef.id);
    if (idx >= 0) {
      cachedAudioAssets[idx] = bundled;
    } else {
      cachedAudioAssets.push(bundled);
    }
    if (engine.ctx) {
      const decodedLayers = await engine.decodeKitManifest(bundled.manifest, bundled.files);
      engine.kitsLibrary[kitDef.id] = { name: bundled.name, layers: decodedLayers };
    } else {
      engine.kitsLibrary[kitDef.id] = { name: bundled.name, layers: {} };
      engine.queueSavedAudioAssets(cachedAudioAssets);
    }
    return true;
  })();

  pendingBundledKitLoads.set(kitId, loadPromise);
  try {
    return await loadPromise;
  } finally {
    pendingBundledKitLoads.delete(kitId);
  }
}

(async function init() {
  let saved = null;
  let savedAssets = [];
  try {
    [saved, savedAssets] = await Promise.all([
      storage.loadAppState(),
      storage.loadAllAudioAssets()
    ]);
  } catch (err) {
    console.warn('IndexedDB unavailable, starting with default state:', err);
  }

  if (saved && saved.rhythms?.length) {
    // Bumping this version regenerates the built-in seed rhythms (r1..rN) with the
    // current drummer generator output while preserving user-created rhythms,
    // setlists and pedal bindings. v6 re-renders every preset with the realism
    // pass: musical ghost-note runs, true salsa cowbell clave, and the authentic
    // reggaeton dembow backbeat. v7 snaps fill toms / rolling snare onto clean
    // sampling-layer velocities so tom fills follow the kit's layers naturally.
    // v8 zeroes note offsets + default humanize so presets sit strictly on-grid.
    // v9 swaps the Thai bank for 9 authentic Thai genres (Bighin, Borelo, Isan,
    // Sam Cha relaxed/energetic, Ramwong 2/4, Ma Yong, Talung, Guaracha).
    // v10 re-numbers every preset in consecutive category order (1 Thai 2 Pop…).
    // v11 makes every variation (var1-4) a 4-bar section.
    // v12 imports the EZ-based bank (39 rhythms across pop/rock/metal/funk/
    //     hiphop/reggae/latin…) via GM_NOTE_TO_LANE with hi-hat on the correct
    //     lane (notes 60-65 = hhc/hho, NOT cowbell), fills/intros/endings = 1 bar,
    //     variations = 4 bars so the crash lands on beat 1 of the next bar.
    // v14 expands the bank from 39 to 56 rhythms (Indie/Dream Pop, 12/8 & 6/8,
    //     Swing Punk, Classic Hard Rock, Upbeat Metal, Funk Swing, Slow R&B,
    //     Old-School/Downbeat Hip-Hop, Latin 4/4, Reggaeton Drop, Trainbeat 2/4,
    //     12/8 Blues, Twist, Swing Reggae) so every category tab has variety.
    // v15 adds GM percussion (Cowbell GM56, Tambourine GM54) to needed grooves.
    // v16 = strict General MIDI drum map: hi-hat = 42/44/46 ONLY, and dedicated percussion
    //     lanes carry REAL sounds from SoulCiety — congas (GM62-64), bongos (GM60/61),
    //     shaker (GM70), cowbell (GM56), tambourine (GM54) — injected into Latin/World/
    //     LatinDance/Soul-Funk grooves that genuinely need them.
    // v17 extends percussion to Disco (shaker), Hip-Hop (congas/bongos/cowbell),
    //     Afro Beat (congas/bongos/shaker), Neo Soul (tamb/shaker), Funk Swing
    //     (cowbell/tamb), Slow R&B (shaker), and adds shaker to Funk/Jazz-Funk.
    // v19: Full professional drummer audit & upgrade across all 76 seed rhythms:
    //      fixes grooves/crashes/chokes/BPM/meters, upgrades style-specific Intros/Fills/Endings,
    //      places Intro resolve crashes at the very last step, and adds 8 missing signature styles.
    // v20: new rudiment/linear fill library (varied fills per rhythm).
    // v21: authentic groove-locked fills for Ska Beat (r33), Reggae One Drop (r34), and Swing Reggae (r56).
    const SEED_VERSION = 21;
    if ((saved.seedVersion ?? 1) < SEED_VERSION) {
      // Keep only user-created rhythms (ids like 'r_<timestamp>'); replace all seed rhythms (r1..rN)
      const userRhythms = saved.rhythms.filter((r) => !/^r\d+$/.test(r.id));
      const freshSeeds = initialRhythms.map((r) => JSON.parse(JSON.stringify(r)));
      saved.rhythms = [...freshSeeds, ...userRhythms];
      saved.seedVersion = SEED_VERSION;
      if (!saved.rhythms.some((r) => r.id === saved.activeRhythmId)) {
        saved.activeRhythmId = saved.rhythms[0].id;
      }
    }

    // Rename legacy default setlist & mixer-preset names to English. Exact match only,
    // so user-renamed items are never touched.
    const legacyNames = {
      'รอบค่ำ (เซตหลัก)': 'Evening Gig (Main Set)',
      'ลูกทุ่ง / งานเลี้ยง': 'Lukthung / Party',
      'ค่ามาตรฐาน (Studio)': 'Studio Default'
    };
    (saved.setlists || []).forEach((s) => {
      if (legacyNames[s.name]) s.name = legacyNames[s.name];
    });
    (saved.mixerPresets || []).forEach((p) => {
      if (legacyNames[p.name]) p.name = legacyNames[p.name];
    });

    appState = { ...appState, ...saved };
    appState.rhythms = appState.rhythms.map(ensureRhythmSections);
    if (saved.pedalBindings) {
      pedal.bindings = { ...pedal.bindings, ...saved.pedalBindings };
    }
    saveStateNow();
  }

  const allAssets = Array.isArray(savedAssets) ? [...savedAssets] : [];
  cachedAudioAssets = allAssets;

  // Register all 6 bundled kits in display order so every kit is immediately selectable in dropdowns
  BUNDLED_KITS.forEach((kitDef) => {
    const cached = allAssets.find((a) => a.type === 'kit' && a.kitId === kitDef.id);
    if (cached) cached.name = kitDef.name;
    if (!engine.kitsLibrary[kitDef.id]) {
      engine.kitsLibrary[kitDef.id] = { name: kitDef.name, layers: {} };
    } else {
      engine.kitsLibrary[kitDef.id].name = kitDef.name;
    }
  });

  if (!appState.activeKitId || appState.activeKitId === 'synth_default') {
    appState.activeKitId = 'ad2_gm_live';
  }
  engine.activeKitId = appState.activeKitId;
  const restoredMeta = appState.sampleMeta || appState.globalStageMix?.sampleMeta;
  if (restoredMeta && typeof restoredMeta === 'object') {
    engine.sampleMeta = JSON.parse(JSON.stringify(restoredMeta));
  }
  appState.analogMasterBus = normalizeAnalogBusState(appState.analogMasterBus, true);
  if (!Array.isArray(appState.busGroups)) appState.busGroups = [];
  if (!appState.fxReverb) appState.fxReverb = { returnVol: 0.35, decaySec: 1.6, muted: false };
  engine.setAnalogBusState(appState.analogMasterBus);
  engine.syncBusGroups(appState.busGroups);
  engine.setReverbParams(appState.fxReverb);
  const elFxDecay = document.getElementById('rngRevDecay');
  const elFxRet = document.getElementById('rngRevReturn');
  const elFxMute = document.getElementById('btnFxReverbMute');
  if (elFxDecay) elFxDecay.value = String(appState.fxReverb.decaySec);
  if (elFxRet) elFxRet.value = String(appState.fxReverb.returnVol);
  if (document.getElementById('valRevDecay')) document.getElementById('valRevDecay').textContent = `${Number(appState.fxReverb.decaySec).toFixed(1)}s`;
  if (document.getElementById('valRevReturn')) document.getElementById('valRevReturn').textContent = `${Math.round(appState.fxReverb.returnVol * 100)}%`;
  if (elFxMute) elFxMute.classList.toggle('is-muted', Boolean(appState.fxReverb.muted));
  if (allAssets.length) {
    engine.queueSavedAudioAssets(allAssets);
  }
  engine.setRhythm(getActiveRhythm());
  renderAll();

  // Restore previously loaded MIDI song playlist from IndexedDB (survives PWA refresh)
  allAssets.filter((a) => a.type === 'midiSong' && a.buffer).forEach((asset) => {
    try {
      const song = midiPlayer.loadSong(asset.buffer, asset.name);
      midiPlaylist.push({ id: asset.id, name: asset.name, buffer: asset.buffer, song });
    } catch {
      // Skip corrupted MIDI entry silently
    }
  });
  if (midiPlaylist.length) {
    activeMidiSongId = midiPlaylist[midiPlaylist.length - 1].id;
    const lastItem = midiPlaylist[midiPlaylist.length - 1];
    updateMidiHeaderUI(lastItem.song);
    renderMidiPlaylist();
  }

  // Initialize Google Drive MIDI Sync & Offline Library
  driveMidi = new DriveMidiManager({
    storage,
    isAudioPlaying: () => Boolean(engine.isPlaying || midiPlayer.isPlaying),
    notify: (msg, type = 'info') => showToast(msg, type),
    getActiveId: () => activeMidiSongId,
    onOpenSetup: () => {
      switchPage('studio');
      selectSetupSubtab('settings');
    },
    onPlayMidi: (id, buffer, name) => {
      try {
        activeMidiSongId = id;
        const song = midiPlayer.loadSong(buffer, name);
        updateMidiHeaderUI(song);
        renderMidiPlaylist();
        if (engine.isPlaying) engine.stop();
        midiPlayer.play();
        syncTransportUI();
      } catch (err) {
        showToast(`Could not play ${name}: ${err.message}`, 'error');
      }
    }
  });
  await driveMidi.init();

  // Initialize PWA offline service worker, automatic update notifier & iPad Home Screen install gate
  initPwaAndUpdater({
    isLivePlaying: () => Boolean(engine.isPlaying || midiPlayer.isPlaying),
    notify: (msg, type = 'info', ms = 2800) => showToast(msg, type, ms)
  });

  // Auto-load or upgrade the active bundled kit (and rename Standard Kit v6 in IndexedDB if needed)
  const activeKitDef = BUNDLED_KITS.find((k) => k.id === appState.activeKitId) || BUNDLED_KITS[0];
  const existingActiveIdx = cachedAudioAssets.findIndex((a) => a.type === 'kit' && a.kitId === activeKitDef.id);
  const existingActiveVer = existingActiveIdx >= 0 ? (cachedAudioAssets[existingActiveIdx]?.manifest?.version || 0) : 0;
  const existingActiveName = existingActiveIdx >= 0 ? cachedAudioAssets[existingActiveIdx]?.name : '';
  if (existingActiveVer < activeKitDef.version || existingActiveName !== activeKitDef.name) {
    const ok = await ensureBundledKitLoaded(activeKitDef.id, { silent: true });
    if (ok) {
      if (!appState.activeKitId || appState.activeKitId === 'synth_default') {
        appState.activeKitId = activeKitDef.id;
        engine.activeKitId = activeKitDef.id;
      }
      engine.applyKit(appState.activeKitId);
      renderMixerTopControls();
      renderMixer();
      saveStateNow();
    }
  } else if (appState.activeKitId === 'synth_default') {
    appState.activeKitId = 'ad2_gm_live';
    engine.activeKitId = 'ad2_gm_live';
    renderMixerTopControls();
  }
})();
