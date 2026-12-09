export const GM_DRUM_LANES = [
  { id: 'kick',   note: 36, name: 'Kick (36)' },
  { id: 'snare',  note: 38, name: 'Snare (38)' },
  { id: 'rim',    note: 37, name: 'Rimshot (37)' },
  { id: 'hhc',    note: 42, name: 'Closed HH (42)' },
  { id: 'hho',    note: 46, name: 'Open HH (46)' },
  { id: 'tom1',   note: 48, name: 'High Tom (48)' },
  { id: 'tom2',   note: 45, name: 'Mid Tom (45)' },
  { id: 'tom3',   note: 41, name: 'Floor Tom (41)' },
  { id: 'crash',  note: 49, name: 'Crash (49)' },
  { id: 'ride',   note: 51, name: 'Ride (51)' },
  { id: 'cowbell',    note: 56, name: 'Cowbell (56)' },
  { id: 'tambourine', note: 54, name: 'Tambourine (54)' },
  { id: 'congas',     note: 63, name: 'Conga Hi (63)' },
  { id: 'conga_hi_m', note: 62, name: 'Conga Hi Mute (62)' },
  { id: 'conga_lo',   note: 64, name: 'Conga Lo (64)' },
  { id: 'conga_lo_m', note: 65, name: 'Conga Lo Mute (65)' },
  { id: 'bongos',     note: 60, name: 'Bongo Hi (60)' },
  { id: 'bongo_hi_m', note: 66, name: 'Bongo Hi Mute (66)' },
  { id: 'bongo_lo',   note: 61, name: 'Bongo Lo (61)' },
  { id: 'bongo_lo_m', note: 67, name: 'Bongo Lo Mute (67)' },
  { id: 'shaker',     note: 70, name: 'Shaker (70)' },
  { id: 'ching',      note: 81, name: 'Ching ฉิ่ง (81)' },
  { id: 'chub',       note: 80, name: 'Chub ฉับ (80)' },
  { id: 'chab',       note: 55, name: 'Chab ฉาบ (55)' },
  { id: 'gong',       note: 52, name: 'Gong ฆ้อง (52)' }
];

// GM->lane map used by the importer and playback. Extended grooves encode hi-hat
// on notes 60-65 (their own scheme), so those MUST resolve to hi-hat here or every
// imported groove's hats turn into congas/bongos. Conga/Bongo/Tamb/Shaker are added
// to specific Latin/World grooves via the percussion overlay in build-bank, not by
// stealing the hi-hat notes.
export const GM_NOTE_TO_LANE = {
  // Kick
  35: 'kick', 36: 'kick',
  // Snare + rim/clap
  38: 'snare', 40: 'snare',
  37: 'rim', 39: 'rim',
  // Hi-Hat: GM 42/44/46 (canonical) AND hi-hat articulation 60-65
  42: 'hhc', 44: 'hhc', 46: 'hho',
  60: 'hho', 61: 'hhc', 62: 'hhc', 63: 'hhc', 64: 'hhc', 65: 'hhc',
  // Toms (GM 41-50)
  41: 'tom3', 43: 'tom3', 45: 'tom2', 47: 'tom2', 48: 'tom1', 50: 'tom1',
  // Cymbals (GM 49-59)
  49: 'crash', 52: 'crash', 55: 'crash', 57: 'crash', 58: 'crash',
  51: 'ride', 53: 'ride', 59: 'ride',
  // Dedicated percussion lanes (real samples from SoulCiety)
  56: 'cowbell', 54: 'tambourine'
};

// Strict General MIDI Drum Map (GM 35..82) — preserves Congas, Bongos, Timbales,
// Tambourine, Maracas, Claves, Triangle, Shaker. GM hi-hat = 42/44/46 ONLY;
// 60-65 are CONGA/BONGO (not hi-hat).
export const STANDARD_GM_DRUM_MAP = {
  // Kick
  35: 'kick', 36: 'kick',
  // Sidestick / Hand Clap
  37: 'rim', 39: 'rim',
  // Acoustic / Electric Snare
  38: 'snare', 40: 'snare',
  // Toms
  41: 'tom3', 43: 'tom3', 45: 'tom2', 47: 'tom2', 48: 'tom1', 50: 'tom1',
  // Hi-Hat (GM only: 42 closed / 44 pedal / 46 open)
  42: 'hhc', 44: 'hhc', 46: 'hho',
  // Cymbals
  49: 'crash', 52: 'crash', 55: 'crash', 57: 'crash', 58: 'crash',
  51: 'ride', 53: 'ride', 59: 'ride',
  // Percussion (GM note -> dedicated lane)
  56: 'cowbell',        // Cowbell
  54: 'tambourine',     // Tambourine
  60: 'bongos', 61: 'bongos', // Bongos
  62: 'congas', 63: 'congas', 64: 'congas', // Congas
  65: 'congas', 66: 'congas', // Timbale -> fold onto congas
  70: 'shaker',                  // Maracas / Shaker
  75: 'shaker',                 // Claves -> fold onto shaker
  80: 'ching',                  // Mute Triangle -> ฉิ่ง (Ching)
  81: 'ching'                   // Open Triangle -> ฉิ่ง (Ching)
};

export const SECTION_KEYS = [
  'intro1', 'intro2', 'intro3', 'intro4',
  'var1', 'var2', 'var3', 'var4',
  'fill1', 'fill2', 'fill3', 'fill4',
  'ending1', 'ending2', 'ending3', 'ending4'
];

export const DEFAULT_SECTION_LABELS = {
  intro1:  'Intro 1',
  intro2:  'Intro 2',
  intro3:  'Intro 3',
  intro4:  'Intro 4',
  var1:    'Variation A',
  var2:    'Pre-Chorus',
  var3:    'Chorus',
  var4:    'Solo / Break',
  fill1:   'Fill 1 (soft)',
  fill2:   'Fill 2 (medium)',
  fill3:   'Fill 3 (build)',
  fill4:   'Fill 4 (big)',
  ending1: 'Ending 1 (cut)',
  ending2: 'Ending 2 (repeat)',
  ending3: 'Ending 3 (slow)',
  ending4: 'Ending 4 (finale)'
};

