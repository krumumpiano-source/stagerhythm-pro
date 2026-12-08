// Analog-Modeled Insert Chain (Web Audio API)
// Reusable for any Drum Channel, Bus Group, or Main Out.
// Each insert module (eq, comp, color) can be independently inserted (added/removed) and bypassed.

export const DEFAULT_EQ_INSERT = {
  inserted: false,
  enabled: true,
  lowFreq: 60,        // 30 | 60 | 100 Hz
  lowBoost: 0,        // 0 .. 12 dB
  lowAtten: 0,        // 0 .. 10 dB
  midFreq: 2500,      // 300 .. 5000 Hz
  midGain: 0,         // -10 .. +10 dB (Proportional-Q)
  highFreq: 10000,    // 6000 | 10000 | 14000 Hz
  highGain: 0         // -8 .. +10 dB
};

export const DEFAULT_COMP_INSERT = {
  inserted: false,
  enabled: true,
  threshold: -18,     // -36 .. 0 dB
  ratio: 4,           // 2 | 4 | 8 | 10
  attackMs: 10,       // 0.5 | 3 | 10 | 30 ms
  releaseMs: 100,     // 50 | 100 | 300 | 600 ms
  knee: 6,            // 0 .. 18 dB
  makeupDb: 2.0,      // 0 .. 12 dB
  mix: 100            // 0 .. 100 % (Parallel Compression)
};

export const DEFAULT_COLOR_INSERT = {
  inserted: false,
  enabled: true,
  mode: 'console',    // 'console' | 'tube' | 'tape'
  drive: 25,          // 0 .. 100 %
  outputDb: 0         // -6 .. +6 dB
};

export const DEFAULT_ANALOG_BUS_STATE = {
  enabled: true,
  preset: 'ssl_glue',
  eq: {
    ...DEFAULT_EQ_INSERT,
    inserted: true,
    lowBoost: 2.5,
    lowAtten: 1.5,
    midGain: 1.0,
    highGain: 1.5
  },
  comp: {
    ...DEFAULT_COMP_INSERT,
    inserted: true,
    threshold: -16,
    ratio: 4,
    attackMs: 10,
    releaseMs: 100,
    knee: 8,
    makeupDb: 2.0,
    mix: 85
  },
  color: {
    ...DEFAULT_COLOR_INSERT,
    inserted: true,
    mode: 'console',
    drive: 25,
    outputDb: 0
  }
};

export function createEmptyInsertChainState() {
  return {
    enabled: true,
    preset: 'custom',
    eq: { ...DEFAULT_EQ_INSERT },
    comp: { ...DEFAULT_COMP_INSERT },
    color: { ...DEFAULT_COLOR_INSERT }
  };
}

