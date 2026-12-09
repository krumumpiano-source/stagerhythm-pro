import {
  StorageManager,
  createDefaultRhythm,
  createDefaultMixerPreset,
  createFactoryMixerPresets,
  createDefaultEq4,
  ensureChannelEq,
  ensureRhythmSections,
  CUT_SLOPE_STAGES,
  normalizeCutSlope,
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
  EQ_PRESETS,
  createEmptyInsertChainState,
  normalizeAnalogBusState
} from './analog-bus.js';
import { buildStagePackage, normalizeVelocityPreset, parseStagePackage } from '../shared/schema.js';

/**
 * Stage Package bridge (Common UX Standard, Layer 3) —
 * ส่ง velocity preset + kit + master vol ระหว่าง Rhythm Box <-> SoulCiety
 * เป็นไฟล์ .json (ข้าม origin ได้) ดู shared/schema.js
 */
document.getElementById('btnStagePackExport')?.addEventListener('click', () => {
  const master = Number(document.getElementById('rngLiveMaster')?.value ?? NaN);
  const pkg = buildStagePackage({
    exportedFrom: 'rhythm-box',
    kit: { id: engine?.activeKitId, name: engine?.kitsLibrary?.[engine?.activeKitId]?.name || engine?.activeKitId || '' },
    velocityPreset: (liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID) ? liveVelocityPreset : null,
    masterDrumVol: Number.isFinite(master) ? master : null
  });
  const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'stage-rhythm-package.json';
  a.click();
  showToast('🎛 ส่ง Stage Package ไป SoulCiety แล้ว (ดาวน์โหลดไฟล์แล้ว)', 'success', 2400);
});

document.getElementById('btnStagePackImport')?.addEventListener('click', () => {
  document.getElementById('inpStagePackImport')?.click();
});

document.getElementById('inpStagePackImport')?.addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    const res = parseStagePackage(await f.text());
    if (!res.ok) { showToast(res.error, 'error', 2600); return; }
    const pkg = res.package;

    // 1) Velocity preset
    if (pkg.velocityPreset) {
      const imported = normalizeVelocityPreset(pkg.velocityPreset);
      if (!imported) { showToast('เวโลซิตี้ใน Package ใช้ไม่ได้', 'error', 2400); return; }
      if (customVelocityPresets) {
        const existing = customVelocityPresets.find((p) => p.id === imported.id);
        if (existing) { existing.grid = imported.grid; existing.name = imported.name; existing.description = imported.description; }
        else customVelocityPresets.push(imported);
        saveCustomVelocityPresets(customVelocityPresets);
      }
      if (typeof populateVelocityPresetSelects === 'function') populateVelocityPresetSelects();
      if (typeof applyActiveVelocityPreset === 'function') applyActiveVelocityPreset(imported.id, { notify: true });
    }

    // 2) Master drum volume
    const rngMaster = document.getElementById('rngLiveMaster');
    if (rngMaster && pkg.masterDrumVol != null) {
      rngMaster.value = String(Math.min(1.5, Math.max(0, pkg.masterDrumVol)));
      rngMaster.dispatchEvent(new Event('input'));
      rngMaster.dispatchEvent(new Event('change'));
    }
    showToast(`นำเข้า Stage Package แล้ว${pkg.kit?.name ? ' — kit: ' + pkg.kit.name : ''}`, 'success', 2600);
  } catch (err) {
    showToast(`อ่าน Stage Package ไม่สำเร็จ: ${err.message}`, 'error', 2600);
  }
});

/**
 * Ending Crash (Phase 2) — วางฉาบปิดท้ายบาร์สุดท้ายของ section
 * ให้เสียงฉาบทอดเข้าจังหวะ 1 ของบาร์ถัดไป (กดซ้ำ = ลบ)
 */
function addEndingCrash() {
  const r = getActiveRhythm();
  if (!r) return;
  const secKey = appState.editingSection;
  const secObj = r.sections[secKey];
  if (!secObj) return;
  const stepsPerBar = getStepsPerBar(secObj.beats || 4);
  const lastStep = Math.max(0, ((secObj.bars || 1) * stepsPerBar) - 1);
  const laneId = 'crash';
  const exists = secObj.notes.some((n) => n.laneId === laneId && n.step === lastStep);
  if (!exists) {
    pushStudioUndo('Add ending crash');
    secObj.notes.push({ step: lastStep, laneId, vel: 120, offsetMs: 0 });
  } else {
    pushStudioUndo('Remove ending crash');
    secObj.notes = secObj.notes.filter((n) => !(n.laneId === laneId && n.step === lastStep));
  }
  markRhythmDirty();
  if (typeof updateSectionLabels === 'function') updateSectionLabels();
  if (typeof renderDrumGrid === 'function') renderDrumGrid();
  engine?.previewSample?.(laneId, 0.94);
}
document.getElementById('btnEndingCrash')?.addEventListener('click', addEndingCrash);

import {
  applyGrooveFormula,
  parseAndSliceMidi,
  inspectMidiFile,
  classifySectionFromPath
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
import { T2F_ROLES, findMatchingRhythms } from './tap2find.js';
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
  seedVersion: 22,
  rhythms: initialRhythms,
  activeRhythmId: 'r1',
  editingSection: 'var1',
  setlists: [
    { id: 'sl1', name: 'Gig Mix (Main Set)', items: ['r1', 'r7', 'r11', 'r2'] },
    { id: 'sl2', name: 'Party Mix', items: ['r1', 'r8', 'r11', 'r5'] }
  ],
  activeSetlistId: 'sl1',
  setlistIndex: 0,
  mixerPresets: createFactoryMixerPresets(),
  activeMixerPresetId: 'mp_default',
  activeKitId: 'ad2_gm_live',
  globalStageMix: null,
  sampleMeta: {},
  busGroups: [],
  fxReverb: {
    returnVol: 0.35,
    decaySec: 1.6,
    preDelayMs: 18,
    damping: 35,
    muted: false,
    eq: {
      eqBypass: false,
      hpfEnabled: true,
      hpfFreq: 180,
      eq: [
        { enabled: true, type: 'lowshelf',  freq: 120,  gain: -2.0, q: 0.7 },
        { enabled: true, type: 'peaking',   freq: 450,  gain: -1.5, q: 1.4 },
        { enabled: true, type: 'peaking',   freq: 2800, gain: 1.0,  q: 1.4 },
        { enabled: true, type: 'highshelf', freq: 8000, gain: -1.5, q: 0.7 }
      ]
    }
  },
  masterEq: ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 }),
  analogMasterBus: normalizeAnalogBusState(DEFAULT_ANALOG_BUS_STATE, true),
  pedalBindings: {},
  rhythmSongs: {}
};

let activeRailTab = 'bank'; // 'bank' | 'setlist' | 'midi'
let styleBankScope = 'factory'; // 'factory' | 'user'

function isUserRhythm(r) {
  if (!r) return false;
  return Boolean(r.isUser || !/^r\d+$/.test(String(r.id || '')));
}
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

// Explicit Rhythm Save / Dirty State (never auto-save rhythm edits until user clicks Save)
let isRhythmDirty = false;
let lastSavedRhythmSnapshot = null; // { rhythmId, data }

function buildPersistableAppState() {
  if (!isRhythmDirty || !lastSavedRhythmSnapshot) return appState;
  return {
    ...appState,
    rhythms: appState.rhythms.map((r) =>
      r.id === lastSavedRhythmSnapshot.rhythmId ? lastSavedRhythmSnapshot.data : r
    )
  };
}

function syncRhythmSaveButtonsUI() {
  const saveBtn = document.getElementById('btnSaveRhythmEdits');
  const revBtn = document.getElementById('btnRevertRhythmEdits');
  if (saveBtn) {
    saveBtn.disabled = !isRhythmDirty;
    saveBtn.classList.toggle('btn-go', isRhythmDirty);
    saveBtn.textContent = isRhythmDirty ? '💾 บันทึก*' : '💾 Saved';
  }
  if (revBtn) {
    revBtn.classList.toggle('is-hidden', !isRhythmDirty);
  }
}

function captureSavedRhythmSnapshot(r = null) {
  const target = r || getActiveRhythm();
  if (!target) return;
  lastSavedRhythmSnapshot = {
    rhythmId: target.id,
    data: JSON.parse(JSON.stringify(target))
  };
  isRhythmDirty = false;
  syncRhythmSaveButtonsUI();
}

function markRhythmDirty() {
  const r = getActiveRhythm();
  if (!r) return;
  if (!lastSavedRhythmSnapshot || lastSavedRhythmSnapshot.rhythmId !== r.id) {
    lastSavedRhythmSnapshot = { rhythmId: r.id, data: JSON.parse(JSON.stringify(r)) };
  }
  isRhythmDirty = true;
  syncRhythmSaveButtonsUI();
}

function commitRhythmEdits() {
  const r = getActiveRhythm();
  if (!r) return;
  isRhythmDirty = false;
  lastSavedRhythmSnapshot = {
    rhythmId: r.id,
    data: JSON.parse(JSON.stringify(r))
  };
  syncRhythmSaveButtonsUI();
  saveStateNow();
  showToast(`💾 บันทึกจังหวะ "${r.name}" เรียบร้อย`, 'success', 1800);
}

function revertRhythmEdits({ silent = false } = {}) {
  if (!isRhythmDirty || !lastSavedRhythmSnapshot) return;
  const snap = lastSavedRhythmSnapshot;
  const idx = appState.rhythms.findIndex((item) => item.id === snap.rhythmId);
  if (idx >= 0) {
    const restored = ensureRhythmSections(JSON.parse(JSON.stringify(snap.data)));
    appState.rhythms[idx] = restored;
    if (appState.activeRhythmId === restored.id) {
      engine.setRhythm(restored, { preserveTempo: engine.tempoLock });
    }
  }
  isRhythmDirty = false;
  syncRhythmSaveButtonsUI();
  renderStudioEditor();
  updateSectionLabels();
  if (!silent) {
    showToast('↩ ยกเลิกการแก้ไขที่ยังไม่บันทึกแล้ว', 'info', 1600);
  }
}

// Debounced IndexedDB save
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storage.saveAppState(buildPersistableAppState()).catch(() => {});
  }, 350);
}
function saveStateNow() {
  clearTimeout(saveTimer);
  storage.saveAppState(buildPersistableAppState()).catch(() => {});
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
    if (isGridActive && engine.isPlaying && engine.currentSection !== appState.editingSection) {
      appState.editingSection = engine.currentSection;
    }
    renderStudioEditor();
  } else {
    engine.loopEditingSection = false;
    if (isRhythmDirty) {
      showToast('มีการแก้ไขจังหวะที่ยังไม่บันทึก — กลับไปกด 💾 บันทึก* เพื่อบันทึกถาวร', 'info', 2600);
    }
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
    if (isRhythmDirty) {
      showToast('มีการแก้ไขจังหวะที่ยังไม่บันทึก — กลับไปกด 💾 บันทึก* เพื่อบันทึกถาวร', 'info', 2600);
    }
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

function syncStyleBankScopeUI() {
  const bankTab = document.getElementById('railTabBank');
  const titleEl = document.getElementById('leftBayTitle');
  const catBar = document.getElementById('rhythmCategoryBar');
  const isUser = styleBankScope === 'user';

  if (bankTab) {
    bankTab.textContent = isUser ? 'USER' : 'STYLES';
    bankTab.classList.toggle('is-user-scope', isUser);
  }
  if (activeRailTab === 'bank' && titleEl) {
    titleEl.textContent = isUser ? 'USER BANK' : 'STYLE BANK';
  }
  if (catBar) {
    catBar.classList.toggle('is-hidden', isUser);
  }
}

function setStyleBankScope(nextScope) {
  styleBankScope = nextScope === 'user' ? 'user' : 'factory';
  syncStyleBankScopeUI();
  renderRhythmList();
}

document.querySelectorAll('.rail-tab').forEach((tab) => {
  tab.onclick = () => {
    const target = tab.dataset.rail;
    if (target === 'bank' && activeRailTab === 'bank') {
      // Pressing STYLES again toggles between Factory STYLES and USER bank
      setStyleBankScope(styleBankScope === 'factory' ? 'user' : 'factory');
      showToast(
        styleBankScope === 'user'
          ? '👤 โหมด USER Bank (เก็บเฉพาะในเครื่องคุณ)'
          : '🎹 โหมด STYLES (จังหวะมาตรฐาน)',
        'info',
        1500
      );
      return;
    }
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
    if (target === 'bank') syncStyleBankScopeUI();
    syncTransportUI();
  };
});

document.getElementById('btnToggleSetlistEdit').onclick = () => {
  document.getElementById('setlistEditTools').classList.toggle('collapsed');
};

// ===== SETLIST CONTROLS =====
// ===== BOSS DR-880 / MPC 16-PAD LIVE DRUM PADS =====
(function initLiveDrumPads() {
  const DRUMPAD_BANKS = {
    A: [
      { id: 'crash',      name: 'CRASH',       sub: 'CYMBAL',   group: 'cymbal', key: '1' },
      { id: 'ride',       name: 'RIDE',        sub: 'CYMBAL',   group: 'cymbal', key: '2' },
      { id: 'hho',        name: 'HH OPEN',     sub: 'HI-HAT',   group: 'cymbal', key: '3' },
      { id: 'hhp',        name: 'HH PEDAL',    sub: 'HI-HAT',   group: 'cymbal', key: '4' },
      { id: 'tom1',       name: 'TOM 1',       sub: 'HIGH',     group: 'tom',    key: 'Q' },
      { id: 'tom2',       name: 'TOM 2',       sub: 'MID',      group: 'tom',    key: 'W' },
      { id: 'tom3',       name: 'TOM 3',       sub: 'FLOOR',    group: 'tom',    key: 'E' },
      { id: 'cowbell',    name: 'COWBELL',     sub: 'PERC',     group: 'perc',   key: 'R' },
      { id: 'rim',        name: 'RIM / STICK', sub: 'SNARE',    group: 'core',   key: 'A' },
      { id: 'tambourine', name: 'TAMB',        sub: 'PERC',     group: 'perc',   key: 'S' },
      { id: 'shaker',     name: 'SHAKER',      sub: 'PERC',     group: 'perc',   key: 'D' },
      { id: 'ching',      name: 'CHING',       sub: 'THAI',     group: 'thai',   key: 'F' },
      { id: 'kick',       name: 'KICK',        sub: 'BASS',     group: 'core',   key: 'Z' },
      { id: 'snare',      name: 'SNARE',       sub: 'MAIN',     group: 'core',   key: 'X' },
      { id: 'hhc',        name: 'HH CLOSED',   sub: 'HI-HAT',   group: 'cymbal', key: 'C' },
      { id: 'snare',      name: 'SNARE GHOST', sub: 'SOFT',     group: 'core',   key: 'V', velScale: 0.52 }
    ],
    B: [
      { id: 'congas',     name: 'CONGA HI',    sub: 'OPEN',     group: 'perc',   key: '1' },
      { id: 'conga_hi_m', name: 'CONGA HI M',  sub: 'SLAP/MT',  group: 'perc',   key: '2' },
      { id: 'conga_lo',   name: 'CONGA LO',    sub: 'OPEN',     group: 'perc',   key: '3' },
      { id: 'conga_lo_m', name: 'CONGA LO M',  sub: 'MUTE',     group: 'perc',   key: '4' },
      { id: 'bongos',     name: 'BONGO HI',    sub: 'OPEN',     group: 'perc',   key: 'Q' },
      { id: 'bongo_hi_m', name: 'BONGO HI M',  sub: 'MUTE',     group: 'perc',   key: 'W' },
      { id: 'bongo_lo',   name: 'BONGO LO',    sub: 'OPEN',     group: 'perc',   key: 'E' },
      { id: 'bongo_lo_m', name: 'BONGO LO M',  sub: 'MUTE',     group: 'perc',   key: 'R' },
      { id: 'ching',      name: 'ฉิ่ง (CHING)', sub: 'THAI',     group: 'thai',   key: 'A' },
      { id: 'chub',       name: 'ฉับ (CHUB)',   sub: 'THAI',     group: 'thai',   key: 'S' },
      { id: 'chab',       name: 'ฉาบ (CHAB)',   sub: 'THAI',     group: 'thai',   key: 'D' },
      { id: 'gong',       name: 'ฆ้อง (GONG)',  sub: 'THAI',     group: 'thai',   key: 'F' },
      { id: 'cowbell',    name: 'COWBELL',     sub: 'LATIN',    group: 'perc',   key: 'Z' },
      { id: 'tambourine', name: 'TAMB',        sub: 'PERC',     group: 'perc',   key: 'X' },
      { id: 'shaker',     name: 'SHAKER',      sub: 'PERC',     group: 'perc',   key: 'C' },
      { id: 'rim',        name: 'SIDESTICK',   sub: 'RIM',      group: 'core',   key: 'V' }
    ]
  };

  let activeDeckView = 'arranger';
  let activePadBank = 'A';
  let padFullLevel = false;
  let padRepeatMode = 'off';
  const padRepeatTimers = new Map(); // pointerId -> intervalId

  const gridEl = document.getElementById('mpcDrumPadGrid');
  const velTagEl = document.getElementById('padLastVelTag');

  function clearAllPadRepeats() {
    padRepeatTimers.forEach((tid) => clearInterval(tid));
    padRepeatTimers.clear();
  }

  function getRepeatIntervalMs() {
    const bpm = (midiPlayer.isPlaying && midiPlayer.song)
      ? Math.max(40, Math.min(240, midiPlayer.getCurrentBpm() || 120))
      : Math.max(40, Math.min(240, engine.bpm || 120));
    const beatMs = 60000 / bpm;
    if (padRepeatMode === '8') return beatMs / 2;
    if (padRepeatMode === '16') return beatMs / 4;
    if (padRepeatMode === '32') return beatMs / 8;
    if (padRepeatMode === '12') return beatMs / 3;
    return 0;
  }

  function fireDrumPad(padSpec, btnEl, velNorm) {
    engine.initAudio();
    if (engine.ctx && engine.ctx.state === 'suspended') {
      engine.ctx.resume().catch(() => {});
    }
    const scaledVel = Math.max(0.18, Math.min(1.0, velNorm * (padSpec.velScale ?? 1.0)));
    engine.triggerDrum(padSpec.id, scaledVel, engine.ctx.currentTime + 0.002);
    if (velTagEl) velTagEl.textContent = `VEL ${Math.round(scaledVel * 127)}`;
    if (btnEl) {
      btnEl.classList.add('is-hit');
      clearTimeout(btnEl._hitTimer);
      btnEl._hitTimer = setTimeout(() => btnEl.classList.remove('is-hit'), 110);
    }
  }

  function renderDrumPadGrid() {
    if (!gridEl) return;
    clearAllPadRepeats();
    const pads = DRUMPAD_BANKS[activePadBank] || DRUMPAD_BANKS.A;
    gridEl.innerHTML = '';
    pads.forEach((padSpec, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dr880-pad';
      btn.dataset.dpGroup = padSpec.group;
      btn.dataset.dpKey = padSpec.key;
      btn.innerHTML = `
        <div class="dr880-pad-top">
          <span>PAD ${String(idx + 1).padStart(2, '0')}</span>
          <span class="dr880-pad-key">${padSpec.key}</span>
        </div>
        <div class="dr880-pad-name">${padSpec.name}</div>
        <div class="dr880-pad-sub">${padSpec.sub}</div>
      `;

      const computeTouchVel = (ev) => {
        if (padFullLevel) return 0.96;
        const rect = btn.getBoundingClientRect();
        const relY = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
        // Top of pad = hard (1.0), bottom of pad = soft (0.42) — just like MPC touch velocity!
        return 1.0 - relY * 0.58;
      };

      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        btn.setPointerCapture?.(ev.pointerId);
        const v = computeTouchVel(ev);
        fireDrumPad(padSpec, btn, v);

        const repMs = getRepeatIntervalMs();
        if (repMs > 0) {
          if (padRepeatTimers.has(ev.pointerId)) clearInterval(padRepeatTimers.get(ev.pointerId));
          const tid = setInterval(() => fireDrumPad(padSpec, btn, v), Math.max(35, repMs));
          padRepeatTimers.set(ev.pointerId, tid);
        }
      });

      const stopRepeat = (ev) => {
        if (padRepeatTimers.has(ev.pointerId)) {
          clearInterval(padRepeatTimers.get(ev.pointerId));
          padRepeatTimers.delete(ev.pointerId);
        }
      };
      btn.addEventListener('pointerup', stopRepeat);
      btn.addEventListener('pointercancel', stopRepeat);
      gridEl.appendChild(btn);
    });
  }

  // Right Bay view switcher: ARRANGER <-> DRUM PADS
  document.querySelectorAll('.deck-tab').forEach((tab) => {
    tab.onclick = () => {
      activeDeckView = tab.dataset.deckView || 'arranger';
      document.querySelectorAll('.deck-tab').forEach((t) => {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', String(on));
      });
      document.getElementById('deckPadsView')?.classList.toggle('active', activeDeckView === 'arranger');
      document.getElementById('deckDrumPadsView')?.classList.toggle('active', activeDeckView === 'drumpads');
      const titleEl = document.getElementById('rightBayTitle');
      const hintEl = document.getElementById('rightBayHint');
      if (titleEl) titleEl.textContent = activeDeckView === 'drumpads' ? 'DRUM PADS · DR-880' : 'ARRANGER DECK';
      if (hintEl) {
        hintEl.textContent = activeDeckView === 'drumpads'
          ? 'แตะบน=หนัก · ล่าง=เบา · กดค้าง=รัว (เมื่อเปิด REPEAT)'
          : 'กดปุ่มค้างไว้เพื่อแก้ไขแพทเทิร์น';
      }
      if (activeDeckView !== 'drumpads') clearAllPadRepeats();
    };
  });

  // Bank A / B switcher
  document.querySelectorAll('.drumpad-bank-btn').forEach((btn) => {
    btn.onclick = () => {
      activePadBank = btn.dataset.padBank || 'A';
      document.querySelectorAll('.drumpad-bank-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderDrumPadGrid();
    };
  });

  const btnFull = document.getElementById('btnPadFullLevel');
  if (btnFull) {
    btnFull.onclick = () => {
      padFullLevel = !padFullLevel;
      btnFull.classList.toggle('is-on', padFullLevel);
      btnFull.setAttribute('aria-pressed', String(padFullLevel));
    };
  }

  const selRep = document.getElementById('selPadNoteRepeat');
  if (selRep) {
    selRep.onchange = (e) => {
      padRepeatMode = e.target.value || 'off';
      clearAllPadRepeats();
    };
  }

  // Keyboard play when DRUM PADS view is active on Live Stage
  window.addEventListener('keydown', (ev) => {
    if (ev.repeat || activeDeckView !== 'drumpads' || !pageLive?.classList.contains('active')) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const keyUpper = String(ev.key || '').toUpperCase();
    const pads = DRUMPAD_BANKS[activePadBank] || DRUMPAD_BANKS.A;
    const idx = pads.findIndex((p) => p.key === keyUpper);
    if (idx >= 0) {
      ev.preventDefault();
      const btn = gridEl?.children?.[idx] || null;
      fireDrumPad(pads[idx], btn, padFullLevel ? 0.96 : 0.88);
    }
  });

  renderDrumPadGrid();
})();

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

function getSongsForRhythm(rhythmId) {
  if (!appState.rhythmSongs || typeof appState.rhythmSongs !== 'object') {
    appState.rhythmSongs = {};
  }
  const list = appState.rhythmSongs[rhythmId];
  return Array.isArray(list) ? list : [];
}

function selectRhythmForSong(r, song) {
  const targetBpm = Number.isFinite(Number(song?.bpm)) && Number(song.bpm) >= 40 && Number(song.bpm) <= 240
    ? Math.round(Number(song.bpm))
    : null;

  if (engine.isPlaying) {
    if (r.id !== appState.activeRhythmId) {
      engine.queueNextRhythm(r, { useIntro: false });
    }
    if (targetBpm && !engine.tempoLock) {
      engine.setBpm(targetBpm);
      const bpmEl = document.getElementById('bpmValue');
      if (bpmEl) bpmEl.textContent = String(engine.bpm);
    }
    renderRhythmList();
    showToast(
      `🎵 "${song.title}" → คิว "${r.name}" (${targetBpm && !engine.tempoLock ? targetBpm : engine.bpm} BPM${song.key ? ' · ' + song.key : ''})`,
      'success',
      2400
    );
  } else {
    appState.activeRhythmId = r.id;
    engine.setRhythm(r, { preserveTempo: engine.tempoLock });
    if (targetBpm && !engine.tempoLock) {
      engine.setBpm(targetBpm);
    }
    renderAll();
    saveStateNow();
    showToast(
      `🎵 "${song.title}" → เปิด "${r.name}" (${engine.bpm} BPM${song.key ? ' · ' + song.key : ''})`,
      'success',
      2400
    );
  }
}

let songbookActiveRhythmId = null;

function renderRhythmSongsModal() {
  const r = appState.rhythms.find((item) => item.id === songbookActiveRhythmId);
  const titleEl = document.getElementById('rhythmSongsTitle');
  const subEl = document.getElementById('rhythmSongsSub');
  const listEl = document.getElementById('rhythmSongsList');
  const bpmInp = document.getElementById('inpSongBpm');
  if (!r || !listEl) return;

  if (titleEl) titleEl.textContent = `🎵 เพลงที่ใช้จังหวะ "${r.name}"`;
  if (subEl) subEl.textContent = `ค่าเริ่มต้น ${r.bpm} BPM · บันทึกชื่อเพลงไว้ค้นหาและเปิดจังหวะนี้ได้ทันที`;
  if (bpmInp && !bpmInp.value) bpmInp.placeholder = String(r.bpm);

  const songs = getSongsForRhythm(r.id);
  listEl.innerHTML = '';

  if (!songs.length) {
    listEl.innerHTML = `<div class="dim-txt" style="padding:14px;text-align:center;">ยังไม่มีเพลงที่บันทึกไว้สำหรับจังหวะนี้ — พิมพ์ชื่อเพลงด้านบนแล้วกด "+ บันทึกเพลง"</div>`;
    return;
  }

  songs.forEach((song) => {
    const row = document.createElement('div');
    row.className = 'songbook-row';

    const metaParts = [];
    if (song.artist) metaParts.push(song.artist);
    metaParts.push(`${song.bpm || r.bpm} BPM`);
    if (song.key) metaParts.push(`Key ${song.key}`);

    row.innerHTML = `
      <div class="songbook-row-info">
        <span class="songbook-row-title">${escapeHtml(song.title)}</span>
        <span class="songbook-row-sub">${escapeHtml(metaParts.join(' · '))}</span>
      </div>
      <div class="songbook-row-actions">
        <button type="button" class="btn-sm btn-teal btn-load-song">เปิดใช้</button>
        <button type="button" class="btn-sm btn-stop btn-del-song" title="ลบเพลงนี้">✕</button>
      </div>
    `;

    row.querySelector('.btn-load-song').onclick = () => {
      closeRhythmSongsModal();
      selectRhythmForSong(r, song);
    };

    row.querySelector('.btn-del-song').onclick = () => {
      appState.rhythmSongs[r.id] = getSongsForRhythm(r.id).filter((s) => s.id !== song.id);
      if (!appState.rhythmSongs[r.id].length) delete appState.rhythmSongs[r.id];
      renderRhythmSongsModal();
      renderRhythmList();
      saveStateNow();
    };

    listEl.appendChild(row);
  });
}