export function getStepsPerBar(beats = 4) {
  if (beats === 6) return 12;
  return Math.max(1, beats) * 4;
}

export function getBeatStepInterval(beats = 4) {
  return beats === 6 ? 2 : 4;
}

export function formatMeterLabel(beats = 4) {
  return beats === 6 ? '6/8' : `${beats}/4`;
}

function createEmptySection(beats = 4, label = '', bars = 1) {
  return { label, beats, bars, notes: [] };
}

export function createDefaultEq4() {
  return [
    { enabled: true, type: 'lowshelf',  freq: 80,   gain: 0, q: 0.7 },
    { enabled: true, type: 'peaking',   freq: 400,  gain: 0, q: 1.4 },
    { enabled: true, type: 'peaking',   freq: 2500, gain: 0, q: 1.4 },
    { enabled: true, type: 'highshelf', freq: 8000, gain: 0, q: 0.7 }
  ];
}

export const CUT_SLOPE_STAGES = {
  12: [{ q: 0.7071, mult: 1.0 }],
  18: [{ q: 0.7071, mult: 1.0 }, { q: 0.50, mult: 0.72 }],
  24: [{ q: 0.5412, mult: 1.0 }, { q: 1.3065, mult: 1.0 }],
  36: [{ q: 0.5176, mult: 1.0 }, { q: 0.7071, mult: 1.0 }, { q: 1.9319, mult: 1.0 }],
  48: [{ q: 0.5098, mult: 1.0 }, { q: 0.6013, mult: 1.0 }, { q: 0.9000, mult: 1.0 }, { q: 2.5629, mult: 1.0 }]
};

export function normalizeCutSlope(val) {
  const n = Number(val);
  return CUT_SLOPE_STAGES[n] ? n : 12;
}

export function ensureChannelEq(ch) {
  if (!ch || typeof ch !== 'object') return ch;
  if (!Array.isArray(ch.eq) || ch.eq.length !== 4) {
    const def = createDefaultEq4();
    if (typeof ch.low === 'number' && ch.low !== 0) def[0].gain = ch.low;
    if (typeof ch.mid === 'number' && ch.mid !== 0) def[1].gain = ch.mid;
    if (typeof ch.high === 'number' && ch.high !== 0) def[3].gain = ch.high;
    ch.eq = def;
  } else {
    const def = createDefaultEq4();
    ch.eq = ch.eq.map((b, idx) => ({
      enabled: b?.enabled !== false,
      type: b?.type || def[idx].type,
      freq: Number.isFinite(b?.freq) ? b.freq : def[idx].freq,
      gain: Number.isFinite(b?.gain) ? b.gain : 0,
      q: Number.isFinite(b?.q) ? b.q : def[idx].q
    }));
  }
  if (typeof ch.eqBypass !== 'boolean') ch.eqBypass = false;
  if (typeof ch.hpfEnabled !== 'boolean') ch.hpfEnabled = false;
  if (!Number.isFinite(Number(ch.hpfFreq))) ch.hpfFreq = 80;
  ch.hpfSlope = normalizeCutSlope(ch.hpfSlope);
  if (typeof ch.lpfEnabled !== 'boolean') ch.lpfEnabled = false;
  if (!Number.isFinite(Number(ch.lpfFreq))) ch.lpfFreq = 18000;
  ch.lpfSlope = normalizeCutSlope(ch.lpfSlope);
  return ch;
}

export function ensureRhythmSections(r) {
  if (!r.sections) r.sections = {};
  const defaultBeats = r.sections.var1?.beats || 4;

  // Migrate legacy 12-section data cleanly if present
  if (r.sections.intro && !r.sections.intro1) {
    r.sections.intro1 = r.sections.intro;
  }
  if (r.sections.ending && !r.sections.ending1) {
    r.sections.ending1 = r.sections.ending;
  }
  if (r.sections.solo && !r.sections.var4?.notes?.length) {
    r.sections.var4 = r.sections.solo;
  }

  SECTION_KEYS.forEach((key) => {
    if (!r.sections[key]) {
      r.sections[key] = createEmptySection(defaultBeats, DEFAULT_SECTION_LABELS[key] || key, 1);
    } else if (!r.sections[key].bars) {
      r.sections[key].bars = 1;
    }
  });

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
  if (typeof r.swing !== 'number') r.swing = 50;
  if (typeof r.pocketMs !== 'number') r.pocketMs = 6;
  if (typeof r.humanizeMs !== 'number') r.humanizeMs = 0;
  if (!r.laneVolumeTrim || typeof r.laneVolumeTrim !== 'object') r.laneVolumeTrim = {};
  if (!r.mixer || typeof r.mixer !== 'object') r.mixer = {};
  GM_DRUM_LANES.forEach((lane) => {
    if (!r.mixer[lane.id]) {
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
    }
    if (typeof r.mixer[lane.id].reverbSend !== 'number') {
      r.mixer[lane.id].reverbSend = lane.id === 'kick' ? 0.05 : 0.25;
    }
    ensureChannelEq(r.mixer[lane.id]);
  });
  return r;
}