export const ANALOG_BUS_PRESETS = {
  flat: {
    name: 'Flat / Clean',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true },
    comp: { ...DEFAULT_COMP_INSERT, inserted: true, enabled: false, makeupDb: 0 },
    color: { ...DEFAULT_COLOR_INSERT, inserted: true, enabled: false, drive: 0 }
  },
  ssl_glue: {
    name: 'SSL Drum Glue',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 2.5, lowAtten: 1.5, midFreq: 2500, midGain: 1.0, highFreq: 10000, highGain: 1.5 },
    comp: { ...DEFAULT_COMP_INSERT, inserted: true, threshold: -16, ratio: 4, attackMs: 10, releaseMs: 100, knee: 8, makeupDb: 2.0, mix: 85 },
    color: { ...DEFAULT_COLOR_INSERT, inserted: true, mode: 'console', drive: 25, outputDb: 0 }
  },
  pultec_1176: {
    name: 'Pultec + 1176 Punch',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 5.5, lowAtten: 3.5, midFreq: 3200, midGain: 2.0, highFreq: 10000, highGain: 2.5 },
    comp: { ...DEFAULT_COMP_INSERT, inserted: true, threshold: -22, ratio: 8, attackMs: 3, releaseMs: 50, knee: 2, makeupDb: 4.5, mix: 65 },
    color: { ...DEFAULT_COLOR_INSERT, inserted: true, mode: 'tube', drive: 38, outputDb: -0.5 }
  },
  warm_tape: {
    name: 'Warm Tape Live',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 100, lowBoost: 2.0, lowAtten: 1.0, midFreq: 800, midGain: -1.0, highFreq: 14000, highGain: 2.0 },
    comp: { ...DEFAULT_COMP_INSERT, inserted: true, threshold: -14, ratio: 2, attackMs: 30, releaseMs: 300, knee: 14, makeupDb: 1.5, mix: 100 },
    color: { ...DEFAULT_COLOR_INSERT, inserted: true, mode: 'tape', drive: 48, outputDb: 0 }
  },
  thai_stage: {
    name: 'Thai Stage / Lukthung',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 4.0, lowAtten: 2.5, midFreq: 2800, midGain: 2.5, highFreq: 10000, highGain: 2.0 },
    comp: { ...DEFAULT_COMP_INSERT, inserted: true, threshold: -18, ratio: 4, attackMs: 10, releaseMs: 100, knee: 6, makeupDb: 3.0, mix: 80 },
    color: { ...DEFAULT_COLOR_INSERT, inserted: true, mode: 'console', drive: 30, outputDb: 0 }
  }
};

export const COMP_PRESETS = {
  punch_kick: { name: 'Kick Punch (1176)', threshold: -20, ratio: 4, attackMs: 10, releaseMs: 50, knee: 3, makeupDb: 3.0, mix: 100 },
  snare_crack: { name: 'Snare Crack', threshold: -22, ratio: 8, attackMs: 10, releaseMs: 100, knee: 2, makeupDb: 4.0, mix: 80 },
  ssl_glue: { name: 'SSL Bus Glue', threshold: -16, ratio: 4, attackMs: 10, releaseMs: 100, knee: 8, makeupDb: 2.0, mix: 85 },
  parallel_smash: { name: 'Parallel Smash', threshold: -28, ratio: 10, attackMs: 0.5, releaseMs: 50, knee: 0, makeupDb: 6.0, mix: 45 },
  gentle_level: { name: 'Gentle Leveler', threshold: -14, ratio: 2, attackMs: 30, releaseMs: 300, knee: 14, makeupDb: 1.5, mix: 100 }
};

export const EQ_PRESETS = {
  flat: { name: 'Flat', lowFreq: 60, lowBoost: 0, lowAtten: 0, midFreq: 2500, midGain: 0, highFreq: 10000, highGain: 0 },
  kick_sub: { name: 'Kick Sub + Click', lowFreq: 60, lowBoost: 5.0, lowAtten: 3.5, midFreq: 3500, midGain: 3.0, highFreq: 10000, highGain: 1.0 },
  snare_body: { name: 'Snare Body + Snap', lowFreq: 100, lowBoost: 3.0, lowAtten: 1.5, midFreq: 2800, midGain: 3.5, highFreq: 10000, highGain: 2.5 },
  cymbal_air: { name: 'Cymbal Silk Air', lowFreq: 100, lowBoost: 0, lowAtten: 4.0, midFreq: 1200, midGain: -2.0, highFreq: 14000, highGain: 4.0 },
  bus_smile: { name: 'Bus Warm Smile', lowFreq: 60, lowBoost: 3.0, lowAtten: 2.0, midFreq: 600, midGain: -1.5, highFreq: 10000, highGain: 2.5 }
};