function openRhythmSongsModal(r) {
  songbookActiveRhythmId = r.id;
  const bd = document.getElementById('rhythmSongsBackdrop');
  const titleInp = document.getElementById('inpSongTitle');
  const artistInp = document.getElementById('inpSongArtist');
  const bpmInp = document.getElementById('inpSongBpm');
  const keyInp = document.getElementById('inpSongKey');
  if (titleInp) titleInp.value = '';
  if (artistInp) artistInp.value = '';
  if (bpmInp) { bpmInp.value = ''; bpmInp.placeholder = String(r.bpm); }
  if (keyInp) keyInp.value = '';
  renderRhythmSongsModal();
  if (bd) bd.classList.add('open');
  setTimeout(() => titleInp?.focus(), 40);
}

function closeRhythmSongsModal() {
  const bd = document.getElementById('rhythmSongsBackdrop');
  if (bd) bd.classList.remove('open');
  songbookActiveRhythmId = null;
}

(function initRhythmSongsModal() {
  const bd = document.getElementById('rhythmSongsBackdrop');
  const closeBtn = document.getElementById('btnCloseRhythmSongs');
  const form = document.getElementById('formAddRhythmSong');

  if (closeBtn) closeBtn.onclick = closeRhythmSongsModal;
  if (bd) {
    bd.onclick = (e) => {
      if (e.target === bd) closeRhythmSongsModal();
    };
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && songbookActiveRhythmId) closeRhythmSongsModal();
  });

  if (form) {
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!songbookActiveRhythmId) return;
      const titleInp = document.getElementById('inpSongTitle');
      const artistInp = document.getElementById('inpSongArtist');
      const bpmInp = document.getElementById('inpSongBpm');
      const keyInp = document.getElementById('inpSongKey');

      const title = (titleInp?.value || '').trim();
      if (!title) return;
      const artist = (artistInp?.value || '').trim();
      const rawBpm = parseInt(bpmInp?.value || '', 10);
      const bpm = Number.isFinite(rawBpm) && rawBpm >= 40 && rawBpm <= 240 ? rawBpm : null;
      const key = (keyInp?.value || '').trim();

      if (!appState.rhythmSongs || typeof appState.rhythmSongs !== 'object') {
        appState.rhythmSongs = {};
      }
      if (!Array.isArray(appState.rhythmSongs[songbookActiveRhythmId])) {
        appState.rhythmSongs[songbookActiveRhythmId] = [];
      }
      appState.rhythmSongs[songbookActiveRhythmId].push({
        id: 'song_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title,
        artist,
        bpm,
        key
      });

      if (titleInp) titleInp.value = '';
      if (artistInp) artistInp.value = '';
      if (bpmInp) bpmInp.value = '';
      if (keyInp) keyInp.value = '';
      renderRhythmSongsModal();
      renderRhythmList();
      saveStateNow();
      showToast(`บันทึกเพลง "${title}" เรียบร้อย`, 'success', 1600);
      titleInp?.focus();
    };
  }
})();

// =========================================================================
// TAP2FIND (TAP / CLICK GROOVE SEARCH)
// =========================================================================
const t2fState = {
  isOpen: false,
  beats: 4,
  bpm: 120,
  mode: 'idle', // 'idle' | 'rec' | 'play'
  pattern: {
    kick: new Set(),
    snare: new Set(),
    hat: new Set(),
    perc: new Set(),
    tom: new Set()
  },
  timerId: null,
  barStartAudioTime: 0,
  currentStep: 0,
  nextStepTime: 0,
  previewingRhythmId: null
};

function clearT2fPattern() {
  T2F_ROLES.forEach((r) => t2fState.pattern[r.id].clear());
}

function stopT2fTransport() {
  t2fState.mode = 'idle';
  if (t2fState.timerId) {
    clearInterval(t2fState.timerId);
    t2fState.timerId = null;
  }
  document.querySelectorAll('#t2fGridTable .t2f-cell.playhead').forEach((c) => c.classList.remove('playhead'));
  const recBtn = document.getElementById('btnT2fRec');
  const playBtn = document.getElementById('btnT2fPlay');
  if (recBtn) {
    recBtn.classList.remove('is-recording');
    recBtn.textContent = '🔴 Record / Tap';
  }
  if (playBtn) {
    playBtn.classList.remove('playing');
    playBtn.textContent = '▶ Play Loop';
  }
}

function stopT2fRhythmPreview() {
  if (t2fState.previewingRhythmId) {
    t2fState.previewingRhythmId = null;
    if (engine.isPlaying) engine.stop();
    engine.setRhythm(getActiveRhythm(), { preserveTempo: engine.tempoLock });
    syncTransportUI();
    document.getElementById('btnT2fStopPreview')?.classList.add('is-hidden');
  }
}

function startT2fTransport(mode) {
  stopT2fRhythmPreview();
  if (engine.isPlaying) {
    engine.stop();
    syncTransportUI();
  }
  engine.initAudio();
  if (engine.ctx && engine.ctx.state === 'suspended') {
    engine.ctx.resume().catch(() => {});
  }

  stopT2fTransport();
  t2fState.mode = mode;
  t2fState.currentStep = 0;
  const now = engine.ctx ? engine.ctx.currentTime : 0;
  t2fState.barStartAudioTime = now + 0.04;
  t2fState.nextStepTime = t2fState.barStartAudioTime;

  const recBtn = document.getElementById('btnT2fRec');
  const playBtn = document.getElementById('btnT2fPlay');
  if (mode === 'rec' && recBtn) {
    recBtn.classList.add('is-recording');
    recBtn.textContent = '⏹ Stop Rec';
  } else if (mode === 'play' && playBtn) {
    playBtn.classList.add('playing');
    playBtn.textContent = '⏹ Stop';
  }

  const tick = () => {
    if (t2fState.mode === 'idle' || !engine.ctx) return;
    const stepsPerBar = getStepsPerBar(t2fState.beats);
    const beatInterval = getBeatStepInterval(t2fState.beats);
    const stepDur = 60 / Math.max(40, Math.min(240, t2fState.bpm)) / 4;
    const lookahead = 0.09;

    while (t2fState.nextStepTime < engine.ctx.currentTime + lookahead) {
      const s = t2fState.currentStep;
      const t = t2fState.nextStepTime;
      if (s === 0) {
        t2fState.barStartAudioTime = t;
      }
      if (s % beatInterval === 0) {
        const beatIdx = Math.floor(s / beatInterval);
        engine.triggerClick(t, beatIdx === 0, t2fState.beats === 6 && beatIdx === 3);
      }
      // Play back tapped hits on the loop
      T2F_ROLES.forEach((role) => {
        if (t2fState.pattern[role.id].has(s)) {
          engine.triggerDrum(role.previewLane, 0.88, t);
        }
      });

      const delayMs = Math.max(0, (t - engine.ctx.currentTime) * 1000);
      setTimeout(() => {
        if (t2fState.mode === 'idle') return;
        document.querySelectorAll('#t2fGridTable .t2f-cell.playhead').forEach((c) => c.classList.remove('playhead'));
        document.querySelectorAll(`#t2fGridTable .t2f-cell[data-step="${s}"]`).forEach((c) => c.classList.add('playhead'));
      }, delayMs);

      t2fState.nextStepTime += stepDur;
      t2fState.currentStep = (t2fState.currentStep + 1) % stepsPerBar;
    }
  };

  tick();
  t2fState.timerId = setInterval(tick, 20);
}

function renderT2fGrid() {
  const table = document.getElementById('t2fGridTable');
  if (!table) return;
  const stepsPerBar = getStepsPerBar(t2fState.beats);
  const beatInterval = getBeatStepInterval(t2fState.beats);
  table.innerHTML = '';

  const headTr = document.createElement('tr');
  headTr.innerHTML = `<th class="t2f-role-col">Drum</th>`;
  for (let s = 0; s < stepsPerBar; s++) {
    const isBeat = s % beatInterval === 0;
    const label = isBeat ? `B${Math.floor(s / beatInterval) + 1}` : String((s % beatInterval) + 1);
    headTr.innerHTML += `<th class="${isBeat ? 'beat-head' : ''}">${label}</th>`;
  }
  table.appendChild(headTr);

  T2F_ROLES.forEach((role) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.className = 't2f-role-col';
    th.textContent = role.label;
    tr.appendChild(th);

    for (let s = 0; s < stepsPerBar; s++) {
      const td = document.createElement('td');
      td.dataset.role = role.id;
      td.dataset.step = String(s);
      const isBeat = s % beatInterval === 0;
      const isOn = t2fState.pattern[role.id].has(s);
      td.className = `t2f-cell ${isBeat ? 'beat-start' : ''} ${isOn ? 'on' : ''}`;
      td.onclick = () => {
        if (t2fState.pattern[role.id].has(s)) {
          t2fState.pattern[role.id].delete(s);
          td.classList.remove('on');
        } else {
          t2fState.pattern[role.id].add(s);
          td.classList.add('on');
          engine.previewSample(role.previewLane, 0.9);
        }
        renderT2fResults();
      };
      tr.appendChild(td);
    }
    table.appendChild(tr);
  });
}

function renderT2fResults() {
  const listEl = document.getElementById('t2fResultsList');
  const countEl = document.getElementById('t2fResultsCount');
  if (!listEl) return;

  const matches = findMatchingRhythms(appState.rhythms, {
    beats: t2fState.beats,
    bpm: t2fState.bpm,
    pattern: t2fState.pattern
  }, 14);

  if (countEl) {
    countEl.textContent = matches.length
      ? `MATCHING RHYTHMS (TOP ${matches.length})`
      : 'MATCHING RHYTHMS';
  }

  listEl.innerHTML = '';
  if (!matches.length) {
    listEl.innerHTML = `<div class="dim-txt" style="padding:14px;text-align:center;">เคาะปุ่มกลองด้านบน หรือคลิกวางโน้ตบนตารางเพื่อเริ่มค้นหาจังหวะที่ใกล้เคียง</div>`;
    return;
  }

  matches.forEach(({ rhythm, sectionKey, matchPct }) => {
    const r = ensureRhythmSections(rhythm);
    const meterLabel = formatMeterLabel(r.sections[sectionKey]?.beats || 4);
    const row = document.createElement('div');
    row.className = 't2f-result-row';
    row.innerHTML = `
      <span class="t2f-match-badge">${matchPct}%</span>
      <div class="t2f-result-info">
        <span class="t2f-result-name">${escapeHtml(r.name)}</span>
        <span class="t2f-result-meta">${escapeHtml(r.bpm)} BPM · ${escapeHtml(meterLabel)} · ${escapeHtml(r.sections[sectionKey]?.label || sectionKey)}</span>
      </div>
      <div class="songbook-row-actions">
        <button type="button" class="btn-sm btn-t2f-audition">▶ ลองฟัง</button>
        <button type="button" class="btn-sm btn-teal btn-t2f-use">เปิดใช้</button>
      </div>
    `;

    row.querySelector('.btn-t2f-audition').onclick = () => {
      stopT2fTransport();
      if (t2fState.previewingRhythmId === r.id && engine.isPlaying) {
        stopT2fRhythmPreview();
        return;
      }
      t2fState.previewingRhythmId = r.id;
      if (engine.isPlaying) engine.stop();
      engine.setRhythm(r, { preserveTempo: false });
      engine.currentSection = sectionKey;
      engine.currentBarInSection = 0;
      engine.loopEditingSection = false;
      engine.start();
      syncTransportUI();
      document.getElementById('btnT2fStopPreview')?.classList.remove('is-hidden');
    };

    row.querySelector('.btn-t2f-use').onclick = () => {
      stopT2fTransport();
      t2fState.previewingRhythmId = null;
      if (engine.isPlaying) engine.stop();
      appState.activeRhythmId = r.id;
      engine.setRhythm(r, { preserveTempo: engine.tempoLock });
      engine.currentSection = sectionKey;
      engine.returnVariation = sectionKey;
      closeTap2FindModal();
      renderAll();
      saveStateNow();
      showToast(`🎯 เปิดจังหวะ "${r.name}" (${matchPct}% Match)`, 'success', 2200);
    };

    listEl.appendChild(row);
  });
}

function handleT2fPadTap(roleId) {
  const role = T2F_ROLES.find((r) => r.id === roleId);
  if (!role) return;
  engine.previewSample(role.previewLane, 0.92);

  const padBtn = document.querySelector(`#t2fPads .t2f-pad[data-t2f-role="${roleId}"]`);
  if (padBtn) {
    padBtn.classList.add('is-hit');
    setTimeout(() => padBtn.classList.remove('is-hit'), 110);
  }

  if (t2fState.mode === 'rec' && engine.ctx) {
    const stepsPerBar = getStepsPerBar(t2fState.beats);
    const stepDur = 60 / Math.max(40, Math.min(240, t2fState.bpm)) / 4;
    const elapsed = engine.ctx.currentTime - t2fState.barStartAudioTime;
    const rawStep = Math.round(elapsed / stepDur);
    const quantizedStep = ((rawStep % stepsPerBar) + stepsPerBar) % stepsPerBar;
    t2fState.pattern[roleId].add(quantizedStep);
    const cell = document.querySelector(`#t2fGridTable .t2f-cell[data-role="${roleId}"][data-step="${quantizedStep}"]`);
    if (cell) cell.classList.add('on');
    renderT2fResults();
  }
}

function openTap2FindModal() {
  if (engine.isPlaying) {
    engine.stop();
    syncTransportUI();
  }
  const activeR = getActiveRhythm();
  t2fState.isOpen = true;
  t2fState.bpm = engine.bpm || activeR.bpm || 120;
  t2fState.beats = activeR.sections?.var1?.beats || 4;
  clearT2fPattern();

  const selMeter = document.getElementById('selT2fMeter');
  const inpBpm = document.getElementById('inpT2fBpm');
  if (selMeter) selMeter.value = String(t2fState.beats);
  if (inpBpm) inpBpm.value = String(t2fState.bpm);

  renderT2fGrid();
  renderT2fResults();
  document.getElementById('btnT2fStopPreview')?.classList.add('is-hidden');
  document.getElementById('tap2FindBackdrop')?.classList.add('open');
}

function closeTap2FindModal() {
  t2fState.isOpen = false;
  stopT2fTransport();
  stopT2fRhythmPreview();
  document.getElementById('tap2FindBackdrop')?.classList.remove('open');
}