export function createDefaultMixerPreset(id, name, baseRhythm = null) {
  const mixer = {};
  const sampleMeta = {};
  const laneKitOverride = {};

  GM_DRUM_LANES.forEach((lane) => {
    const srcMix = baseRhythm?.mixer?.[lane.id];
    mixer[lane.id] = srcMix
      ? ensureChannelEq(JSON.parse(JSON.stringify(srcMix)))
      : ensureChannelEq({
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
        });

    sampleMeta[lane.id] = { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
    laneKitOverride[lane.id] = null;
  });

  return {
    id,
    name,
    kitId: 'ad2_gm_live',
    mixer,
    sampleMeta,
    laneKitOverride
  };
}

export function createFactoryMixerPresets() {
  const buildPreset = (id, name, { fxReverb, masterEq, lanes = {} } = {}) => {
    const p = createDefaultMixerPreset(id, name, null);
    p.builtin = true;
    p.fxReverb = {
      returnVol: fxReverb?.returnVol ?? 0.35,
      decaySec: fxReverb?.decaySec ?? 1.6,
      muted: Boolean(fxReverb?.muted)
    };
    p.masterEq = ensureChannelEq({
      eqBypass: false,
      hpfEnabled: Boolean(masterEq?.hpfEnabled),
      hpfFreq: masterEq?.hpfFreq ?? 35,
      eq: masterEq?.eq || createDefaultEq4()
    });

    Object.entries(lanes).forEach(([laneId, cfg]) => {
      const target = p.mixer[laneId];
      if (!target || !cfg) return;
      if (typeof cfg.gain === 'number') target.gain = cfg.gain;
      if (typeof cfg.pan === 'number') target.pan = cfg.pan;
      if (typeof cfg.reverbSend === 'number') target.reverbSend = cfg.reverbSend;
      if (typeof cfg.hpfEnabled === 'boolean') target.hpfEnabled = cfg.hpfEnabled;
      if (typeof cfg.hpfFreq === 'number') target.hpfFreq = cfg.hpfFreq;
      if (Array.isArray(cfg.eq)) {
        cfg.eq.forEach((b, idx) => {
          if (target.eq[idx] && b) Object.assign(target.eq[idx], b);
        });
      }
    });
    return p;
  };

  const hatCymIds = ['hhc', 'hho', 'crash', 'ride'];
  const tomIds = ['tom1', 'tom2', 'tom3'];
  const percIds = ['cowbell', 'tambourine', 'congas', 'conga_hi_m', 'conga_lo', 'conga_lo_m', 'bongos', 'bongo_hi_m', 'bongo_lo', 'bongo_lo_m', 'shaker'];
  const thaiIds = ['ching', 'chub', 'chab', 'gong'];
  const applyGroup = (obj, ids, cfg) => {
    ids.forEach((id) => { obj[id] = { ...(obj[id] || {}), ...cfg }; });
  };

  // 1. Studio Default (Flat Reference)
  const pDefault = buildPreset('mp_default', 'Studio Default', {
    fxReverb: { returnVol: 0.35, decaySec: 1.6, muted: false }
  });

  // 2. Live Band / PA Stage
  const liveLanes = {
    kick:  { gain: 1.12, reverbSend: 0.03, hpfEnabled: true, hpfFreq: 30, eq: [{ freq: 65, gain: 3.5 }, { freq: 360, gain: -3.5 }, { freq: 3200, gain: 2.5 }, { gain: 0 }] },
    snare: { gain: 1.08, reverbSend: 0.32, hpfEnabled: true, hpfFreq: 90, eq: [{ freq: 180, gain: 1.5 }, { freq: 450, gain: -2.0 }, { freq: 2800, gain: 3.5 }, { freq: 9000, gain: 2.0 }] },
    rim:   { gain: 1.05, reverbSend: 0.35, hpfEnabled: true, hpfFreq: 120, eq: [{ gain: 0 }, { gain: 0 }, { freq: 3000, gain: 3.0 }, { freq: 9000, gain: 1.5 }] },
    tom1:  { pan: -0.35, reverbSend: 0.28, hpfEnabled: true, hpfFreq: 75, eq: [{ freq: 120, gain: 2.0 }, { freq: 420, gain: -3.0 }, { freq: 3200, gain: 2.0 }, { gain: 0 }] },
    tom2:  { pan: 0.05,  reverbSend: 0.28, hpfEnabled: true, hpfFreq: 65, eq: [{ freq: 100, gain: 2.0 }, { freq: 380, gain: -3.0 }, { freq: 3000, gain: 2.0 }, { gain: 0 }] },
    tom3:  { pan: 0.40,  reverbSend: 0.25, hpfEnabled: true, hpfFreq: 50, eq: [{ freq: 80, gain: 2.5 }, { freq: 340, gain: -3.0 }, { freq: 2800, gain: 1.5 }, { gain: 0 }] }
  };
  applyGroup(liveLanes, hatCymIds, { hpfEnabled: true, hpfFreq: 180, reverbSend: 0.22, eq: [{ gain: -2.0 }, { gain: 0 }, { gain: 0 }, { freq: 10000, gain: 2.0 }] });
  const pLive = buildPreset('mp_live_pa', 'Live Band / PA Stage', {
    fxReverb: { returnVol: 0.28, decaySec: 1.4, muted: false },
    masterEq: { hpfEnabled: true, hpfFreq: 35, eq: [{ freq: 70, gain: 1.5, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 350, gain: -1.5, type: 'peaking', q: 1.4, enabled: true }, { freq: 2800, gain: 1.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 10000, gain: 1.5, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: liveLanes
  });

  // 3. Acoustic Cafe / Unplugged
  const cafeLanes = {
    kick:  { gain: 0.86, reverbSend: 0.08, hpfEnabled: true, hpfFreq: 35, eq: [{ freq: 80, gain: 2.0 }, { freq: 380, gain: -2.0 }, { freq: 2500, gain: -1.0 }, { gain: -1.5 }] },
    snare: { gain: 0.90, reverbSend: 0.22, hpfEnabled: true, hpfFreq: 100, eq: [{ freq: 180, gain: 1.0 }, { gain: 0 }, { freq: 2400, gain: 1.0 }, { freq: 8000, gain: -1.5 }] },
    rim:   { gain: 0.95, reverbSend: 0.28, hpfEnabled: true, hpfFreq: 130 }
  };
  applyGroup(cafeLanes, hatCymIds, { gain: 0.85, hpfEnabled: true, hpfFreq: 180, reverbSend: 0.18, eq: [{ gain: 0 }, { gain: 0 }, { gain: -1.0 }, { freq: 8000, gain: -2.5 }] });
  const pCafe = buildPreset('mp_acoustic_cafe', 'Acoustic Cafe / Unplugged', {
    fxReverb: { returnVol: 0.22, decaySec: 1.1, muted: false },
    masterEq: { hpfEnabled: true, hpfFreq: 35, eq: [{ freq: 85, gain: 1.5, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 400, gain: -1.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 2500, gain: -0.5, type: 'peaking', q: 1.4, enabled: true }, { freq: 9000, gain: -1.0, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: cafeLanes
  });

  // 4. Lukthung / Mor Lam Stage
  const lukLanes = {
    kick:  { gain: 1.16, reverbSend: 0.04, hpfEnabled: true, hpfFreq: 30, eq: [{ freq: 60, gain: 4.5 }, { freq: 340, gain: -3.0 }, { freq: 3200, gain: 3.0 }, { gain: 0 }] },
    snare: { gain: 1.10, reverbSend: 0.36, hpfEnabled: true, hpfFreq: 95, eq: [{ freq: 180, gain: 1.5 }, { freq: 450, gain: -2.0 }, { freq: 3000, gain: 3.5 }, { freq: 9500, gain: 2.5 }] },
    rim:   { gain: 1.10, reverbSend: 0.38, hpfEnabled: true, hpfFreq: 120, eq: [{ gain: 0 }, { gain: 0 }, { freq: 3200, gain: 3.5 }, { freq: 9000, gain: 2.0 }] }
  };
  applyGroup(lukLanes, [...percIds, ...thaiIds], { gain: 1.12, hpfEnabled: true, hpfFreq: 120, reverbSend: 0.32, eq: [{ gain: 0 }, { gain: 0 }, { freq: 3600, gain: 2.5 }, { freq: 9000, gain: 2.0 }] });
  applyGroup(lukLanes, hatCymIds, { hpfEnabled: true, hpfFreq: 180, reverbSend: 0.25 });
  const pLukthung = buildPreset('mp_lukthung', 'Lukthung / Mor Lam Stage', {
    fxReverb: { returnVol: 0.38, decaySec: 1.9, muted: false },
    masterEq: { hpfEnabled: true, hpfFreq: 35, eq: [{ freq: 65, gain: 2.5, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 350, gain: -1.5, type: 'peaking', q: 1.4, enabled: true }, { freq: 3000, gain: 2.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 10000, gain: 2.0, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: lukLanes
  });

  // 5. Rock / Metal Punch
  const rockLanes = {
    kick:  { gain: 1.18, reverbSend: 0.04, hpfEnabled: true, hpfFreq: 30, eq: [{ freq: 60, gain: 4.0 }, { freq: 380, gain: -4.5 }, { freq: 3800, gain: 4.5 }, { freq: 8000, gain: 1.0 }] },
    snare: { gain: 1.14, reverbSend: 0.38, hpfEnabled: true, hpfFreq: 85, eq: [{ freq: 180, gain: 2.5 }, { freq: 450, gain: -2.5 }, { freq: 2800, gain: 4.5 }, { freq: 9000, gain: 3.0 }] },
    tom1:  { gain: 1.08, pan: -0.45, reverbSend: 0.35, hpfEnabled: true, hpfFreq: 70, eq: [{ freq: 110, gain: 3.0 }, { freq: 400, gain: -3.5 }, { freq: 3500, gain: 3.0 }, { gain: 0 }] },
    tom2:  { gain: 1.08, pan: 0.05,  reverbSend: 0.35, hpfEnabled: true, hpfFreq: 60, eq: [{ freq: 95, gain: 3.0 }, { freq: 380, gain: -3.5 }, { freq: 3200, gain: 2.5 }, { gain: 0 }] },
    tom3:  { gain: 1.10, pan: 0.45,  reverbSend: 0.32, hpfEnabled: true, hpfFreq: 45, eq: [{ freq: 75, gain: 3.5 }, { freq: 340, gain: -3.5 }, { freq: 3000, gain: 2.5 }, { gain: 0 }] },
    crash: { gain: 1.05, pan: -0.35, hpfEnabled: true, hpfFreq: 200, reverbSend: 0.35, eq: [{ gain: -2.5 }, { gain: 0 }, { gain: 0 }, { freq: 10000, gain: 3.0 }] },
    ride:  { gain: 1.02, pan: 0.35,  hpfEnabled: true, hpfFreq: 200, reverbSend: 0.30, eq: [{ gain: -2.0 }, { gain: 0 }, { gain: 0 }, { freq: 10000, gain: 2.5 }] }
  };
  const pRock = buildPreset('mp_rock_punch', 'Rock / Metal Punch', {
    fxReverb: { returnVol: 0.40, decaySec: 2.1, muted: false },
    masterEq: { hpfEnabled: true, hpfFreq: 30, eq: [{ freq: 65, gain: 2.0, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 380, gain: -2.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 3200, gain: 2.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 10000, gain: 2.0, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: rockLanes
  });

  // 6. Jazz / Lounge / Swing
  const jazzLanes = {
    kick:  { gain: 0.78, reverbSend: 0.12, hpfEnabled: true, hpfFreq: 40, eq: [{ freq: 85, gain: 1.5 }, { freq: 350, gain: -1.5 }, { gain: -1.0 }, { gain: 0 }] },
    snare: { gain: 0.92, reverbSend: 0.30, hpfEnabled: true, hpfFreq: 100, eq: [{ gain: 0 }, { gain: 0 }, { freq: 3500, gain: 2.0 }, { freq: 10000, gain: 2.0 }] },
    ride:  { gain: 1.14, pan: 0.25, hpfEnabled: true, hpfFreq: 180, reverbSend: 0.32, eq: [{ gain: -2.0 }, { gain: 0 }, { freq: 3200, gain: 1.5 }, { freq: 10500, gain: 3.0 }] },
    hho:   { gain: 1.06, pan: -0.25, hpfEnabled: true, hpfFreq: 180, reverbSend: 0.28, eq: [{ gain: -2.0 }, { gain: 0 }, { gain: 0 }, { freq: 10000, gain: 2.5 }] }
  };
  const pJazz = buildPreset('mp_jazz_lounge', 'Jazz / Lounge / Swing', {
    fxReverb: { returnVol: 0.30, decaySec: 1.5, muted: false },
    lanes: jazzLanes
  });

  // 7. Funk / Soul Tight Dry
  const funkLanes = {
    kick:  { gain: 1.10, reverbSend: 0.0, hpfEnabled: true, hpfFreq: 35, eq: [{ freq: 70, gain: 3.0 }, { freq: 350, gain: -3.5 }, { freq: 3000, gain: 2.5 }, { gain: 0 }] },
    snare: { gain: 1.12, reverbSend: 0.14, hpfEnabled: true, hpfFreq: 105, eq: [{ freq: 180, gain: 1.5 }, { freq: 450, gain: -2.5 }, { freq: 3000, gain: 4.0 }, { freq: 9000, gain: 2.0 }] },
    hhc:   { gain: 1.04, reverbSend: 0.06, hpfEnabled: true, hpfFreq: 200, eq: [{ gain: -2.5 }, { gain: 0 }, { gain: 0 }, { freq: 9500, gain: 2.5 }] }
  };
  applyGroup(funkLanes, percIds, { gain: 1.05, reverbSend: 0.10, hpfEnabled: true, hpfFreq: 130 });
  const pFunk = buildPreset('mp_funk_dry', 'Funk / Soul Tight Dry', {
    fxReverb: { returnVol: 0.12, decaySec: 0.8, muted: false },
    lanes: funkLanes
  });

  // 8. Ballad / Big Hall
  const balladLanes = {
    kick:  { gain: 1.04, reverbSend: 0.10, hpfEnabled: true, hpfFreq: 30, eq: [{ freq: 65, gain: 3.0 }, { freq: 350, gain: -2.0 }, { gain: 0 }, { gain: 0 }] },
    snare: { gain: 1.04, reverbSend: 0.55, hpfEnabled: true, hpfFreq: 90, eq: [{ freq: 180, gain: 2.0 }, { gain: 0 }, { freq: 2600, gain: 2.0 }, { freq: 10000, gain: 2.5 }] },
    rim:   { gain: 1.08, reverbSend: 0.55, hpfEnabled: true, hpfFreq: 120, eq: [{ gain: 0 }, { gain: 0 }, { freq: 2800, gain: 2.0 }, { freq: 9500, gain: 2.0 }] }
  };
  applyGroup(balladLanes, tomIds, { reverbSend: 0.48 });
  applyGroup(balladLanes, hatCymIds, { hpfEnabled: true, hpfFreq: 160, reverbSend: 0.40, eq: [{ gain: -2.0 }, { gain: 0 }, { gain: 0 }, { freq: 11000, gain: 3.0 }] });
  const pBallad = buildPreset('mp_ballad_hall', 'Ballad / Big Hall', {
    fxReverb: { returnVol: 0.52, decaySec: 2.8, muted: false },
    lanes: balladLanes
  });

  // 9. Club / EDM / Dance Sub
  const edmLanes = {
    kick:  { gain: 1.20, reverbSend: 0.0, hpfEnabled: false, hpfFreq: 25, eq: [{ freq: 55, gain: 5.5 }, { freq: 320, gain: -3.5 }, { freq: 3500, gain: 2.5 }, { gain: 0 }] },
    snare: { gain: 1.08, reverbSend: 0.26, hpfEnabled: true, hpfFreq: 110, eq: [{ gain: 0 }, { gain: -2.0 }, { freq: 3200, gain: 3.5 }, { freq: 10000, gain: 3.0 }] }
  };
  applyGroup(edmLanes, hatCymIds, { hpfEnabled: true, hpfFreq: 220, reverbSend: 0.18, eq: [{ gain: -3.0 }, { gain: 0 }, { gain: 0 }, { freq: 10500, gain: 3.5 }] });
  const pEdm = buildPreset('mp_club_edm', 'Club / EDM / Dance Sub', {
    fxReverb: { returnVol: 0.24, decaySec: 1.2, muted: false },
    masterEq: { hpfEnabled: false, hpfFreq: 25, eq: [{ freq: 55, gain: 3.0, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 340, gain: -2.0, type: 'peaking', q: 1.4, enabled: true }, { freq: 3000, gain: 1.5, type: 'peaking', q: 1.4, enabled: true }, { freq: 10000, gain: 2.5, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: edmLanes
  });

  // 10. Outdoor PA / Anti-Mud
  const outLanes = {
    kick:  { gain: 1.08, reverbSend: 0.0, hpfEnabled: true, hpfFreq: 40, eq: [{ freq: 70, gain: 2.0 }, { freq: 340, gain: -4.5 }, { freq: 3400, gain: 3.5 }, { gain: 0 }] },
    snare: { gain: 1.08, reverbSend: 0.20, hpfEnabled: true, hpfFreq: 115, eq: [{ gain: -1.5 }, { freq: 420, gain: -3.5 }, { freq: 3000, gain: 4.0 }, { freq: 9000, gain: 2.0 }] }
  };
  applyGroup(outLanes, tomIds, { hpfEnabled: true, hpfFreq: 85, reverbSend: 0.16, eq: [{ gain: 0 }, { freq: 380, gain: -4.0 }, { freq: 3000, gain: 2.5 }, { gain: 0 }] });
  applyGroup(outLanes, [...hatCymIds, ...percIds, ...thaiIds], { hpfEnabled: true, hpfFreq: 190, reverbSend: 0.14 });
  const pOutdoor = buildPreset('mp_outdoor_antimud', 'Outdoor PA / Anti-Mud', {
    fxReverb: { returnVol: 0.20, decaySec: 1.1, muted: false },
    masterEq: { hpfEnabled: true, hpfFreq: 40, eq: [{ freq: 75, gain: 0, type: 'lowshelf', q: 0.7, enabled: true }, { freq: 350, gain: -3.0, type: 'peaking', q: 1.5, enabled: true }, { freq: 3000, gain: 2.5, type: 'peaking', q: 1.4, enabled: true }, { freq: 9500, gain: 1.5, type: 'highshelf', q: 0.7, enabled: true }] },
    lanes: outLanes
  });

  return [pDefault, pLive, pCafe, pLukthung, pRock, pJazz, pFunk, pBallad, pEdm, pOutdoor];
}

export function createDefaultRhythm(id, name, bpm = 120, defaultBeats = 4) {
  const b = defaultBeats === 6 ? 6 : defaultBeats;
  const sections = {};
  SECTION_KEYS.forEach((k) => {
    sections[k] = createEmptySection(b, DEFAULT_SECTION_LABELS[k], 1);
  });

  if (b === 6) {
    for (let s = 0; s < 12; s += 2) {
      const vel = s === 0 ? 110 : s === 6 ? 98 : 76;
      sections.var1.notes.push({ step: s, laneId: 'hhc', vel, offsetMs: 0 });
      sections.var2.notes.push({ step: s, laneId: 'hhc', vel: vel + 4, offsetMs: 0 });
      sections.var3.notes.push({ step: s, laneId: 'ride', vel: vel + 6, offsetMs: 0 });
      sections.var4.notes.push({ step: s, laneId: 'ride', vel: vel + 8, offsetMs: 0 });
    }
    sections.var1.notes.push({ step: 0, laneId: 'kick', vel: 118, offsetMs: 0 });
    sections.var1.notes.push({ step: 6, laneId: 'snare', vel: 110, offsetMs: 5 });

    sections.var2.notes.push({ step: 0, laneId: 'kick', vel: 120, offsetMs: 0 });
    sections.var2.notes.push({ step: 4, laneId: 'kick', vel: 95, offsetMs: 0 });
    sections.var2.notes.push({ step: 6, laneId: 'snare', vel: 112, offsetMs: 5 });

    sections.var3.notes.push({ step: 0, laneId: 'kick', vel: 122, offsetMs: 0 });
    sections.var3.notes.push({ step: 4, laneId: 'kick', vel: 100, offsetMs: 0 });
    sections.var3.notes.push({ step: 6, laneId: 'snare', vel: 118, offsetMs: 5 });
    sections.var3.notes.push({ step: 0, laneId: 'crash', vel: 112, offsetMs: 0 });

    sections.var4.notes.push({ step: 0, laneId: 'kick', vel: 124, offsetMs: 0 });
    sections.var4.notes.push({ step: 4, laneId: 'kick', vel: 108, offsetMs: 0 });
    sections.var4.notes.push({ step: 6, laneId: 'snare', vel: 120, offsetMs: 5 });
    sections.var4.notes.push({ step: 10, laneId: 'kick', vel: 104, offsetMs: 0 });

    [6, 8, 10, 11].forEach((s, idx) => {
      sections.fill1.notes.push({ step: s, laneId: 'snare', vel: 85 + idx * 9, offsetMs: 0 });
      sections.fill2.notes.push({ step: s, laneId: idx < 2 ? 'snare' : 'tom1', vel: 95 + idx * 7, offsetMs: 0 });
      sections.fill3.notes.push({ step: s, laneId: idx < 2 ? 'tom1' : 'tom3', vel: 100 + idx * 6, offsetMs: 0 });
      sections.fill4.notes.push({ step: s, laneId: idx === 0 ? 'snare' : idx === 1 ? 'tom1' : idx === 2 ? 'tom2' : 'tom3', vel: 110 + idx * 4, offsetMs: 0 });
    });
    ['fill1', 'fill2', 'fill3', 'fill4'].forEach((fk, idx) => {
      sections[fk].notes.push({ step: 11, laneId: 'crash', vel: 110 + idx * 4, offsetMs: 0 });
    });

    // Intro 1 — soft click / rim count-in + resolve crash at very last step
    [0, 2, 4, 6, 8, 10].forEach((s, i) => {
      sections.intro1.notes.push({ step: s, laneId: 'rim', vel: s === 0 ? 112 : 74 + (i % 3) * 6, offsetMs: 0 });
    });
    sections.intro1.notes.push({ step: 11, laneId: 'crash', vel: 102, offsetMs: 0 });
    // Intro 2 — clicks then a snare pickup into the downbeat
    [0, 2, 4, 6].forEach((s, i) => sections.intro2.notes.push({ step: s, laneId: 'rim', vel: 88 + i * 6, offsetMs: 0 }));
    [8, 10].forEach((s, i) => sections.intro2.notes.push({ step: s, laneId: 'snare', vel: 98 + i * 8, offsetMs: 2 }));
    sections.intro2.notes.push({ step: 11, laneId: 'crash', vel: 108, offsetMs: 0 });
    // Intro 3 — hat pulse + kick building + resolve crash at very last step
    [0, 2, 4, 6, 8, 10].forEach((s) => sections.intro3.notes.push({ step: s, laneId: 'hhc', vel: s % 2 === 0 ? 84 : 74, offsetMs: -1 }));
    [0, 4, 8].forEach((s, i) => sections.intro3.notes.push({ step: s, laneId: 'kick', vel: 100 + i * 5, offsetMs: 0 }));
    sections.intro3.notes.push({ step: 6, laneId: 'snare', vel: 96, offsetMs: 5 });
    sections.intro3.notes.push({ step: 11, laneId: 'crash', vel: 112, offsetMs: 0 });
    // Intro 4 — full 6/8 groove + pickup + resolve crash at very last step
    [0, 2, 4, 6, 8, 10].forEach((s) => sections.intro4.notes.push({ step: s, laneId: 'hhc', vel: s % 2 === 0 ? 100 : 84, offsetMs: -1 }));
    [0, 4, 8].forEach((s, i) => sections.intro4.notes.push({ step: s, laneId: 'kick', vel: 110 + i * 4, offsetMs: 0 }));
    sections.intro4.notes.push({ step: 6, laneId: 'snare', vel: 110, offsetMs: 5 });
    sections.intro4.notes.push({ step: 0, laneId: 'crash', vel: 110, offsetMs: 0 });
    sections.intro4.notes.push({ step: 11, laneId: 'crash', vel: 118, offsetMs: 0 });
  } else {
    for (let s = 0; s < 16; s += 2) {
      sections.var1.notes.push({ step: s, laneId: 'hhc', vel: s % 4 === 0 ? 105 : 78, offsetMs: 0 });
      sections.var2.notes.push({ step: s, laneId: 'hhc', vel: s % 4 === 0 ? 110 : 84, offsetMs: 0 });
      sections.var3.notes.push({ step: s, laneId: 'ride', vel: s % 4 === 0 ? 112 : 86, offsetMs: 0 });
      sections.var4.notes.push({ step: s, laneId: 'ride', vel: s % 4 === 0 ? 116 : 90, offsetMs: 0 });
    }
    [0, 8].forEach((s) => {
      sections.var1.notes.push({ step: s, laneId: 'kick', vel: 118, offsetMs: 0 });
      sections.var2.notes.push({ step: s, laneId: 'kick', vel: 120, offsetMs: 0 });
      sections.var3.notes.push({ step: s, laneId: 'kick', vel: 122, offsetMs: 0 });
      sections.var4.notes.push({ step: s, laneId: 'kick', vel: 124, offsetMs: 0 });
    });
    sections.var2.notes.push({ step: 10, laneId: 'kick', vel: 106, offsetMs: 0 });
    sections.var4.notes.push({ step: 6, laneId: 'kick', vel: 110, offsetMs: 0 });
    sections.var4.notes.push({ step: 14, laneId: 'kick', vel: 112, offsetMs: 0 });

    [4, 12].forEach((s) => {
      sections.var1.notes.push({ step: s, laneId: 'snare', vel: 112, offsetMs: 6 });
      sections.var2.notes.push({ step: s, laneId: 'snare', vel: 115, offsetMs: 6 });
      sections.var3.notes.push({ step: s, laneId: 'snare', vel: 118, offsetMs: 6 });
      sections.var4.notes.push({ step: s, laneId: 'snare', vel: 122, offsetMs: 6 });
    });
    sections.var3.notes.push({ step: 0, laneId: 'crash', vel: 115, offsetMs: 0 });
    sections.var4.notes.push({ step: 0, laneId: 'crash', vel: 120, offsetMs: 0 });

    [12, 13, 14, 15].forEach((s, idx) => {
      sections.fill1.notes.push({ step: s, laneId: 'snare', vel: 85 + idx * 8, offsetMs: 0 });
      sections.fill2.notes.push({ step: s, laneId: idx < 2 ? 'snare' : 'tom1', vel: 95 + idx * 6, offsetMs: 0 });
      sections.fill3.notes.push({ step: s, laneId: idx < 2 ? 'tom1' : 'tom3', vel: 105 + idx * 4, offsetMs: 0 });
    });
    [8, 9, 10, 11, 12, 13, 14, 15].forEach((s, idx) => {
      const lane = idx < 2 ? 'snare' : idx < 4 ? 'tom1' : idx < 6 ? 'tom2' : 'tom3';
      sections.fill4.notes.push({ step: s, laneId: lane, vel: 96 + idx * 4, offsetMs: 0 });
    });

    ['fill1', 'fill2', 'fill3', 'fill4'].forEach((fk, idx) => {
      sections[fk].notes.push({ step: 15, laneId: 'crash', vel: 110 + idx * 4, offsetMs: 0 });
    });

    // Intro 1 — soft click / rim count-in + resolve crash at very last step
    [0, 4, 8, 12].forEach((s, i) => {
      sections.intro1.notes.push({ step: s, laneId: 'rim', vel: i === 0 ? 112 : 74 + i * 4, offsetMs: 0 });
    });
    sections.intro1.notes.push({ step: 15, laneId: 'crash', vel: 102, offsetMs: 0 });
    // Intro 2 — clicks then a snare pickup into the downbeat + resolve crash at very last step
    [0, 4, 8].forEach((s, i) => sections.intro2.notes.push({ step: s, laneId: 'rim', vel: 90 + i * 4, offsetMs: 0 }));
    [12, 14].forEach((s, i) => sections.intro2.notes.push({ step: s, laneId: 'snare', vel: 98 + i * 8, offsetMs: 2 }));
    sections.intro2.notes.push({ step: 15, laneId: 'crash', vel: 108, offsetMs: 0 });
    // Intro 3 — hi-hat groove building with kick + snare pickup, crash on the last 16th
    [0, 2, 4, 6, 8, 10].forEach((s) => {
      sections.intro3.notes.push({ step: s, laneId: 'hhc', vel: s % 4 === 0 ? 82 : 72, offsetMs: -1 });
    });
    [0, 6, 8].forEach((s, i) => sections.intro3.notes.push({ step: s, laneId: 'kick', vel: 100 + i * 5, offsetMs: 0 }));
    [4, 14].forEach((s, i) => sections.intro3.notes.push({ step: s, laneId: 'snare', vel: 92 + i * 6, offsetMs: 2 }));
    sections.intro3.notes.push({ step: 15, laneId: 'crash', vel: 112, offsetMs: 0 });
    // Intro 4 — full groove: hats 8ths, four-on-floor kick, backbeat snare, crash on 1 & last step
    [0, 2, 4, 6, 8, 10, 12, 14].forEach((s) => {
      const q = s % 4;
      sections.intro4.notes.push({ step: s, laneId: 'hhc', vel: q === 0 ? 102 : q === 2 ? 88 : 78, offsetMs: -1 });
    });
    [0, 4, 8, 12].forEach((s, i) => sections.intro4.notes.push({ step: s, laneId: 'kick', vel: 112 + Math.floor(i / 2) * 6, offsetMs: 0 }));
    [4, 12].forEach((s, i) => sections.intro4.notes.push({ step: s, laneId: 'snare', vel: 108 + i * 4, offsetMs: 4 }));
    sections.intro4.notes.push({ step: 0, laneId: 'crash', vel: 110, offsetMs: 0 });
    sections.intro4.notes.push({ step: 15, laneId: 'crash', vel: 118, offsetMs: 0 });
  }

  // Ending 1 — hard cut: single crash + kick on beat 1
  sections.ending1.notes.push({ step: 0, laneId: 'crash', vel: 124, offsetMs: 0 });
  sections.ending1.notes.push({ step: 0, laneId: 'kick', vel: 124, offsetMs: 0 });

  // Ending 2 — chorus hit (kick/snare on 1 & 3, crash on 3), building slightly
  [0, 4, 8].forEach((s, i) => {
    sections.ending2.notes.push({ step: s, laneId: 'kick', vel: 116 + i * 4, offsetMs: 0 });
    sections.ending2.notes.push({ step: s, laneId: i === 2 ? 'crash' : 'snare', vel: 112 + i * 6, offsetMs: 0 });
  });

  // Ending 3 — slow outro: snare/tom run falling to the floor, crash + kick on the last hit
  [8, 9, 10].forEach((s, i) => {
    sections.ending3.notes.push({ step: s, laneId: i < 2 ? 'snare' : 'tom1', vel: 82 + i * 7, offsetMs: 0 });
  });
  sections.ending3.notes.push({ step: 11, laneId: 'tom3', vel: 106, offsetMs: 0 });
  sections.ending3.notes.push({ step: 11, laneId: 'crash', vel: 114, offsetMs: 0 });
  sections.ending3.notes.push({ step: 11, laneId: 'kick', vel: 112, offsetMs: 0 });

  // Ending 4 — big finale: descending tom/snare run, crash + kick on the last hit
  [8, 9, 10].forEach((s, i) => {
    sections.ending4.notes.push({ step: s, laneId: i < 2 ? 'snare' : 'tom2', vel: 100 + i * 6, offsetMs: 0 });
  });
  sections.ending4.notes.push({ step: 11, laneId: 'tom3', vel: 120, offsetMs: 0 });
  sections.ending4.notes.push({ step: 11, laneId: 'crash', vel: 124, offsetMs: 0 });
  sections.ending4.notes.push({ step: 11, laneId: 'kick', vel: 124, offsetMs: 0 });

  // Clamp default notes to the requested meter so 2/4 or 3/4 rhythms never contain out-of-bounds steps
  const maxDefaultStep = getStepsPerBar(b);
  SECTION_KEYS.forEach((k) => {
    sections[k].notes = sections[k].notes.filter((n) => n.step >= 0 && n.step < maxDefaultStep);
  });

  const mixer = {};
  const laneKitOverride = {};
  GM_DRUM_LANES.forEach((l) => {
    mixer[l.id] = {
      gain: 1.0,
      pan: 0,
      low: 0,
      mid: 0,
      high: 0,
      reverbSend: l.id === 'kick' ? 0.05 : 0.25,
      mute: false,
      solo: false
    };
    laneKitOverride[l.id] = null;
  });

  const autoFillMap = {
    var1: 'fill1',
    var2: 'fill2',
    var3: 'fill3',
    var4: 'fill4',
    ending1: 'none',
    ending2: 'fill2',
    ending3: 'fill3',
    ending4: 'fill4'
  };

  return { id, name, bpm, swing: 50, pocketMs: 6, humanizeMs: 0, sections, mixer, laneKitOverride, autoFillMap };
}

const DB_NAME = 'StageRhythmDB';
const DB_VERSION = 3;
const STATE_STORE = 'state';
const AUDIO_STORE = 'audioAssets';
const DRIVE_MIDI_STORE = 'driveMidiFiles';

export class StorageManager {
  constructor() {
    this._dbPromise = null;
  }

  async open() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STATE_STORE)) {
          db.createObjectStore(STATE_STORE);
        }
        if (!db.objectStoreNames.contains(AUDIO_STORE)) {
          db.createObjectStore(AUDIO_STORE);
        }
        if (!db.objectStoreNames.contains(DRIVE_MIDI_STORE)) {
          db.createObjectStore(DRIVE_MIDI_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { this._dbPromise = null; };
        db.onversionchange = () => {
          try { db.close(); } catch {}
          this._dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        this._dbPromise = null;
        reject(req.error);
      };
    });
    return this._dbPromise;
  }

  async saveAppState(data) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readwrite');
      tx.objectStore(STATE_STORE).put(data, 'mainState');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async loadAppState() {
    const db = await this.open();
    return new Promise((resolve) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const req = tx.objectStore(STATE_STORE).get('mainState');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async saveKitAsset(kitId, assetRecord) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put({ type: 'kit', ...assetRecord }, `kit:${kitId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteKitAsset(kitId) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).delete(`kit:${kitId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveUserSampleAsset(laneId, arrayBuffer, fileName) {
    const existing = await this.getAudioAsset(`sample:${laneId}`);
    const list = existing?.items ? [...existing.items] : [];
    list.push({ name: fileName, buffer: arrayBuffer });

    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put({ type: 'userSample', laneId, items: list }, `sample:${laneId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAudioAsset(key) {
    const db = await this.open();
    return new Promise((resolve) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async loadAllAudioAssets() {
    const db = await this.open();
    return new Promise((resolve) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  }

  async saveMidiSong(id, buffer, name) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).put({ type: 'midiSong', id, name, buffer }, `midi:${id}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteMidiSong(id) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readwrite');
      tx.objectStore(AUDIO_STORE).delete(`midi:${id}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveSetting(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readwrite');
      tx.objectStore(STATE_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async loadSetting(key) {
    const db = await this.open();
    return new Promise((resolve) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const req = tx.objectStore(STATE_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  }

  async saveDriveMidi(record) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRIVE_MIDI_STORE, 'readwrite');
      tx.objectStore(DRIVE_MIDI_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getDriveMidi(id) {
    const db = await this.open();
    return new Promise((resolve) => {
      const tx = db.transaction(DRIVE_MIDI_STORE, 'readonly');
      const req = tx.objectStore(DRIVE_MIDI_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async getAllDriveMidiMeta() {
    const db = await this.open();
    return new Promise((resolve) => {
      const metas = [];
      const tx = db.transaction(DRIVE_MIDI_STORE, 'readonly');
      const req = tx.objectStore(DRIVE_MIDI_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(metas);
        const v = cursor.value;
        if (v) {
          metas.push({
            id: v.id,
            driveFileId: v.driveFileId || '',
            folderId: v.folderId || '',
            name: v.name || '',
            title: v.title || v.name || 'Untitled',
            fileSizeBytes: v.fileSizeBytes || (v.buffer ? v.buffer.byteLength : 0),
            syncedAt: v.syncedAt || 0,
            hasBuffer: Boolean(v.buffer && v.buffer.byteLength >= 14)
          });
        }
        cursor.continue();
      };
      req.onerror = () => resolve(metas);
    });
  }

  async deleteDriveMidi(id) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRIVE_MIDI_STORE, 'readwrite');
      tx.objectStore(DRIVE_MIDI_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
