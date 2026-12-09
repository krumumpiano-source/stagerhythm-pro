// Analog Bus Insert Chain (Web Audio API)
// Reusable for any Drum Channel, Bus Group, or Main Out.
// StageRhythm Pro ships EQ-only inserts: the Compressor and Analog Color
// modules were fully removed (they were dead code that did not process audio).
// Only the Pultec/Console-style EQ stage remains enabled by default.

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

// Kept only for backward-compatibility with previously saved app state.
// The audio engine no longer instantiates or processes these.
export const DEFAULT_COMP_INSERT = {
  inserted: false,
  enabled: true,
  threshold: -18,
  ratio: 4,
  attackMs: 10,
  releaseMs: 100,
  knee: 6,
  makeupDb: 2.0,
  mix: 100
};

export const DEFAULT_COLOR_INSERT = {
  inserted: false,
  enabled: true,
  mode: 'console',
  drive: 25,
  outputDb: 0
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
  comp: { ...DEFAULT_COMP_INSERT },
  color: { ...DEFAULT_COLOR_INSERT }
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
    eq: { ...DEFAULT_EQ_INSERT, inserted: true }
  },
  ssl_glue: {
    name: 'SSL Drum Glue',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 2.5, lowAtten: 1.5, midFreq: 2500, midGain: 1.0, highFreq: 10000, highGain: 1.5 }
  },
  pultec_1176: {
    name: 'Pultec + 1176 Punch',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 5.5, lowAtten: 3.5, midFreq: 3200, midGain: 2.0, highFreq: 10000, highGain: 2.5 }
  },
  warm_tape: {
    name: 'Warm Tape Live',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 100, lowBoost: 2.0, lowAtten: 1.0, midFreq: 800, midGain: -1.0, highFreq: 14000, highGain: 2.0 }
  },
  thai_stage: {
    name: 'Thai Stage / Lukthung',
    enabled: true,
    eq: { ...DEFAULT_EQ_INSERT, inserted: true, lowFreq: 60, lowBoost: 4.0, lowAtten: 2.5, midFreq: 2800, midGain: 2.5, highFreq: 10000, highGain: 2.0 }
  }
};

// Preset tables kept as references (EQ presets are still used; COMP presets are
// retained purely so the legacy module-level import in main.js does not break).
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
  const baseComp = DEFAULT_COMP_INSERT;
  const baseColor = DEFAULT_COLOR_INSERT;

  return {
    enabled: src.enabled !== false,
    preset: typeof src.preset === 'string' ? src.preset : (defaultInserted ? DEFAULT_ANALOG_BUS_STATE.preset : 'custom'),
    eq: {
      ...baseEq,
      ...(src.eq || {}),
      inserted: src.eq?.inserted !== undefined ? Boolean(src.eq.inserted) : baseEq.inserted
    },
    // Inert legacy fields: preserved for saved-data compatibility but never processed.
    comp: {
      ...baseComp,
      ...(src.comp || {})
    },
    color: {
      ...baseColor,
      ...(src.color || {})
    }
  };
}

export function hasAnyActiveInsert(state) {
  if (!state) return false;
  return Boolean(state.eq?.inserted);
}

export class AnalogMasterBus {
  constructor(ctx, initialState = DEFAULT_ANALOG_BUS_STATE, opts = {}) {
    this.ctx = ctx;
    this.defaultInserted = opts.defaultInserted !== false;
    this.withAnalyser = opts.withAnalyser !== false;
    this.state = normalizeAnalogBusState(initialState, this.defaultInserted);
    this._dspBuilt = false;

    // Public I/O nodes (always present; starts as zero-cost direct passthrough until an insert is active)
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);

    if (this.withAnalyser) {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this._meterData = new Float32Array(this.analyser.fftSize);
      this.output.connect(this.analyser);
    }

    this.applyState(this.state, true);
  }

  _buildDspGraph() {
    if (this._dspBuilt) return;
    const ctx = this.ctx;
    this._dspBuilt = true;

    // Master bypass crossfade gains
    this.bypassGain = ctx.createGain();
    this.activeGain = ctx.createGain();

    // --- MODULE: PULTEC + CONSOLE HYBRID EQ ---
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

    this.outputTrim = ctx.createGain();

    // Replace direct passthrough with crossfaded EQ graph
    try {
      this.input.disconnect(this.output);
    } catch {}

    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    this.input.connect(this.eqLowBoost);
    this.eqLowBoost.connect(this.eqLowAtten);
    this.eqLowAtten.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.outputTrim);
    this.outputTrim.connect(this.activeGain);
    this.activeGain.connect(this.output);
  }

  applyState(nextState, immediate = false) {
    this.state = normalizeAnalogBusState(nextState, this.defaultInserted);

    const eqOn = Boolean(this.state.eq.inserted && this.state.eq.enabled);
    const anyActive = Boolean(this.state.enabled && eqOn);

    // Keep idle channels as zero-cost direct passthrough until EQ is enabled
    if (!anyActive && !this._dspBuilt) {
      return;
    }
    if (anyActive && !this._dspBuilt) {
      this._buildDspGraph();
      immediate = true;
    }

    const now = this.ctx.currentTime;
    const tc = immediate ? 0.001 : 0.018;

    this.activeGain.gain.setTargetAtTime(anyActive ? 1 : 0, now, tc);
    this.bypassGain.gain.setTargetAtTime(anyActive ? 0 : 1, now, tc);

    // EQ Stage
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

    this.outputTrim.gain.setTargetAtTime(1, now, tc);
  }

  getMeterSnapshot() {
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
    // No compressor in this build — gain reduction is always 0.
    return { grDb: 0, outDb };
  }
}