(function initTap2FindControls() {
  const openBtn = document.getElementById('btnOpenTap2Find');
  const closeBtn = document.getElementById('btnCloseTap2Find');
  const bd = document.getElementById('tap2FindBackdrop');
  const recBtn = document.getElementById('btnT2fRec');
  const playBtn = document.getElementById('btnT2fPlay');
  const clearBtn = document.getElementById('btnT2fClear');
  const selMeter = document.getElementById('selT2fMeter');
  const inpBpm = document.getElementById('inpT2fBpm');
  const stopPrevBtn = document.getElementById('btnT2fStopPreview');

  if (openBtn) openBtn.onclick = openTap2FindModal;
  if (closeBtn) closeBtn.onclick = closeTap2FindModal;
  if (bd) {
    bd.onclick = (e) => {
      if (e.target === bd) closeTap2FindModal();
    };
  }
  if (recBtn) {
    recBtn.onclick = () => {
      if (t2fState.mode === 'rec') stopT2fTransport();
      else startT2fTransport('rec');
    };
  }
  if (playBtn) {
    playBtn.onclick = () => {
      if (t2fState.mode === 'play') stopT2fTransport();
      else startT2fTransport('play');
    };
  }
  if (clearBtn) {
    clearBtn.onclick = () => {
      clearT2fPattern();
      renderT2fGrid();
      renderT2fResults();
    };
  }
  if (selMeter) {
    selMeter.onchange = (e) => {
      t2fState.beats = parseInt(e.target.value, 10) || 4;
      clearT2fPattern();
      renderT2fGrid();
      renderT2fResults();
    };
  }
  if (inpBpm) {
    inpBpm.onchange = (e) => {
      const v = parseInt(e.target.value, 10);
      t2fState.bpm = Number.isFinite(v) ? Math.max(40, Math.min(240, v)) : 120;
      inpBpm.value = String(t2fState.bpm);
      renderT2fResults();
    };
  }
  if (stopPrevBtn) stopPrevBtn.onclick = stopT2fRhythmPreview;

  document.querySelectorAll('#t2fPads .t2f-pad').forEach((pad) => {
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handleT2fPadTap(pad.dataset.t2fRole);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (!t2fState.isOpen) return;
    if (e.key === 'Escape') {
      closeTap2FindModal();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    const k = e.key.toLowerCase();
    if (e.code === 'Space' || k === 'b') { e.preventDefault(); handleT2fPadTap('kick'); }
    else if (k === 's' || k === 'j') { e.preventDefault(); handleT2fPadTap('snare'); }
    else if (k === 'h' || k === 'k') { e.preventDefault(); handleT2fPadTap('hat'); }
    else if (k === 'p' || k === 'l') { e.preventDefault(); handleT2fPadTap('perc'); }
    else if (k === 't') { e.preventDefault(); handleT2fPadTap('tom'); }
  });
})();

const rhythmSearchInput = document.getElementById('rhythmSearchInput');
if (rhythmSearchInput) {
  rhythmSearchInput.oninput = (e) => {
    rhythmSearchQuery = (e.target.value || '').trim().toLowerCase();
    renderRhythmList();
  };
  rhythmSearchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !rhythmSearchQuery) return;
    const firstSongBtn = document.querySelector('#rhythmList .song-match-item');
    if (firstSongBtn) {
      e.preventDefault();
      firstSongBtn.click();
      return;
    }
    const firstPad = document.querySelector('#rhythmList .rhythm-mpc-pad');
    if (firstPad) {
      e.preventDefault();
      firstPad.click();
    }
  });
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
  const opts = [
    { value: 'songs', label: '🎵 บันทึก / จัดการเพลงที่ใช้จังหวะนี้' },
    { value: 'share_one', label: '📤 แชร์จังหวะนี้' },
    { value: 'edit', label: 'แก้ไขแพทเทิร์น (Pattern Editor)' }
  ];
  if (!isUserRhythm(r)) {
    opts.push({ value: 'copy_to_user', label: '📋 คัดลอกไปเก็บใน USER Bank' });
  }
  opts.push(
    { value: 'rename', label: 'Rename rhythm' },
    { value: 'duplicate', label: 'Duplicate (to USER)' },
    { value: 'delete', label: 'Delete rhythm' }
  );
  const action = await showSelectModal({
    title: `Manage rhythm "${r.name}"`,
    label: 'Choose an action:',
    options: opts
  });
  if (!action) return;

  if (action === 'songs') {
    openRhythmSongsModal(r);
  } else if (action === 'share_one') {
    openSharePackModal({ tab: 'export', preselectRhythmId: r.id });
  } else if (action === 'copy_to_user') {
    const copy = JSON.parse(JSON.stringify(r));
    copy.id = 'r_' + Date.now();
    copy.isUser = true;
    appState.rhythms.push(copy);
    appState.activeRhythmId = copy.id;
    styleBankScope = 'user';
    if (!engine.isPlaying) engine.setRhythm(ensureRhythmSections(copy));
    renderAll();
    saveStateNow();
    showToast(`คัดลอก "${copy.name}" ไปไว้ใน USER Bank แล้ว`, 'success');
  } else if (action === 'edit') {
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
    copy.isUser = true;
    copy.name = `${r.name} (copy)`;
    appState.rhythms.push(copy);
    appState.activeRhythmId = copy.id;
    styleBankScope = 'user';
    if (!engine.isPlaying) engine.setRhythm(ensureRhythmSections(copy));
    renderAll();
    saveStateNow();
    showToast(`Duplicated "${copy.name}" to USER Bank`, 'success');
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
    if (appState.rhythmSongs) delete appState.rhythmSongs[r.id];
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
  syncStyleBankScopeUI();

  const q = rhythmSearchQuery;
  const inUserScope = styleBankScope === 'user';
  const scopedRhythms = appState.rhythms.filter((rawR) => (inUserScope ? isUserRhythm(rawR) : !isUserRhythm(rawR)));

  const songMatches = [];
  if (q) {
    appState.rhythms.forEach((rawR) => {
      const songs = getSongsForRhythm(rawR.id);
      songs.forEach((song) => {
        const hay = `${song.title || ''} ${song.artist || ''} ${song.key || ''}`.toLowerCase();
        if (hay.includes(q)) {
          songMatches.push({ rhythm: ensureRhythmSections(rawR), song });
        }
      });
    });
  }

  if (songMatches.length > 0) {
    const strip = document.createElement('div');
    strip.className = 'song-match-strip';
    strip.innerHTML = `<div class="song-match-head">🎵 เพลงที่ค้นพบ (${songMatches.length}) — คลิกเพื่อเปิดจังหวะทันที</div>`;
    songMatches.forEach(({ rhythm, song }) => {
      const itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'song-match-item';
      const meta = [
        rhythm.name,
        `${song.bpm || rhythm.bpm} BPM`,
        song.key ? `Key ${song.key}` : null,
        song.artist || null
      ].filter(Boolean).join(' · ');
      itemBtn.innerHTML = `
        <span class="song-match-main">
          <span class="song-match-title">🎵 ${escapeHtml(song.title)}</span>
          <span class="song-match-meta">${escapeHtml(meta)}</span>
        </span>
        <span class="pad-tag">เปิด</span>
      `;
      itemBtn.onclick = () => selectRhythmForSong(rhythm, song);
      strip.appendChild(itemBtn);
    });
    container.appendChild(strip);
  }

  const filtered = scopedRhythms.filter((rawR) => {
    const songs = getSongsForRhythm(rawR.id);
    const nameMatch = (rawR.name || '').toLowerCase().includes(q);
    const songMatch = songs.some((s) => `${s.title || ''} ${s.artist || ''} ${s.key || ''}`.toLowerCase().includes(q));
    const matchesSearch = !q || nameMatch || songMatch;
    if (inUserScope) return matchesSearch;
    const matchesCat =
      rhythmCategoryFilter === 'all' ||
      (rhythmCategoryFilter === 'has_songs' ? songs.length > 0 : inferRhythmCategory(rawR) === rhythmCategoryFilter);
    return matchesSearch && matchesCat;
  });

  if (!filtered.length && !songMatches.length) {
    if (inUserScope && !q) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'user-empty-state';
      emptyEl.innerHTML = `
        <strong style="font-size:0.9rem;">👤 USER Bank ว่างเปล่า</strong>
        <p class="dim-txt" style="margin:0;font-size:0.78rem;">เพิ่มจังหวะของคุณเองได้ไม่จำกัด เก็บไว้เฉพาะในเครื่องนี้เท่านั้น หรือรับไฟล์แชร์จากเครื่องอื่น</p>
        <div class="songbook-row-actions" style="margin-top:4px;">
          <button type="button" class="btn-sm btn-teal" id="btnUserEmptyNew">+ สร้างจังหวะใหม่</button>
          <button type="button" class="btn-sm btn-arm" id="btnUserEmptyImport">📥 นำเข้าไฟล์แชร์</button>
        </div>
      `;
      emptyEl.querySelector('#btnUserEmptyNew').onclick = () => document.getElementById('btnNewRhythm')?.click();
      emptyEl.querySelector('#btnUserEmptyImport').onclick = () => openSharePackModal({ tab: 'import' });
      container.appendChild(emptyEl);
      return;
    }
    container.innerHTML = `<div class="dim-txt" style="grid-column:1/-1;padding:12px;text-align:center;">${
      rhythmCategoryFilter === 'has_songs'
        ? 'ยังไม่มีจังหวะที่บันทึกชื่อเพลง — กดปุ่ม 🎵 บนจังหวะที่ต้องการเพื่อเพิ่มชื่อเพลง'
        : 'ไม่พบจังหวะหรือเพลงที่ค้นหา'
    }</div>`;
    return;
  }

  filtered.forEach((rawR, visibleIdx) => {
    const r = ensureRhythmSections(rawR);
    const padNum = String((inUserScope ? visibleIdx : appState.rhythms.findIndex((x) => x.id === r.id)) + 1).padStart(2, '0');
    const padPrefix = inUserScope ? 'U' : 'S';
    const songs = getSongsForRhythm(r.id);
    const mainMeter = formatMeterLabel(r.sections.var1?.beats || 4);
    const isQueued = engine.queuedRhythm?.id === r.id;
    const isActive = r.id === appState.activeRhythmId;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mpc-pad rhythm-mpc-pad ${isActive ? 'active' : ''} ${isQueued ? 'queued' : ''}`;
    btn.dataset.padColor = 'steel';
    btn.innerHTML = `
      <div class="pad-top-row">
        <span class="pad-tag">${padPrefix}${padNum}</span>
        <span class="rhythm-pad-actions">
          <span class="rhythm-song-badge ${songs.length ? '' : 'is-empty'}" role="button" tabindex="0" title="${songs.length ? `มี ${songs.length} เพลงที่ใช้จังหวะนี้ (คลิกเพื่อดู/เพิ่ม)` : 'บันทึกชื่อเพลงที่ใช้จังหวะนี้'}">🎵${songs.length ? ' ' + songs.length : '+'}</span>
          <span class="rhythm-menu-btn" role="button" tabindex="0" title="Manage rhythm">⋯</span>
        </span>
      </div>
      <span class="pad-title">${escapeHtml(r.name)}</span>
      <span class="pad-meta">${escapeHtml(r.bpm)} BPM · ${escapeHtml(mainMeter)}${isQueued ? ' · queued' : ''}</span>
      <span class="hold-bar"></span>
    `;

    const songBadge = btn.querySelector('.rhythm-song-badge');
    songBadge.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    songBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (document.body.classList.contains('stage-locked')) return;
      openRhythmSongsModal(r);
    });

    const menuBtn = btn.querySelector('.rhythm-menu-btn');
    menuBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    menuBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (document.body.classList.contains('stage-locked')) return;
      openRhythmActionMenu(r);
    });

    btn.addEventListener('click', async (e) => {
      if (e.target.closest('.rhythm-song-badge, .rhythm-menu-btn')) return;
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
    title: 'สร้างจังหวะใหม่ (USER Bank)',
    defaultValue: 'My Rhythm'
  });
  if (!name || !name.trim()) return;
  const newR = createDefaultRhythm('r_' + Date.now(), name.trim(), 120, 4);
  newR.isUser = true;
  if (appState.globalStageMix) {
    newR.mixer = JSON.parse(JSON.stringify(appState.globalStageMix.mixer));
    newR.laneKitOverride = JSON.parse(JSON.stringify(appState.globalStageMix.laneKitOverride || {}));
  }
  appState.rhythms.push(newR);
  appState.activeRhythmId = newR.id;
  styleBankScope = 'user';
  engine.setRhythm(newR);
  renderAll();
  saveStateNow();
  showToast(`สร้างจังหวะ "${newR.name}" ใน USER Bank แล้ว`, 'success');
};

// =========================================================================
// SELECTIVE SHARE / EXPORT & MERGE-OR-REPLACE IMPORT PACK
// =========================================================================
let shareSelectedExportIds = new Set();
let parsedImportPack = null;
let importSelectedIndices = new Set();

function renderShareExportList() {
  const listEl = document.getElementById('shareExportRhythmList');
  const countLbl = document.getElementById('shareExportCountLbl');
  if (!listEl) return;
  listEl.innerHTML = '';

  const userFirst = [
    ...appState.rhythms.filter(isUserRhythm),
    ...appState.rhythms.filter((r) => !isUserRhythm(r))
  ];

  userFirst.forEach((r) => {
    const label = document.createElement('label');
    label.className = 'share-rhythm-item';
    const checked = shareSelectedExportIds.has(r.id);
    const badge = isUserRhythm(r) ? 'USER' : 'STYLE';
    label.innerHTML = `
      <input type="checkbox" ${checked ? 'checked' : ''} />
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.name)}</span>
      <span class="sri-badge">${badge}</span>
    `;
    const cb = label.querySelector('input');
    cb.onchange = () => {
      if (cb.checked) shareSelectedExportIds.add(r.id);
      else shareSelectedExportIds.delete(r.id);
      if (countLbl) countLbl.textContent = `เลือกจังหวะที่จะแชร์ (${shareSelectedExportIds.size}/${appState.rhythms.length})`;
    };
    listEl.appendChild(label);
  });

  if (countLbl) countLbl.textContent = `เลือกจังหวะที่จะแชร์ (${shareSelectedExportIds.size}/${appState.rhythms.length})`;
}

function buildSharePackObject() {
  const includeMixer = Boolean(document.getElementById('chkShareMixer')?.checked);
  const includeSongs = Boolean(document.getElementById('chkShareSongs')?.checked);
  const includePedal = Boolean(document.getElementById('chkSharePedal')?.checked);

  const selectedRhythms = appState.rhythms
    .filter((r) => shareSelectedExportIds.has(r.id))
    .map((r) => JSON.parse(JSON.stringify(r)));

  if (!selectedRhythms.length && !includeMixer && !includeSongs && !includePedal) {
    showToast('กรุณาเลือกอย่างน้อย 1 จังหวะ หรือ 1 การตั้งค่าก่อนแชร์', 'error');
    return null;
  }

  const pack = {
    format: 'stagerhythm_pack_v1',
    exportedAt: new Date().toISOString(),
    rhythms: selectedRhythms
  };

  if (includeMixer) {
    pack.settings = {
      analogMasterBus: JSON.parse(JSON.stringify(appState.analogMasterBus || DEFAULT_ANALOG_BUS_STATE)),
      busGroups: JSON.parse(JSON.stringify(appState.busGroups || [])),
      fxReverb: JSON.parse(JSON.stringify(appState.fxReverb || { returnVol: 0.35, decaySec: 1.6, muted: false })),
      globalStageMix: appState.globalStageMix ? JSON.parse(JSON.stringify(appState.globalStageMix)) : null,
      sampleMeta: JSON.parse(JSON.stringify(appState.sampleMeta || engine.sampleMeta || {}))
    };
  }
  if (includeSongs) {
    const filteredSongs = {};
    selectedRhythms.forEach((r) => {
      const s = getSongsForRhythm(r.id);
      if (s.length) filteredSongs[r.id] = JSON.parse(JSON.stringify(s));
    });
    pack.rhythmSongs = Object.keys(filteredSongs).length
      ? filteredSongs
      : JSON.parse(JSON.stringify(appState.rhythmSongs || {}));
    pack.setlists = JSON.parse(JSON.stringify(appState.setlists || []));
  }
  if (includePedal) {
    pack.pedalBindings = JSON.parse(JSON.stringify(pedal.bindings || appState.pedalBindings || {}));
  }
  return pack;
}

function buildShareFilename(pack) {
  const dateStr = new Date().toISOString().slice(0, 10);
  if (pack.rhythms?.length === 1) {
    const safe = (pack.rhythms[0].name || 'rhythm').replace(/[^\w\u0E00-\u0E7F-]+/g, '_').slice(0, 32);
    return `StageRhythm_${safe}_${dateStr}.json`;
  }
  return `StageRhythm_Pack_${pack.rhythms?.length || 0}styles_${dateStr}.json`;
}

function renderShareImportPreview() {
  const preview = document.getElementById('shareImportPreview');
  const listEl = document.getElementById('shareImportRhythmList');
  const countLbl = document.getElementById('shareImportCountLbl');
  const rhythmsBox = document.getElementById('shareImportRhythmsBox');
  const settingsBox = document.getElementById('shareImportSettingsBox');
  if (!parsedImportPack || !preview) return;

  preview.classList.remove('is-hidden');
  const rhythms = Array.isArray(parsedImportPack.rhythms) ? parsedImportPack.rhythms : [];

  const hasMixer = Boolean(parsedImportPack.settings || parsedImportPack.analogMasterBus || parsedImportPack.fxReverb);
  const hasSongs = Boolean(parsedImportPack.rhythmSongs || parsedImportPack.setlists);
  const hasPedal = Boolean(parsedImportPack.pedalBindings);

  document.getElementById('lblImpMixer')?.classList.toggle('is-hidden', !hasMixer);
  document.getElementById('lblImpSongs')?.classList.toggle('is-hidden', !hasSongs);
  document.getElementById('lblImpPedal')?.classList.toggle('is-hidden', !hasPedal);
  if (settingsBox) settingsBox.classList.toggle('is-hidden', !hasMixer && !hasSongs && !hasPedal);

  if (rhythmsBox) rhythmsBox.classList.toggle('is-hidden', !rhythms.length);
  if (listEl) {
    listEl.innerHTML = '';
    rhythms.forEach((r, idx) => {
      const label = document.createElement('label');
      label.className = 'share-rhythm-item';
      const checked = importSelectedIndices.has(idx);
      label.innerHTML = `
        <input type="checkbox" ${checked ? 'checked' : ''} />
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.name || 'Unnamed')}</span>
        <span class="sri-badge">${escapeHtml(r.bpm || 120)}</span>
      `;
      const cb = label.querySelector('input');
      cb.onchange = () => {
        if (cb.checked) importSelectedIndices.add(idx);
        else importSelectedIndices.delete(idx);
        if (countLbl) countLbl.textContent = `จังหวะในไฟล์ (${importSelectedIndices.size}/${rhythms.length})`;
      };
      listEl.appendChild(label);
    });
  }
  if (countLbl) countLbl.textContent = `จังหวะในไฟล์ (${importSelectedIndices.size}/${rhythms.length})`;
}

function switchShareModalTab(tab) {
  const isExport = tab !== 'import';
  document.getElementById('tabShareExport')?.classList.toggle('active', isExport);
  document.getElementById('tabShareImport')?.classList.toggle('active', !isExport);
  document.getElementById('paneShareExport')?.classList.toggle('is-hidden', !isExport);
  document.getElementById('paneShareImport')?.classList.toggle('is-hidden', isExport);
}

function openSharePackModal({ tab = 'export', preselectRhythmId = null } = {}) {
  shareSelectedExportIds = new Set();
  if (preselectRhythmId) {
    shareSelectedExportIds.add(preselectRhythmId);
  } else {
    const userRhythms = appState.rhythms.filter(isUserRhythm);
    if (userRhythms.length) {
      userRhythms.forEach((r) => shareSelectedExportIds.add(r.id));
    } else if (appState.activeRhythmId) {
      shareSelectedExportIds.add(appState.activeRhythmId);
    }
  }
  renderShareExportList();
  switchShareModalTab(tab);
  document.getElementById('sharePackBackdrop')?.classList.add('open');
}

function closeSharePackModal() {
  document.getElementById('sharePackBackdrop')?.classList.remove('open');
}

(function initSharePackModal() {
  const openBtn1 = document.getElementById('btnOpenSharePack');
  const openBtn2 = document.getElementById('btnOpenSharePackSettings');
  const closeBtn = document.getElementById('btnCloseSharePack');
  const bd = document.getElementById('sharePackBackdrop');

  if (openBtn1) openBtn1.onclick = () => openSharePackModal({ tab: 'export' });
  if (openBtn2) openBtn2.onclick = () => openSharePackModal({ tab: 'export' });
  if (closeBtn) closeBtn.onclick = closeSharePackModal;
  if (bd) {
    bd.onclick = (e) => { if (e.target === bd) closeSharePackModal(); };
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && bd?.classList.contains('open')) closeSharePackModal();
  });

  document.getElementById('tabShareExport')?.addEventListener('click', () => switchShareModalTab('export'));
  document.getElementById('tabShareImport')?.addEventListener('click', () => switchShareModalTab('import'));

  document.getElementById('btnShareSelAll')?.addEventListener('click', () => {
    shareSelectedExportIds = new Set(appState.rhythms.map((r) => r.id));
    renderShareExportList();
  });
  document.getElementById('btnShareSelUser')?.addEventListener('click', () => {
    shareSelectedExportIds = new Set(appState.rhythms.filter(isUserRhythm).map((r) => r.id));
    renderShareExportList();
  });
  document.getElementById('btnShareSelNone')?.addEventListener('click', () => {
    shareSelectedExportIds = new Set();
    renderShareExportList();
  });

  const downloadPack = (pack) => {
    const fileName = buildShareFilename(pack);
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    showToast(`⬇ ดาวน์โหลด ${fileName} เรียบร้อย`, 'success', 2000);
  };

  document.getElementById('btnDoShareDownload')?.addEventListener('click', () => {
    const pack = buildSharePackObject();
    if (pack) downloadPack(pack);
  });

  document.getElementById('btnDoShareNative')?.addEventListener('click', async () => {
    const pack = buildSharePackObject();
    if (!pack) return;
    const fileName = buildShareFilename(pack);
    const file = new File([JSON.stringify(pack, null, 2)], fileName, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: 'StageRhythm Pro Pack',
          text: `แชร์จังหวะ StageRhythm Pro (${pack.rhythms?.length || 0} จังหวะ)`,
          files: [file]
        });
        showToast('📤 แชร์ไฟล์เรียบร้อย', 'success', 1800);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    downloadPack(pack);
  });

  document.getElementById('inpShareImportFile')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const hasRhythms = Array.isArray(parsed.rhythms) && parsed.rhythms.length > 0;
      const hasSettings = Boolean(parsed.settings || parsed.analogMasterBus || parsed.rhythmSongs || parsed.setlists || parsed.pedalBindings);
      if (!hasRhythms && !hasSettings) throw new Error('ไม่พบข้อมูลจังหวะหรือการตั้งค่าในไฟล์นี้');
      parsedImportPack = parsed;
      importSelectedIndices = new Set((parsed.rhythms || []).map((_, i) => i));
      renderShareImportPreview();
    } catch (err) {
      showToast(`อ่านไฟล์ไม่สำเร็จ: ${err.message}`, 'error', 2600);
    }
  });

  document.getElementById('btnImpSelAll')?.addEventListener('click', () => {
    importSelectedIndices = new Set((parsedImportPack?.rhythms || []).map((_, i) => i));
    renderShareImportPreview();
  });
  document.getElementById('btnImpSelNone')?.addEventListener('click', () => {
    importSelectedIndices = new Set();
    renderShareImportPreview();
  });

  document.getElementById('btnConfirmShareImport')?.addEventListener('click', async () => {
    if (!parsedImportPack) return;
    const mode = document.querySelector('input[name="shareImportMode"]:checked')?.value || 'merge';
    const impMixer = Boolean(document.getElementById('chkImpMixer')?.checked);
    const impSongs = Boolean(document.getElementById('chkImpSongs')?.checked);
    const impPedal = Boolean(document.getElementById('chkImpPedal')?.checked);

    const chosenRhythms = (parsedImportPack.rhythms || [])
      .filter((_, idx) => importSelectedIndices.has(idx))
      .map((r) => ensureRhythmSections(JSON.parse(JSON.stringify(r))));

    if (mode === 'replace') {
      const ok = await showConfirmModal({
        title: 'ยืนยันการนำเข้าแบบแทนที่ทั้งหมด?',
        message: 'ข้อมูลจังหวะและการตั้งค่าที่เลือกจะถูกเขียนทับด้วยไฟล์ที่นำเข้า'
      });
      if (!ok) return;

      if (chosenRhythms.length) {
        const factoryRhythms = appState.rhythms.filter((r) => !isUserRhythm(r));
        const hasFactoryInPack = chosenRhythms.some((r) => !isUserRhythm(r));
        appState.rhythms = hasFactoryInPack ? chosenRhythms : [...factoryRhythms, ...chosenRhythms];
        appState.activeRhythmId = chosenRhythms[0].id;
      }
      if (impSongs) {
        if (parsedImportPack.rhythmSongs) appState.rhythmSongs = JSON.parse(JSON.stringify(parsedImportPack.rhythmSongs));
        if (parsedImportPack.setlists) appState.setlists = JSON.parse(JSON.stringify(parsedImportPack.setlists));
      }
    } else {
      // Merge / Add into USER Bank
      const idMap = new Map();
      const baseTs = Date.now();
      chosenRhythms.forEach((r, idx) => {
        const oldId = r.id;
        const newId = `r_${baseTs}_${idx}`;
        r.id = newId;
        r.isUser = true;
        idMap.set(oldId, newId);
        appState.rhythms.push(r);
      });
      if (chosenRhythms.length) {
        appState.activeRhythmId = chosenRhythms[0].id;
        styleBankScope = 'user';
      }
      if (impSongs && parsedImportPack.rhythmSongs) {
        if (!appState.rhythmSongs) appState.rhythmSongs = {};
        Object.entries(parsedImportPack.rhythmSongs).forEach(([oldId, songs]) => {
          const targetId = idMap.get(oldId) || oldId;
          const existing = getSongsForRhythm(targetId);
          appState.rhythmSongs[targetId] = [...existing, ...JSON.parse(JSON.stringify(songs || []))];
        });
      }
      if (impSongs && Array.isArray(parsedImportPack.setlists) && parsedImportPack.setlists.length) {
        parsedImportPack.setlists.forEach((sl, idx) => {
          const exists = appState.setlists.some((x) => x.name === sl.name);
          if (!exists) {
            appState.setlists.push({
              ...JSON.parse(JSON.stringify(sl)),
              id: `sl_${Date.now()}_${idx}`,
              items: (sl.items || []).map((id) => idMap.get(id) || id)
            });
          }
        });
      }
    }

    // Apply settings if selected
    const srcSettings = parsedImportPack.settings || parsedImportPack;
    if (impMixer) {
      if (srcSettings.analogMasterBus) {
        appState.analogMasterBus = normalizeAnalogBusState(srcSettings.analogMasterBus, true);
        engine.setAnalogBusState(appState.analogMasterBus);
      }
      if (Array.isArray(srcSettings.busGroups)) {
        appState.busGroups = JSON.parse(JSON.stringify(srcSettings.busGroups));
        engine.syncBusGroups(appState.busGroups);
      }
      if (srcSettings.fxReverb) {
        appState.fxReverb = JSON.parse(JSON.stringify(srcSettings.fxReverb));
        engine.setReverbParams(appState.fxReverb);
      }
      if (srcSettings.sampleMeta) {
        appState.sampleMeta = JSON.parse(JSON.stringify(srcSettings.sampleMeta));
        engine.sampleMeta = JSON.parse(JSON.stringify(srcSettings.sampleMeta));
      }
    }
    if (impPedal && parsedImportPack.pedalBindings) {
      appState.pedalBindings = { ...(appState.pedalBindings || {}), ...parsedImportPack.pedalBindings };
      pedal.bindings = { ...pedal.bindings, ...parsedImportPack.pedalBindings };
    }

    engine.setRhythm(getActiveRhythm(), { preserveTempo: engine.tempoLock });
    closeSharePackModal();
    renderAll();
    saveStateNow();
    showToast(
      mode === 'replace'
        ? `♻ นำเข้าแบบแทนที่เรียบร้อย (${chosenRhythms.length} จังหวะ)`
        : `➕ เพิ่มเข้า USER Bank เรียบร้อย (${chosenRhythms.length} จังหวะ)`,
      'success',
      2400
    );
  });
})();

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
      startEngineWhenKitReady();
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
    b.classList.toggle('active', Boolean(engine.isPlaying && engine.isCutBarActive && engine.activeBeatsInBar === bVal));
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

// Smart 1-bar meter cut (2/4, 3/4, 5/4):
// Cuts/extends the current bar immediately if still within target beats, or queues the next bar.
function triggerCutBar(beats) {
  const res = engine.requestBarCut(beats);
  updateCutButtonsUI();
  if (res.mode === 'immediate') {
    showToast(`Cut ${formatMeterLabel(beats)} ทันทีในห้องนี้!`, 'success', 1500);
  } else if (res.mode === 'queued') {
    showToast(`Cut ${formatMeterLabel(beats)} รอตัดห้องถัดไป (1 bar)`, 'info', 1600);
  } else {
    showToast('ยกเลิกการตัดจังหวะแล้ว', 'info', 1300);
  }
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

let pendingStartToken = 0;
let isPreparingStart = false;

function syncTransportUI() {
  const anyPlaying = isPreparingStart || engine.isPlaying || midiPlayer.isPlaying;
  const inMidiTab = Boolean(pageLive?.classList.contains('active') && activeRailTab === 'midi');
  btnStartStop.classList.toggle('is-midi-mode', inMidiTab);
  if (anyPlaying) {
    btnStartStop.textContent = midiPlayer.isPlaying ? '■ STOP MIDI' : 'STOP';
  } else {
    btnStartStop.textContent = inMidiTab ? '▶ PLAY MIDI' : 'START';
  }
  btnStartStop.classList.toggle('playing', anyPlaying);
  if (engineStatusDot) {
    engineStatusDot.classList.toggle('playing', anyPlaying);
    engineStatusDot.textContent = isPreparingStart
      ? 'LOADING'
      : engine.isPlaying
        ? 'LIVE'
        : midiPlayer.isPlaying
          ? 'MIDI'
          : 'READY';
  }
  if (!anyPlaying) {
    document.querySelectorAll('#beatLeds .led.active').forEach((el) => el.classList.remove('active'));
    const barBadge = document.getElementById('liveBarBadge');
    if (barBadge) {
      const secObj = getActiveRhythm()?.sections?.[engine.currentSection];
      const secBars = Math.max(1, secObj?.bars || 1);
      barBadge.textContent = `BAR 1/${secBars}`;
      barBadge.classList.remove('is-countin', 'is-break');
    }
  }
  if (btnMidiPlayPause) {
    btnMidiPlayPause.textContent = midiPlayer.isPlaying ? '⏸ PAUSE' : '▶ PLAY';
    btnMidiPlayPause.classList.toggle('playing', midiPlayer.isPlaying);
  }
  updateArrangerButtonsUI();
  updateCutButtonsUI();
}

function clearGridPlayhead() {
  document.querySelectorAll('.step-cell.playhead').forEach((td) => td.classList.remove('playhead'));
}

function cancelPendingStart() {
  pendingStartToken++;
  isPreparingStart = false;
}

function startEngineWhenKitReady() {
  // Always unlock/init AudioContext synchronously inside the user gesture (critical for iPadOS/Chrome)
  engine.initAudio();
  if (engine.ctx && engine.ctx.state === 'suspended') {
    engine.ctx.resume().catch(() => {});
  }

  const activeKitId = engine.activeKitId;
  const hasDecodedLayers = Object.keys(engine.kitLayers || {}).length > 0;
  const hasLibLayers = Object.keys(engine.kitsLibrary[activeKitId]?.layers || {}).length > 0;
  const isQueuedInEngine = Boolean(engine._activeKitReadyPromise);
  const isBundledKit = BUNDLED_KITS.some((k) => k.id === activeKitId);

  if (hasDecodedLayers || hasLibLayers) {
    if (!hasDecodedLayers && hasLibLayers) engine.applyKit(activeKitId);
    engine.start();
    return;
  }

  if (isQueuedInEngine && !pendingBundledKitLoads.has(activeKitId)) {
    // Engine is already decoding the active kit; engine.start() awaits it before Beat 1
    engine.start();
    return;
  }

  if (!isBundledKit) {
    engine.start();
    return;
  }

  // First-ever visit: active bundled kit is still downloading over HTTP.
  // Wait for it to finish loading & decoding so Beat 1 always plays cleanly from step 0!
  const token = ++pendingStartToken;
  isPreparingStart = true;
  if (engineStatusDot) {
    engineStatusDot.classList.add('playing');
    engineStatusDot.textContent = 'LOADING';
  }
  btnStartStop.textContent = 'STOP';
  btnStartStop.classList.add('playing');

  ensureBundledKitLoaded(activeKitId, { silent: true })
    .then(() => {
      if (token !== pendingStartToken) return;
      isPreparingStart = false;
      engine.applyKit(activeKitId);
      engine.start();
      syncTransportUI();
      highlightSectionPads();
    })
    .catch(() => {
      if (token !== pendingStartToken) return;
      isPreparingStart = false;
      engine.start();
      syncTransportUI();
      highlightSectionPads();
    });
}

btnStartStop.onclick = () => {
  // Emergency STOP ALWAYS stops any running audio engine regardless of active tab!
  if (isPreparingStart || engine.isPlaying || midiPlayer.isPlaying) {
    cancelPendingStart();
    if (engine.isPlaying) engine.stop();
    if (midiPlayer.isPlaying) midiPlayer.stop();
    syncStartArmed = false;
    clearGridPlayhead();
    syncTransportUI();
    highlightSectionPads();
    updateSectionLabels();
    return;
  }

  // If currently in Left Bay MIDI / SEQ tab on Live Stage, ONLY play loaded MIDI song (never fall through to Arranger)
  if (pageLive.classList.contains('active') && activeRailTab === 'midi') {
    if (!midiPlayer.song) {
      showToast('กรุณาเลือกไฟล์ .mid ก่อนกด ▶ PLAY MIDI', 'info', 1800);
      return;
    }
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
  startEngineWhenKitReady();
  if (!isPreparingStart) {
    syncTransportUI();
  }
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

// Press & drag up/down (mouse or touch) + Mouse Wheel on BPM readout
(function initBpmVerticalDrag() {
  const bpmScreen = document.getElementById('bpmScreen');
  if (!bpmScreen) return;

  let bpmDrag = null;

  bpmScreen.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    e.preventDefault();
    const startBpm = (midiPlayer.isPlaying && midiPlayer.song)
      ? Math.round(midiPlayer.getCurrentBpm())
      : engine.bpm;
    bpmDrag = { startY: e.clientY, startBpm, lastBpm: startBpm };
    bpmScreen.classList.add('is-dragging');
    try { bpmScreen.setPointerCapture(e.pointerId); } catch {}
  });

  bpmScreen.addEventListener('pointermove', (e) => {
    if (!bpmDrag) return;
    const delta = Math.round((bpmDrag.startY - e.clientY) / 4);
    const targetBpm = Math.max(40, Math.min(240, bpmDrag.startBpm + delta));
    const diff = targetBpm - bpmDrag.lastBpm;
    if (diff !== 0) {
      bpmDrag.lastBpm = targetBpm;
      changeBpm(diff);
    }
  });

  const endBpmDrag = (e) => {
    if (!bpmDrag) return;
    bpmDrag = null;
    bpmScreen.classList.remove('is-dragging');
    try { bpmScreen.releasePointerCapture(e.pointerId); } catch {}
    renderRhythmList();
  };
  bpmScreen.addEventListener('pointerup', endBpmDrag);
  bpmScreen.addEventListener('pointercancel', endBpmDrag);

  bpmScreen.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 5 : 1);
    changeBpm(step);
  }, { passive: false });
})();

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
  const secBaseBeats = getActiveRhythm()?.sections?.[engine.currentSection]?.beats || beatsInBar;
  const displayBeats = meta.isCutBarActive ? secBaseBeats : beatsInBar;
  document.getElementById('liveMeterBadge').textContent = formatMeterLabel(displayBeats);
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
    if (lastRenderedBeatCount !== displayBeats || ledsBox.children.length !== displayBeats) {
      ledsBox.innerHTML = '';
      for (let i = 0; i < displayBeats; i++) {
        const span = document.createElement('span');
        span.className = `led ${i === 0 ? 'downbeat' : ''}`;
        span.textContent = i + 1;
        ledsBox.appendChild(span);
      }
      lastRenderedBeatCount = displayBeats;
    }
    const ledBeat = ledsBox.children.length > 0 ? Math.min(beat, ledsBox.children.length - 1) : 0;
    Array.from(ledsBox.children).forEach((el, idx) => {
      el.classList.toggle('active', idx === ledBeat);
    });
  }

  if (pageStudio.classList.contains('active') && document.getElementById('sub_grid')?.classList.contains('active')) {
    clearGridPlayhead();
    if (engine.currentSection === appState.editingSection) {
      document.querySelectorAll(`.step-cell[data-step="${sectionStep}"]`).forEach((td) => {
        td.classList.add('playhead');
      });
      if (stepInBar === 0) {
        const curBar = meta.barIndex || 0;
        document.querySelectorAll('#dawBarJumps .daw-bar-jump-btn').forEach((b) => {
          b.classList.toggle('is-active', parseInt(b.dataset.barIdx, 10) === curBar);
        });
        if (dawEditorState.followPlayhead && (meta.secBars || 1) > 1) {
          scrollGridToBar(curBar, getStepsPerBar(beatsInBar));
        }
      }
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
  updateMidiRescueAndCountInUI(song);
}

let activeMidiRescueMatch = null;
const LS_MIDI_CLICK_MULT_KEY = 'stagerhythm_midi_clk_mult_v1';
let lastAppliedClickMultSongName = '';

function loadMidiClickMultMap() {
  try {
    return JSON.parse(localStorage.getItem(LS_MIDI_CLICK_MULT_KEY) || '{}') || {};
  } catch { return {}; }
}

function saveMidiClickMultForSong(fileName, mult) {
  if (!fileName) return;
  try {
    const map = loadMidiClickMultMap();
    map[fileName] = mult;
    localStorage.setItem(LS_MIDI_CLICK_MULT_KEY, JSON.stringify(map));
  } catch {}
}

function syncMidiClickMultButtonUI() {
  const btn = document.getElementById('btnMidiClickMult');
  if (!btn) return;
  const m = midiPlayer.clickMultiplier || 1.0;
  btn.textContent = m === 0.5 ? 'CLK: ½x' : m === 2 ? 'CLK: 2x' : 'CLK: 1x';
  btn.classList.toggle('btn-smart-on', m !== 1.0);
}

function cosineSim(a, b) {
  let dot = 0, na = 0, nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na < 1e-6 && nb < 1e-6) return 0.5;
  if (na < 1e-6 || nb < 1e-6) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function findBestRescueRhythmForMidi() {
  const fp = midiPlayer.extractGrooveFingerprint();
  if (!fp || !appState.rhythms?.length) return null;

  const laneToGroup = (lane) => {
    if (lane === 'kick') return 'kick';
    if (lane === 'snare' || lane === 'rim') return 'snare';
    if (lane === 'hhc' || lane === 'hho' || lane === 'hhp' || lane === 'ride' || lane === 'crash') return 'hat';
    if (lane === 'tom1' || lane === 'tom2' || lane === 'tom3') return 'tom';
    return 'perc';
  };

  let best = null;
  for (const r of appState.rhythms) {
    for (const secKey of ['var1', 'var2', 'var3']) {
      const sec = r.sections?.[secKey];
      if (!sec || !sec.notes?.length) continue;
      const secBeats = sec.beats || 4;
      const meterBonus = secBeats === fp.beats ? 1.0 : (secBeats === 4 && fp.beats === 2 ? 0.65 : 0.15);
      const secStepsPerBar = getStepsPerBar(secBeats);
      const secBars = Math.max(1, sec.bars || 1);
      const buckets = {
        kick: new Float32Array(fp.stepCount),
        snare: new Float32Array(fp.stepCount),
        hat: new Float32Array(fp.stepCount),
        perc: new Float32Array(fp.stepCount),
        tom: new Float32Array(fp.stepCount)
      };
      for (const n of sec.notes) {
        const sInBar = n.step % secStepsPerBar;
        const mapped = Math.min(fp.stepCount - 1, Math.floor((sInBar / secStepsPerBar) * fp.stepCount));
        const grp = laneToGroup(n.laneId);
        buckets[grp][mapped] += (n.vel || 90) / 127;
      }
      Object.values(buckets).forEach((arr) => {
        for (let i = 0; i < arr.length; i++) arr[i] = Math.min(1, arr[i] / secBars);
      });

      const grooveScore =
        cosineSim(fp.buckets.kick, buckets.kick) * 0.42 +
        cosineSim(fp.buckets.snare, buckets.snare) * 0.36 +
        cosineSim(fp.buckets.hat, buckets.hat) * 0.14 +
        cosineSim(fp.buckets.perc, buckets.perc) * 0.05 +
        cosineSim(fp.buckets.tom, buckets.tom) * 0.03;

      const bpmDiff = Math.abs((r.bpm || 120) - (fp.bpm || 120));
      const bpmScore = Math.max(0, 1 - bpmDiff / 80);
      const total = grooveScore * 0.62 + meterBonus * 0.25 + bpmScore * 0.13;

      if (!best || total > best.rawScore) {
        best = {
          rhythm: r,
          sectionKey: secKey,
          rawScore: total,
          scorePct: Math.max(40, Math.min(99, Math.round(total * 100)))
        };
      }
    }
  }
  return best;
}

function updateMidiRescueAndCountInUI(song) {
  const ciBadge = document.getElementById('midiCountInStatusBadge');
  const infoEl = document.getElementById('midiRescueMatchInfo');
  const btnRescue = document.getElementById('btnMidiRescueGroove');

  if (!song) {
    activeMidiRescueMatch = null;
    lastAppliedClickMultSongName = '';
    midiPlayer.setClickMultiplier(1.0);
    syncMidiClickMultButtonUI();
    if (ciBadge) ciBadge.textContent = `COUNT-IN: ${midiPlayer.countInMode.toUpperCase()}`;
    if (infoEl) infoEl.textContent = 'โหลดเพลง .mid เพื่อจับคู่จังหวะสำรองอัตโนมัติ';
    if (btnRescue) {
      btnRescue.disabled = true;
      btnRescue.textContent = '🛟 หนีเข้าจังหวะสำรอง';
    }
    return;
  }

  // Apply saved per-song CLK multiplier (or auto Half-Time ½x if detected!) on newly loaded song
  if (song.fileName !== lastAppliedClickMultSongName) {
    lastAppliedClickMultSongName = song.fileName;
    const savedMap = loadMidiClickMultMap();
    const savedMult = savedMap[song.fileName];
    if (savedMult === 0.5 || savedMult === 1 || savedMult === 2) {
      midiPlayer.setClickMultiplier(savedMult);
    } else if (midiPlayer.detectedHalfTime) {
      midiPlayer.setClickMultiplier(0.5);
    } else {
      midiPlayer.setClickMultiplier(1.0);
    }
  }
  syncMidiClickMultButtonUI();

  if (ciBadge) {
    const clkTag = midiPlayer.clickMultiplier === 0.5
      ? (midiPlayer.detectedHalfTime ? ' · ½x Half-Time' : ' · ½x')
      : midiPlayer.clickMultiplier === 2
        ? ' · 2x'
        : '';
    if (midiPlayer.countInMode === 'off') {
      ciBadge.textContent = `COUNT-IN: ปิด${clkTag}`;
    } else if (midiPlayer.countInMode === 'force') {
      ciBadge.textContent = `บังคับนับ +1 ห้อง${clkTag}`;
    } else if (midiPlayer.hasBakedCountInBar) {
      ciBadge.textContent = `AUTO · พบห้องนับ Bar 1${clkTag}`;
    } else {
      ciBadge.textContent = `AUTO · นับ +1 ห้อง${clkTag}`;
    }
  }

  activeMidiRescueMatch = findBestRescueRhythmForMidi();
  const liveBpm = Math.max(40, Math.min(240, Math.round((midiPlayer.getCurrentBpm() || song.initialBpm || 120) * (midiPlayer.clickMultiplier || 1.0))));
  if (activeMidiRescueMatch) {
    const rName = activeMidiRescueMatch.rhythm.name;
    if (infoEl) infoEl.textContent = `ใกล้เคียงสุด ${activeMidiRescueMatch.scorePct}% · ${liveBpm} BPM`;
    if (btnRescue) {
      btnRescue.disabled = false;
      btnRescue.textContent = `🛟 หนีเข้า "${rName}" (${liveBpm} BPM)`;
    }
  } else {
    if (infoEl) infoEl.textContent = 'ไม่พบจังหวะสำรอง';
    if (btnRescue) {
      btnRescue.disabled = true;
      btnRescue.textContent = '🛟 หนีเข้าจังหวะสำรอง';
    }
  }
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
      if (midiPlayer.isPlaying) midiPlayer.stop();
      const song = midiPlayer.loadSong(item.buffer, item.name);
      updateMidiHeaderUI(song);
      renderMidiPlaylist();
      driveMidi?.render();
      syncTransportUI();
      showToast(`โหลด "${item.name}" แล้ว — กด ▶ PLAY MIDI มุมล่างขวาเพื่อเล่น`, 'info', 2000);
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
  if (midiPlayer.song) updateMidiRescueAndCountInUI(midiPlayer.song);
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
    const order = ['auto', 'force', 'off'];
    const nextIdx = (order.indexOf(midiPlayer.countInMode) + 1) % order.length;
    const nextMode = order[nextIdx];
    midiPlayer.setCountInMode(nextMode);
    btnMidiCountIn.textContent =
      nextMode === 'auto' ? 'COUNT-IN: AUTO' :
      nextMode === 'force' ? 'COUNT-IN: +1B' : 'COUNT-IN: OFF';
    btnMidiCountIn.classList.toggle('btn-smart-on', nextMode !== 'off');
    updateMidiRescueAndCountInUI(midiPlayer.song);
  };
}

const btnMidiClickMult = document.getElementById('btnMidiClickMult');
if (btnMidiClickMult) {
  btnMidiClickMult.onclick = () => {
    const order = [1.0, 0.5, 2.0];
    const cur = midiPlayer.clickMultiplier || 1.0;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    midiPlayer.setClickMultiplier(next);
    if (midiPlayer.song?.fileName) {
      saveMidiClickMultForSong(midiPlayer.song.fileName, next);
    }
    syncMidiClickMultButtonUI();
    updateMidiRescueAndCountInUI(midiPlayer.song);
    const feltBpm = midiPlayer.song
      ? Math.round((midiPlayer.getCurrentBpm() || 120) * next)
      : null;
    const label = next === 0.5 ? '½x (Half-Time)' : next === 2 ? '2x (Double-Time)' : '1x (ปกติ)';
    showToast(`เมโทรนอม MIDI: ${label}${feltBpm ? ` · ${feltBpm} BPM` : ''}`, 'info', 1800);
  };
}

const btnMidiRescueGroove = document.getElementById('btnMidiRescueGroove');
if (btnMidiRescueGroove) {
  btnMidiRescueGroove.onclick = () => {
    if (!activeMidiRescueMatch && midiPlayer.song) {
      activeMidiRescueMatch = findBestRescueRhythmForMidi();
    }
    const match = activeMidiRescueMatch;
    if (!match?.rhythm) {
      showToast('ยังไม่มีจังหวะสำรองที่จับคู่ได้', 'info', 1600);
      return;
    }
    const rescueBpm = Math.max(40, Math.min(240, Math.round((midiPlayer.getCurrentBpm() || match.rhythm.bpm || 120) * (midiPlayer.clickMultiplier || 1.0))));
    if (midiPlayer.isPlaying) midiPlayer.stop();
    if (engine.isPlaying) engine.stop();

    appState.activeRhythmId = match.rhythm.id;
    engine.setRhythm(match.rhythm);
    engine.setBpm(rescueBpm);
    const targetSec = match.sectionKey || 'var1';
    engine.currentSection = targetSec;
    engine.returnVariation = targetSec;

    // Immediate zero-gap rescue start (skip count-in for this handoff only)
    const savedCountIn = engine.countInBars;
    engine.countInBars = 0;
    startEngineWhenKitReady();
    engine.countInBars = savedCountIn;

    renderRhythmList();
    updateSectionLabels();
    highlightSectionPads();
    updateBpmDisplay();
    syncTransportUI();
    showToast(`🛟 สลับเข้าจังหวะ "${match.rhythm.name}" (${rescueBpm} BPM) ทันที!`, 'success', 2600);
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
        // Recompute auto-balance trims live and apply immediately to both Styles & MIDI
        engine.setVelocityPreset(liveVelocityPreset);
        midiPlayer.setVelocityPreset(liveVelocityPreset);
        updateMixerAutoBalanceUI();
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
          midiPlayer.setVelocityPreset(liveVelocityPreset);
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
      midiPlayer.setVelocityPreset(liveVelocityPreset);
      updateMixerAutoBalanceUI();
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
    markRhythmDirty();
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
  if (!isRhythmDirty || !lastSavedRhythmSnapshot || lastSavedRhythmSnapshot.rhythmId !== r.id) {
    captureSavedRhythmSnapshot(r);
  }
  syncRhythmSaveButtonsUI();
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

  // Keep Generate button label accurate for the active section type
  const btnGen = document.getElementById('btnGenerateStyleFill');
  if (btnGen) {
    if (appState.editingSection.startsWith('intro')) btnGen.textContent = 'Generate Intro';
    else if (appState.editingSection.startsWith('ending')) btnGen.textContent = 'Generate Ending';
    else btnGen.textContent = 'Generate Fill';
  }

  renderDrumGrid();
  syncDawInspectorUI();
  if (pageMixer?.classList.contains('active')) {
    renderMixerTopControls();
    renderMixer();
  }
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
  markRhythmDirty();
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
  markRhythmDirty();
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
  markRhythmDirty();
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
  markRhythmDirty();
};

const DAW_VEL_BRUSHES = {
  accent: { vel: 124, isGhost: false },
  normal: { vel: 105, isGhost: false },
  soft:   { vel: 76,  isGhost: false },
  ghost:  { vel: 42,  isGhost: true }
};

const CORE_DRUM_LANE_IDS = new Set([
  'kick', 'snare', 'rim', 'hhc', 'hho', 'tom1', 'tom2', 'tom3', 'crash', 'ride'
]);

const DAW_QUANTIZE_PRESETS = {
  '1/1':      { label: '1/1',      badge: '',     ratchet: 1, tupleSpan: 1, stride: 16 },
  '1/2':      { label: '1/2',      badge: '',     ratchet: 1, tupleSpan: 1, stride: 8 },
  '1/4':      { label: '1/4',      badge: '',     ratchet: 1, tupleSpan: 1, stride: 4 },
  '1/8':      { label: '1/8',      badge: '',     ratchet: 1, tupleSpan: 1, stride: 2 },
  '1/16':     { label: '1/16',     badge: '',     ratchet: 1, tupleSpan: 1, stride: 1 },
  '1/32':     { label: '1/32',     badge: '32',   ratchet: 2, tupleSpan: 1, stride: 1 },
  '1/64':     { label: '1/64',     badge: '64',   ratchet: 4, tupleSpan: 1, stride: 1 },
  '1/4T':     { label: '1/4 T',    badge: '4T',   ratchet: 3, tupleSpan: 8, stride: 8 },
  '1/8T':     { label: '1/8 T',    badge: '8T',   ratchet: 3, tupleSpan: 4, stride: 4 },
  '1/16T':    { label: '1/16 T',   badge: '16T',  ratchet: 3, tupleSpan: 2, stride: 2 },
  '1/32T':    { label: '1/32 T',   badge: '32T',  ratchet: 3, tupleSpan: 1, stride: 1 },
  '1/8_5:4':  { label: '1/8 5:4',  badge: '8:5',  ratchet: 5, tupleSpan: 8, stride: 8 },
  '1/16_5:4': { label: '1/16 5:4', badge: '5:4',  ratchet: 5, tupleSpan: 4, stride: 4 },
  '1/32_5:4': { label: '1/32 5:4', badge: '32:5', ratchet: 5, tupleSpan: 2, stride: 2 }
};

function resolveNoteQuantizeKey(note) {
  if (!note) return '1/16';
  if (note.qval && DAW_QUANTIZE_PRESETS[note.qval]) return note.qval;
  const r = Math.round(Number(note.ratchet) || 1);
  const span = Math.round(Number(note.tupleSpan) || 1);
  if (r === 2 && span === 1) return '1/32';
  if (r === 4 && span === 1) return '1/64';
  if (r === 3 && span === 8) return '1/4T';
  if (r === 3 && span === 4) return '1/8T';
  if (r === 3 && span === 2) return '1/16T';
  if (r === 3 && span === 1) return '1/32T';
  if (r === 5 && span === 8) return '1/8_5:4';
  if (r === 5 && span === 4) return '1/16_5:4';
  if (r === 5 && span === 2) return '1/32_5:4';
  return '1/16';
}

const dawEditorState = {
  velPreset: 'normal',
  qval: '1/16',
  ratchet: 1,
  tupleSpan: 1,
  dragAnchorStep: 0,
  flam: false,
  mode: 'draw', // 'draw' | 'vel' | 'inspect'
  lanePreset: 'active', // 'active' | 'used' | 'core' | 'all' | 'custom'
  customVisibleLanes: new Set(CORE_DRUM_LANE_IDS),
  followPlayhead: true,
  selectedCell: null, // { laneId, step } | null
  dragMode: null, // 'add' | 'remove' | null
  dragUndoPushed: false,
  dragChanged: false
};

function scrollGridToBar(barIdx, stepsPerBar) {
  const wrap = document.getElementById('drumGridWrapper');
  if (!wrap) return;
  const targetStep = Math.max(0, barIdx) * stepsPerBar;
  const cell = document.querySelector(`#drumGridTable td.step-cell[data-step="${targetStep}"]`);
  const laneCol = document.querySelector('#drumGridTable thead th.lane-name');
  if (!cell) return;
  const stickyWidth = laneCol ? laneCol.offsetWidth : 260;
  const targetLeft = Math.max(0, cell.offsetLeft - stickyWidth);
  wrap.scrollTo({ left: targetLeft, behavior: 'smooth' });
}