export function normalizeAnalogBusState(raw, defaultInserted = true) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const baseEq = defaultInserted ? DEFAULT_ANALOG_BUS_STATE.eq : DEFAULT_EQ_INSERT;
  const baseComp = defaultInserted ? DEFAULT_ANALOG_BUS_STATE.comp : DEFAULT_COMP_INSERT;
  const baseColor = defaultInserted ? DEFAULT_ANALOG_BUS_STATE.color : DEFAULT_COLOR_INSERT;

  return {
    enabled: src.enabled !== false,
    preset: typeof src.preset === 'string' ? src.preset : (defaultInserted ? DEFAULT_ANALOG_BUS_STATE.preset : 'custom'),
    eq: {
      ...baseEq,
      ...(src.eq || {}),
      inserted: src.eq?.inserted !== undefined ? Boolean(src.eq.inserted) : baseEq.inserted
    },
    comp: {
      ...baseComp,
      ...(src.comp || {}),
      inserted: src.comp?.inserted !== undefined ? Boolean(src.comp.inserted) : baseComp.inserted
    },
    color: {
      ...baseColor,
      ...(src.color || {}),
      inserted: src.color?.inserted !== undefined ? Boolean(src.color.inserted) : baseColor.inserted
    }
  };
}

export function hasAnyActiveInsert(state) {
  if (!state) return false;
  return Boolean(state.eq?.inserted || state.comp?.inserted || state.color?.inserted);
}

function dbToGain(db) {
  return Math.pow(10, db / 20);
}

function buildSaturationCurve(mode, drivePct) {
  const n = 4096;
  const curve = new Float32Array(n);
  const d = Math.max(0, Math.min(100, Number(drivePct) || 0)) / 100;

  if (d <= 0.001) {
    for (let i = 0; i < n; i++) {
      curve[i] = (i * 2) / (n - 1) - 1;
    }
    return curve;
  }

  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    let y = x;

    if (mode === 'tube') {
      const k = 1 + d * 4.2;
      const bias = d * 0.14;
      const raw = Math.tanh((x + bias) * k) - Math.tanh(bias * k);
      const norm = Math.tanh((1 + bias) * k) - Math.tanh(bias * k);
      y = norm > 0.001 ? raw / norm : x;
    } else if (mode === 'tape') {
      const k = 1 + d * 5.0;
      const s = x * k;
      y = (Math.atan(s) / Math.atan(k)) * 0.85 + (Math.tanh(s * 0.7) / Math.tanh(k * 0.7)) * 0.15;
    } else {
      const k = 1 + d * 3.4;
      const asym = 0.07 * d * x * x;
      const raw = Math.tanh((x + asym) * k);
      const norm = Math.tanh((1 + 0.07 * d) * k);
      y = norm > 0.001 ? raw / norm : x;
    }

    curve[i] = Math.max(-1, Math.min(1, y));
  }
  return curve;
}

export class AnalogMasterBus {
  constructor(ctx, initialState = DEFAULT_ANALOG_BUS_STATE, opts = {}) {
    this.ctx = ctx;
    this.defaultInserted = opts.defaultInserted !== false;
    this.withAnalyser = opts.withAnalyser !== false;
    this.state = normalizeAnalogBusState(initialState, this.defaultInserted);
    this._lastCurveKey = '';

    // Public I/O nodes
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    // Master bypass crossfade gains
    this.bypassGain = ctx.createGain();
    this.activeGain = ctx.createGain();

    // --- MODULE 1: PULTEC + CONSOLE HYBRID EQ ---
    this.eqLowBoost = ctx.createBiquadFilter();
    this.eqLowBoost.type = 'lowshelf';
    this.eqLowBoost.Q.value = 0.65;

    this.eqLowAtten = ctx.createBiquadFilter();
    this.eqLowAtten.type = 'peaking';
    this.eqLowAtten.Q.value = 1.1;

    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = 'peaking';

    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = 'highshelf';

    // --- MODULE 2: ANALOG BUS COMPRESSOR (PARALLEL WET/DRY) ---
    this.compInput = ctx.createGain();
    this.compDryGain = ctx.createGain();
    this.compWetGain = ctx.createGain();
    this.compMakeupGain = ctx.createGain();
    this.compSum = ctx.createGain();
    this.compressor = ctx.createDynamicsCompressor();

    // --- MODULE 3: ANALOG COLOR / SATURATION ---
    this.satPreGain = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '4x';
    this.satPostGain = ctx.createGain();

    this.analogSilkLpf = ctx.createBiquadFilter();
    this.analogSilkLpf.type = 'lowpass';
    this.analogSilkLpf.frequency.value = 19500;
    this.analogSilkLpf.Q.value = 0.55;

    this.outputTrim = ctx.createGain();

    if (this.withAnalyser) {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this._meterData = new Float32Array(this.analyser.fftSize);
    }

    // Wire graph
    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    this.input.connect(this.eqLowBoost);
    this.eqLowBoost.connect(this.eqLowAtten);
    this.eqLowAtten.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.compInput);