function renderDawBarJumps(bars, stepsPerBar) {
  const box = document.getElementById('dawBarJumps');
  const copyBtn = document.getElementById('btnCopyBar1All');
  if (copyBtn) {
    copyBtn.disabled = bars <= 1;
    copyBtn.style.opacity = bars <= 1 ? '0.45' : '';
  }
  if (!box) return;
  box.innerHTML = '';
  if (bars <= 1) return;
  for (let b = 0; b < bars; b++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `daw-bar-jump-btn ${b === 0 ? 'is-active' : ''}`;
    btn.dataset.barIdx = String(b);
    btn.textContent = `M${b + 1}`;
    btn.title = `Jump to Bar ${b + 1}`;
    btn.onclick = () => {
      scrollGridToBar(b, stepsPerBar);
      box.querySelectorAll('.daw-bar-jump-btn').forEach((el) => el.classList.toggle('is-active', el === btn));
    };
    box.appendChild(btn);
  }
}

async function openLaneQuickActionModal(lane) {
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const beats = secObj.beats || 4;
  const bars = secObj.bars || 1;
  const stepsPerBar = getStepsPerBar(beats);
  const beatInterval = getBeatStepInterval(beats);
  const totalSteps = stepsPerBar * bars;

  const options = [
    { value: 'fill_8th', label: 'Fill 1/8 notes (every 2 steps across all bars)' },
    { value: 'fill_16th', label: 'Fill 1/16 notes (every step across all bars)' },
    { value: 'fill_offbeat', label: 'Fill Offbeats (upbeat "and" positions)' }
  ];
  if (bars > 1) {
    options.push({ value: 'copy_b1', label: `Copy Bar 1 → Bar 2–${bars} (${lane.name} only)` });
  }
  options.push({ value: 'clear_lane', label: `Clear all notes on ${lane.name}` });

  const action = await showSelectModal({
    title: `Lane Tools — ${lane.name}`,
    label: 'Choose quick DAW action:',
    options
  });
  if (!action) return;

  pushStudioUndo(`Lane ${action}: ${lane.id}`);
  if (action === 'clear_lane') {
    secObj.notes = secObj.notes.filter((n) => n.laneId !== lane.id);
  } else if (action === 'copy_b1') {
    const bar1Notes = secObj.notes.filter((n) => n.laneId === lane.id && n.step < stepsPerBar);
    secObj.notes = secObj.notes.filter((n) => n.laneId !== lane.id || n.step < stepsPerBar);
    for (let b = 1; b < bars; b++) {
      bar1Notes.forEach((n) => {
        secObj.notes.push({ ...n, step: n.step + b * stepsPerBar });
      });
    }
  } else {
    secObj.notes = secObj.notes.filter((n) => n.laneId !== lane.id);
    for (let s = 0; s < totalSteps; s++) {
      const sInBar = s % stepsPerBar;
      let match = false;
      if (action === 'fill_16th') match = true;
      else if (action === 'fill_8th') match = beatInterval === 4 ? sInBar % 2 === 0 : true;
      else if (action === 'fill_offbeat') match = beatInterval === 4 ? sInBar % 4 === 2 : sInBar % 2 === 1;
      if (match) {
        secObj.notes.push(createBrushNote(s, lane.id));
      }
    }
  }
  updateSectionLabels();
  renderDrumGrid();
  markRhythmDirty();
}

function getVisibleDrumLanes(usedLanesSet) {
  const preset = dawEditorState.lanePreset;
  if (preset === 'all') return GM_DRUM_LANES;
  if (preset === 'core') return GM_DRUM_LANES.filter((l) => CORE_DRUM_LANE_IDS.has(l.id));
  if (preset === 'used') {
    const used = GM_DRUM_LANES.filter((l) => usedLanesSet.has(l.id));
    return used.length > 0 ? used : GM_DRUM_LANES.filter((l) => CORE_DRUM_LANE_IDS.has(l.id));
  }
  if (preset === 'custom') {
    return GM_DRUM_LANES.filter((l) => dawEditorState.customVisibleLanes.has(l.id));
  }
  return GM_DRUM_LANES.filter((l) => CORE_DRUM_LANE_IDS.has(l.id) || usedLanesSet.has(l.id));
}

function renderDawLanePicker(usedLanesSet) {
  const visibleLanes = getVisibleDrumLanes(usedLanesSet);
  const visibleIds = new Set(visibleLanes.map((l) => l.id));

  const toggleBtn = document.getElementById('btnDawLanePickerToggle');
  const panel = document.getElementById('dawLanePickerPanel');
  if (toggleBtn && panel) {
    const isOpen = !panel.classList.contains('is-hidden');
    toggleBtn.textContent = `Lanes (${visibleLanes.length}/${GM_DRUM_LANES.length}) ${isOpen ? '▴' : '▾'}`;
    toggleBtn.classList.toggle('active', isOpen || dawEditorState.lanePreset === 'custom');
  }

  document.querySelectorAll('[data-lane-preset]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lanePreset === dawEditorState.lanePreset);
  });

  const chipsWrap = document.getElementById('dawLaneChips');
  if (!chipsWrap) return;
  chipsWrap.innerHTML = '';
  GM_DRUM_LANES.forEach((lane) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    const isVis = visibleIds.has(lane.id);
    const hasNotes = usedLanesSet.has(lane.id);
    chip.className = `daw-lane-chip ${isVis ? 'is-visible' : ''}`;
    chip.title = hasNotes ? `${lane.name} (has notes in this section)` : lane.name;
    const shortName = lane.name.replace(/\s*\(\d+\)$/, '');
    chip.innerHTML = hasNotes
      ? `<span class="chip-dot"></span><span>${escapeHtml(shortName)}</span>`
      : `<span>${escapeHtml(shortName)}</span>`;
    chip.onclick = () => {
      if (dawEditorState.lanePreset !== 'custom') {
        dawEditorState.customVisibleLanes = new Set(visibleIds);
        dawEditorState.lanePreset = 'custom';
      }
      if (dawEditorState.customVisibleLanes.has(lane.id)) {
        if (dawEditorState.customVisibleLanes.size <= 1) {
          showToast('Keep at least 1 drum lane visible', 'info', 1400);
          return;
        }
        dawEditorState.customVisibleLanes.delete(lane.id);
      } else {
        dawEditorState.customVisibleLanes.add(lane.id);
      }
      renderDrumGrid();
    };
    chipsWrap.appendChild(chip);
  });
}

function formatNoteBadge(note) {
  if (!note) return '';
  const parts = [];
  if (note.flam) parts.push('F');
  const qKey = resolveNoteQuantizeKey(note);
  const qBadge = DAW_QUANTIZE_PRESETS[qKey]?.badge || '';
  if (qBadge) parts.push(qBadge);
  if (!parts.length && note.isGhost) parts.push('g');
  if (Number.isFinite(Number(note.prob)) && Number(note.prob) < 100) parts.push('%');
  return parts.join('');
}

function formatNoteTooltip(laneName, step, stepsPerBar, beatInterval, note) {
  const bar = Math.floor(step / stepsPerBar) + 1;
  const sInBar = step % stepsPerBar;
  const beat = Math.floor(sInBar / beatInterval) + 1;
  const sub = (sInBar % beatInterval) + 1;
  const loc = `${laneName} · M${bar} B${beat}.${sub}`;
  if (!note) return `${loc} (Click/drag to draw · Right-click to inspect)`;
  const qKey = resolveNoteQuantizeKey(note);
  const rollTxt = DAW_QUANTIZE_PRESETS[qKey]?.label || '1/16';
  const extras = [
    `Vel ${note.vel}`,
    rollTxt,
    note.flam ? 'Flam' : null,
    note.isGhost ? 'Ghost' : null,
    note.offsetMs ? `Offset ${note.offsetMs > 0 ? '+' : ''}${note.offsetMs}ms` : null,
    Number.isFinite(Number(note.prob)) && Number(note.prob) < 100 ? `Prob ${note.prob}%` : null
  ].filter(Boolean).join(' · ');
  return `${loc} — ${extras} (Right-click / Shift+Click to edit)`;
}

function applyGridCellAppearance(td, note, { laneName, step, stepsPerBar, beatInterval }) {
  const stepInBar = step % stepsPerBar;
  const isBarStart = step > 0 && stepInBar === 0;
  const isBeatStart = stepInBar % beatInterval === 0;
  const isSelected = Boolean(
    dawEditorState.selectedCell &&
    dawEditorState.selectedCell.laneId === td.dataset.lane &&
    dawEditorState.selectedCell.step === step
  );
  const wasPlayhead = td.classList.contains('playhead');
  const wasVelDragging = td.classList.contains('is-vel-dragging');

  const classes = ['step-cell'];
  if (isBarStart) classes.push('bar-start');
  else if (isBeatStart) classes.push('beat-start');
  if (note) {
    classes.push('on');
    if (note.isGhost || note.vel <= 50) classes.push('ghost');
    else if (note.vel >= 118) classes.push('accent');
    else if (note.vel <= 84) classes.push('soft');
  }
  if (isSelected) classes.push('is-selected');
  if (wasVelDragging) classes.push('is-vel-dragging');
  if (wasPlayhead) classes.push('playhead');

  td.className = classes.join(' ');
  td.style.opacity = '';
  if (note) {
    const pct = Math.max(12, Math.min(100, Math.round(((note.vel ?? 105) / 127) * 100)));
    td.style.setProperty('--vel-pct', `${pct}%`);
  } else {
    td.style.removeProperty('--vel-pct');
  }
  td.textContent = formatNoteBadge(note);
  td.title = formatNoteTooltip(laneName, step, stepsPerBar, beatInterval, note);
}

let velFloatEl = null;
let velFloatHideTimer = null;
function showDawVelFloat(td, vel, isGhost = false, autoHideMs = 0) {
  if (!velFloatEl) {
    velFloatEl = document.createElement('div');
    velFloatEl.className = 'daw-vel-float is-hidden';
    document.body.appendChild(velFloatEl);
  }
  clearTimeout(velFloatHideTimer);
  const rect = td.getBoundingClientRect();
  velFloatEl.style.left = `${rect.left + rect.width / 2}px`;
  velFloatEl.style.top = `${Math.max(28, rect.top - 6)}px`;
  const tag = isGhost || vel <= 50 ? ' · Ghost' : vel >= 118 ? ' · Accent' : '';
  velFloatEl.textContent = `VEL ${vel}${tag}`;
  velFloatEl.classList.remove('is-hidden');
  if (autoHideMs > 0) {
    velFloatHideTimer = setTimeout(() => {
      velFloatEl?.classList.add('is-hidden');
    }, autoHideMs);
  }
}
function hideDawVelFloat() {
  clearTimeout(velFloatHideTimer);
  velFloatEl?.classList.add('is-hidden');
}

let activeVelDrag = null;

function createBrushNote(step, laneId) {
  const brush = DAW_VEL_BRUSHES[dawEditorState.velPreset] || DAW_VEL_BRUSHES.normal;
  const qCfg = DAW_QUANTIZE_PRESETS[dawEditorState.qval] || DAW_QUANTIZE_PRESETS['1/16'];
  const note = {
    step,
    laneId,
    vel: brush.vel,
    offsetMs: 0
  };
  if (dawEditorState.velPreset !== 'normal') note.customVel = true;
  if (brush.isGhost) note.isGhost = true;
  if (qCfg.ratchet > 1) {
    note.ratchet = qCfg.ratchet;
    note.tupleSpan = qCfg.tupleSpan;
    note.qval = dawEditorState.qval;
  }
  if (dawEditorState.flam) note.flam = true;
  return note;
}

function syncDawInspectorUI() {
  const bar = document.getElementById('dawNoteInspector');
  if (!bar) return;
  const sel = dawEditorState.selectedCell;
  if (!sel) {
    bar.classList.add('is-hidden');
    return;
  }
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const note = secObj?.notes?.find((n) => n.laneId === sel.laneId && n.step === sel.step);
  if (!note) {
    dawEditorState.selectedCell = null;
    bar.classList.add('is-hidden');
    return;
  }

  bar.classList.remove('is-hidden');
  const laneObj = GM_DRUM_LANES.find((l) => l.id === sel.laneId);
  const stepsPerBar = getStepsPerBar(secObj.beats || 4);
  const beatInterval = getBeatStepInterval(secObj.beats || 4);
  const barNum = Math.floor(sel.step / stepsPerBar) + 1;
  const sInBar = sel.step % stepsPerBar;
  const beatNum = Math.floor(sInBar / beatInterval) + 1;
  const subNum = (sInBar % beatInterval) + 1;

  const titleEl = document.getElementById('dawInspTitle');
  if (titleEl) titleEl.textContent = `${laneObj?.name || sel.laneId} · M${barNum} B${beatNum}.${subNum}`;

  const velEl = document.getElementById('dawInspVel');
  const velValEl = document.getElementById('dawInspVelVal');
  if (velEl) velEl.value = String(note.vel ?? 105);
  if (velValEl) velValEl.textContent = String(note.vel ?? 105);

  const ratEl = document.getElementById('dawInspRatchet');
  if (ratEl) ratEl.value = resolveNoteQuantizeKey(note);

  const flamEl = document.getElementById('dawInspFlam');
  if (flamEl) flamEl.checked = Boolean(note.flam);

  const ghostEl = document.getElementById('dawInspGhost');
  if (ghostEl) ghostEl.checked = Boolean(note.isGhost);

  const offEl = document.getElementById('dawInspOffset');
  const offValEl = document.getElementById('dawInspOffsetVal');
  const offVal = Math.max(-30, Math.min(30, Math.round(Number(note.offsetMs) || 0)));
  if (offEl) offEl.value = String(offVal);
  if (offValEl) offValEl.textContent = `${offVal > 0 ? '+' : ''}${offVal}ms`;

  const probEl = document.getElementById('dawInspProb');
  const probValEl = document.getElementById('dawInspProbVal');
  const probVal = Number.isFinite(Number(note.prob)) ? Math.max(10, Math.min(100, Number(note.prob))) : 100;
  if (probEl) probEl.value = String(probVal);
  if (probValEl) probValEl.textContent = `${probVal}%`;
}

function updateSelectedCellInGrid() {
  const sel = dawEditorState.selectedCell;
  if (!sel) return;
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const stepsPerBar = getStepsPerBar(secObj.beats || 4);
  const beatInterval = getBeatStepInterval(secObj.beats || 4);
  const note = secObj.notes.find((n) => n.laneId === sel.laneId && n.step === sel.step) || null;
  const td = document.querySelector(`#drumGridTable td.step-cell[data-lane="${sel.laneId}"][data-step="${sel.step}"]`);
  if (td) {
    const laneObj = GM_DRUM_LANES.find((l) => l.id === sel.laneId);
    applyGridCellAppearance(td, note, {
      laneName: laneObj?.name || sel.laneId,
      step: sel.step,
      stepsPerBar,
      beatInterval
    });
  }
}

function selectNoteForInspector(laneId, step, ensureExists = true) {
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  let note = secObj.notes.find((n) => n.laneId === laneId && n.step === step);
  if (!note && ensureExists) {
    pushStudioUndo('Add note');
    note = createBrushNote(step, laneId);
    secObj.notes.push(note);
    engine.previewSample(laneId, note.vel / 127);
    updateSectionLabels();
    markRhythmDirty();
  }
  const prevSel = dawEditorState.selectedCell;
  dawEditorState.selectedCell = note ? { laneId, step } : null;

  const stepsPerBar = getStepsPerBar(secObj.beats || 4);
  const beatInterval = getBeatStepInterval(secObj.beats || 4);
  if (prevSel) {
    const prevTd = document.querySelector(`#drumGridTable td.step-cell[data-lane="${prevSel.laneId}"][data-step="${prevSel.step}"]`);
    if (prevTd) {
      const prevNote = secObj.notes.find((n) => n.laneId === prevSel.laneId && n.step === prevSel.step) || null;
      const prevLane = GM_DRUM_LANES.find((l) => l.id === prevSel.laneId);
      applyGridCellAppearance(prevTd, prevNote, {
        laneName: prevLane?.name || prevSel.laneId,
        step: prevSel.step,
        stepsPerBar,
        beatInterval
      });
    }
  }
  updateSelectedCellInGrid();
  syncDawInspectorUI();
}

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
  table.classList.toggle('is-vel-mode', dawEditorState.mode === 'vel');

  // Index notes in O(N) for fast rendering
  const noteMap = new Map();
  const usedLanes = new Set();
  for (const n of secObj.notes) {
    noteMap.set(`${n.laneId}:${n.step}`, n);
    usedLanes.add(n.laneId);
  }

  const visibleLanes = getVisibleDrumLanes(usedLanes);
  renderDawLanePicker(usedLanes);
  renderDawBarJumps(bars, stepsPerBar);

  const theadEl = document.createElement('thead');
  const headTr = document.createElement('tr');
  const cornerTh = document.createElement('th');
  cornerTh.className = 'lane-name';
  cornerTh.innerHTML = `<div class="lane-head-cell"><span>Drum (${visibleLanes.length}/${GM_DRUM_LANES.length})</span><span style="font-size:0.65rem;color:var(--ink-muted);">Rhythm Vol</span></div>`;
  headTr.appendChild(cornerTh);

  for (let s = 0; s < totalSteps; s++) {
    const barIdx = Math.floor(s / stepsPerBar) + 1;
    const stepInBar = s % stepsPerBar;
    const th = document.createElement('th');
    if (stepInBar === 0) {
      th.textContent = bars > 1 ? `M${barIdx}` : 'B1';
      th.className = s > 0 ? 'bar-head' : 'beat-head';
    } else if (stepInBar % beatInterval === 0) {
      th.textContent = `B${Math.floor(stepInBar / beatInterval) + 1}`;
      th.className = 'beat-head';
    } else {
      th.textContent = String((stepInBar % beatInterval) + 1);
    }
    headTr.appendChild(th);
  }
  theadEl.appendChild(headTr);
  table.appendChild(theadEl);

  const tbodyEl = document.createElement('tbody');

  const applyDrawAtCell = (td, lane, step, mode) => {
    const idx = secObj.notes.findIndex((n) => n.step === step && n.laneId === lane.id);
    if (mode === 'remove') {
      if (idx < 0) return;
      if (!dawEditorState.dragUndoPushed) {
        pushStudioUndo('Erase notes');
        dawEditorState.dragUndoPushed = true;
      }
      secObj.notes.splice(idx, 1);
      if (dawEditorState.selectedCell?.laneId === lane.id && dawEditorState.selectedCell?.step === step) {
        dawEditorState.selectedCell = null;
        syncDawInspectorUI();
      }
      applyGridCellAppearance(td, null, { laneName: lane.name, step, stepsPerBar, beatInterval });
      dawEditorState.dragChanged = true;
    } else if (mode === 'add') {
      const nextNote = createBrushNote(step, lane.id);
      if (idx >= 0) {
        // Update existing note if brush differs
        const cur = secObj.notes[idx];
        const same =
          cur.vel === nextNote.vel &&
          Boolean(cur.isGhost) === Boolean(nextNote.isGhost) &&
          (cur.ratchet || 1) === (nextNote.ratchet || 1) &&
          Boolean(cur.flam) === Boolean(nextNote.flam);
        if (same) return;
        if (!dawEditorState.dragUndoPushed) {
          pushStudioUndo('Edit notes');
          dawEditorState.dragUndoPushed = true;
        }
        secObj.notes[idx] = { ...cur, ...nextNote, isGhost: Boolean(nextNote.isGhost) || undefined, flam: nextNote.flam || undefined, ratchet: nextNote.ratchet || undefined };
        applyGridCellAppearance(td, secObj.notes[idx], { laneName: lane.name, step, stepsPerBar, beatInterval });
      } else {
        if (!dawEditorState.dragUndoPushed) {
          pushStudioUndo('Draw notes');
          dawEditorState.dragUndoPushed = true;
        }
        secObj.notes.push(nextNote);
        engine.previewSample(lane.id, nextNote.vel / 127);
        applyGridCellAppearance(td, nextNote, { laneName: lane.name, step, stepsPerBar, beatInterval });
      }
      dawEditorState.dragChanged = true;
    }
  };

  if (!r.laneVolumeTrim || typeof r.laneVolumeTrim !== 'object') {
    r.laneVolumeTrim = {};
  }

  visibleLanes.forEach((lane) => {
    const tr = document.createElement('tr');
    const nameTd = document.createElement('th');
    nameTd.className = 'lane-name';

    const headWrap = document.createElement('div');
    headWrap.className = 'lane-head-cell';

    const audBtn = document.createElement('button');
    audBtn.type = 'button';
    audBtn.className = 'lane-audition-btn';
    audBtn.textContent = lane.name.replace(/\s*\(\d+\)$/, '');
    audBtn.title = `Click to audition ${lane.name}`;
    audBtn.onclick = () => engine.previewSample(lane.id, 0.9);

    const msGroup = document.createElement('span');
    msGroup.className = 'lane-ms-group';
    const chMix = r.mixer?.[lane.id];

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = `lane-mini-btn ${chMix?.mute ? 'is-mute' : ''}`;
    muteBtn.textContent = 'M';
    muteBtn.title = `Mute ${lane.name} (keeps Rhythm Vol intact)`;
    muteBtn.onclick = () => {
      if (!chMix) return;
      chMix.mute = !chMix.mute;
      muteBtn.classList.toggle('is-mute', chMix.mute);
      engine.updateChannelMixer(lane.id, chMix);
      markRhythmDirty();
    };

    const soloBtn = document.createElement('button');
    soloBtn.type = 'button';
    soloBtn.className = `lane-mini-btn ${chMix?.solo ? 'is-solo' : ''}`;
    soloBtn.textContent = 'S';
    soloBtn.title = `Solo ${lane.name}`;
    soloBtn.onclick = () => {
      if (!chMix) return;
      chMix.solo = !chMix.solo;
      soloBtn.classList.toggle('is-solo', chMix.solo);
      engine.updateAllChannelMixers();
      markRhythmDirty();
    };

    const laneMenuBtn = document.createElement('button');
    laneMenuBtn.type = 'button';
    laneMenuBtn.className = 'lane-mini-btn';
    laneMenuBtn.textContent = '⋯';
    laneMenuBtn.title = `Lane tools for ${lane.name} (Fill 8th/16th, Copy Bar 1, Clear lane)`;
    laneMenuBtn.onclick = () => openLaneQuickActionModal(lane);

    msGroup.appendChild(muteBtn);
    msGroup.appendChild(soloBtn);
    msGroup.appendChild(laneMenuBtn);

    const volWrap = document.createElement('span');
    volWrap.className = 'lane-vol-wrap';

    const rawTrim = r.laneVolumeTrim[lane.id];
    const curPct = Number.isFinite(Number(rawTrim)) ? Math.round(Number(rawTrim) * 100) : 100;

    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.className = 'lane-vol-slider';
    volSlider.min = '0';
    volSlider.max = '160';
    volSlider.step = '5';
    volSlider.value = String(Math.max(0, Math.min(160, curPct)));
    volSlider.title = `Per-rhythm volume for ${lane.name} (this rhythm only)`;

    const volVal = document.createElement('span');
    const syncVolReadout = (pct) => {
      volVal.textContent = `${pct}%`;
      volVal.className = `lane-vol-val ${pct === 0 ? 'is-muted' : pct !== 100 ? 'is-trimmed' : ''}`;
    };
    syncVolReadout(curPct);
    volVal.title = 'Tap or click to reset to 100%';

    const applyLaneRhythmVol = (pct) => {
      const clamped = Math.max(0, Math.min(160, Math.round(pct)));
      volSlider.value = String(clamped);
      syncVolReadout(clamped);
      if (clamped === 100) {
        delete r.laneVolumeTrim[lane.id];
      } else {
        r.laneVolumeTrim[lane.id] = Number((clamped / 100).toFixed(2));
      }
      if (r.mixer?.[lane.id]) {
        engine.updateChannelMixer(lane.id, r.mixer[lane.id]);
      }
      markRhythmDirty();
    };

    volSlider.oninput = (e) => applyLaneRhythmVol(parseInt(e.target.value, 10));
    volVal.onclick = () => {
      if (parseInt(volSlider.value, 10) !== 100) applyLaneRhythmVol(100);
    };

    volWrap.appendChild(volSlider);
    volWrap.appendChild(volVal);
    headWrap.appendChild(audBtn);
    headWrap.appendChild(msGroup);
    headWrap.appendChild(volWrap);
    nameTd.appendChild(headWrap);
    tr.appendChild(nameTd);

    for (let s = 0; s < totalSteps; s++) {
      const td = document.createElement('td');
      td.dataset.step = String(s);
      td.dataset.lane = lane.id;
      const existing = noteMap.get(`${lane.id}:${s}`) || null;
      applyGridCellAppearance(td, existing, { laneName: lane.name, step: s, stepsPerBar, beatInterval });

      let touchTap = null;

      td.onpointerdown = (e) => {
        if (e.button === 2) return; // handled by contextmenu
        // Direct vertical velocity drag: works in "↕ Vel" mode (mouse & touch) or with Alt+Drag in Draw mode
        if (dawEditorState.mode === 'vel' || e.altKey) {
          e.preventDefault();
          let note = secObj.notes.find((n) => n.step === s && n.laneId === lane.id);
          let createdNow = false;
          if (!note) {
            pushStudioUndo('Add note');
            note = createBrushNote(s, lane.id);
            secObj.notes.push(note);
            createdNow = true;
            applyGridCellAppearance(td, note, { laneName: lane.name, step: s, stepsPerBar, beatInterval });
            updateSectionLabels();
          }
          td.classList.add('is-vel-dragging');
          activeVelDrag = {
            td,
            lane,
            step: s,
            note,
            stepsPerBar,
            beatInterval,
            startY: e.clientY,
            startVel: note.vel ?? 105,
            undoPushed: createdNow,
            changed: createdNow
          };
          showDawVelFloat(td, note.vel ?? 105, Boolean(note.isGhost));
          return;
        }
        if (e.pointerType === 'touch') {
          // On touchscreens (iPad), allow native pan/scroll without accidentally drawing notes;
          // a clean tap (movement <= 8px) draws/erases or inspects on pointerup.
          touchTap = { x: e.clientX, y: e.clientY, moved: false };
          return;
        }
        e.preventDefault();
        if (dawEditorState.mode === 'inspect' || e.shiftKey) {
          selectNoteForInspector(lane.id, s, true);
          return;
        }
        const hasNote = secObj.notes.some((n) => n.step === s && n.laneId === lane.id);
        dawEditorState.dragMode = hasNote ? 'remove' : 'add';
        dawEditorState.dragAnchorStep = s;
        dawEditorState.dragUndoPushed = false;
        dawEditorState.dragChanged = false;
        applyDrawAtCell(td, lane, s, dawEditorState.dragMode);
      };

      td.addEventListener('wheel', (e) => {
        const note = secObj.notes.find((n) => n.step === s && n.laneId === lane.id);
        if (!note) return;
        e.preventDefault();
        const delta = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 1 : 5);
        const nextVel = Math.max(15, Math.min(127, (note.vel ?? 105) + delta));
        if (nextVel === note.vel) return;
        note.vel = nextVel;
        note.customVel = true;
        if (nextVel <= 50) note.isGhost = true;
        else if (note.isGhost && nextVel > 65) delete note.isGhost;
        applyGridCellAppearance(td, note, { laneName: lane.name, step: s, stepsPerBar, beatInterval });
        showDawVelFloat(td, nextVel, Boolean(note.isGhost), 700);
        if (dawEditorState.selectedCell?.laneId === lane.id && dawEditorState.selectedCell?.step === s) {
          syncDawInspectorUI();
        }
        markRhythmDirty();
      }, { passive: false });

      td.onpointermove = (e) => {
        if (!touchTap) return;
        if (Math.hypot(e.clientX - touchTap.x, e.clientY - touchTap.y) > 8) {
          touchTap.moved = true;
        }
      };

      td.onpointerup = (e) => {
        if (e.pointerType !== 'touch' || !touchTap) return;
        const wasMoved = touchTap.moved;
        touchTap = null;
        if (wasMoved) return;
        if (dawEditorState.mode === 'inspect') {
          selectNoteForInspector(lane.id, s, true);
          return;
        }
        const hasNote = secObj.notes.some((n) => n.step === s && n.laneId === lane.id);
        dawEditorState.dragUndoPushed = false;
        dawEditorState.dragChanged = false;
        applyDrawAtCell(td, lane, s, hasNote ? 'remove' : 'add');
        if (dawEditorState.dragChanged) {
          updateSectionLabels();
          markRhythmDirty();
        }
        dawEditorState.dragUndoPushed = false;
        dawEditorState.dragChanged = false;
      };

      td.onpointercancel = () => {
        touchTap = null;
      };

      td.onpointerenter = () => {
        if (!dawEditorState.dragMode) return;
        if (dawEditorState.dragMode === 'add') {
          const stride = DAW_QUANTIZE_PRESETS[dawEditorState.qval]?.stride || 1;
          if (stride > 1 && Math.abs(s - dawEditorState.dragAnchorStep) % stride !== 0) {
            return;
          }
        }
        applyDrawAtCell(td, lane, s, dawEditorState.dragMode);
      };

      td.oncontextmenu = (e) => {
        e.preventDefault();
        selectNoteForInspector(lane.id, s, true);
      };

      tr.appendChild(td);
    }
    tbodyEl.appendChild(tr);
  });
  table.appendChild(tbodyEl);
}

window.addEventListener('pointermove', (e) => {
  if (!activeVelDrag) return;
  const d = activeVelDrag;
  const delta = Math.round((d.startY - e.clientY) * 0.85);
  const nextVel = Math.max(15, Math.min(127, d.startVel + delta));
  if (nextVel === d.note.vel) return;
  if (!d.undoPushed) {
    pushStudioUndo('Adjust note velocity');
    d.undoPushed = true;
  }
  d.note.vel = nextVel;
  d.note.customVel = true;
  if (nextVel <= 50) d.note.isGhost = true;
  else if (d.note.isGhost && nextVel > 65) delete d.note.isGhost;
  d.changed = true;
  applyGridCellAppearance(d.td, d.note, {
    laneName: d.lane.name,
    step: d.step,
    stepsPerBar: d.stepsPerBar,
    beatInterval: d.beatInterval
  });
  showDawVelFloat(d.td, nextVel, Boolean(d.note.isGhost));
  if (dawEditorState.selectedCell?.laneId === d.lane.id && dawEditorState.selectedCell?.step === d.step) {
    syncDawInspectorUI();
  }
});

window.addEventListener('pointerup', () => {
  if (activeVelDrag) {
    const d = activeVelDrag;
    activeVelDrag = null;
    d.td.classList.remove('is-vel-dragging');
    hideDawVelFloat();
    if (d.changed) {
      engine.previewSample(d.lane.id, (d.note.vel ?? 105) / 127);
      markRhythmDirty();
    }
    return;
  }
  if (!dawEditorState.dragMode) return;
  const changed = dawEditorState.dragChanged;
  dawEditorState.dragMode = null;
  dawEditorState.dragUndoPushed = false;
  dawEditorState.dragChanged = false;
  if (changed) {
    updateSectionLabels();
    markRhythmDirty();
  }
});