    this.compInput.connect(this.compDryGain);
    this.compDryGain.connect(this.compSum);

    this.compInput.connect(this.compressor);
    this.compressor.connect(this.compMakeupGain);
    this.compMakeupGain.connect(this.compWetGain);
    this.compWetGain.connect(this.compSum);

    this.compSum.connect(this.satPreGain);
    this.satPreGain.connect(this.shaper);
    this.shaper.connect(this.satPostGain);
    this.satPostGain.connect(this.analogSilkLpf);
    this.analogSilkLpf.connect(this.outputTrim);
    this.outputTrim.connect(this.activeGain);
    this.activeGain.connect(this.output);

    if (this.analyser) {
      this.output.connect(this.analyser);
    }

    this.applyState(this.state, true);
  }

  applyState(nextState, immediate = false) {
    this.state = normalizeAnalogBusState(nextState, this.defaultInserted);
    const now = this.ctx.currentTime;
    const tc = immediate ? 0.001 : 0.018;

    const eqOn = Boolean(this.state.eq.inserted && this.state.eq.enabled);
    const compOn = Boolean(this.state.comp.inserted && this.state.comp.enabled);
    const colorOn = Boolean(this.state.color.inserted && this.state.color.enabled);
    const anyActive = Boolean(this.state.enabled && (eqOn || compOn || colorOn));

    this.activeGain.gain.setTargetAtTime(anyActive ? 1 : 0, now, tc);
    this.bypassGain.gain.setTargetAtTime(anyActive ? 0 : 1, now, tc);

    // 1. EQ Stage
    const eq = this.state.eq;
    const lowFreq = Math.max(25, Math.min(200, Number(eq.lowFreq) || 60));
    const lowBoost = eqOn ? Math.max(0, Math.min(12, Number(eq.lowBoost) || 0)) : 0;
    const lowAtten = eqOn ? Math.max(0, Math.min(10, Number(eq.lowAtten) || 0)) : 0;
    const midFreq = Math.max(200, Math.min(6000, Number(eq.midFreq) || 2500));
    const midGain = eqOn ? Math.max(-10, Math.min(10, Number(eq.midGain) || 0)) : 0;
    const highFreq = Math.max(4000, Math.min(16000, Number(eq.highFreq) || 10000));
    const highGain = eqOn ? Math.max(-8, Math.min(10, Number(eq.highGain) || 0)) : 0;
    const propQ = 0.75 + Math.abs(midGain) * 0.14;

    this.eqLowBoost.frequency.setTargetAtTime(lowFreq, now, tc);
    this.eqLowBoost.gain.setTargetAtTime(lowBoost, now, tc);
    this.eqLowAtten.frequency.setTargetAtTime(Math.min(320, lowFreq * 1.95), now, tc);
    this.eqLowAtten.gain.setTargetAtTime(-lowAtten, now, tc);
    this.eqMid.frequency.setTargetAtTime(midFreq, now, tc);
    this.eqMid.Q.setTargetAtTime(propQ, now, tc);
    this.eqMid.gain.setTargetAtTime(midGain, now, tc);
    this.eqHigh.frequency.setTargetAtTime(highFreq, now, tc);
    this.eqHigh.gain.setTargetAtTime(highGain, now, tc);

    // 2. Compressor Stage
    const comp = this.state.comp;
    const finiteOr = (v, fb) => { const n = Number(v); return Number.isFinite(n) ? n : fb; };
    const thresh = Math.max(-36, Math.min(0, finiteOr(comp.threshold, -18)));
    const ratio = Math.max(1, Math.min(20, finiteOr(comp.ratio, 4)));
    const attackSec = Math.max(0.0005, Math.min(0.1, finiteOr(comp.attackMs, 10) / 1000));
    const releaseSec = Math.max(0.02, Math.min(1.0, finiteOr(comp.releaseMs, 100) / 1000));
    const knee = Math.max(0, Math.min(24, finiteOr(comp.knee, 6)));
    const makeup = dbToGain(Math.max(0, Math.min(12, finiteOr(comp.makeupDb, 0))));
    const mix = compOn ? Math.max(0, Math.min(100, finiteOr(comp.mix, 100))) / 100 : 0;

    this.compressor.threshold.setTargetAtTime(thresh, now, tc);
    this.compressor.ratio.setTargetAtTime(ratio, now, tc);
    this.compressor.attack.setTargetAtTime(attackSec, now, tc);
    this.compressor.release.setTargetAtTime(releaseSec, now, tc);
    this.compressor.knee.setTargetAtTime(knee, now, tc);
    this.compMakeupGain.gain.setTargetAtTime(makeup, now, tc);
    this.compWetGain.gain.setTargetAtTime(mix, now, tc);
    this.compDryGain.gain.setTargetAtTime(1 - mix, now, tc);

    // 3. Analog Color Stage
    const color = this.state.color;
    const mode = color.mode || 'console';
    const drive = colorOn ? Math.max(0, Math.min(100, Number(color.drive) || 0)) : 0;
    const outTrim = colorOn ? dbToGain(Math.max(-6, Math.min(6, Number(color.outputDb) || 0))) : 1;

    const curveKey = `${mode}:${Math.round(drive)}`;
    if (curveKey !== this._lastCurveKey) {
      this.shaper.curve = buildSaturationCurve(mode, drive);
      this._lastCurveKey = curveKey;
    }

    const preGain = colorOn ? 1 + (drive / 100) * 0.55 : 1;
    const postGain = colorOn ? 1 / (1 + (drive / 100) * 0.36) : 1;
    this.satPreGain.gain.setTargetAtTime(preGain, now, tc);
    this.satPostGain.gain.setTargetAtTime(postGain, now, tc);

    let silkFreq = 20000;
    if (colorOn && drive > 0) {
      if (mode === 'tape') silkFreq = 16500 - (drive / 100) * 3500;
      else if (mode === 'tube') silkFreq = 18000 - (drive / 100) * 2000;
      else silkFreq = 19000 - (drive / 100) * 1500;
    }
    this.analogSilkLpf.frequency.setTargetAtTime(silkFreq, now, tc);
    this.outputTrim.gain.setTargetAtTime(outTrim, now, tc);
  }

  getMeterSnapshot() {
    const compActive = Boolean(this.state.enabled && this.state.comp.inserted && this.state.comp.enabled && this.state.comp.mix > 0);
    const grDb = compActive ? Math.min(0, Number(this.compressor.reduction) || 0) : 0;

    let outDb = -60;
    if (this.analyser) {
      this.analyser.getFloatTimeDomainData(this._meterData);
      let sumSq = 0;
      for (let i = 0; i < this._meterData.length; i++) {
        const s = this._meterData[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / this._meterData.length);
      outDb = rms > 0.00005 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    }
    return { grDb, outDb };
  }
}