// Wire up Groove Tools drawer toggle, DAW Brush Bar, and Note Inspector
(function initDawPatternEditorControls() {
  const btnToggleTools = document.getElementById('btnToggleGrooveTools');
  const drawer = document.getElementById('studioGrooveToolsDrawer');
  if (btnToggleTools && drawer) {
    btnToggleTools.onclick = () => {
      const collapsed = drawer.classList.toggle('is-collapsed');
      btnToggleTools.setAttribute('aria-expanded', String(!collapsed));
      btnToggleTools.textContent = collapsed ? 'Groove Tools ▾' : 'Groove Tools ▴';
    };
  }

  document.querySelectorAll('[data-brush-vel]').forEach((btn) => {
    btn.onclick = () => {
      dawEditorState.velPreset = btn.dataset.brushVel;
      document.querySelectorAll('[data-brush-vel]').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });

  const qTrigger = document.getElementById('btnDawQuantizeTrigger');
  const qPopover = document.getElementById('dawQuantizePopover');
  const qValEl = document.getElementById('valDawQuantize');
  const closeQPopover = () => {
    qPopover?.classList.add('is-hidden');
    qTrigger?.setAttribute('aria-expanded', 'false');
  };
  if (qTrigger && qPopover) {
    qTrigger.onclick = (e) => {
      e.stopPropagation();
      const hidden = qPopover.classList.toggle('is-hidden');
      qTrigger.setAttribute('aria-expanded', String(!hidden));
    };
    document.addEventListener('click', (e) => {
      if (!qPopover.classList.contains('is-hidden') && !qPopover.contains(e.target) && e.target !== qTrigger) {
        closeQPopover();
      }
    });
  }
  document.querySelectorAll('#dawQuantizePopover .dq-cell').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const key = btn.dataset.qval;
      const cfg = DAW_QUANTIZE_PRESETS[key];
      if (!cfg) return;
      dawEditorState.qval = key;
      dawEditorState.ratchet = cfg.ratchet;
      dawEditorState.tupleSpan = cfg.tupleSpan;
      if (qValEl) qValEl.textContent = cfg.label;
      document.querySelectorAll('#dawQuantizePopover .dq-cell').forEach((b) => b.classList.toggle('active', b === btn));
      closeQPopover();
    };
  });

  const btnFlam = document.getElementById('btnBrushFlam');
  if (btnFlam) {
    btnFlam.onclick = () => {
      dawEditorState.flam = !dawEditorState.flam;
      btnFlam.setAttribute('aria-pressed', String(dawEditorState.flam));
      btnFlam.classList.toggle('active', dawEditorState.flam);
    };
  }

  const btnDraw = document.getElementById('btnDawModeDraw');
  const btnVel = document.getElementById('btnDawModeVel');
  const btnInspect = document.getElementById('btnDawModeInspect');
  const syncModeBtns = () => {
    btnDraw?.classList.toggle('active', dawEditorState.mode === 'draw');
    btnVel?.classList.toggle('active', dawEditorState.mode === 'vel');
    btnInspect?.classList.toggle('active', dawEditorState.mode === 'inspect');
    document.getElementById('drumGridTable')?.classList.toggle('is-vel-mode', dawEditorState.mode === 'vel');
  };
  if (btnDraw) btnDraw.onclick = () => { dawEditorState.mode = 'draw'; syncModeBtns(); };
  if (btnVel) btnVel.onclick = () => { dawEditorState.mode = 'vel'; syncModeBtns(); };
  if (btnInspect) btnInspect.onclick = () => { dawEditorState.mode = 'inspect'; syncModeBtns(); };

  const btnLaneToggle = document.getElementById('btnDawLanePickerToggle');
  const lanePanel = document.getElementById('dawLanePickerPanel');
  if (btnLaneToggle && lanePanel) {
    btnLaneToggle.onclick = () => {
      const hidden = lanePanel.classList.toggle('is-hidden');
      btnLaneToggle.setAttribute('aria-expanded', String(!hidden));
      const r = getActiveRhythm();
      const secObj = r.sections[appState.editingSection];
      const used = new Set((secObj?.notes || []).map((n) => n.laneId));
      renderDawLanePicker(used);
    };
  }

  document.querySelectorAll('[data-lane-preset]').forEach((btn) => {
    btn.onclick = () => {
      dawEditorState.lanePreset = btn.dataset.lanePreset;
      renderDrumGrid();
    };
  });

  const btnResetVols = document.getElementById('btnResetRhythmLaneVols');
  if (btnResetVols) {
    btnResetVols.onclick = () => {
      const r = getActiveRhythm();
      r.laneVolumeTrim = {};
      engine.updateAllChannelMixers();
      renderDrumGrid();
      markRhythmDirty();
      showToast(`Reset per-rhythm volumes for "${r.name}" to 100%`, 'info', 1800);
    };
  }

  const btnCopyBar1 = document.getElementById('btnCopyBar1All');
  if (btnCopyBar1) {
    btnCopyBar1.onclick = () => {
      const r = getActiveRhythm();
      const secObj = r.sections[appState.editingSection];
      const bars = secObj.bars || 1;
      if (bars <= 1) return;
      const stepsPerBar = getStepsPerBar(secObj.beats || 4);
      pushStudioUndo('Copy Bar 1 to all bars');
      const bar1Notes = secObj.notes.filter((n) => n.step < stepsPerBar);
      const nextNotes = bar1Notes.map((n) => ({ ...n }));
      for (let b = 1; b < bars; b++) {
        bar1Notes.forEach((n) => {
          nextNotes.push({ ...n, step: n.step + b * stepsPerBar });
        });
      }
      secObj.notes = nextNotes;
      updateSectionLabels();
      renderDrumGrid();
      markRhythmDirty();
      showToast(`Copied Bar 1 into all ${bars} bars`, 'success', 1600);
    };
  }

  const btnFollow = document.getElementById('btnDawFollowPlayhead');
  if (btnFollow) {
    btnFollow.onclick = () => {
      dawEditorState.followPlayhead = !dawEditorState.followPlayhead;
      btnFollow.setAttribute('aria-pressed', String(dawEditorState.followPlayhead));
      btnFollow.classList.toggle('active', dawEditorState.followPlayhead);
    };
  }

  // Desktop DAW Keyboard Shortcuts while Pattern Editor is active
  window.addEventListener('keydown', (e) => {
    const isGridOpen = pageStudio.classList.contains('active') && document.getElementById('sub_grid')?.classList.contains('active');
    if (!isGridOpen) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isRhythmDirty) commitRhythmEdits();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;

    if (e.code === 'Space') {
      e.preventDefault();
      btnStartStop?.click();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && dawEditorState.selectedCell) {
      e.preventDefault();
      document.getElementById('btnDawInspDelete')?.click();
    } else if (e.key === 'Escape' && dawEditorState.selectedCell) {
      e.preventDefault();
      document.getElementById('btnDawInspClose')?.click();
    }
  });

  const btnSaveRhythm = document.getElementById('btnSaveRhythmEdits');
  if (btnSaveRhythm) btnSaveRhythm.onclick = () => commitRhythmEdits();
  const btnRevertRhythm = document.getElementById('btnRevertRhythmEdits');
  if (btnRevertRhythm) btnRevertRhythm.onclick = () => revertRhythmEdits();

  const mutateSelectedNote = (fn, { pushUndo = false, preview = false } = {}) => {
    const sel = dawEditorState.selectedCell;
    if (!sel) return;
    const r = getActiveRhythm();
    const secObj = r.sections[appState.editingSection];
    const note = secObj.notes.find((n) => n.laneId === sel.laneId && n.step === sel.step);
    if (!note) return;
    if (pushUndo) pushStudioUndo('Edit note');
    fn(note);
    updateSelectedCellInGrid();
    syncDawInspectorUI();
    if (preview) engine.previewSample(sel.laneId, (note.vel || 105) / 127);
    markRhythmDirty();
  };

  const velEl = document.getElementById('dawInspVel');
  if (velEl) {
    velEl.oninput = (e) => {
      const v = Math.max(15, Math.min(127, parseInt(e.target.value, 10) || 105));
      mutateSelectedNote((n) => {
        n.vel = v;
        n.customVel = true;
        if (v <= 50) n.isGhost = true;
        else if (n.isGhost && v > 65) delete n.isGhost;
      });
    };
    velEl.onchange = () => mutateSelectedNote(() => {}, { preview: true });
  }

  const ratEl = document.getElementById('dawInspRatchet');
  if (ratEl) {
    ratEl.onchange = (e) => {
      const key = e.target.value || '1/16';
      const cfg = DAW_QUANTIZE_PRESETS[key] || DAW_QUANTIZE_PRESETS['1/16'];
      mutateSelectedNote((n) => {
        if (cfg.ratchet <= 1) {
          delete n.ratchet;
          delete n.tupleSpan;
          delete n.qval;
        } else {
          n.ratchet = cfg.ratchet;
          n.tupleSpan = cfg.tupleSpan;
          n.qval = key;
        }
      }, { pushUndo: true });
    };
  }

  const flamEl = document.getElementById('dawInspFlam');
  if (flamEl) {
    flamEl.onchange = (e) => {
      mutateSelectedNote((n) => {
        if (e.target.checked) n.flam = true;
        else delete n.flam;
      }, { pushUndo: true });
    };
  }

  const ghostEl = document.getElementById('dawInspGhost');
  if (ghostEl) {
    ghostEl.onchange = (e) => {
      mutateSelectedNote((n) => {
        if (e.target.checked) {
          n.isGhost = true;
          if (n.vel > 55) n.vel = 42;
        } else {
          delete n.isGhost;
          if (n.vel <= 50) n.vel = 100;
        }
      }, { pushUndo: true, preview: true });
    };
  }

  const offEl = document.getElementById('dawInspOffset');
  if (offEl) {
    offEl.oninput = (e) => {
      const val = Math.max(-30, Math.min(30, parseInt(e.target.value, 10) || 0));
      mutateSelectedNote((n) => { n.offsetMs = val; });
    };
  }

  const probEl = document.getElementById('dawInspProb');
  if (probEl) {
    probEl.oninput = (e) => {
      const val = Math.max(10, Math.min(100, parseInt(e.target.value, 10) || 100));
      mutateSelectedNote((n) => {
        if (val >= 100) delete n.prob;
        else n.prob = val;
      });
    };
  }

  const btnDel = document.getElementById('btnDawInspDelete');
  if (btnDel) {
    btnDel.onclick = () => {
      const sel = dawEditorState.selectedCell;
      if (!sel) return;
      const r = getActiveRhythm();
      const secObj = r.sections[appState.editingSection];
      const idx = secObj.notes.findIndex((n) => n.laneId === sel.laneId && n.step === sel.step);
      if (idx >= 0) {
        pushStudioUndo('Delete note');
        secObj.notes.splice(idx, 1);
      }
      const oldSel = sel;
      dawEditorState.selectedCell = null;
      const td = document.querySelector(`#drumGridTable td.step-cell[data-lane="${oldSel.laneId}"][data-step="${oldSel.step}"]`);
      if (td) {
        const laneObj = GM_DRUM_LANES.find((l) => l.id === oldSel.laneId);
        applyGridCellAppearance(td, null, {
          laneName: laneObj?.name || oldSel.laneId,
          step: oldSel.step,
          stepsPerBar: getStepsPerBar(secObj.beats || 4),
          beatInterval: getBeatStepInterval(secObj.beats || 4)
        });
      }
      syncDawInspectorUI();
      updateSectionLabels();
      markRhythmDirty();
    };
  }

  const btnClose = document.getElementById('btnDawInspClose');
  if (btnClose) {
    btnClose.onclick = () => {
      const oldSel = dawEditorState.selectedCell;
      dawEditorState.selectedCell = null;
      if (oldSel) {
        const r = getActiveRhythm();
        const secObj = r.sections[appState.editingSection];
        const td = document.querySelector(`#drumGridTable td.step-cell[data-lane="${oldSel.laneId}"][data-step="${oldSel.step}"]`);
        if (td) {
          const note = secObj.notes.find((n) => n.laneId === oldSel.laneId && n.step === oldSel.step) || null;
          const laneObj = GM_DRUM_LANES.find((l) => l.id === oldSel.laneId);
          applyGridCellAppearance(td, note, {
            laneName: laneObj?.name || oldSel.laneId,
            step: oldSel.step,
            stepsPerBar: getStepsPerBar(secObj.beats || 4),
            beatInterval: getBeatStepInterval(secObj.beats || 4)
          });
        }
      }
      syncDawInspectorUI();
    };
  }
})();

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
  markRhythmDirty();
}

document.getElementById('btnAddGhostAndNotes').onclick = () => runDrummerStyleAction(false);
document.getElementById('btnBuildStyleGroove').onclick = () => runDrummerStyleAction(true);

document.getElementById('btnGenerateStyleFill').onclick = async () => {
  const r = getActiveRhythm();
  const secKey = appState.editingSection;
  const secObj = r.sections[secKey];
  if (secKey.startsWith('var') && secObj.notes.length > 0) {
    const ok = await showConfirmModal({
      title: `Overwrite "${secObj.label}" with a Fill?`,
      message: `This will replace the current groove in "${secObj.label}" with a drum fill (you can Undo).`
    });
    if (!ok) return;
  }
  pushStudioUndo('Generate section pattern');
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
  markRhythmDirty();
};

document.getElementById('rngSwing').oninput = (e) => {
  const r = getActiveRhythm();
  r.swing = parseInt(e.target.value, 10);
  document.getElementById('valSwing').textContent = `${r.swing}%`;
  markRhythmDirty();
};

document.getElementById('rngPocket').oninput = (e) => {
  const r = getActiveRhythm();
  r.pocketMs = parseInt(e.target.value, 10);
  document.getElementById('valPocket').textContent = `${r.pocketMs}ms`;
  markRhythmDirty();
};

document.getElementById('rngHumanize').oninput = (e) => {
  const r = getActiveRhythm();
  const val = parseFloat(e.target.value);
  r.humanizeMs = val;
  engine.humanizeMs = val;
  document.getElementById('valHumanize').textContent = `${val}ms`;
  markRhythmDirty();
};

document.getElementById('btnApplyGroove').onclick = () => {
  pushStudioUndo('Apply velocity formula');
  const r = getActiveRhythm();
  const formula = document.getElementById('selVelFormula').value;
  const secObj = r.sections[appState.editingSection];
  secObj.notes = applyGrooveFormula(secObj.notes, formula, r.pocketMs, secObj.beats || 4);
  renderDrumGrid();
  markRhythmDirty();
  if (liveVelocityPreset && liveVelocityPreset.id !== VELOCITY_PRESET_OFF_ID) {
    showToast(`Applied micro-timing (หมายเหตุ: Global Velocity "${liveVelocityPreset.name}" ยังคุมความดังอยู่)`, 'info', 3400);
  } else {
    showToast('Applied velocity & micro-timing formula', 'success');
  }
};

// Edit Play Style: Power Hand & Per-Lane Amount (+/-)
document.getElementById('btnApplyPowerHand').onclick = () => {
  pushStudioUndo('Move power hand');
  const r = getActiveRhythm();
  const secObj = r.sections[appState.editingSection];
  const targetLane = document.getElementById('selPowerHand').value;
  secObj.notes = applyPowerHand(secObj.notes, targetLane);
  renderDrumGrid();
  markRhythmDirty();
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
    markRhythmDirty();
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
    markRhythmDirty();
    showToast(
      `Imported ${sliced.notes.length} notes (${formatMeterLabel(secObj.beats)} · ${secObj.bars} bars${preserveFeel ? ' · preserved micro-timing' : ''}) into "${secObj.label}"!`,
      'success',
      3500
    );
  } catch (err) {
    showToast(`MIDI import failed: ${err.message}`, 'error');
  }
};

// drum library Batch Import: auto-assign multiple .mid files into intro/var/fill/ending slots
document.getElementById('fileBatchMidiInput').onchange = async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;

  const statusEl = document.getElementById('batchMidiStatus');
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

  pushStudioUndo('Import MIDI set (batch)');
  const r = getActiveRhythm();
  let importedCount = 0;
  let firstDetectedBpm = null;

  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const info = inspectMidiFile(buf);
      const group = classifySectionFromPath(file.webkitRelativePath || file.name);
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
    markRhythmDirty();
    statusEl.textContent = `Imported ${importedCount}/${files.length} files (${usedSlots.size} sections${firstDetectedBpm ? ` · ${firstDetectedBpm} BPM` : ''})`;
    showToast(`Imported ${importedCount} sections!`, 'success', 3500);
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
  if (preset.fxReverb) {
    appState.fxReverb = JSON.parse(JSON.stringify(preset.fxReverb));
    const fx = ensureFxReverbState();
    engine.setReverbParams(fx);
    engine.setReverbEqState(fx.eq);
    const elDec = document.getElementById('rngRevDecay');
    const elRet = document.getElementById('rngRevReturn');
    const elMut = document.getElementById('btnFxReverbMute');
    if (elDec) elDec.value = String(fx.decaySec);
    if (elRet) elRet.value = String(fx.returnVol);
    if (document.getElementById('valRevDecay')) document.getElementById('valRevDecay').textContent = `${Number(fx.decaySec).toFixed(1)}s`;
    if (document.getElementById('valRevReturn')) document.getElementById('valRevReturn').textContent = `${Math.round(fx.returnVol * 100)}%`;
    if (elMut) elMut.classList.toggle('is-muted', Boolean(fx.muted));
  }
  if (preset.masterEq) {
    appState.masterEq = ensureChannelEq(JSON.parse(JSON.stringify(preset.masterEq)));
    engine.setMasterEqState(appState.masterEq);
  }
  if (document.getElementById('chkGlobalMixAllSongs').checked) {
    syncGlobalMixToAllRhythms(getActiveRhythm());
  }
  renderMixer();
  renderStageEqPanel();
  saveStateNow();
  showToast(`โหลดพรีเซ็ท "${preset.name}" เรียบร้อย`, 'success', 1600);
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
  newPreset.fxReverb = JSON.parse(JSON.stringify(appState.fxReverb || { returnVol: 0.35, decaySec: 1.6, muted: false }));
  newPreset.masterEq = ensureChannelEq(JSON.parse(JSON.stringify(appState.masterEq || {})));
  appState.mixerPresets.push(newPreset);
  appState.activeMixerPresetId = newPreset.id;
  renderMixerTopControls();
  saveStateNow();
  showToast(`Saved preset "${newPreset.name}"`, 'success');
};

document.getElementById('btnDeleteMixerPreset').onclick = () => {
  const cur = appState.mixerPresets.find((p) => p.id === appState.activeMixerPresetId);
  if (cur?.builtin) {
    showToast('ไม่สามารถลบพรีเซ็ทโรงงานได้ (ลบได้เฉพาะพรีเซ็ทที่คุณสร้างเอง)', 'info', 2200);
    return;
  }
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
  _rtaPeaks.fill(0);
  engine.setRtaSource(activeMixerTarget.type, activeMixerTarget.id);

  document.querySelectorAll('#mixerChannels .fader-strip').forEach((el) => {
    el.classList.toggle('is-selected', activeMixerTarget.type === 'channel' && el.dataset.lane === activeMixerTarget.id);
  });
  document.querySelectorAll('#mixerBusChannels .s1-bus-strip').forEach((el) => {
    el.classList.toggle('is-selected', activeMixerTarget.type === 'bus' && el.dataset.busId === activeMixerTarget.id);
  });
  const fxEl = document.getElementById('s1FxReverbStrip');
  if (fxEl) {
    fxEl.classList.toggle('is-selected', activeMixerTarget.type === 'reverb');
  }
  const masterEl = document.getElementById('s1MasterStrip');
  if (masterEl) {
    masterEl.classList.toggle('is-selected', activeMixerTarget.type === 'main');
  }

  if (activeMixerTarget.type !== 'reverb') {
    renderTopDualRack();
  }
  renderStageEqPanel();
}

function renderTopDualRack() {
  const { type, id } = activeMixerTarget;
  const st = getInsertChainState(type, id);
  if (!st) return;

  const targetLabel = getTargetDisplayName(type, id);
  const pillName = document.getElementById('s1ActiveTargetName');
  const eqTag = document.getElementById('topEqTargetTag');
  if (pillName) pillName.textContent = targetLabel;
  if (eqTag) eqTag.textContent = targetLabel;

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

}

function updateStripQuickFxChips(targetType, targetId) {
  const st = getInsertChainState(targetType, targetId);
  if (!st) return;
  const eqOn = Boolean(st.enabled && st.eq.inserted && st.eq.enabled);

  if (targetType === 'main') {
    const bEq = document.getElementById('btnMasterQuickEq');
    const bPwr = document.getElementById('btnMasterStripPower');
    if (bEq) bEq.classList.toggle('is-on', eqOn);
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
  if (cEq) cEq.classList.toggle('is-on', eqOn);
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
  eq: () => 'Pultec EQ'
};

function renderInsertsStack(container, targetType, targetId) {
  if (!container) return;
  const st = getInsertChainState(targetType, targetId);
  if (!st) return;

  container.innerHTML = '';
  // Compressor & Analog Color are not offered in StageRhythm Pro (EQ-only insert).
  const mods = ['eq'].filter((m) => st[m]?.inserted);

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
  // Compressor & Analog Color removed — only EQ insert is offered.
  const available = [
    { value: 'eq', label: 'Pultec / Console Analog EQ' }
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
        ensureChannelEq(bus);
        bus.eqBypass = !bus.eqBypass;
        commitStageEqUpdate(true);
        renderStageEqPanel();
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

let mixerLayerFilter = 'active'; // 'active' | 'core' | 'perc' | 'thai' | 'all'
let mixerRevSendMode = false;
let stageRtaEnabled = true;
const RTA_BINS = 96;
const _rtaPeaks = new Float32Array(RTA_BINS);
let _eqCanvasDragBand = -1;
let _eqCanvasHoverBand = -1;
const EQ_BAND_NAMES = ['LOW', 'LO-MID', 'HI-MID', 'HIGH'];
const NO_GAIN_EQ_TYPES = new Set(['highpass', 'lowpass', 'notch']);

function freqToLogSlider(f) {
  const clamped = Math.max(20, Math.min(20000, Number(f) || 1000));
  return Math.round((Math.log10(clamped / 20) / 3) * 1000);
}

function logSliderToFreq(v) {
  const norm = Math.max(0, Math.min(1, (Number(v) || 0) / 1000));
  const raw = 20 * Math.pow(1000, norm);
  if (raw < 100) return Math.round(raw);
  if (raw < 1000) return Math.round(raw / 5) * 5;
  if (raw < 5000) return Math.round(raw / 20) * 20;
  return Math.round(raw / 50) * 50;
}

const THAI_PERC_LANE_IDS = new Set(['ching', 'chub', 'chab', 'gong']);

function ensureFxReverbState() {
  if (!appState.fxReverb || typeof appState.fxReverb !== 'object') {
    appState.fxReverb = { returnVol: 0.35, decaySec: 1.6, preDelayMs: 18, damping: 35, muted: false };
  }
  if (!Number.isFinite(Number(appState.fxReverb.returnVol))) appState.fxReverb.returnVol = 0.35;
  if (!Number.isFinite(Number(appState.fxReverb.decaySec))) appState.fxReverb.decaySec = 1.6;
  if (!Number.isFinite(Number(appState.fxReverb.preDelayMs))) appState.fxReverb.preDelayMs = 18;
  if (!Number.isFinite(Number(appState.fxReverb.damping))) appState.fxReverb.damping = 35;
  if (!appState.fxReverb.eq || !Array.isArray(appState.fxReverb.eq.eq)) {
    appState.fxReverb.eq = ensureChannelEq({
      eqBypass: false,
      hpfEnabled: true,
      hpfFreq: 180,
      eq: [
        { enabled: true, type: 'lowshelf',  freq: 120,  gain: -2.0, q: 0.7 },
        { enabled: true, type: 'peaking',   freq: 450,  gain: -1.5, q: 1.4 },
        { enabled: true, type: 'peaking',   freq: 2800, gain: 1.0,  q: 1.4 },
        { enabled: true, type: 'highshelf', freq: 8000, gain: -1.5, q: 0.7 }
      ]
    });
  } else {
    appState.fxReverb.eq = ensureChannelEq(appState.fxReverb.eq);
  }
  return appState.fxReverb;
}

const STAGE_REVERB_PRESETS = {
  tight_room: {
    decaySec: 0.8, preDelayMs: 10, damping: 45,
    hpfEnabled: true, hpfFreq: 160, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 100,  gain: -2.0, q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 450,  gain: -2.5, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 2800, gain: 1.5,  q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 7500, gain: -1.5, q: 0.7 }
    ]
  },
  live_plate: {
    decaySec: 1.7, preDelayMs: 22, damping: 28,
    hpfEnabled: true, hpfFreq: 220, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 120,  gain: -3.0, q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 500,  gain: -2.0, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 3200, gain: 2.5,  q: 1.3 },
      { enabled: true, type: 'highshelf', freq: 8500, gain: 1.5,  q: 0.7 }
    ]
  },
  warm_hall: {
    decaySec: 2.8, preDelayMs: 32, damping: 55,
    hpfEnabled: true, hpfFreq: 180, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 120,  gain: -1.5, q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 400,  gain: -3.0, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 2400, gain: 0,    q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 7000, gain: -3.0, q: 0.7 }
    ]
  },
  abbey_clean: {
    decaySec: 1.9, preDelayMs: 25, damping: 42,
    hpfEnabled: true, hpfFreq: 300, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 150,  gain: -4.0, q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 550,  gain: -2.0, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 3000, gain: 1.5,  q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 8000, gain: -4.5, q: 0.7 }
    ]
  }
};

const STAGE_EQ_PRESETS = {
  flat: {
    hpfEnabled: false, hpfFreq: 80, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 80,    gain: 0,    q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 400,   gain: 0,    q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 2500,  gain: 0,    q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 8000,  gain: 0,    q: 0.7 }
    ]
  },
  kick_punch: {
    hpfEnabled: true, hpfFreq: 30, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 65,    gain: 4.5,  q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 360,   gain: -4.0, q: 1.5 },
      { enabled: true, type: 'peaking',   freq: 3400,  gain: 3.5,  q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 8000,  gain: 0,    q: 0.7 }
    ]
  },
  snare_crack: {
    hpfEnabled: true, hpfFreq: 90, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 180,   gain: 2.0,  q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 450,   gain: -2.5, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 2800,  gain: 4.5,  q: 1.3 },
      { enabled: true, type: 'highshelf', freq: 9000,  gain: 2.5,  q: 0.7 }
    ]
  },
  cut_mud: {
    hpfEnabled: true, hpfFreq: 80, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 80,    gain: 0,    q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 380,   gain: -4.5, q: 1.5 },
      { enabled: true, type: 'peaking',   freq: 2600,  gain: 1.5,  q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 8000,  gain: 1.0,  q: 0.7 }
    ]
  },
  cymbal_air: {
    hpfEnabled: true, hpfFreq: 180, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 120,   gain: -3.0, q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 600,   gain: -2.0, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 4000,  gain: 1.0,  q: 1.4 },
      { enabled: true, type: 'highshelf', freq: 10500, gain: 4.5,  q: 0.7 }
    ]
  },
  warm_live: {
    hpfEnabled: true, hpfFreq: 35, eqBypass: false,
    eq: [
      { enabled: true, type: 'lowshelf',  freq: 70,    gain: 2.5,  q: 0.7 },
      { enabled: true, type: 'peaking',   freq: 350,   gain: -1.5, q: 1.4 },
      { enabled: true, type: 'peaking',   freq: 2800,  gain: 1.5,  q: 1.3 },
      { enabled: true, type: 'highshelf', freq: 10000, gain: 2.0,  q: 0.7 }
    ]
  }
};

function getStageEqTargetConfig() {
  if (activeMixerTarget.type === 'channel') {
    const r = getActiveRhythm();
    const ch = r.mixer?.[activeMixerTarget.id];
    if (ch) return { type: 'channel', id: activeMixerTarget.id, cfg: ensureChannelEq(ch), r };
  }
  if (activeMixerTarget.type === 'bus') {
    const bus = (appState.busGroups || []).find((b) => b.id === activeMixerTarget.id);
    if (bus) return { type: 'bus', id: bus.id, cfg: ensureChannelEq(bus), bus, r: getActiveRhythm() };
  }
  if (activeMixerTarget.type === 'reverb') {
    const fx = ensureFxReverbState();
    return { type: 'reverb', id: 'reverb', cfg: fx.eq, fx, r: getActiveRhythm() };
  }
  if (!appState.masterEq) {
    appState.masterEq = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
  }
  return { type: 'main', id: 'main', cfg: ensureChannelEq(appState.masterEq), r: getActiveRhythm() };
}

function isChannelEqActive(cfg) {
  if (!cfg || cfg.eqBypass) return false;
  if (cfg.hpfEnabled || cfg.lpfEnabled) return true;
  return (cfg.eq || []).some((b) => {
    if (b.enabled === false) return false;
    if (NO_GAIN_EQ_TYPES.has(b.type)) return true;
    return Math.abs(Number(b.gain) || 0) >= 0.1;
  });
}

function commitStageEqUpdate(persist = false) {
  const target = getStageEqTargetConfig();
  if (target.type === 'channel') {
    engine.updateChannelMixer(target.id, target.cfg);
    if (document.getElementById('chkGlobalMixAllSongs')?.checked) {
      syncGlobalMixToAllRhythms(target.r);
    }
    const dot = document.querySelector(`#mixerChannels .fader-strip[data-lane="${target.id}"] .s1-eq-dot`);
    if (dot) dot.classList.toggle('is-active', isChannelEqActive(target.cfg));
  } else if (target.type === 'bus') {
    engine.syncBusGroups(appState.busGroups);
    const chip = document.querySelector(`#mixerBusChannels .s1-bus-strip[data-bus-id="${target.id}"] .chip-eq`);
    if (chip) chip.classList.toggle('is-on', isChannelEqActive(target.cfg));
  } else if (target.type === 'reverb') {
    const fx = ensureFxReverbState();
    fx.eq = target.cfg;
    engine.setReverbEqState(target.cfg);
    const btnRevEq = document.getElementById('btnFxReverbEq');
    if (btnRevEq) btnRevEq.classList.toggle('is-on', isChannelEqActive(target.cfg));
  } else {
    appState.masterEq = target.cfg;
    engine.setMasterEqState(target.cfg);
    const bEq = document.getElementById('btnMasterQuickEq');
    if (bEq) bEq.classList.toggle('is-on', isChannelEqActive(target.cfg));
    const bPwr = document.getElementById('btnMasterStripPower');
    if (bPwr) {
      const on = !target.cfg.eqBypass;
      bPwr.textContent = on ? 'ON' : 'OFF';
      bPwr.classList.toggle('is-on', on);
    }
  }
  drawStageEqCurve(target.type, target.id, target.cfg);
  if (persist) saveStateNow();
  else saveState();
}

const STAGE_EQ_FREQS = (() => {
  const n = 128;
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    arr[i] = 20 * Math.pow(1000, i / (n - 1));
  }
  return arr;
})();

function biquadMagSq(type, fc, q, gainDb, freq, fs = 48000) {
  const w0 = (2 * Math.PI * Math.max(20, Math.min(fs * 0.45, fc))) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const safeQ = Math.max(0.2, Number(q) || 0.707);
  const alpha = sinW0 / (2 * safeQ);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  if (type === 'highpass') {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === 'lowpass') {
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === 'notch') {
    b0 = 1;
    b1 = -2 * cosW0;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === 'lowshelf') {
    const beta = Math.sqrt(A) * Math.SQRT2 * sinW0;
    b0 = A * ((A + 1) - (A - 1) * cosW0 + beta);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW0);
    b2 = A * ((A + 1) - (A - 1) * cosW0 - beta);
    a0 = (A + 1) + (A - 1) * cosW0 + beta;
    a1 = -2 * ((A - 1) + (A + 1) * cosW0);
    a2 = (A + 1) + (A - 1) * cosW0 - beta;
  } else if (type === 'highshelf') {
    const beta = Math.sqrt(A) * Math.SQRT2 * sinW0;
    b0 = A * ((A + 1) + (A - 1) * cosW0 + beta);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW0);
    b2 = A * ((A + 1) + (A - 1) * cosW0 - beta);
    a0 = (A + 1) - (A - 1) * cosW0 + beta;
    a1 = 2 * ((A - 1) - (A + 1) * cosW0);
    a2 = (A + 1) - (A - 1) * cosW0 - beta;
  } else {
    // peaking
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  }

  const w = (2 * Math.PI * freq) / fs;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = 2 * c1 * c1 - 1;
  const s2 = 2 * s1 * c1;

  const numRe = b0 + b1 * c1 + b2 * c2;
  const numIm = -(b1 * s1 + b2 * s2);
  const denRe = a0 + a1 * c1 + a2 * c2;
  const denIm = -(a1 * s1 + a2 * s2);
  const den = denRe * denRe + denIm * denIm;
  return den > 1e-12 ? (numRe * numRe + numIm * numIm) / den : 1;
}

function approxEqResponseDb(cfg, freqs) {
  const db = new Float32Array(freqs.length);
  if (!cfg || cfg.eqBypass) return db;
  const fs = engine.ctx?.sampleRate || 48000;
  const hpfStages = cfg.hpfEnabled
    ? (CUT_SLOPE_STAGES[normalizeCutSlope(cfg.hpfSlope)] || CUT_SLOPE_STAGES[12])
    : [];
  const hpfBase = Math.max(20, Math.min(500, Number(cfg.hpfFreq) || 80));
  const lpfStages = cfg.lpfEnabled
    ? (CUT_SLOPE_STAGES[normalizeCutSlope(cfg.lpfSlope)] || CUT_SLOPE_STAGES[12])
    : [];
  const lpfBase = Math.max(1000, Math.min(20000, Number(cfg.lpfFreq) || 18000));
  const bands = cfg.eq || [];

  for (let i = 0; i < freqs.length; i++) {
    const f = freqs[i];
    let magSq = 1;
    for (let s = 0; s < hpfStages.length; s++) {
      const st = hpfStages[s];
      magSq *= biquadMagSq('highpass', hpfBase * st.mult, st.q, 0, f, fs);
    }
    for (let j = 0; j < bands.length; j++) {
      const b = bands[j];
      if (!b || b.enabled === false) continue;
      const bType = b.type || 'peaking';
      const bGain = Number(b.gain) || 0;
      if (!NO_GAIN_EQ_TYPES.has(bType) && Math.abs(bGain) < 0.01) continue;
      magSq *= biquadMagSq(bType, Number(b.freq) || 1000, Number(b.q) || 1.4, bGain, f, fs);
    }
    for (let s = 0; s < lpfStages.length; s++) {
      const st = lpfStages[s];
      const invMult = st.mult ? (1 / st.mult) : 1.0;
      magSq *= biquadMagSq('lowpass', lpfBase * invMult, st.q, 0, f, fs);
    }
    db[i] = 10 * Math.log10(Math.max(1e-8, magSq));
  }
  return db;
}

function drawStageEqCurve(targetType, targetId, cfg) {
  const canvas = document.getElementById('stageEqCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const freqToX = (f) => (Math.log10(Math.max(20, Math.min(20000, f)) / 20) / 3) * w;
  const dbToY = (db) => {
    const clamped = Math.max(-16, Math.min(16, db));
    return h / 2 - (clamped / 16) * (h / 2 - 8);
  };

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  [50, 100, 250, 500, 1000, 2000, 5000, 10000].forEach((f) => {
    const x = Math.round(freqToX(f)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  });
  [-12, -6, 0, 6, 12].forEach((db) => {
    const y = Math.round(dbToY(db)) + 0.5;
    ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  });

  // High-Resolution Per-Channel Real-Time Analyzer (96 log bins + smooth gradient + peak-hold)
  if (stageRtaEnabled) {
    const rta = engine.getRtaSpectrum();
    if (rta && rta.bins && rta.bins.length) {
      const binHz = rta.sampleRate / rta.fftSize;
      const maxBin = rta.bins.length - 1;
      const vals = new Float32Array(RTA_BINS);
      let anySignal = false;

      for (let i = 0; i < RTA_BINS; i++) {
        const fLo = 20 * Math.pow(1000, i / RTA_BINS);
        const fHi = 20 * Math.pow(1000, (i + 1) / RTA_BINS);
        const exactLo = fLo / binHz;
        const exactHi = fHi / binHz;
        let mag = 0;
        if (exactHi - exactLo < 1) {
          // Linear interpolation in sub-bass where FFT bins are wider than 1/32-octave
          const idx = Math.max(1, Math.min(maxBin - 1, Math.floor(exactLo)));
          const frac = Math.max(0, exactLo - idx);
          mag = rta.bins[idx] * (1 - frac) + rta.bins[idx + 1] * frac;
        } else {
          const bLo = Math.max(1, Math.floor(exactLo));
          const bHi = Math.min(maxBin, Math.ceil(exactHi));
          for (let b = bLo; b <= bHi; b++) {
            if (rta.bins[b] > mag) mag = rta.bins[b];
          }
        }
        const norm = mag / 255;
        vals[i] = norm;
        if (norm > _rtaPeaks[i]) _rtaPeaks[i] = norm;
        else _rtaPeaks[i] = Math.max(0, _rtaPeaks[i] - 0.008);
        if (norm > 0.01 || _rtaPeaks[i] > 0.01) anySignal = true;
      }

      if (anySignal) {
        const grad = ctx.createLinearGradient(0, 8, 0, h);
        grad.addColorStop(0, 'rgba(92, 232, 200, 0.50)');
        grad.addColorStop(0.55, 'rgba(63, 193, 165, 0.24)');
        grad.addColorStop(1, 'rgba(63, 193, 165, 0.03)');

        // Filled smooth spectrum area
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let i = 0; i < RTA_BINS; i++) {
          const x = ((i + 0.5) / RTA_BINS) * w;
          const y = h - vals[i] * (h - 10);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp top contour of live RTA
        ctx.beginPath();
        for (let i = 0; i < RTA_BINS; i++) {
          const x = ((i + 0.5) / RTA_BINS) * w;
          const y = h - vals[i] * (h - 10);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(110, 240, 210, 0.68)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Subtle decaying peak-hold trace
        ctx.beginPath();
        for (let i = 0; i < RTA_BINS; i++) {
          const x = ((i + 0.5) / RTA_BINS) * w;
          const y = h - _rtaPeaks[i] * (h - 10);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(190, 255, 240, 0.42)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Per-channel RTA source badge (top-right corner)
      const busObj = targetType === 'bus' ? (appState.busGroups || []).find((b) => b.id === targetId) : null;
      const rtaSrcLabel = targetType === 'channel'
        ? (SHORT_LANE_LABELS[targetId] || targetId).toUpperCase()
        : targetType === 'bus'
          ? (busObj?.name || 'BUS').toUpperCase()
          : targetType === 'reverb'
            ? 'FX REVERB'
            : 'MAIN OUT';
      ctx.fillStyle = 'rgba(110, 240, 210, 0.62)';
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`RTA · ${rtaSrcLabel}`, w - 6, 11);
      ctx.textAlign = 'left';
    }
  }

  ctx.fillStyle = 'rgba(255,255,255,0.38)';
  ctx.font = '9px monospace';
  [['100', 100], ['500', 500], ['1k', 1000], ['4k', 4000], ['10k', 10000]].forEach(([lbl, f]) => {
    ctx.fillText(lbl, freqToX(f) + 2, h - 3);
  });

  // Compute exact analytical biquad curve directly from cfg -> 0ms instant response!
  const dbArr = approxEqResponseDb(cfg, STAGE_EQ_FREQS);
  const zeroY = dbToY(0);

  ctx.beginPath();
  ctx.moveTo(0, zeroY);
  for (let i = 0; i < STAGE_EQ_FREQS.length; i++) {
    ctx.lineTo(freqToX(STAGE_EQ_FREQS[i]), dbToY(dbArr[i]));
  }
  ctx.lineTo(w, zeroY);
  ctx.closePath();
  ctx.fillStyle = cfg.eqBypass ? 'rgba(140,148,160,0.12)' : 'rgba(229,147,38,0.22)';
  ctx.fill();

  ctx.beginPath();
  for (let i = 0; i < STAGE_EQ_FREQS.length; i++) {
    const x = freqToX(STAGE_EQ_FREQS[i]);
    const y = dbToY(dbArr[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = cfg.eqBypass ? '#7a828f' : '#f5a623';
  ctx.lineWidth = 2;
  ctx.stroke();

  const bandColors = ['#e86b43', '#e5a926', '#3fc1a5', '#5aa6ff'];
  if (!cfg.eqBypass) {
    (cfg.eq || []).forEach((b, idx) => {
      const bx = freqToX(b.freq);
      const isNoGain = NO_GAIN_EQ_TYPES.has(b.type);
      const nodeDb = isNoGain ? (b.type === 'notch' ? -8 : -3) : (b.gain || 0);
      const by = dbToY(nodeDb);
      const isActive = idx === _eqCanvasDragBand || idx === _eqCanvasHoverBand;
      const isOff = b.enabled === false;
      const col = bandColors[idx] || '#f5a623';

      if (isActive) {
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(bx, by, isActive ? 5.5 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = isOff ? '#1b2028' : col;
      ctx.fill();
      ctx.strokeStyle = isOff ? col : '#0b0d10';
      ctx.lineWidth = isActive ? 2 : 1.5;
      ctx.stroke();
    });

    const hudIdx = _eqCanvasDragBand >= 0 ? _eqCanvasDragBand : _eqCanvasHoverBand;
    if (hudIdx >= 0 && cfg.eq?.[hudIdx]) {
      const hb = cfg.eq[hudIdx];
      const gainTxt = NO_GAIN_EQ_TYPES.has(hb.type)
        ? hb.type.toUpperCase()
        : formatSignedDb(hb.gain ?? 0, 1);
      const hudText = `${EQ_BAND_NAMES[hudIdx]} · ${formatFreqLabel(hb.freq)} · ${gainTxt} · Q ${Number(hb.q || 1).toFixed(1)}`;
      ctx.font = 'bold 9px monospace';
      const tw = ctx.measureText(hudText).width + 10;
      ctx.fillStyle = 'rgba(11, 13, 16, 0.86)';
      ctx.fillRect(4, 3, tw, 14);
      ctx.strokeStyle = bandColors[hudIdx] || '#f5a623';
      ctx.lineWidth = 1;
      ctx.strokeRect(4.5, 3.5, tw - 1, 13);
      ctx.fillStyle = '#f2f5f9';
      ctx.fillText(hudText, 9, 13);
    }
  }
}

function renderStageEqPanel() {
  const { type, id, cfg, fx, bus } = getStageEqTargetConfig();
  const label = type === 'channel'
    ? (SHORT_LANE_LABELS[id] || id).toUpperCase()
    : type === 'bus'
      ? (bus?.name || 'BUS').toUpperCase()
      : type === 'reverb'
        ? 'FX REVERB'
        : 'MAIN OUT';

  const eqTag = document.getElementById('topEqTargetTag');
  if (eqTag) eqTag.textContent = label;
  const targetBadge = document.getElementById('mixerActiveTargetBadge');
  if (targetBadge) targetBadge.textContent = `EDITING ${label}`;

  const hpfBtn = document.getElementById('btnStageHpf');
  const hpfRng = document.getElementById('rngStageHpfFreq');
  const hpfVal = document.getElementById('valStageHpfFreq');
  const hpfSlope = document.getElementById('selStageHpfSlope');
  if (hpfBtn) {
    hpfBtn.textContent = cfg.hpfEnabled ? 'HPF: ON' : 'HPF: OFF';
    hpfBtn.classList.toggle('is-on', Boolean(cfg.hpfEnabled));
  }
  if (hpfRng) hpfRng.value = String(Math.round(cfg.hpfFreq || 80));
  if (hpfVal) hpfVal.textContent = `${Math.round(cfg.hpfFreq || 80)} Hz`;
  if (hpfSlope) hpfSlope.value = String(normalizeCutSlope(cfg.hpfSlope));

  const lpfBtn = document.getElementById('btnStageLpf');
  const lpfRng = document.getElementById('rngStageLpfFreq');
  const lpfVal = document.getElementById('valStageLpfFreq');
  const lpfSlope = document.getElementById('selStageLpfSlope');
  if (lpfBtn) {
    lpfBtn.textContent = cfg.lpfEnabled ? 'LPF: ON' : 'LPF: OFF';
    lpfBtn.classList.toggle('is-on', Boolean(cfg.lpfEnabled));
  }
  if (lpfRng) lpfRng.value = String(Math.round(cfg.lpfFreq || 18000));
  if (lpfVal) lpfVal.textContent = formatFreqLabel(cfg.lpfFreq || 18000);
  if (lpfSlope) lpfSlope.value = String(normalizeCutSlope(cfg.lpfSlope));

  const eqToggle = document.getElementById('btnStageEqToggle');
  if (eqToggle) {
    const isOn = !cfg.eqBypass;
    eqToggle.textContent = isOn ? 'EQ: ON' : 'EQ: BYPASS';
    eqToggle.classList.toggle('btn-eq-on', isOn);
    eqToggle.classList.toggle('btn-eq-off', !isOn);
  }

  (cfg.eq || []).forEach((b, idx) => {
    const card = document.querySelector(`#stageEqBands .stage-band-card[data-band="${idx}"]`);
    const pwrBtn = document.getElementById(`btnEqBandOn${idx}`);
    const tSel = document.getElementById(`selEqType${idx}`);
    const gEl = document.getElementById(`rngEqGain${idx}`);
    const gVal = document.getElementById(`valEqGain${idx}`);
    const fEl = document.getElementById(`rngEqFreq${idx}`);
    const fVal = document.getElementById(`valEqFreq${idx}`);
    const qEl = document.getElementById(`rngEqQ${idx}`);
    const qVal = document.getElementById(`valEqQ${idx}`);

    const isOn = b.enabled !== false;
    const isNoGain = NO_GAIN_EQ_TYPES.has(b.type);
    if (card) {
      card.classList.toggle('is-band-off', !isOn);
      card.classList.toggle('is-dragging', _eqCanvasDragBand === idx);
    }
    if (pwrBtn) pwrBtn.classList.toggle('is-on', isOn);
    if (tSel && Array.from(tSel.options).some((o) => o.value === b.type)) {
      tSel.value = b.type;
    }
    if (gEl) {
      gEl.value = String(b.gain ?? 0);
      gEl.disabled = isNoGain;
    }
    if (gVal) {
      gVal.textContent = isNoGain
        ? (b.type === 'notch' ? 'NOTCH' : 'CUT')
        : formatSignedDb(b.gain ?? 0, 1);
    }
    if (fEl) fEl.value = String(freqToLogSlider(b.freq || 1000));
    if (fVal) fVal.textContent = formatFreqLabel(b.freq || 1000);
    const qNum = Number.isFinite(Number(b.q)) ? Number(b.q) : 1.0;
    if (qEl) qEl.value = String(qNum.toFixed(1));
    if (qVal) qVal.textContent = qNum.toFixed(1);
  });

  const qkBar = document.getElementById('stageChQuickbar');
  if (qkBar) {
    qkBar.classList.toggle('is-hidden', type !== 'channel');
    if (type === 'channel') {
      const panEl = document.getElementById('rngStageChPan');
      const panVal = document.getElementById('valStageChPan');
      const revEl = document.getElementById('rngStageChRev');
      const revVal = document.getElementById('valStageChRev');
      const busSel = document.getElementById('selStageChBus');
      if (panEl) panEl.value = String(cfg.pan ?? 0);
      if (panVal) panVal.textContent = formatPanText(cfg.pan ?? 0);
      const rv = cfg.reverbSend ?? (id === 'kick' ? 0.05 : 0.25);
      if (revEl) revEl.value = String(rv);
      if (revVal) revVal.textContent = `${Math.round(rv * 100)}%`;
      if (busSel) {
        const buses = Array.isArray(appState.busGroups) ? appState.busGroups : [];
        busSel.innerHTML = [
          `<option value="main"${cfg.outputBus === 'main' ? ' selected' : ''}>GRP: MAIN</option>`,
          ...buses.map((b) => `<option value="${escapeHtml(b.id)}"${cfg.outputBus === b.id ? ' selected' : ''}>GRP: ${escapeHtml(b.name)}</option>`)
        ].join('');
      }
    }
  }

  const revBar = document.getElementById('stageRevQuickbar');
  if (revBar) {
    revBar.style.display = type === 'reverb' ? 'flex' : 'none';
    if (type === 'reverb' && fx) {
      const preEl = document.getElementById('rngStageRevPre');
      const preVal = document.getElementById('valStageRevPre');
      const dampEl = document.getElementById('rngStageRevDamp');
      const dampVal = document.getElementById('valStageRevDamp');
      if (preEl) preEl.value = String(Math.round(fx.preDelayMs ?? 18));
      if (preVal) preVal.textContent = `${Math.round(fx.preDelayMs ?? 18)} ms`;
      if (dampEl) dampEl.value = String(Math.round(fx.damping ?? 35));
      if (dampVal) dampVal.textContent = `${Math.round(fx.damping ?? 35)}%`;
    }
  }

  drawStageEqCurve(type, id, cfg);
}

(function initStageEqAndLayerControls() {
  document.querySelectorAll('#mixerLayerBar [data-mix-layer]').forEach((btn) => {
    btn.onclick = () => {
      mixerLayerFilter = btn.dataset.mixLayer || 'active';
      document.querySelectorAll('#mixerLayerBar [data-mix-layer]').forEach((b) => b.classList.toggle('active', b === btn));
      renderMixer();
    };
  });

  const btnRta = document.getElementById('btnStageRta');
  if (btnRta) {
    btnRta.onclick = () => {
      stageRtaEnabled = !stageRtaEnabled;
      btnRta.textContent = stageRtaEnabled ? 'RTA: ON' : 'RTA: OFF';
      btnRta.setAttribute('aria-pressed', String(stageRtaEnabled));
      btnRta.classList.toggle('btn-eq-on', stageRtaEnabled);
      btnRta.classList.toggle('btn-eq-off', !stageRtaEnabled);
      renderStageEqPanel();
    };
  }

  const toggleRevSendMode = () => {
    mixerRevSendMode = !mixerRevSendMode;
    const btn = document.getElementById('btnMixerRevSends');
    if (btn) {
      btn.setAttribute('aria-pressed', String(mixerRevSendMode));
      btn.classList.toggle('active', mixerRevSendMode);
      btn.textContent = mixerRevSendMode ? '🌊 REV SENDS: ON' : '🌊 Send Reverb';
    }
    const hint = document.getElementById('mixerLayerHint');
    if (hint) {
      hint.textContent = mixerRevSendMode
        ? 'โหมด Send Reverb — รูด Fader แต่ละชิ้นเพื่อปรับปริมาณรีเวิร์บ (กดปุ่มเดิมเพื่อกลับโหมด Volume)'
        : 'แตะชื่อช่องเพื่อปรับ EQ · กด 🌊 Send Reverb เพื่อปรับส่งรีเวิร์บด้วย Fader';
    }
    renderMixer();
  };
  const btnRevSends = document.getElementById('btnMixerRevSends');
  if (btnRevSends) btnRevSends.onclick = toggleRevSendMode;
  const fxStripHead = document.querySelector('#s1FxReverbStrip .s1-ch-identity');
  if (fxStripHead) {
    fxStripHead.style.cursor = 'pointer';
    fxStripHead.title = 'แตะเพื่อเปิด/ปิดโหมด Send Reverb (Sends on Fader)';
    fxStripHead.onclick = toggleRevSendMode;
  }

  const hpfBtn = document.getElementById('btnStageHpf');
  if (hpfBtn) {
    hpfBtn.onclick = () => {
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfEnabled = !cfg.hpfEnabled;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const hpfRng = document.getElementById('rngStageHpfFreq');
  if (hpfRng) {
    hpfRng.oninput = (e) => {
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfFreq = parseInt(e.target.value, 10) || 80;
      cfg.hpfEnabled = true;
      renderStageEqPanel();
      commitStageEqUpdate(false);
    };
    hpfRng.onchange = () => commitStageEqUpdate(true);
  }

  const hpfSlope = document.getElementById('selStageHpfSlope');
  if (hpfSlope) {
    hpfSlope.onchange = (e) => {
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfSlope = normalizeCutSlope(e.target.value);
      cfg.hpfEnabled = true;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const lpfBtn = document.getElementById('btnStageLpf');
  if (lpfBtn) {
    lpfBtn.onclick = () => {
      const { cfg } = getStageEqTargetConfig();
      cfg.lpfEnabled = !cfg.lpfEnabled;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const lpfRng = document.getElementById('rngStageLpfFreq');
  if (lpfRng) {
    lpfRng.oninput = (e) => {
      const { cfg } = getStageEqTargetConfig();
      cfg.lpfFreq = parseInt(e.target.value, 10) || 18000;
      cfg.lpfEnabled = true;
      renderStageEqPanel();
      commitStageEqUpdate(false);
    };
    lpfRng.onchange = () => commitStageEqUpdate(true);
  }

  const lpfSlope = document.getElementById('selStageLpfSlope');
  if (lpfSlope) {
    lpfSlope.onchange = (e) => {
      const { cfg } = getStageEqTargetConfig();
      cfg.lpfSlope = normalizeCutSlope(e.target.value);
      cfg.lpfEnabled = true;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const eqFlatBtn = document.getElementById('btnStageEqFlat');
  if (eqFlatBtn) {
    eqFlatBtn.onclick = () => {
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfEnabled = false;
      cfg.hpfFreq = 80;
      cfg.hpfSlope = 12;
      cfg.lpfEnabled = false;
      cfg.lpfFreq = 18000;
      cfg.lpfSlope = 12;
      cfg.eqBypass = false;
      cfg.eq = createDefaultEq4();
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const eqToggle = document.getElementById('btnStageEqToggle');
  if (eqToggle) {
    eqToggle.onclick = () => {
      const { cfg } = getStageEqTargetConfig();
      cfg.eqBypass = !cfg.eqBypass;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  const presetSel = document.getElementById('selStageEqPreset');
  if (presetSel) {
    presetSel.onchange = (e) => {
      const p = STAGE_EQ_PRESETS[e.target.value];
      e.target.value = '';
      if (!p) return;
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfEnabled = Boolean(p.hpfEnabled);
      cfg.hpfFreq = p.hpfFreq ?? 80;
      cfg.hpfSlope = normalizeCutSlope(p.hpfSlope ?? 12);
      cfg.lpfEnabled = Boolean(p.lpfEnabled);
      cfg.lpfFreq = p.lpfFreq ?? 18000;
      cfg.lpfSlope = normalizeCutSlope(p.lpfSlope ?? 12);
      cfg.eqBypass = Boolean(p.eqBypass);
      cfg.eq = JSON.parse(JSON.stringify(p.eq));
      renderStageEqPanel();
      commitStageEqUpdate(true);
    };
  }

  for (let idx = 0; idx < 4; idx++) {
    const pwrBtn = document.getElementById(`btnEqBandOn${idx}`);
    const rstBtn = document.getElementById(`btnEqBandReset${idx}`);
    const tSel = document.getElementById(`selEqType${idx}`);
    const gEl = document.getElementById(`rngEqGain${idx}`);
    const fEl = document.getElementById(`rngEqFreq${idx}`);
    const qEl = document.getElementById(`rngEqQ${idx}`);

    if (pwrBtn) {
      pwrBtn.onclick = () => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].enabled = cfg.eq[idx].enabled === false;
        renderStageEqPanel();
        commitStageEqUpdate(true);
      };
    }
    if (rstBtn) {
      rstBtn.onclick = () => {
        const { cfg } = getStageEqTargetConfig();
        const defBand = createDefaultEq4()[idx];
        cfg.eq[idx] = { ...defBand };
        renderStageEqPanel();
        commitStageEqUpdate(true);
      };
    }
    if (tSel) {
      tSel.onchange = (e) => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].type = e.target.value;
        cfg.eq[idx].enabled = true;
        cfg.eqBypass = false;
        if (e.target.value === 'notch' && (cfg.eq[idx].q || 1) < 3) {
          cfg.eq[idx].q = 5.0;
        } else if ((e.target.value === 'highpass' || e.target.value === 'lowpass') && (cfg.eq[idx].q || 1) > 1.5) {
          cfg.eq[idx].q = 0.7;
        }
        renderStageEqPanel();
        commitStageEqUpdate(true);
      };
    }
    if (gEl) {
      gEl.oninput = (e) => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].gain = parseFloat(e.target.value) || 0;
        cfg.eq[idx].enabled = true;
        cfg.eqBypass = false;
        renderStageEqPanel();
        commitStageEqUpdate(false);
      };
      gEl.onchange = () => commitStageEqUpdate(true);
      gEl.ondblclick = () => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].gain = 0;
        renderStageEqPanel();
        commitStageEqUpdate(true);
      };
    }
    if (fEl) {
      fEl.oninput = (e) => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].freq = logSliderToFreq(e.target.value);
        renderStageEqPanel();
        commitStageEqUpdate(false);
      };
      fEl.onchange = () => commitStageEqUpdate(true);
    }
    if (qEl) {
      qEl.oninput = (e) => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].q = Math.max(0.3, Math.min(10, parseFloat(e.target.value) || 1.0));
        renderStageEqPanel();
        commitStageEqUpdate(false);
      };
      qEl.onchange = () => commitStageEqUpdate(true);
      qEl.ondblclick = () => {
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].q = (idx === 0 || idx === 3) ? 0.7 : 1.4;
        renderStageEqPanel();
        commitStageEqUpdate(true);
      };
    }
  }

  // Click-to-type inline value editing for HPF, LPF, and all 4 EQ bands (Gain, Freq, Q)
  function parseTypedFreqHz(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/hz/g, '').trim();
    if (!s) return NaN;
    if (s.endsWith('k')) {
      const n = parseFloat(s.slice(0, -1));
      return Number.isFinite(n) ? n * 1000 : NaN;
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function attachInlineEqEdit(el, getInitStr, onCommit) {
    if (!el) return;
    el.classList.add('eq-val-editable');
    el.title = 'คลิกเพื่อพิมพ์ตัวเลขโดยตรง (รองรับเช่น 250 หรือ 2.5k)';
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (el.dataset.editing === '1') return;
      const initStr = getInitStr();
      if (initStr === null) return;
      el.dataset.editing = '1';

      const inp = document.createElement('input');
      inp.type = 'text';
      inp.inputMode = 'decimal';
      inp.className = 'eq-inline-input';
      inp.value = String(initStr);
      el.textContent = '';
      el.appendChild(inp);
      inp.focus();
      inp.select();

      let finished = false;
      const finish = (apply) => {
        if (finished) return;
        finished = true;
        delete el.dataset.editing;
        const valStr = inp.value;
        if (apply) onCommit(valStr);
        renderStageEqPanel();
      };

      inp.addEventListener('keydown', (ke) => {
        if (ke.key === 'Enter') { ke.preventDefault(); finish(true); }
        else if (ke.key === 'Escape') { ke.preventDefault(); finish(false); }
      });
      inp.addEventListener('blur', () => finish(true));
      inp.addEventListener('click', (ce) => ce.stopPropagation());
    });
  }

  attachInlineEqEdit(
    document.getElementById('valStageHpfFreq'),
    () => Math.round(getStageEqTargetConfig().cfg.hpfFreq || 80),
    (raw) => {
      const hz = parseTypedFreqHz(raw);
      if (!Number.isFinite(hz)) return;
      const { cfg } = getStageEqTargetConfig();
      cfg.hpfFreq = Math.max(20, Math.min(500, Math.round(hz)));
      cfg.hpfEnabled = true;
      commitStageEqUpdate(true);
    }
  );

  attachInlineEqEdit(
    document.getElementById('valStageLpfFreq'),
    () => Math.round(getStageEqTargetConfig().cfg.lpfFreq || 18000),
    (raw) => {
      const hz = parseTypedFreqHz(raw);
      if (!Number.isFinite(hz)) return;
      const { cfg } = getStageEqTargetConfig();
      cfg.lpfFreq = Math.max(1000, Math.min(20000, Math.round(hz)));
      cfg.lpfEnabled = true;
      commitStageEqUpdate(true);
    }
  );

  for (let idx = 0; idx < 4; idx++) {
    attachInlineEqEdit(
      document.getElementById(`valEqGain${idx}`),
      () => {
        const b = getStageEqTargetConfig().cfg.eq[idx];
        if (!b || NO_GAIN_EQ_TYPES.has(b.type)) return null;
        return Number(b.gain ?? 0).toFixed(1);
      },
      (raw) => {
        const n = parseFloat(String(raw).replace(/db/i, '').trim());
        if (!Number.isFinite(n)) return;
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].gain = Math.max(-15, Math.min(15, Math.round(n * 10) / 10));
        cfg.eq[idx].enabled = true;
        cfg.eqBypass = false;
        commitStageEqUpdate(true);
      }
    );

    attachInlineEqEdit(
      document.getElementById(`valEqFreq${idx}`),
      () => Math.round(getStageEqTargetConfig().cfg.eq[idx]?.freq || 1000),
      (raw) => {
        const hz = parseTypedFreqHz(raw);
        if (!Number.isFinite(hz)) return;
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].freq = Math.max(20, Math.min(20000, Math.round(hz)));
        cfg.eq[idx].enabled = true;
        cfg.eqBypass = false;
        commitStageEqUpdate(true);
      }
    );

    attachInlineEqEdit(
      document.getElementById(`valEqQ${idx}`),
      () => Number(getStageEqTargetConfig().cfg.eq[idx]?.q || 1.0).toFixed(1),
      (raw) => {
        const n = parseFloat(String(raw).trim());
        if (!Number.isFinite(n)) return;
        const { cfg } = getStageEqTargetConfig();
        cfg.eq[idx].q = Math.max(0.3, Math.min(10, Math.round(n * 10) / 10));
        commitStageEqUpdate(true);
      }
    );
  }

  // Interactive EQ Canvas: Drag band nodes for Freq & Gain, Scroll Wheel for Q, Double-Click to reset Gain
  const eqCanvas = document.getElementById('stageEqCanvas');
  if (eqCanvas) {
    const getCanvasCoords = (ev) => {
      const rect = eqCanvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * eqCanvas.width,
        y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * eqCanvas.height
      };
    };
    const hitTestBand = (x, y, cfg) => {
      const w = eqCanvas.width;
      const h = eqCanvas.height;
      const freqToX = (f) => (Math.log10(Math.max(20, Math.min(20000, f)) / 20) / 3) * w;
      const dbToY = (db) => h / 2 - (Math.max(-16, Math.min(16, db)) / 16) * (h / 2 - 8);
      let bestIdx = -1;
      let bestDist = 18;
      (cfg.eq || []).forEach((b, idx) => {
        const bx = freqToX(b.freq);
        const isNoGain = NO_GAIN_EQ_TYPES.has(b.type);
        const by = dbToY(isNoGain ? (b.type === 'notch' ? -8 : -3) : (b.gain || 0));
        const d = Math.hypot(x - bx, y - by);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      return bestIdx;
    };

    eqCanvas.addEventListener('pointerdown', (ev) => {
      const { cfg } = getStageEqTargetConfig();
      const { x, y } = getCanvasCoords(ev);
      const hit = hitTestBand(x, y, cfg);
      if (hit < 0) return;
      _eqCanvasDragBand = hit;
      _eqCanvasHoverBand = hit;
      cfg.eq[hit].enabled = true;
      cfg.eqBypass = false;
      eqCanvas.setPointerCapture?.(ev.pointerId);
      renderStageEqPanel();
    });

    eqCanvas.addEventListener('pointermove', (ev) => {
      const { cfg } = getStageEqTargetConfig();
      const { x, y } = getCanvasCoords(ev);
      if (_eqCanvasDragBand >= 0) {
        const w = eqCanvas.width;
        const h = eqCanvas.height;
        const normX = Math.max(0, Math.min(1, x / w));
        const rawFreq = 20 * Math.pow(1000, normX);
        const b = cfg.eq[_eqCanvasDragBand];
        b.freq = logSliderToFreq(normX * 1000);
        if (!NO_GAIN_EQ_TYPES.has(b.type)) {
          const rawDb = ((h / 2 - y) / (h / 2 - 8)) * 16;
          b.gain = Math.max(-15, Math.min(15, Math.round(rawDb * 2) / 2));
        }
        renderStageEqPanel();
        commitStageEqUpdate(false);
      } else {
        const hit = hitTestBand(x, y, cfg);
        if (hit !== _eqCanvasHoverBand) {
          _eqCanvasHoverBand = hit;
          eqCanvas.style.cursor = hit >= 0 ? 'grab' : 'crosshair';
          drawStageEqCurve(activeMixerTarget.type, activeMixerTarget.id, cfg);
        }
      }
    });

    const endDrag = () => {
      if (_eqCanvasDragBand >= 0) {
        _eqCanvasDragBand = -1;
        renderStageEqPanel();
        commitStageEqUpdate(true);
      }
    };
    eqCanvas.addEventListener('pointerup', endDrag);
    eqCanvas.addEventListener('pointercancel', endDrag);
    eqCanvas.addEventListener('pointerleave', () => {
      if (_eqCanvasDragBand < 0 && _eqCanvasHoverBand >= 0) {
        _eqCanvasHoverBand = -1;
        const { type, id, cfg } = getStageEqTargetConfig();
        drawStageEqCurve(type, id, cfg);
      }
    });

    eqCanvas.addEventListener('wheel', (ev) => {
      const { cfg } = getStageEqTargetConfig();
      const { x, y } = getCanvasCoords(ev);
      const idx = _eqCanvasDragBand >= 0 ? _eqCanvasDragBand : hitTestBand(x, y, cfg);
      if (idx < 0) return;
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.2 : -0.2;
      const curQ = Number(cfg.eq[idx].q) || 1.0;
      cfg.eq[idx].q = Math.max(0.3, Math.min(10, Math.round((curQ + delta) * 10) / 10));
      renderStageEqPanel();
      commitStageEqUpdate(true);
    }, { passive: false });

    eqCanvas.addEventListener('dblclick', (ev) => {
      const { cfg } = getStageEqTargetConfig();
      const { x, y } = getCanvasCoords(ev);
      const hit = hitTestBand(x, y, cfg);
      if (hit < 0) return;
      cfg.eq[hit].gain = 0;
      renderStageEqPanel();
      commitStageEqUpdate(true);
    });
  }

  const panEl = document.getElementById('rngStageChPan');
  if (panEl) {
    panEl.oninput = (e) => {
      const t = getStageEqTargetConfig();
      if (t.type !== 'channel') return;
      t.cfg.pan = parseFloat(e.target.value) || 0;
      const pv = document.getElementById('valStageChPan');
      if (pv) pv.textContent = formatPanText(t.cfg.pan);
      engine.updateChannelMixer(t.id, t.cfg);
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(t.r);
      saveState();
    };
    panEl.ondblclick = () => {
      const t = getStageEqTargetConfig();
      if (t.type !== 'channel') return;
      t.cfg.pan = 0;
      panEl.value = '0';
      const pv = document.getElementById('valStageChPan');
      if (pv) pv.textContent = formatPanText(0);
      engine.updateChannelMixer(t.id, t.cfg);
      saveStateNow();
    };
  }

  const revEl = document.getElementById('rngStageChRev');
  if (revEl) {
    revEl.oninput = (e) => {
      const t = getStageEqTargetConfig();
      if (t.type !== 'channel') return;
      const v = parseFloat(e.target.value) || 0;
      t.cfg.reverbSend = v;
      t.cfg.reverbMuted = false;
      const rv = document.getElementById('valStageChRev');
      if (rv) rv.textContent = `${Math.round(v * 100)}%`;
      engine.updateChannelMixer(t.id, t.cfg);
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(t.r);
      saveState();
    };
  }

  const busSel = document.getElementById('selStageChBus');
  if (busSel) {
    busSel.onchange = (e) => {
      const t = getStageEqTargetConfig();
      if (t.type !== 'channel') return;
      t.cfg.outputBus = e.target.value;
      engine.initAudio();
      engine.updateChannelMixer(t.id, t.cfg);
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(t.r);
      saveStateNow();
    };
  }

  const sampleBtn = document.getElementById('btnStageChSample');
  if (sampleBtn) {
    sampleBtn.onclick = () => {
      const t = getStageEqTargetConfig();
      if (t.type !== 'channel') return;
      selectedMixerLane = t.id;
      openVstPluginWindow('channel', t.id, 'sample');
    };
  }

  // FX Reverb EQ / Parameters wiring
  const btnFxRevEq = document.getElementById('btnFxReverbEq');
  if (btnFxRevEq) {
    btnFxRevEq.onclick = () => selectMixerTarget('reverb', 'reverb');
  }

  const rngRevPre = document.getElementById('rngStageRevPre');
  if (rngRevPre) {
    rngRevPre.oninput = (e) => {
      const fx = ensureFxReverbState();
      fx.preDelayMs = parseInt(e.target.value, 10) || 0;
      const pv = document.getElementById('valStageRevPre');
      if (pv) pv.textContent = `${fx.preDelayMs} ms`;
      engine.setReverbParams({ preDelayMs: fx.preDelayMs });
      saveState();
    };
    rngRevPre.onchange = () => saveStateNow();
  }

  const rngRevDamp = document.getElementById('rngStageRevDamp');
  if (rngRevDamp) {
    rngRevDamp.oninput = (e) => {
      const fx = ensureFxReverbState();
      fx.damping = parseInt(e.target.value, 10) || 0;
      const dv = document.getElementById('valStageRevDamp');
      if (dv) dv.textContent = `${fx.damping}%`;
      engine.setReverbParams({ damping: fx.damping });
      saveState();
    };
    rngRevDamp.onchange = () => saveStateNow();
  }

  const selRevPreset = document.getElementById('selStageRevPreset');
  if (selRevPreset) {
    selRevPreset.onchange = (e) => {
      const p = STAGE_REVERB_PRESETS[e.target.value];
      e.target.value = '';
      if (!p) return;
      const fx = ensureFxReverbState();
      fx.decaySec = p.decaySec;
      fx.preDelayMs = p.preDelayMs;
      fx.damping = p.damping;
      fx.eq = ensureChannelEq({
        eqBypass: p.eqBypass,
        hpfEnabled: p.hpfEnabled,
        hpfFreq: p.hpfFreq,
        eq: JSON.parse(JSON.stringify(p.eq))
      });
      engine.setReverbParams(fx);
      engine.setReverbEqState(fx.eq);
      const elDec = document.getElementById('rngRevDecay');
      if (elDec) elDec.value = String(fx.decaySec);
      const valDec = document.getElementById('valRevDecay');
      if (valDec) valDec.textContent = `${Number(fx.decaySec).toFixed(1)}s`;
      renderStageEqPanel();
      saveStateNow();
    };
  }
})();

function getMixerLayerLanes(r) {
  if (mixerLayerFilter === 'all') return GM_DRUM_LANES;
  if (mixerLayerFilter === 'core') return GM_DRUM_LANES.filter((l) => CORE_DRUM_LANE_IDS.has(l.id));
  if (mixerLayerFilter === 'thai') return GM_DRUM_LANES.filter((l) => THAI_PERC_LANE_IDS.has(l.id));
  if (mixerLayerFilter === 'perc') {
    return GM_DRUM_LANES.filter((l) => !CORE_DRUM_LANE_IDS.has(l.id) && !THAI_PERC_LANE_IDS.has(l.id));
  }
  const used = new Set();
  Object.values(r?.sections || {}).forEach((sec) => {
    (sec?.notes || []).forEach((n) => used.add(n.laneId));
  });
  const active = GM_DRUM_LANES.filter((l) => used.has(l.id));
  return active.length > 0 ? active : GM_DRUM_LANES.filter((l) => CORE_DRUM_LANE_IDS.has(l.id));
}

function renderMixer() {
  const r = getActiveRhythm();
  const rack = document.getElementById('mixerChannels');
  if (!rack) return;
  rack.innerHTML = '';

  const buses = Array.isArray(appState.busGroups) ? appState.busGroups : [];
  const lanesToShow = getMixerLayerLanes(r);

  lanesToShow.forEach((lane) => {
    const ch = ensureChannelInserts(ensureChannelEq(r.mixer[lane.id]));
    const revSendVal = ch.reverbSend ?? (lane.id === 'kick' ? 0.05 : 0.25);
    ch.reverbSend = revSendVal;
    if (ch.outputBus !== 'main' && !buses.some((b) => b.id === ch.outputBus)) {
      ch.outputBus = 'main';
    }

    const eqActive = isChannelEqActive(ch);
    const isSel = activeMixerTarget.type === 'channel' && activeMixerTarget.id === lane.id;
    const shortName = SHORT_LANE_LABELS[lane.id] || lane.id;

    const strip = document.createElement('div');
    strip.className = `fader-strip s1-strip-clean${isSel ? ' is-selected' : ''}${mixerRevSendMode ? ' is-rev-send-mode' : ''}`;
    strip.dataset.lane = lane.id;
    strip.dataset.group = getDrumChannelGroup(lane.id);

    const faderMin = 0;
    const faderMax = mixerRevSendMode ? 1.0 : 1.5;
    const faderStep = mixerRevSendMode ? 0.05 : 0.02;
    const faderVal = mixerRevSendMode ? revSendVal : ch.gain;
    const faderReadout = mixerRevSendMode ? `REV ${Math.round(revSendVal * 100)}%` : formatGainToDb(ch.gain);
    const scaleHtml = mixerRevSendMode
      ? '<span>100</span><span>75</span><span>50</span><span>25</span><span>0</span>'
      : '<span>+3</span><span>0</span><span>-6</span><span>-12</span><span>-∞</span>';

    strip.innerHTML = `
      <div class="s1-ch-identity" title="แตะเพื่อปรับ EQ / PAN / REV ของ ${lane.name}">
        <span class="s1-ch-icon" aria-hidden="true">${DRUM_LANE_ICONS[lane.id] || ''}</span>
        <span class="s1-ch-name-top">${shortName}</span>
        <span class="s1-eq-dot${eqActive ? ' is-active' : ''}" title="EQ Active"></span>
      </div>

      <div class="strip-ms-row">
        <button type="button" class="btn-mute${ch.mute ? ' is-muted' : ''}" title="Mute">M</button>
        <button type="button" class="btn-solo${ch.solo ? ' is-solo' : ''}" title="Solo">S</button>
      </div>

      <div class="v-fader-well">
        <div class="v-fader-scale">${scaleHtml}</div>
        <input type="range" class="v-fader-input" min="${faderMin}" max="${faderMax}" step="${faderStep}" value="${faderVal}" data-param="${mixerRevSendMode ? 'reverbSend' : 'gain'}" ${mixerRevSendMode ? '' : 'data-unity="true"'} aria-label="${mixerRevSendMode ? 'Reverb send' : 'Fader'} ${lane.name}" />
        <div class="ch-v-meter" data-ch-meter="${lane.id}" aria-hidden="true">
          <div class="ch-v-meter-fill"></div>
          <div class="ch-v-meter-peak"></div>
        </div>
      </div>

      <div class="fader-db-readout val-gain">${faderReadout}</div>

      <div class="s1-scribble-row">
        <button type="button" class="scribble-strip" title="แตะเพื่อเลือกและลองฟังเสียง ${lane.name}">${shortName}</button>
      </div>
    `;

    strip.querySelector('.s1-ch-identity').onclick = () => {
      selectedMixerLane = lane.id;
      selectMixerTarget('channel', lane.id);
    };

    strip.querySelector('.scribble-strip').onclick = () => {
      selectedMixerLane = lane.id;
      selectMixerTarget('channel', lane.id);
      engine.previewSample(lane.id, 0.92);
    };

    const faderInp = strip.querySelector('.v-fader-input');
    faderInp.oninput = (e) => {
      const val = parseFloat(e.target.value);
      if (mixerRevSendMode) {
        ch.reverbSend = val;
        ch.reverbMuted = false;
        strip.querySelector('.val-gain').textContent = `REV ${Math.round(val * 100)}%`;
        if (activeMixerTarget.type === 'channel' && activeMixerTarget.id === lane.id) {
          const revEl = document.getElementById('rngStageChRev');
          const revVal = document.getElementById('valStageChRev');
          if (revEl) revEl.value = String(val);
          if (revVal) revVal.textContent = `${Math.round(val * 100)}%`;
        }
      } else {
        ch.gain = val;
        strip.querySelector('.val-gain').textContent = formatGainToDb(val);
      }
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(r);
      saveState();
    };
    faderInp.ondblclick = () => {
      if (mixerRevSendMode) {
        ch.reverbSend = 0;
        faderInp.value = '0';
        strip.querySelector('.val-gain').textContent = 'REV 0%';
      } else {
        ch.gain = 1.0;
        faderInp.value = '1';
        strip.querySelector('.val-gain').textContent = formatGainToDb(1.0);
      }
      engine.updateChannelMixer(lane.id, ch);
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(r);
      saveStateNow();
    };

    strip.querySelector('.btn-mute').onclick = () => {
      ch.mute = !ch.mute;
      engine.updateAllChannelMixers();
      if (document.getElementById('chkGlobalMixAllSongs')?.checked) syncGlobalMixToAllRhythms(r);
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
  renderStageEqPanel();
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
    r.mixer[lane.id] = ensureChannelEq({
      gain: 1.0,
      pan: 0,
      low: 0,
      mid: 0,
      high: 0,
      eqBypass: false,
      hpfEnabled: false,
      hpfFreq: 80,
      hpfSlope: 12,
      lpfEnabled: false,
      lpfFreq: 18000,
      lpfSlope: 12,
      eq: createDefaultEq4(),
      reverbSend: lane.id === 'kick' ? 0.05 : 0.25,
      reverbMuted: false,
      outputBus: 'main',
      mute: false,
      solo: false
    });
    engine.sampleMeta[lane.id] = { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
  });
  appState.masterEq = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35, hpfSlope: 12, lpfEnabled: false, lpfFreq: 18000, lpfSlope: 12 });
  engine.setMasterEqState(appState.masterEq);
  appState.fxReverb = null;
  const fxReset = ensureFxReverbState();
  engine.setReverbParams(fxReset);
  engine.setReverbEqState(fxReset.eq);
  engine.updateAllChannelMixers();
  if (document.getElementById('chkGlobalMixAllSongs').checked) syncGlobalMixToAllRhythms(r);
  renderMixer();
  renderStageEqPanel();
  saveStateNow();
  showToast('รีเซ็ตทุกแชนแนล, Master EQ และ Reverb แล้ว', 'info');
};

document.querySelectorAll('input[name="routingMode"]').forEach((radio) => {
  radio.onchange = (e) => {
    engine.routingMode = e.target.value;
    appState.routingMode = engine.routingMode;
    engine.applyRouting();
    saveStateNow();
  };
});

const selClickSound = document.getElementById('selClickSound');
if (selClickSound) {
  selClickSound.onchange = async (e) => {
    const soundId = e.target.value || 'metro_1';
    appState.clickSoundId = soundId;
    await engine.setClickSound(soundId);
    saveStateNow();
    engine.previewClick();
  };
}
const btnPreviewClick = document.getElementById('btnPreviewClick');
if (btnPreviewClick) {
  btnPreviewClick.onclick = () => engine.previewClick();
}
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
let activeVst = null; // { targetType: 'channel'|'bus'|'main', targetId, mod: 'eq'|'sample' }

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
  // Compressor & Analog Color were removed from StageRhythm Pro — EQ-only insert.
  activeVst = { targetType, targetId, mod: (mod === 'comp' || mod === 'color') ? 'eq' : mod };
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
    if (stageRtaEnabled && engine.ctx) {
      const t = getStageEqTargetConfig();
      drawStageEqCurve(t.type, t.id, t.cfg);
    }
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
  if (masterIdHead) masterIdHead.onclick = () => selectMixerTarget('main', 'main');
  if (btnSelMaster) btnSelMaster.onclick = () => selectMixerTarget('main', 'main');

  if (btnMasterQEq) {
    btnMasterQEq.onclick = () => {
      if (activeMixerTarget.type === 'main') {
        if (!appState.masterEq) appState.masterEq = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
        appState.masterEq.eqBypass = !appState.masterEq.eqBypass;
        renderStageEqPanel();
        commitStageEqUpdate(true);
      } else {
        selectMixerTarget('main', 'main');
      }
    };
  }

  const btnMasterStripPwr = document.getElementById('btnMasterStripPower');
  if (btnMasterStripPwr) {
    btnMasterStripPwr.onclick = () => {
      if (!appState.masterEq) appState.masterEq = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
      appState.masterEq.eqBypass = !appState.masterEq.eqBypass;
      renderStageEqPanel();
      commitStageEqUpdate(true);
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
    const fileList = Array.from(uniqueFiles);
    const FETCH_CONCURRENCY = 6;
    let fetchCursor = 0;
    const fetchWorker = async () => {
      while (fetchCursor < fileList.length) {
        const fileName = fileList[fetchCursor++];
        const fetchUrl = fileName.startsWith('../')
          ? `./kits/${fileName.slice(3)}`
          : `${basePath}/${encodeURIComponent(fileName)}`;
        const res = await fetch(fetchUrl);
        if (res.ok) {
          filesMap[fileName] = await res.arrayBuffer();
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(FETCH_CONCURRENCY, fileList.length) }, () => fetchWorker())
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
    // v12 imports the drum bank (39 rhythms across pop/rock/metal/funk/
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
    // v22: normalize SWING to 50% across all rhythms.
    const SEED_VERSION = 22;
    let didMigrate = false;
    if ((saved.seedVersion ?? 1) < SEED_VERSION) {
      // Keep only user-created rhythms (ids like 'r_<timestamp>'); replace all seed rhythms (r1..rN)
      const userRhythms = saved.rhythms
        .filter((r) => !/^r\d+$/.test(r.id))
        .map((r) => ({ ...r, swing: 50 }));
      const freshSeeds = initialRhythms.map((r) => JSON.parse(JSON.stringify(r)));
      saved.rhythms = [...freshSeeds, ...userRhythms];
      saved.seedVersion = SEED_VERSION;
      if (!saved.rhythms.some((r) => r.id === saved.activeRhythmId)) {
        saved.activeRhythmId = saved.rhythms[0].id;
      }
      didMigrate = true;
    }

    // Rename legacy default setlist & mixer-preset names to English. Exact match only,
    // so user-renamed items are never touched.
    const legacyNames = {
      'รอบค่ำ (เซตหลัก)': 'Evening Gig (Main Set)',
      'ลูกทุ่ง / งานเลี้ยง': 'Lukthung / Party',
      'ค่ามาตรฐาน (Studio)': 'Studio Default'
    };
    (saved.setlists || []).forEach((s) => {
      if (legacyNames[s.name]) {
        s.name = legacyNames[s.name];
        didMigrate = true;
      }
    });
    (saved.mixerPresets || []).forEach((p) => {
      if (legacyNames[p.name]) {
        p.name = legacyNames[p.name];
        didMigrate = true;
      }
    });

    appState = { ...appState, ...saved };
    // Always merge curated factory mixer presets while keeping all user-saved presets intact
    const factoryPresets = createFactoryMixerPresets();
    const factoryIds = new Set(factoryPresets.map((p) => p.id));
    const userPresets = (appState.mixerPresets || []).filter((p) => !p.builtin && !factoryIds.has(p.id));
    appState.mixerPresets = [...factoryPresets, ...userPresets];
    if (!appState.mixerPresets.some((p) => p.id === appState.activeMixerPresetId)) {
      appState.activeMixerPresetId = factoryPresets[0].id;
    }
    if (!appState.rhythmSongs || typeof appState.rhythmSongs !== 'object') {
      appState.rhythmSongs = {};
    }
    appState.rhythms = appState.rhythms.map(ensureRhythmSections);
    if (saved.pedalBindings) {
      pedal.bindings = { ...pedal.bindings, ...saved.pedalBindings };
    }
    if (didMigrate) {
      saveStateNow();
    }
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
  const fxInit = ensureFxReverbState();
  if (!appState.masterEq) appState.masterEq = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
  engine.setMasterEqState(appState.masterEq);
  engine.setAnalogBusState(appState.analogMasterBus);
  engine.syncBusGroups(appState.busGroups);
  engine.setReverbParams(fxInit);
  engine.setReverbEqState(fxInit.eq);
  engine.setRtaSource(activeMixerTarget.type, activeMixerTarget.id);
  if (appState.routingMode) {
    engine.routingMode = appState.routingMode;
    document.querySelectorAll('input[name="routingMode"]').forEach((r) => {
      r.checked = r.value === appState.routingMode;
    });
  }
  const savedClickSound = appState.clickSoundId || 'metro_1';
  engine.clickSoundId = savedClickSound;
  const elClickSel = document.getElementById('selClickSound');
  if (elClickSel) elClickSel.value = savedClickSound;
  const elFxEqBtn = document.getElementById('btnFxReverbEq');
  if (elFxEqBtn) elFxEqBtn.classList.toggle('is-on', isChannelEqActive(fxInit.eq));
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
        if (midiPlayer.isPlaying) midiPlayer.stop();
        const song = midiPlayer.loadSong(buffer, name);
        updateMidiHeaderUI(song);
        renderMidiPlaylist();
        syncTransportUI();
        showToast(`โหลด "${name}" แล้ว — กด ▶ PLAY MIDI มุมล่างขวาเพื่อเล่น`, 'info', 2000);
      } catch (err) {
        showToast(`Could not load ${name}: ${err.message}`, 'error');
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
