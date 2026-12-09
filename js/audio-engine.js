import {
  GM_DRUM_LANES,
  getStepsPerBar,
  getBeatStepInterval,
  ensureChannelEq,
  CUT_SLOPE_STAGES,
  normalizeCutSlope
} from './storage.js';
import {
  AnalogMasterBus,
  DEFAULT_ANALOG_BUS_STATE,
  createEmptyInsertChainState,
  normalizeAnalogBusState
} from './analog-bus.js';
import { resolvePresetVelocity, computeVelocityBalanceTrims } from './velocity-presets.js';

export class RhythmAudioEngine {
  constructor() {
    this.ctx = null;
    this.isPlaying = false;
    this.bpm = 120;
    this.routingMode = 'stereo_no_click';
    this.masterDrumVol = 1.0;
    this.masterClickVol = 0.8;
    this.clickSoundId = 'metro_1'; // 'metro_1' | 'metro_2' | 'metro_3' | 'metro_4' | 'synth'
    this.clickSampleCache = {}; // kitId -> { hi: AudioBuffer, mid: AudioBuffer, low: AudioBuffer }
    this._clickLoadPromises = {};
    this.voiceCountBuffers = [null, null, null, null];
    this._voiceCountLoadPromise = null;

    this.currentSection = 'var1';
    this.queuedSection = null;
    this.returnVariation = 'var1';
    this.loopEditingSection = false;
    this.queuedCutBeats = null;
    this.isCutBarActive = false;
    this.activeBeatsInBar = 4;
    this.currentBarInSection = 0;

    this.queuedRhythm = null;
    this.queuedRhythmUseIntro = false;
    this.tempoLock = false;
    this.humanizeMs = 0;
    this.grooveDrift = 0;
    this.grooveAmount = 1.0;
    this.velocityHumanize = 4;
    this.velocityPreset = null;
    this.velocityBalanceEnabled = true;
    this.velocityBalanceTrims = {};
    this.isBreakActive = false;
    this.isFadingOut = false;
    this.fadeOutTimer = null;
    this.countInBars = 0;
    this.remainingCountInBars = 0;

    this.currentStep = 0;
    this.nextNoteTime = 0;
    this.timerID = null;
    this._stepTimers = new Set();

    this.rhythm = null;
    this.userBuffers = {};
    this.rrCounters = {};
    this.sampleMeta = {};
    this.channelNodes = {};
    this.channelReverbSends = {};

    this.reverbReturnVol = 0.35;
    this.reverbDecaySec = 1.6;
    this.reverbPreDelayMs = 18;
    this.reverbDamping = 35; // 0..100% (higher = darker/warmer reverb tail)
    this.reverbMuted = false;
    this.reverbEqState = ensureChannelEq({ eqBypass: false, hpfEnabled: true, hpfFreq: 180 });
    this.reverbSendBus = null;
    this.reverbPreDelay = null;
    this.reverbDampFilter = null;
    this.reverbHpf = null;
    this.reverbEq = null;
    this._rtaSourceNode = null;
    this._rtaTarget = { type: 'main', id: 'main' };
    this.analogBusState = normalizeAnalogBusState(DEFAULT_ANALOG_BUS_STATE, true);
    this.analogBus = null;
    this.masterEqState = ensureChannelEq({ eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
    this.mainHpf = null;
    this.mainEq = null;
    this.busGroupsState = [];
    this.busGroupNodes = {};

    this.activeKitId = 'ad2_gm_live';
    this.kitsLibrary = {};
    this.kitLayers = {};
    this.laneSoundOverride = {};
    this.activeVoices = {};
    this.laneHitLevels = {};
    this.chokeRules = [
      { triggers: ['hhc', 'rim'], targets: ['hho'], fadeSec: 0.025 },
      { triggers: ['chub'], targets: ['ching'], fadeSec: 0.02 }
    ];

    this.pendingAudioAssets = [];
    this.assetsRestored = false;
    this._activeKitReadyPromise = null;
    this._playToken = 0;

    this.onStepCallback = null;
    this.onSectionChangeCallback = null;
    this.onRhythmSwitchCallback = null;
    this.onAssetsRestoredCallback = null;
  }

  setVelocityPreset(preset) {
    this.velocityPreset = preset || null;
    this.velocityBalanceTrims = computeVelocityBalanceTrims(this.velocityPreset, {
      enabled: this.velocityBalanceEnabled
    });
    this.updateAllChannelMixers();
  }

  setVelocityAutoBalance(enabled) {
    this.velocityBalanceEnabled = Boolean(enabled);
    this.velocityBalanceTrims = computeVelocityBalanceTrims(this.velocityPreset, {
      enabled: this.velocityBalanceEnabled
    });
    this.updateAllChannelMixers();
  }

  initAudio() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    // True Stereo Drum Master Bus + Main Pro EQ (Multi-Slope HPF -> 4-Band EQ -> Multi-Slope LPF)
    this.drumPreBus = this.ctx.createGain();
    this.mainEqChain = this._createEqChainNodes();
    this.mainHpf = this.mainEqChain.hpfStages[0];
    this.mainEq = this.mainEqChain.eq;
    this.mainLpf = this.mainEqChain.lpfStages[0];

    this.analogBus = new AnalogMasterBus(this.ctx, this.analogBusState);

    this.drumMasterBus = this.ctx.createGain();
    this.drumMasterBus.gain.value = this.masterDrumVol;

    this.drumPreBus.connect(this.mainEqChain.input);
    this.mainEqChain.output.connect(this.analogBus.input);
    this.analogBus.output.connect(this.drumMasterBus);
    this.applyMasterEqState();

    this.drumSplitter = this.ctx.createChannelSplitter(2);
    this.drumMonoSum = this.ctx.createGain();
    this.drumMonoSum.channelCount = 1;
    this.drumMonoSum.channelCountMode = 'explicit';
    this.drumMonoSum.channelInterpretation = 'speakers';

    this.drumMasterBus.connect(this.drumSplitter);
    this.drumMasterBus.connect(this.drumMonoSum);

    // High-Resolution Real-Time Analyzer (RTA) — dynamically tapped to the selected Channel, Bus, Reverb, or Main Out
    this.rtaAnalyser = this.ctx.createAnalyser();
    this.rtaAnalyser.fftSize = 4096;
    this.rtaAnalyser.smoothingTimeConstant = 0.72;
    this.rtaAnalyser.minDecibels = -90;
    this.rtaAnalyser.maxDecibels = -4;
    this._rtaBins = new Uint8Array(this.rtaAnalyser.frequencyBinCount);
    this._rtaSourceNode = null;

    this.clickBus = this.ctx.createGain();
    this.clickBus.gain.value = this.masterClickVol;

    this.merger = this.ctx.createChannelMerger(2);

    // Master limiter/compressor REMOVED — transparent passthrough
    this.masterLimiter = this.ctx.createGain();
    this.masterLimiter.gain.value = 1;

    this.merger.connect(this.masterLimiter);
    this.masterLimiter.connect(this.ctx.destination);

    // Master Reverb Return Strip: SendBus -> PreDelay -> Convolver -> Damping LPF -> HPF -> 4-Band EQ -> WetGain -> DrumPreBus
    this.reverbSendBus = this.ctx.createGain();
    this.reverbPreDelay = this.ctx.createDelay(0.25);
    this.reverbPreDelay.delayTime.value = Math.max(0, Math.min(0.15, (this.reverbPreDelayMs || 0) / 1000));
    this.reverbConvolver = this.ctx.createConvolver();
    this.reverbDampFilter = this.ctx.createBiquadFilter();
    this.reverbDampFilter.type = 'lowpass';
    this.reverbDampFilter.Q.value = 0.55;
    this.reverbDampFilter.frequency.value = this._computeDampFreq(this.reverbDamping);

    this.reverbEqChain = this._createEqChainNodes();
    this.reverbHpf = this.reverbEqChain.hpfStages[0];
    this.reverbEq = this.reverbEqChain.eq;
    this.reverbLpf = this.reverbEqChain.lpfStages[0];

    this.reverbWetGain = this.ctx.createGain();
    this.reverbWetGain.gain.value = this.reverbMuted ? 0 : this.reverbReturnVol;
    this.rebuildReverbImpulse(this.reverbDecaySec);

    this.reverbSendBus.connect(this.reverbPreDelay);
    this.reverbPreDelay.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbDampFilter);
    this.reverbDampFilter.connect(this.reverbEqChain.input);
    this.reverbEqChain.output.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.drumPreBus);
    this.applyReverbEqState();

    // Per-Channel Strip: Pro EQ (HPF -> 4-Band -> LPF) -> Analog Insert Chain -> StereoPanner -> Gain -> Output & Reverb Send
    GM_DRUM_LANES.forEach((lane) => {
      const eqChain = this._createEqChainNodes();

      const insertChain = new AnalogMasterBus(this.ctx, createEmptyInsertChainState(), {
        defaultInserted: false,
        withAnalyser: false
      });
      const panner = this.ctx.createStereoPanner();
      const gain = this.ctx.createGain();
      const sendGain = this.ctx.createGain();
      sendGain.gain.value = lane.id === 'kick' ? 0.05 : 0.25;

      eqChain.output.connect(insertChain.input);
      insertChain.output.connect(panner);
      panner.connect(gain);
      gain.connect(this.drumPreBus);

      gain.connect(sendGain);
      sendGain.connect(this.reverbSendBus);

      this.channelNodes[lane.id] = {
        input: eqChain.input,
        low: eqChain.input,
        eqChain,
        hpf: eqChain.hpfStages[0],
        eq: eqChain.eq,
        lpf: eqChain.lpfStages[0],
        insertChain,
        panner,
        gain,
        outputBus: 'main'
      };
      this.channelReverbSends[lane.id] = sendGain;
    });

    this.applyRouting();
    this.syncBusGroups(this.busGroupsState);
    this.setRtaSource(this._rtaTarget.type, this._rtaTarget.id);
    if (this.clickSoundId && this.clickSoundId !== 'synth') {
      this.loadClickKit(this.clickSoundId).catch(() => {});
    }
    this.loadVoiceCountSamples().catch(() => {});
    if (this.rhythm) {
      this.updateAllChannelMixers();
    }
    if (this.pendingAudioAssets.length > 0 && !this.assetsRestored) {
      this.restorePendingAudioAssets();
    }
  }

  queueSavedAudioAssets(assets = []) {
    this.pendingAudioAssets = assets;
    this.assetsRestored = false;
    // Register kit names immediately so dropdowns show saved kits even before first audio tap
    assets.forEach((asset) => {
      if (asset.type === 'kit' && asset.kitId) {
        if (!this.kitsLibrary[asset.kitId]) {
          this.kitsLibrary[asset.kitId] = {
            name: asset.name || 'Saved Kit',
            layers: {}
          };
        }
      }
    });
    if (this.ctx && assets.length > 0) {
      this.restorePendingAudioAssets();
    }
  }

  async restorePendingAudioAssets() {
    if (!this.ctx || this.assetsRestored) return;
    this.assetsRestored = true;

    const overrideKitIds = new Set(
      Object.values(this.rhythm?.laneKitOverride || {}).filter(Boolean)
    );
    const isPriorityAsset = (asset) => {
      if (asset.type === 'userSample') return true;
      if (asset.type === 'kit' && asset.kitId) {
        return asset.kitId === this.activeKitId || overrideKitIds.has(asset.kitId);
      }
      return false;
    };

    const priorityAssets = [];
    const deferredAssets = [];
    for (const asset of this.pendingAudioAssets) {
      if (isPriorityAsset(asset)) priorityAssets.push(asset);
      else deferredAssets.push(asset);
    }

    const decodeAsset = async (asset) => {
      try {
        if (asset.type === 'kit' && asset.manifest && asset.files) {
          const decodedLayers = await this.decodeKitManifest(asset.manifest, asset.files);
          this.kitsLibrary[asset.kitId] = {
            name: asset.name || asset.manifest.kitName || 'Saved Kit',
            layers: decodedLayers
          };
        } else if (asset.type === 'userSample' && asset.laneId && Array.isArray(asset.items)) {
          if (!this.userBuffers[asset.laneId]) this.userBuffers[asset.laneId] = [];
          for (const item of asset.items) {
            if (item.buffer) {
              const copy = item.buffer.slice(0);
              const decoded = await this.ctx.decodeAudioData(copy);
              this.userBuffers[asset.laneId].push(decoded);
            }
          }
        }
      } catch {
        // Ignore corrupted individual asset without breaking startup
      }
    };

    const activePromise = (async () => {
      for (const asset of priorityAssets) {
        await decodeAsset(asset);
      }
      if (this.kitsLibrary[this.activeKitId]) {
        this.applyKit(this.activeKitId);
      }
      if (this.rhythm?.laneKitOverride) {
        Object.entries(this.rhythm.laneKitOverride).forEach(([laneId, kitId]) => {
          if (kitId) this.setLaneSoundOverride(laneId, kitId);
        });
      }
      if (this.onAssetsRestoredCallback) {
        this.onAssetsRestoredCallback();
      }
    })();

    this._activeKitReadyPromise = activePromise;
    await activePromise;

    // Decode any other non-active saved kits in the background without blocking first playback
    if (deferredAssets.length > 0) {
      (async () => {
        for (const asset of deferredAssets) {
          await decodeAsset(asset);
        }
        if (this.onAssetsRestoredCallback) {
          this.onAssetsRestoredCallback();
        }
      })();
    }
  }

  async decodeKitManifest(manifest, rawBuffersMap) {
    // Deduplicate unique audio files and decode in concurrent batches for fast startup
    const uniqueFiles = new Set();
    for (const laneCfg of Object.values(manifest.lanes || {})) {
      for (const layer of laneCfg.layers || []) {
        for (const fileName of layer.files || []) {
          if (rawBuffersMap[fileName]) uniqueFiles.add(fileName);
        }
      }
    }

    const decodedMap = new Map();
    const fileList = Array.from(uniqueFiles);
    const CONCURRENCY = 8;
    let cursor = 0;

    const worker = async () => {
      while (cursor < fileList.length) {
        const idx = cursor++;
        const fileName = fileList[idx];
        const rawBuf = rawBuffersMap[fileName];
        if (!rawBuf) continue;
        try {
          const copy = rawBuf.slice(0);
          const decoded = await this.ctx.decodeAudioData(copy);
          decodedMap.set(fileName, decoded);
        } catch {
          // Skip corrupted sample file without failing the whole kit
        }
      }
    };

    const workerCount = Math.min(CONCURRENCY, fileList.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const newKitLayers = {};
    for (const [laneId, laneCfg] of Object.entries(manifest.lanes || {})) {
      newKitLayers[laneId] = [];
      for (const layer of laneCfg.layers || []) {
        const buffers = [];
        for (const fileName of layer.files || []) {
          const decoded = decodedMap.get(fileName);
          if (decoded) buffers.push(decoded);
        }
        if (buffers.length > 0) {
          newKitLayers[laneId].push({
            minVel: layer.minVel ?? 1,
            maxVel: layer.maxVel ?? 127,
            buffers
          });
        }
      }
    }
    return newKitLayers;
  }

  rebuildReverbImpulse(decaySec = 1.6) {
    if (!this.ctx) return;
    this.reverbDecaySec = Math.max(0.2, Math.min(6.0, decaySec));
    const len = Math.floor(this.ctx.sampleRate * this.reverbDecaySec);
    const impulse = this.ctx.createBuffer(2, len, this.ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const x = 1 - i / len;
        const env = x * x * Math.sqrt(x);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    this.reverbConvolver.buffer = impulse;
  }

  _computeDampFreq(dampingPct = 35) {
    const d = Math.max(0, Math.min(100, Number(dampingPct) || 0)) / 100;
    // 0% damping = 18 kHz (bright plate), 100% damping = 2.4 kHz (dark warm room)
    return 18000 * Math.pow(2400 / 18000, d);
  }

  setReverbParams({ returnVol, decaySec, preDelayMs, damping, muted }) {
    if (typeof muted === 'boolean') {
      this.reverbMuted = muted;
    }
    if (typeof returnVol === 'number') {
      this.reverbReturnVol = returnVol;
    }
    if (this.ctx && this.reverbWetGain) {
      const targetVol = this.reverbMuted ? 0 : this.reverbReturnVol;
      this.reverbWetGain.gain.setTargetAtTime(targetVol, this.ctx.currentTime, 0.02);
    }
    if (typeof preDelayMs === 'number') {
      this.reverbPreDelayMs = Math.max(0, Math.min(150, preDelayMs));
      if (this.ctx && this.reverbPreDelay) {
        this.reverbPreDelay.delayTime.setTargetAtTime(this.reverbPreDelayMs / 1000, this.ctx.currentTime, 0.015);
      }
    }
    if (typeof damping === 'number') {
      this.reverbDamping = Math.max(0, Math.min(100, damping));
      if (this.ctx && this.reverbDampFilter) {
        this.reverbDampFilter.frequency.setTargetAtTime(this._computeDampFreq(this.reverbDamping), this.ctx.currentTime, 0.02);
      }
    }
    if (typeof decaySec === 'number') {
      this.reverbDecaySec = decaySec;
      if (this.ctx) {
        this.rebuildReverbImpulse(decaySec);
      }
    }
  }

  _createEqChainNodes() {
    const makeFlat = (type = 'peaking', freq = 1000, q = 0.707) => {
      const f = this.ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      f.gain.value = 0;
      return f;
    };
    const hpfStages = [0, 1, 2, 3].map(() => makeFlat('peaking', 80, 0.707));
    const eqSpecs = [
      { type: 'lowshelf',  freq: 80,   q: 0.7 },
      { type: 'peaking',   freq: 400,  q: 1.4 },
      { type: 'peaking',   freq: 2500, q: 1.4 },
      { type: 'highshelf', freq: 8000, q: 0.7 }
    ];
    const eq = eqSpecs.map((s) => makeFlat(s.type, s.freq, s.q));
    const lpfStages = [0, 1, 2, 3].map(() => makeFlat('peaking', 18000, 0.707));

    const all = [...hpfStages, ...eq, ...lpfStages];
    for (let i = 0; i < all.length - 1; i++) {
      all[i].connect(all[i + 1]);
    }
    return {
      hpfStages,
      eq,
      lpfStages,
      allNodes: all,
      input: all[0],
      output: all[all.length - 1]
    };
  }

  _applyEqChainParams(chain, rawCfg) {
    if (!this.ctx || !chain) return;
    const cfg = ensureChannelEq(rawCfg);
    const now = this.ctx.currentTime;
    const bypassed = Boolean(cfg.eqBypass);
    const allowedTypes = new Set(['peaking', 'lowshelf', 'highshelf', 'highpass', 'lowpass', 'notch']);

    // Multi-stage Butterworth HPF (12 / 18 / 24 / 36 / 48 dB/oct)
    const hpfStagesSpec = (!bypassed && cfg.hpfEnabled)
      ? (CUT_SLOPE_STAGES[normalizeCutSlope(cfg.hpfSlope)] || CUT_SLOPE_STAGES[12])
      : [];
    const safeHpfFreq = Math.max(20, Math.min(500, Number(cfg.hpfFreq) || 80));
    chain.hpfStages.forEach((node, i) => {
      const spec = hpfStagesSpec[i];
      if (!spec) {
        if (node.type !== 'peaking') node.type = 'peaking';
        node.gain.setTargetAtTime(0, now, 0.015);
        return;
      }
      if (node.type !== 'highpass') node.type = 'highpass';
      const f = Math.max(18, Math.min(20000, safeHpfFreq * spec.mult));
      node.frequency.setTargetAtTime(f, now, 0.015);
      node.Q.setTargetAtTime(spec.q, now, 0.015);
    });

    // 4-Band Parametric EQ (per-band type, enable, freq, Q, gain)
    chain.eq.forEach((node, idx) => {
      const b = cfg.eq[idx];
      if (!b || bypassed || !b.enabled) {
        if (node.type !== 'peaking') node.type = 'peaking';
        node.gain.setTargetAtTime(0, now, 0.015);
        return;
      }
      const nextType = allowedTypes.has(b.type) ? b.type : 'peaking';
      if (node.type !== nextType) node.type = nextType;
      node.frequency.setTargetAtTime(Math.max(20, Math.min(20000, Number(b.freq) || 1000)), now, 0.015);
      node.Q.setTargetAtTime(Math.max(0.2, Math.min(12, Number(b.q) || 1.0)), now, 0.015);
      node.gain.setTargetAtTime(Math.max(-18, Math.min(18, Number(b.gain) || 0)), now, 0.015);
    });

    // Multi-stage Butterworth LPF (12 / 18 / 24 / 36 / 48 dB/oct)
    const lpfStagesSpec = (!bypassed && cfg.lpfEnabled)
      ? (CUT_SLOPE_STAGES[normalizeCutSlope(cfg.lpfSlope)] || CUT_SLOPE_STAGES[12])
      : [];
    const safeLpfFreq = Math.max(1000, Math.min(20000, Number(cfg.lpfFreq) || 18000));
    chain.lpfStages.forEach((node, i) => {
      const spec = lpfStagesSpec[i];
      if (!spec) {
        if (node.type !== 'peaking') node.type = 'peaking';
        node.gain.setTargetAtTime(0, now, 0.015);
        return;
      }
      if (node.type !== 'lowpass') node.type = 'lowpass';
      const invMult = spec.mult ? (1 / spec.mult) : 1.0;
      const f = Math.max(800, Math.min(21000, safeLpfFreq * invMult));
      node.frequency.setTargetAtTime(f, now, 0.015);
      node.Q.setTargetAtTime(spec.q, now, 0.015);
    });
  }

  setReverbEqState(cfg) {
    this.reverbEqState = ensureChannelEq(cfg ? JSON.parse(JSON.stringify(cfg)) : { eqBypass: false, hpfEnabled: true, hpfFreq: 180 });
    this.applyReverbEqState();
  }

  applyReverbEqState() {
    this._applyEqChainParams(this.reverbEqChain, this.reverbEqState);
  }

  setRtaSource(targetType, targetId) {
    this._rtaTarget = { type: targetType || 'main', id: targetId || 'main' };
    if (!this.ctx || !this.rtaAnalyser) return;

    let nextNode = this.drumMasterBus;
    if (targetType === 'channel' && this.channelNodes[targetId]?.gain) {
      nextNode = this.channelNodes[targetId].gain;
    } else if (targetType === 'bus' && this.busGroupNodes[targetId]?.gain) {
      nextNode = this.busGroupNodes[targetId].gain;
    } else if (targetType === 'reverb' && this.reverbWetGain) {
      nextNode = this.reverbWetGain;
    }

    if (this._rtaSourceNode === nextNode) return;
    if (this._rtaSourceNode) {
      try { this._rtaSourceNode.disconnect(this.rtaAnalyser); } catch {}
    }
    try {
      nextNode.connect(this.rtaAnalyser);
      this._rtaSourceNode = nextNode;
    } catch {}
  }

  setChannelReverbSend(laneId, amount) {
    const sendNode = this.channelReverbSends[laneId];
    if (!this.ctx || !sendNode) return;
    sendNode.gain.setTargetAtTime(Math.max(0, Math.min(1.5, amount)), this.ctx.currentTime, 0.015);
  }

  syncBusGroups(busGroups = []) {
    this.busGroupsState = Array.isArray(busGroups) ? busGroups : [];
    if (!this.ctx) return;

    const validIds = new Set(this.busGroupsState.map((b) => b.id));
    // Remove deleted bus nodes cleanly
    Object.keys(this.busGroupNodes).forEach((id) => {
      if (!validIds.has(id)) {
        const node = this.busGroupNodes[id];
        try {
          node.input.disconnect();
          node.insertChain.output.disconnect();
          node.panner.disconnect();
          node.gain.disconnect();
          node.reverbSend.disconnect();
        } catch {}
        delete this.busGroupNodes[id];
      }
    });

    const anyBusSolo = this.busGroupsState.some((b) => b.solo);
    const now = this.ctx.currentTime;

    this.busGroupsState.forEach((bus) => {
      ensureChannelEq(bus);
      let node = this.busGroupNodes[bus.id];
      if (!node) {
        const input = this.ctx.createGain();
        const eqChain = this._createEqChainNodes();
        const insertChain = new AnalogMasterBus(this.ctx, bus.inserts || createEmptyInsertChainState(), {
          defaultInserted: false,
          withAnalyser: false
        });
        const panner = this.ctx.createStereoPanner();
        const gain = this.ctx.createGain();
        const reverbSend = this.ctx.createGain();

        input.connect(eqChain.input);
        eqChain.output.connect(insertChain.input);
        insertChain.output.connect(panner);
        panner.connect(gain);
        gain.connect(this.drumPreBus);
        gain.connect(reverbSend);
        reverbSend.connect(this.reverbSendBus);

        node = { input, eqChain, insertChain, panner, gain, reverbSend };
        this.busGroupNodes[bus.id] = node;
      }

      const audible = anyBusSolo ? Boolean(bus.solo) : !bus.mute;
      const rawBusGain = Number(bus.gain);
      const busGainVal = Number.isFinite(rawBusGain) ? rawBusGain : 1.0;
      node.gain.gain.setTargetAtTime(audible ? busGainVal : 0, now, 0.015);
      node.panner.pan.setTargetAtTime(Number(bus.pan) || 0, now, 0.015);
      const revVal = bus.reverbMuted ? 0 : Math.max(0, Math.min(1.5, Number(bus.reverbSend) || 0));
      node.reverbSend.gain.setTargetAtTime(revVal, now, 0.015);
      this._applyEqChainParams(node.eqChain, bus);
      node.insertChain.applyState(bus.inserts || createEmptyInsertChainState());
    });

    // Re-route drum channels to their target Bus or Main Out
    if (this.rhythm) {
      this.updateAllChannelMixers();
    }
  }

  setMasterEqState(cfg) {
    this.masterEqState = ensureChannelEq(cfg ? JSON.parse(JSON.stringify(cfg)) : { eqBypass: false, hpfEnabled: false, hpfFreq: 35 });
    this.applyMasterEqState();
  }

  applyMasterEqState() {
    this._applyEqChainParams(this.mainEqChain, this.masterEqState);
  }

  getEqResponseDb(targetType, targetId, freqs) {
    if (!this.ctx || !freqs?.length) return null;
    let nodes = [];
    if (targetType === 'main' && this.mainEqChain) {
      nodes = this.mainEqChain.allNodes;
    } else if (targetType === 'reverb' && this.reverbEqChain) {
      nodes = this.reverbEqChain.allNodes;
    } else if (targetType === 'bus') {
      const busNode = this.busGroupNodes[targetId];
      if (busNode?.eqChain) nodes = busNode.eqChain.allNodes;
    } else if (targetType === 'channel') {
      const ch = this.channelNodes[targetId];
      if (ch?.eqChain) nodes = ch.eqChain.allNodes;
    }
    if (!nodes.length) return null;

    const totalMag = new Float32Array(freqs.length).fill(1);
    const mag = new Float32Array(freqs.length);
    const phase = new Float32Array(freqs.length);
    for (const node of nodes) {
      if (typeof node.getFrequencyResponse !== 'function') continue;
      node.getFrequencyResponse(freqs, mag, phase);
      for (let i = 0; i < freqs.length; i++) {
        totalMag[i] *= mag[i];
      }
    }
    const db = new Float32Array(freqs.length);
    for (let i = 0; i < freqs.length; i++) {
      db[i] = 20 * Math.log10(Math.max(0.0001, totalMag[i]));
    }
    return db;
  }

  getRtaSpectrum() {
    if (!this.ctx || !this.rtaAnalyser || !this._rtaBins) return null;
    this.rtaAnalyser.getByteFrequencyData(this._rtaBins);
    return {
      bins: this._rtaBins,
      sampleRate: this.ctx.sampleRate || 48000,
      fftSize: this.rtaAnalyser.fftSize
    };
  }

  setAnalogBusState(nextState) {
    this.analogBusState = normalizeAnalogBusState(nextState, true);
    if (this.analogBus) {
      this.analogBus.applyState(this.analogBusState);
    }
  }

  getAnalogBusMeters() {
    if (!this.analogBus) return { grDb: 0, outDb: -60 };
    return this.analogBus.getMeterSnapshot();
  }

  getInsertChainMeters(targetType, targetId) {
    if (targetType === 'main') {
      return this.getAnalogBusMeters();
    }
    if (targetType === 'bus') {
      const node = this.busGroupNodes[targetId];
      return node ? node.insertChain.getMeterSnapshot() : { grDb: 0, outDb: -60 };
    }
    if (targetType === 'channel') {
      const ch = this.channelNodes[targetId];
      return ch?.insertChain ? ch.insertChain.getMeterSnapshot() : { grDb: 0, outDb: -60 };
    }
    return { grDb: 0, outDb: -60 };
  }

  applyRouting() {
    if (!this.ctx) return;
    this.drumSplitter.disconnect();
    this.drumMonoSum.disconnect();
    this.clickBus.disconnect();

    this.drumMasterBus.gain.setTargetAtTime(this.masterDrumVol, this.ctx.currentTime, 0.015);
    this.clickBus.gain.setTargetAtTime(this.masterClickVol, this.ctx.currentTime, 0.015);

    if (this.routingMode === 'stereo_no_click') {
      this.drumSplitter.connect(this.merger, 0, 0);
      this.drumSplitter.connect(this.merger, 1, 1);
    } else if (this.routingMode === 'drums_L_click_R') {
      this.drumMonoSum.connect(this.merger, 0, 0);
      this.clickBus.connect(this.merger, 0, 1);
    } else if (this.routingMode === 'click_L_drums_R') {
      this.clickBus.connect(this.merger, 0, 0);
      this.drumMonoSum.connect(this.merger, 0, 1);
    } else if (this.routingMode === 'both_with_click') {
      this.drumSplitter.connect(this.merger, 0, 0);
      this.drumSplitter.connect(this.merger, 1, 1);
      this.clickBus.connect(this.merger, 0, 0);
      this.clickBus.connect(this.merger, 0, 1);
    }
  }

  updateChannelMixer(laneId, cfg) {
    if (!this.ctx || !this.channelNodes[laneId] || !this.rhythm) return;
    ensureChannelEq(cfg);
    const ch = this.channelNodes[laneId];
    const anySolo = Object.values(this.rhythm.mixer).some((m) => m.solo);
    const audible = anySolo ? cfg.solo : !cfg.mute;
    const now = this.ctx.currentTime;

    const trim = this.velocityBalanceTrims?.[laneId]?.gainMult ?? 1.0;
    const rawRhythmTrim = this.rhythm?.laneVolumeTrim?.[laneId];
    const rhythmTrim = Number.isFinite(Number(rawRhythmTrim))
      ? Math.max(0, Math.min(2.0, Number(rawRhythmTrim)))
      : 1.0;
    const effectiveGain = Math.max(0, Math.min(2.0, (Number(cfg.gain) || 0) * trim * rhythmTrim));
    ch.gain.gain.setTargetAtTime(audible ? effectiveGain : 0, now, 0.015);
    ch.panner.pan.setTargetAtTime(cfg.pan, now, 0.015);

    this._applyEqChainParams(ch.eqChain, cfg);

    if (typeof cfg.reverbSend === 'number') {
      this.setChannelReverbSend(laneId, cfg.reverbMuted ? 0 : cfg.reverbSend);
    }

    // Per-channel Analog Insert Chain (Pultec EQ / VCA-FET Comp / Analog Color)
    if (ch.insertChain) {
      ch.insertChain.applyState(cfg.inserts || createEmptyInsertChainState());
    }

    // Channel Output Routing: 'main' or a user-created Bus Group ID
    const desiredBus = (cfg.outputBus && this.busGroupNodes[cfg.outputBus]) ? cfg.outputBus : 'main';
    if (ch.outputBus !== desiredBus) {
      try {
        ch.gain.disconnect();
      } catch {}
      const targetNode = desiredBus === 'main' ? this.drumPreBus : this.busGroupNodes[desiredBus].input;
      ch.gain.connect(targetNode);
      if (this.channelReverbSends[laneId]) {
        ch.gain.connect(this.channelReverbSends[laneId]);
      }
      ch.outputBus = desiredBus;
    }
  }

  updateAllChannelMixers() {
    if (!this.ctx || !this.rhythm) return;
    GM_DRUM_LANES.forEach((lane) => {
      if (this.rhythm.mixer[lane.id]) {
        this.updateChannelMixer(lane.id, this.rhythm.mixer[lane.id]);
      }
    });
  }

  applyFullMixerState(mixerObj, sampleMetaObj = null) {
    if (!this.rhythm || !mixerObj) return;
    GM_DRUM_LANES.forEach((lane) => {
      if (mixerObj[lane.id]) {
        this.rhythm.mixer[lane.id] = JSON.parse(JSON.stringify(mixerObj[lane.id]));
      }
      if (sampleMetaObj && sampleMetaObj[lane.id]) {
        this.sampleMeta[lane.id] = { ...sampleMetaObj[lane.id] };
      }
    });
    this.updateAllChannelMixers();
  }

  async loadUserSample(laneId, arrayBuffer) {
    this.initAudio();
    const copy = arrayBuffer.slice(0);
    const audioBuf = await this.ctx.decodeAudioData(copy);
    if (!this.userBuffers[laneId]) this.userBuffers[laneId] = [];
    this.userBuffers[laneId].push(audioBuf);
  }

  async importRealisticKit(fileList) {
    this.initAudio();
    const filesMap = {};
    for (const f of fileList) filesMap[f.name] = f;

    const manifestFile = filesMap['kit-manifest.json'];
    if (!manifestFile) throw new Error('kit-manifest.json not found in selected files');

    const manifest = JSON.parse(await manifestFile.text());
    const rawBuffersMap = {};

    for (const laneCfg of Object.values(manifest.lanes || {})) {
      for (const layer of laneCfg.layers || []) {
        for (const fileName of layer.files || []) {
          const audioFile = filesMap[fileName];
          if (audioFile && !rawBuffersMap[fileName]) {
            rawBuffersMap[fileName] = await audioFile.arrayBuffer();
          }
        }
      }
    }

    const newKitLayers = await this.decodeKitManifest(manifest, rawBuffersMap);
    const kitId = 'kit_' + Date.now();
    const kitName = manifest.kitName || 'Realistic Kit';
    this.kitsLibrary[kitId] = { name: kitName, layers: newKitLayers };
    this.applyKit(kitId);

    return {
      kitId,
      kitName,
      assetRecord: { kitId, name: kitName, manifest, files: rawBuffersMap }
    };
  }

  applyKit(kitId) {
    if (!this.kitsLibrary[kitId]) return;
    this.activeKitId = kitId;
    this.kitLayers = this.kitsLibrary[kitId].layers || {};
  }

  setLaneSoundOverride(laneId, sourceKitId) {
    if (!sourceKitId || sourceKitId === '__default__') {
      delete this.laneSoundOverride[laneId];
      return;
    }
    const srcLayers = this.kitsLibrary[sourceKitId]?.layers?.[laneId];
    if (srcLayers && srcLayers.length > 0) {
      this.laneSoundOverride[laneId] = srcLayers;
    }
  }

  previewSample(laneId, velocityNorm = 0.9) {
    this.initAudio();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.triggerDrum(laneId, velocityNorm, this.ctx.currentTime);
  }

  setRhythm(rhythm, { preserveTempo = false } = {}) {
    this.rhythm = rhythm;
    if (!preserveTempo && !this.tempoLock) {
      this.bpm = rhythm.bpm;
    }
    this.laneSoundOverride = {};
    this.humanizeMs = rhythm.humanizeMs ?? 0;
    if (rhythm.laneKitOverride) {
      Object.entries(rhythm.laneKitOverride).forEach(([laneId, kitId]) => {
        if (kitId) this.setLaneSoundOverride(laneId, kitId);
      });
    }
    if (this.ctx) {
      this.updateAllChannelMixers();
    }
  }

  queueNextRhythm(rhythmObj, { useIntro = false } = {}) {
    this.queuedRhythm = rhythmObj;
    this.queuedRhythmUseIntro = useIntro;
    if (!this.isPlaying && rhythmObj) {
      this.setRhythm(rhythmObj, { preserveTempo: this.tempoLock });
      this.queuedRhythm = null;
      if (this.onRhythmSwitchCallback) this.onRhythmSwitchCallback(rhythmObj);
    }
  }

  cancelQueuedRhythm() {
    this.queuedRhythm = null;
  }

  setBpm(bpm) {
    this.bpm = Math.max(40, Math.min(240, Math.round(bpm)));
  }

  triggerBreak() {
    if (!this.isPlaying) return false;
    this.isBreakActive = !this.isBreakActive;
    if (this.onSectionChangeCallback) {
      this.onSectionChangeCallback(this.currentSection, false);
    }
    return this.isBreakActive;
  }

  cancelFadeOut() {
    if (this.fadeOutTimer) {
      clearTimeout(this.fadeOutTimer);
      this.fadeOutTimer = null;
    }
    this.isFadingOut = false;
    if (this.ctx && this.drumMasterBus) {
      this.drumMasterBus.gain.cancelScheduledValues(this.ctx.currentTime);
      this.drumMasterBus.gain.setValueAtTime(this.masterDrumVol, this.ctx.currentTime);
    }
  }

  triggerFadeOut(durationSec = 3.2) {
    if (!this.isPlaying || !this.ctx || !this.drumMasterBus) return false;
    if (this.isFadingOut) {
      this.cancelFadeOut();
      if (this.onSectionChangeCallback) this.onSectionChangeCallback(this.currentSection, false);
      return false;
    }
    this.isFadingOut = true;
    const now = this.ctx.currentTime;
    this.drumMasterBus.gain.cancelScheduledValues(now);
    this.drumMasterBus.gain.setValueAtTime(this.drumMasterBus.gain.value || this.masterDrumVol, now);
    this.drumMasterBus.gain.linearRampToValueAtTime(0.0001, now + durationSec);

    this.fadeOutTimer = setTimeout(() => {
      this.stop();
      if (this.onSectionChangeCallback) {
        this.onSectionChangeCallback(this.currentSection, true);
      }
    }, Math.round(durationSec * 1000) + 40);

    if (this.onSectionChangeCallback) {
      this.onSectionChangeCallback(this.currentSection, false);
    }
    return true;
  }

  start() {
    if (!this.rhythm || !this.rhythm.sections?.[this.currentSection]) return;
    if (this.isPlaying) return;

    this.initAudio();
    this.cancelFadeOut();
    this.isPlaying = true;
    this.isBreakActive = false;
    this.currentStep = 0;
    this.currentBarInSection = 0;
    this.remainingCountInBars = this.countInBars;

    const secObj = this.rhythm.sections[this.currentSection];
    if (this.remainingCountInBars > 0) {
      this.activeBeatsInBar = secObj.beats || 4;
      this.isCutBarActive = false;
    } else if (this.queuedCutBeats) {
      this.activeBeatsInBar = this.queuedCutBeats;
      this.isCutBarActive = true;
    } else {
      this.activeBeatsInBar = secObj.beats || 4;
      this.isCutBarActive = false;
    }

    const token = ++this._playToken;
    const needsResume = this.ctx.state !== 'running';
    const hasLoadedKit = Object.keys(this.kitLayers || {}).length > 0;
    const needsKitDecode = !hasLoadedKit && this._activeKitReadyPromise !== null;

    const beginScheduling = () => {
      if (!this.isPlaying || token !== this._playToken || !this.ctx) return;
      // Anchor strictly on Beat 1 (step 0, bar 0) AFTER AudioContext is running & kit samples are decoded
      this.currentStep = 0;
      this.currentBarInSection = 0;
      this.remainingCountInBars = this.countInBars;
      const activeSec = this.rhythm?.sections?.[this.currentSection];
      if (this.remainingCountInBars > 0) {
        this.activeBeatsInBar = activeSec?.beats || 4;
        this.isCutBarActive = false;
      } else if (this.queuedCutBeats) {
        this.activeBeatsInBar = this.queuedCutBeats;
        this.isCutBarActive = true;
        this.queuedCutBeats = null;
      } else {
        this.activeBeatsInBar = activeSec?.beats || 4;
        this.isCutBarActive = false;
      }

      this.nextNoteTime = this.ctx.currentTime + 0.04;
      this.scheduler();
      this.timerID = setInterval(() => this.scheduler(), 20);
    };

    if (!needsResume && !needsKitDecode) {
      beginScheduling();
      return;
    }

    const waiters = [];
    if (needsResume) {
      waiters.push(this.ctx.resume().catch(() => {}));
    }
    if (needsKitDecode) {
      waiters.push(this._activeKitReadyPromise.catch(() => {}));
    }
    Promise.all(waiters).then(beginScheduling);
  }

  stop() {
    this._playToken++;
    this.isPlaying = false;
    clearInterval(this.timerID);
    this.timerID = null;
    if (this._stepTimers) {
      this._stepTimers.forEach((id) => clearTimeout(id));
      this._stepTimers.clear();
    }
    this.cancelFadeOut();
    this.queuedSection = null;
    this.queuedRhythm = null;
    this.queuedCutBeats = null;
    this.isCutBarActive = false;
    this.isBreakActive = false;
    this.remainingCountInBars = 0;
    this.currentBarInSection = 0;
  }

  // Smart live-stage 1-bar meter cut (2/4, 3/4, 5/4):
  // - If playing and currentStep < targetSteps: cuts/extends the CURRENT bar immediately!
  // - If currentStep already passed targetSteps (or in count-in / stopped): queues for the NEXT bar!
  // - Tapping the same active/queued cut again cancels it cleanly.
  requestBarCut(beats) {
    const targetBeats = Number(beats);
    if (![2, 3, 5].includes(targetBeats)) return { mode: 'cancelled' };
    const secObj = this.rhythm?.sections?.[this.currentSection];
    const baseBeats = secObj?.beats || 4;

    if (this.queuedCutBeats === targetBeats) {
      this.queuedCutBeats = null;
      return { mode: 'cancelled' };
    }
    if (this.isPlaying && this.isCutBarActive && this.activeBeatsInBar === targetBeats) {
      this.isCutBarActive = false;
      this.activeBeatsInBar = baseBeats;
      return { mode: 'cancelled' };
    }

    const targetSteps = getStepsPerBar(targetBeats);
    if (this.isPlaying && this.remainingCountInBars === 0 && this.currentStep < targetSteps) {
      this.activeBeatsInBar = targetBeats;
      this.isCutBarActive = true;
      this.queuedCutBeats = null;
      return { mode: 'immediate', beats: targetBeats };
    }

    this.queuedCutBeats = targetBeats;
    return { mode: 'queued', beats: targetBeats };
  }

  scheduler() {
    if (!this.isPlaying || !this.ctx || this.ctx.state !== 'running') return;
    const lookahead = 0.1;
    // Prevent massive drum/click burst if the tab was backgrounded or stalled
    if (this.nextNoteTime < this.ctx.currentTime - 0.15) {
      this.nextNoteTime = this.ctx.currentTime + 0.02;
    }
    while (this.isPlaying && this.nextNoteTime < this.ctx.currentTime + lookahead) {
      this.scheduleStep(this.currentStep, this.currentBarInSection, this.nextNoteTime);
      this.advanceStep();
    }
  }

  scheduleStep(stepInBar, barIndex, time) {
    const secObj = this.rhythm.sections[this.currentSection];
    const stepDuration = 60 / this.bpm / 4;
    const stepsPerBar = getStepsPerBar(this.activeBeatsInBar);
    const beatInterval = getBeatStepInterval(this.activeBeatsInBar);

    if (stepInBar % beatInterval === 0) {
      const beatIndex = Math.floor(stepInBar / beatInterval);
      const isDownbeat = beatIndex === 0;
      const isSecondaryAccent = this.activeBeatsInBar === 6 && beatIndex === 3;
      if (this.remainingCountInBars > 0 && beatIndex >= 0 && beatIndex < 4) {
        this.triggerVoiceCount(beatIndex, time);
      } else {
        this.triggerClick(time, isDownbeat, isSecondaryAccent);
      }
    }

    const secStepsPerBar = getStepsPerBar(secObj.beats || 4);
    const mappedStepInBar = stepInBar < secStepsPerBar
      ? stepInBar
      : (secStepsPerBar >= 12 ? (stepInBar - 8) % secStepsPerBar : (stepInBar % secStepsPerBar));
    const sectionStep = barIndex * secStepsPerBar + mappedStepInBar;
    const secBars = Math.max(1, secObj.bars || 1);
    const stepMeta = {
      barIndex,
      secBars,
      remainingCountInBars: this.remainingCountInBars,
      isBreakActive: this.isBreakActive,
      isCutBarActive: this.isCutBarActive
    };

    if (this.remainingCountInBars > 0) {
      if (this.onStepCallback) {
        const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
        const snapBeats = this.activeBeatsInBar;
        const tid = setTimeout(() => {
          this._stepTimers?.delete(tid);
          if (this.isPlaying && this.onStepCallback) {
            this.onStepCallback(stepInBar, snapBeats, sectionStep, stepMeta);
          }
        }, delayMs);
        this._stepTimers?.add(tid);
      }
      return;
    }

    if (!this.isBreakActive) {
      let swingDelay = 0;
      const swing = this.rhythm.swing || 50;
      // Swing shifts the off-beat 8th note toward the triplet subdivision.
      // 50 = straight · ~66 = full triplet · up to ~75 = over-swung.
      // Skip on 6/8 (already compound) and only delay the off-beat 8ths (step % 4 === 2).
      if (swing > 50 && this.activeBeatsInBar !== 6 && stepInBar % 4 === 2) {
        const swingNorm = Math.max(0, Math.min(swing, 78) - 50) / 16.67;
        swingDelay = stepDuration * swingNorm * 0.667;
      }

      // Natural timing humanization: gentle triangular jitter (in seconds) to kill machine-gun feel
      const humanJitter = this.humanizeMs > 0
        ? (Math.random() + Math.random() - 1) * (this.humanizeMs / 1000)
        : 0;

      const totalSectionSteps = stepsPerBar * secBars;
      const isResolveCrashLastStep =
        (this.currentSection.startsWith('fill') || this.currentSection.startsWith('intro')) &&
        sectionStep === totalSectionSteps - 1;

      const notesInStep = secObj.notes.filter((n) => n.step === sectionStep);
      notesInStep.forEach((n) => {
        // Fill-end and Intro-end crashes live at the very last step of their section so they
        // never clutter the main groove, while musically resolving on Beat 1 of the NEXT bar
        // (handled in handleBarBoundary at exact nextNoteTime instead of rushing 1/16th early).
        // When looping in the Pattern Editor, play the crash directly so the user hears every cell they edit.
        if (!this.loopEditingSection && isResolveCrashLastStep && n.laneId === 'crash') return;

        // If a swing/shuffle rhythm was quantized with skip-notes on step%4===3 (75%)
        // instead of step%4===2 (50%) and has no baked-in micro-timing, pull it back
        // toward true triplet swing (~66.7%) so it doesn't sound like a stiff dotted-16th.
        let effectiveSwingDelay = swingDelay;
        if (
          swing >= 58 &&
          swing < 75 &&
          this.activeBeatsInBar !== 6 &&
          stepInBar % 4 === 3 &&
          !n.offsetMs
        ) {
          const laneHasEvenOffbeat = secObj.notes.some(
            (other) => other.laneId === n.laneId && (other.step % 4 === 2 || other.step % 4 === 1)
          );
          if (!laneHasEvenOffbeat) {
            // Pull back from 75% (step 3) to target swing% (e.g. 66.7% = -0.333 * stepDuration)
            const targetFrac = Math.max(50, Math.min(75, swing));
            effectiveSwingDelay = -((75 - targetFrac) / 25) * stepDuration;
          }
        }

        // DAW Per-Note Probability (1..100%): allows organic variation like Ableton/Logic Drummer
        if (Number.isFinite(Number(n.prob)) && Number(n.prob) < 100) {
          if (Math.random() * 100 >= Math.max(0, Number(n.prob))) return;
        }

        // Live POCKET offset: always applies live to backbeat snare/rim so the POCKET slider responds immediately
        const isBackbeatLane = n.laneId === 'snare' || n.laneId === 'rim';
        const isBackbeatPos = this.activeBeatsInBar === 6
          ? stepInBar === 6
          : (stepInBar === 4 || stepInBar === 12);
        const livePocketMs = (isBackbeatLane && isBackbeatPos && Number.isFinite(Number(this.rhythm.pocketMs)))
          ? Number(this.rhythm.pocketMs)
          : 0;
        const microOffset = ((n.offsetMs || 0) + livePocketMs) / 1000;
        const playTime = Math.max(this.ctx.currentTime, time + effectiveSwingDelay + microOffset + humanJitter);
        const formulaVel = resolvePresetVelocity(this.velocityPreset, n.laneId, stepInBar, this.activeBeatsInBar);
        let vel;
        if (formulaVel !== null && !n.customVel) {
          // Fixed Grid Velocity Formula active: enforce preset velocity on non-customized notes
          vel = formulaVel;
        } else {
          // Per-hit velocity humanization: subtle ±% variation so repeated hits don't
          // sound machine-gunned even when round-robin picks the same sample twice.
          const velHuman = (Math.random() - 0.5) * 2 * this.velocityHumanize;
          vel = Math.max(20, Math.min(127, Math.round(n.vel + velHuman)));

          // Swing is "long-short + strong-weak": the swung off-beat 8th is not just
          // late, it's also lighter. Drop ride/hat hits on the swung step so jazz &
          // shuffle "skip" instead of sounding like a stiff dotted-8th march.
          if (swing > 50 && this.activeBeatsInBar !== 6 && stepInBar % 4 === 2) {
            const isRideLane =
              n.laneId === 'hhc' || n.laneId === 'hho' || n.laneId === 'ride' ||
              n.laneId === 'crash' || n.laneId === 'tambourine' || n.laneId === 'shaker' ||
              n.laneId === 'cowbell' || n.laneId === 'bongos' || n.laneId === 'congas';
            if (isRideLane) {
              const swingNorm = Math.max(0, Math.min(swing, 78) - 50) / 28;
              vel = Math.round(vel * (1 - 0.16 * swingNorm));
            }
          }

          // Fills & intros crescendo into their resolve: a drummer builds power
          // approaching the downbeat instead of playing a flat, even fill.
          if (
            (this.currentSection.startsWith('fill') || this.currentSection.startsWith('intro')) &&
            totalSectionSteps > 1
          ) {
            const progress = sectionStep / Math.max(1, totalSectionSteps - 1);
            vel = Math.min(127, Math.round(vel * (1 + 0.12 * progress)));
          }
        }

        // DAW Sub-division / Tuplet support:
        // ratchet = hits count (1..6), tupleSpan = span in 1/16 steps (default 1)
        // e.g. 1/32 => ratchet 2, span 1 | 1/8T => ratchet 3, span 4 | 1/16 5:4 => ratchet 5, span 4
        const ratchet = Math.max(1, Math.min(6, Math.round(Number(n.ratchet) || 1)));
        const tupleSpan = Math.max(1, Math.min(16, Number(n.tupleSpan) || 1));
        if (ratchet === 1) {
          this.triggerDrum(n.laneId, vel / 127, playTime);
        } else {
          const subStepSec = (stepDuration * tupleSpan) / ratchet;
          for (let rIdx = 0; rIdx < ratchet; rIdx++) {
            const dyn = rIdx === 0 ? 1.0 : (rIdx % 2 === 1 ? 0.82 : 0.90);
            const subVel = Math.max(18, Math.min(127, Math.round(vel * dyn)));
            this.triggerDrum(n.laneId, subVel / 127, playTime + rIdx * subStepSec);
          }
        }

        // Flam: a soft grace note on the same drum lands a few ms BEFORE the main stroke.
        // Stored as a flag on the main note (n.flam = true | gap in ms) so the grid stays
        // one-note-per-cell and the 16th grid needs no extra steps.
        if (n.flam) {
          const gapMs = typeof n.flam === 'number' ? n.flam : 26;
          const graceTime = Math.max(this.ctx.currentTime, playTime - gapMs / 1000);
          const graceVel = Math.max(24, Math.min(72, Math.round(vel * 0.5)));
          this.triggerDrum(n.laneId, graceVel / 127, graceTime);
        }
      });
    }

    if (this.onStepCallback) {
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      const snapBeats = this.activeBeatsInBar;
      const tid = setTimeout(() => {
        this._stepTimers?.delete(tid);
        if (this.isPlaying && this.onStepCallback) {
          this.onStepCallback(stepInBar, snapBeats, sectionStep, stepMeta);
        }
      }, delayMs);
      this._stepTimers?.add(tid);
    }
  }

  computeStepDuration() {
    const base = 60 / this.bpm / 4;
    // Keep the count-in click dead-straight so the band can lock in on it.
    if (!this.grooveAmount || this.remainingCountInBars > 0) return base;

    // Human tempo "breathing": a slow correlated (Brownian) drift that mean-reverts,
    // instead of jerky per-16th noise. Gives the groove a natural lope & settle the way
    // a real drummer's clock does, while staying bounded so the grid never breaks.
    const inFill = this.currentSection.startsWith('fill') || this.currentSection.startsWith('intro');
    // Push slightly ahead (negative drift = shorter steps = faster) when driving a fill.
    const driftStep = (inFill ? -0.0008 : 0) + (Math.random() * 2 - 1) * 0.002;
    this.grooveDrift = (this.grooveDrift + driftStep) * 0.99;
    this.grooveDrift = Math.max(-0.015, Math.min(0.015, this.grooveDrift));

    return base * (1 + this.grooveDrift * this.grooveAmount);
  }

  advanceStep() {
    const stepDuration = this.computeStepDuration();
    this.nextNoteTime += stepDuration;
    this.currentStep++;

    const stepsPerBar = getStepsPerBar(this.activeBeatsInBar);
    if (this.currentStep >= stepsPerBar) {
      this.currentStep = 0;
      if (this.remainingCountInBars > 0) {
        this.remainingCountInBars--;
        this.activeBeatsInBar = this.rhythm.sections[this.currentSection].beats || 4;
        if (this.onSectionChangeCallback) {
          this.onSectionChangeCallback(this.currentSection, false);
        }
        return;
      }

      const secObj = this.rhythm.sections[this.currentSection];
      const secBars = Math.max(1, secObj.bars || 1);
      const isOneShotSection =
        this.currentSection.startsWith('ending') ||
        this.currentSection.startsWith('fill') ||
        this.currentSection.startsWith('intro');

      // Allow multi-bar Intros, Fills, and Endings to play all their configured bars
      // unless a rhythm switch, odd-meter cut, or active break overrides.
      const hasImmediateOverride = Boolean(
        this.queuedRhythm ||
        this.queuedCutBeats ||
        this.isCutBarActive ||
        this.isBreakActive ||
        (!isOneShotSection && this.queuedSection)
      );

      if (!hasImmediateOverride && this.currentBarInSection + 1 < secBars) {
        this.currentBarInSection++;
        return;
      }

      this.currentBarInSection = 0;
      this.handleBarBoundary();
    }
  }

  handleBarBoundary() {
    this.isBreakActive = false;

    // Pattern Editor loop-audition mode: keep looping the selected Intro, Fill, Ending, or Variation
    if (this.loopEditingSection) {
      const secObj = this.rhythm?.sections?.[this.currentSection];
      this.activeBeatsInBar = secObj?.beats || 4;
      this.currentBarInSection = 0;
      if (this.onSectionChangeCallback) {
        this.onSectionChangeCallback(this.currentSection, false);
      }
      return;
    }

    if (this.queuedRhythm) {
      const switched = this.queuedRhythm;
      this.queuedRhythm = null;
      this.setRhythm(switched, { preserveTempo: this.tempoLock });

      // Medley-safe default: land smoothly on current variation on beat 1 (no forced Intro)
      const preferredVar = this.rhythm.sections[this.returnVariation]?.notes?.length > 0
        ? this.returnVariation
        : 'var1';
      if (this.queuedRhythmUseIntro && this.rhythm.sections.intro1?.notes.length > 0) {
        this.currentSection = 'intro1';
      } else {
        this.currentSection = preferredVar;
      }
      this.returnVariation = preferredVar;
      this.queuedSection = null;
      this.currentBarInSection = 0;
      this.activeBeatsInBar = this.rhythm.sections[this.currentSection].beats || 4;
      if (this.onRhythmSwitchCallback) this.onRhythmSwitchCallback(switched);
      if (this.onSectionChangeCallback) this.onSectionChangeCallback(this.currentSection, false);
      return;
    }

    if (this.currentSection.startsWith('ending')) {
      this.stop();
      if (this.onSectionChangeCallback) this.onSectionChangeCallback(this.currentSection, true);
      return;
    }

    if (this.currentSection.startsWith('fill')) {
      // Arranger-style: bank fills store the resolve crash at the very last step of the
      // fill section so it stays out of the main groove, while firing here on exact Beat 1
      // of the next bar (this.nextNoteTime) with the fill crash's velocity.
      const fillSec = this.rhythm.sections[this.currentSection];
      const fillNotes = fillSec?.notes || [];
      const fillStepsPerBar = getStepsPerBar(fillSec?.beats || this.activeBeatsInBar);
      const fillTotalSteps = fillStepsPerBar * Math.max(1, fillSec?.bars || 1);
      const endStepCrash = fillNotes.find(
        (n) => n.laneId === 'crash' && n.step === fillTotalSteps - 1
      );
      const hasAnyCrash = fillNotes.some((n) => n.laneId === 'crash');
      const nextSecKey = this.queuedSection || this.returnVariation;
      const nextNotes = this.rhythm.sections[nextSecKey]?.notes || [];
      const nextHasDownbeatCrash = nextNotes.some(
        (n) => n.laneId === 'crash' && n.step === 0
      );

      if ((endStepCrash || !hasAnyCrash) && !nextHasDownbeatCrash) {
        const crashTime = this.nextNoteTime > 0 ? this.nextNoteTime : this.ctx.currentTime + 0.001;
        const crashFormulaVel = resolvePresetVelocity(this.velocityPreset, 'crash', 0, this.activeBeatsInBar);
        const baseVel = endStepCrash ? (endStepCrash.vel || 115) : 120;
        const crashVelNorm = crashFormulaVel !== null ? crashFormulaVel / 127 : Math.max(0.2, Math.min(1, baseVel / 127));
        this.triggerDrum('crash', crashVelNorm, crashTime);
      }
      this.currentSection = nextSecKey;
      this.queuedSection = null;
      this.currentBarInSection = 0;
    } else if (this.currentSection.startsWith('intro')) {
      // Same arranger principle as fills: an intro resolve crash placed at the very last step
      // (introTotalSteps - 1) fires cleanly on exact Beat 1 of the entering variation.
      const introSec = this.rhythm.sections[this.currentSection];
      const introNotes = introSec?.notes || [];
      const introStepsPerBar = getStepsPerBar(introSec?.beats || this.activeBeatsInBar);
      const introTotalSteps = introStepsPerBar * Math.max(1, introSec?.bars || 1);
      const endStepCrash = introNotes.find(
        (n) => n.laneId === 'crash' && n.step === introTotalSteps - 1
      );
      const nextSecKey = this.queuedSection || this.returnVariation;
      const nextNotes = this.rhythm.sections[nextSecKey]?.notes || [];
      const nextHasDownbeatCrash = nextNotes.some(
        (n) => n.laneId === 'crash' && n.step === 0
      );

      if (endStepCrash && !nextHasDownbeatCrash) {
        const crashTime = this.nextNoteTime > 0 ? this.nextNoteTime : this.ctx.currentTime + 0.001;
        const crashFormulaVel = resolvePresetVelocity(this.velocityPreset, 'crash', 0, this.activeBeatsInBar);
        const baseVel = endStepCrash.vel || 114;
        const crashVelNorm = crashFormulaVel !== null ? crashFormulaVel / 127 : Math.max(0.2, Math.min(1, baseVel / 127));
        this.triggerDrum('crash', crashVelNorm, crashTime);
      }
      this.currentSection = nextSecKey;
      this.queuedSection = null;
      this.currentBarInSection = 0;
    } else if (this.queuedSection) {
      this.currentSection = this.queuedSection;
      this.queuedSection = null;
      this.currentBarInSection = 0;
    }

    const secObj = this.rhythm.sections[this.currentSection];
    if (this.queuedCutBeats) {
      this.activeBeatsInBar = this.queuedCutBeats;
      this.isCutBarActive = true;
      this.queuedCutBeats = null;
    } else {
      this.activeBeatsInBar = secObj.beats || 4;
      this.isCutBarActive = false;
    }

    if (this.onSectionChangeCallback) {
      this.onSectionChangeCallback(this.currentSection, false);
    }
  }

  setClickSound(soundId) {
    const valid = new Set(['metro_1', 'metro_2', 'metro_3', 'metro_4', 'synth']);
    this.clickSoundId = valid.has(soundId) ? soundId : 'metro_1';
    if (this.ctx && this.clickSoundId !== 'synth') {
      return this.loadClickKit(this.clickSoundId);
    }
    return Promise.resolve(null);
  }

  async loadClickKit(soundId = this.clickSoundId) {
    if (!soundId || soundId === 'synth') return null;
    if (this.clickSampleCache[soundId]) return this.clickSampleCache[soundId];
    if (this._clickLoadPromises[soundId]) return this._clickLoadPromises[soundId];
    if (!this.ctx) this.initAudio();
    if (!this.ctx || typeof fetch !== 'function') return null;

    const num = soundId.replace('metro_', '');
    const urls = {
      hi: `./audio/metronome/metronome-${num}-hi.wav`,
      mid: `./audio/metronome/metronome-${num}-mid.wav`,
      low: `./audio/metronome/metronome-${num}-low.wav`
    };

    const p = Promise.all(
      Object.entries(urls).map(async ([slot, url]) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        const ab = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(ab);
        return [slot, buf];
      })
    )
      .then((entries) => {
        const kit = Object.fromEntries(entries);
        this.clickSampleCache[soundId] = kit;
        return kit;
      })
      .catch(() => null)
      .finally(() => {
        delete this._clickLoadPromises[soundId];
      });

    this._clickLoadPromises[soundId] = p;
    return p;
  }

  async previewClick() {
    this.initAudio();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (this.clickSoundId !== 'synth') {
      await this.loadClickKit(this.clickSoundId);
    }
    const now = this.ctx.currentTime + 0.02;
    const beatSec = 60 / Math.max(60, Math.min(200, this.bpm || 120));
    const dest = this.routingMode === 'stereo_no_click' ? this.ctx.destination : this.clickBus;
    this.triggerClick(now, true, false, dest);
    this.triggerClick(now + beatSec, false, false, dest);
  }

  async loadVoiceCountSamples() {
    if (this.voiceCountBuffers.every(Boolean)) return this.voiceCountBuffers;
    if (this._voiceCountLoadPromise) return this._voiceCountLoadPromise;
    if (!this.ctx) this.initAudio();
    if (!this.ctx || typeof fetch !== 'function') return null;

    const urls = [
      './audio/metronome/count-1.wav',
      './audio/metronome/count-2.wav',
      './audio/metronome/count-3.wav',
      './audio/metronome/count-4.wav'
    ];
    this._voiceCountLoadPromise = Promise.all(
      urls.map(async (url, idx) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        const ab = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(ab);
        this.voiceCountBuffers[idx] = buf;
        return buf;
      })
    )
      .catch(() => null)
      .finally(() => {
        this._voiceCountLoadPromise = null;
      });
    return this._voiceCountLoadPromise;
  }

  triggerVoiceCount(beatIdx, time, destNode = null, withClick = true) {
    const targetBus = destNode || this.clickBus;
    if (!this.ctx || !targetBus) return;
    const idx = Math.floor(Number(beatIdx));
    // Always fire the crisp metronome click alongside the voice count (1-2-3-4)
    if (withClick) {
      this.triggerClick(time, idx === 0, false, targetBus);
    }
    const buf = (idx >= 0 && idx < 4) ? this.voiceCountBuffers[idx] : null;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(1.0, time);
      src.connect(gain);
      gain.connect(targetBus);
      src.start(time);
      return;
    }
    if (!withClick) {
      this.triggerClick(time, idx === 0, false, targetBus);
    }
  }

  triggerClick(time, isDownbeat, isSecondaryAccent = false, destNode = null) {
    const targetBus = destNode || this.clickBus;
    if (!this.ctx || !targetBus) return;

    const kit = this.clickSoundId !== 'synth' ? this.clickSampleCache[this.clickSoundId] : null;
    if (kit) {
      const buf = isDownbeat
        ? (kit.hi || kit.mid || kit.low)
        : isSecondaryAccent
          ? (kit.mid || kit.low || kit.hi)
          : (kit.mid || kit.low || kit.hi);
      if (buf) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        const vol = isDownbeat ? 1.0 : isSecondaryAccent ? 0.85 : 0.72;
        gain.gain.setValueAtTime(vol, time);
        src.connect(gain);
        gain.connect(targetBus);
        src.start(time);
        return;
      }
    }

    // Fallback synth click (or when user explicitly selects Synth Beep)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = isDownbeat ? 1250 : isSecondaryAccent ? 980 : 800;
    gain.gain.setValueAtTime(isDownbeat ? 0.4 : 0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(gain);
    gain.connect(targetBus);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  applyChokeGroups(triggeredLaneId, time) {
    for (const rule of this.chokeRules) {
      if (rule.triggers.includes(triggeredLaneId)) {
        for (const targetLane of rule.targets) {
          const voices = this.activeVoices[targetLane] || [];
          voices.forEach((v) => {
            try {
              v.gainNode.gain.cancelScheduledValues(time);
              v.gainNode.gain.setValueAtTime(Math.max(0.0001, v.gainNode.gain.value), time);
              v.gainNode.gain.exponentialRampToValueAtTime(0.0001, time + rule.fadeSec);
              v.source.stop(time + rule.fadeSec + 0.005);
            } catch {}
          });
          this.activeVoices[targetLane] = [];
        }
      }
    }
  }

  triggerDrum(laneId, velocityNorm, time) {
    const dest = this.channelNodes[laneId]?.low || this.drumMasterBus;
    const velMidi = Math.max(1, Math.min(127, Math.round(velocityNorm * 127)));

    this.applyChokeGroups(laneId, time);

    let selectedBuffer = null;
    let matchedLayer = null;
    let isMultiLayerKit = false;
    const layers = this.laneSoundOverride[laneId] || this.kitLayers[laneId];

    if (layers && layers.length > 0) {
      matchedLayer =
        layers.find((l) => velMidi >= l.minVel && velMidi <= l.maxVel) ||
        layers[layers.length - 1];
      isMultiLayerKit = layers.length > 1;

      const rrKey = `${laneId}_${matchedLayer.minVel}`;
      const idx = (this.rrCounters[rrKey] || 0) % matchedLayer.buffers.length;
      this.rrCounters[rrKey] = idx + 1;
      selectedBuffer = matchedLayer.buffers[idx];
    } else if (this.userBuffers[laneId]?.length > 0) {
      const pool = this.userBuffers[laneId];
      const idx = (this.rrCounters[laneId] || 0) % pool.length;
      this.rrCounters[laneId] = idx + 1;
      selectedBuffer = pool[idx];
    }

    if (selectedBuffer) {
      const meta = this.sampleMeta[laneId] || { trimStart: 0, trimEnd: 1, pitchSemitones: 0 };
      const trimStart = Number.isFinite(Number(meta.trimStart)) ? Number(meta.trimStart) : 0;
      const trimEnd = Number.isFinite(Number(meta.trimEnd)) ? Number(meta.trimEnd) : 1;
      const startSec = Math.max(0, Math.min(selectedBuffer.duration - 0.01, trimStart * selectedBuffer.duration));
      const endSec = Math.max(startSec + 0.01, Math.min(selectedBuffer.duration, trimEnd * selectedBuffer.duration));

      const src = this.ctx.createBufferSource();
      src.buffer = selectedBuffer;

      const dynamicCents = isMultiLayerKit ? 0 : (velocityNorm - 0.5) * 6;
      const totalSemis = (meta.pitchSemitones || 0) + dynamicCents / 100;
      src.playbackRate.value = Math.pow(2, totalSemis / 12);

      const vGain = this.ctx.createGain();
      if (isMultiLayerKit && matchedLayer) {
        // Multi-velocity kits already carry authentic acoustic dynamics & timbre per layer.
        // Apply only subtle intra-layer gain interpolation so we don't double-attenuate soft hits.
        const span = Math.max(1, matchedLayer.maxVel - matchedLayer.minVel);
        const posInLayer = Math.max(0, Math.min(1, (velMidi - matchedLayer.minVel) / span));
        const intraGain = 0.84 + posInLayer * 0.24; // ~ -1.5 dB to +0.7 dB within the layer
        vGain.gain.setValueAtTime(intraGain, time);
        src.connect(vGain);
        vGain.connect(dest);
      } else {
        const toneFilter = this.ctx.createBiquadFilter();
        toneFilter.type = 'lowpass';
        toneFilter.frequency.setValueAtTime(3500 + Math.pow(velocityNorm, 1.3) * 16500, time);
        const curvedGain = 0.22 + Math.pow(velocityNorm, 1.15) * 0.88;
        vGain.gain.setValueAtTime(curvedGain, time);
        src.connect(toneFilter);
        toneFilter.connect(vGain);
        vGain.connect(dest);
      }

      if (!this.activeVoices[laneId]) this.activeVoices[laneId] = [];
      const voiceRecord = { source: src, gainNode: vGain };
      this.activeVoices[laneId].push(voiceRecord);
      src.onended = () => {
        this.activeVoices[laneId] = (this.activeVoices[laneId] || []).filter((v) => v !== voiceRecord);
      };

      src.start(time, startSec, endSec - startSec);
      this.recordChannelMeterHit(laneId, velocityNorm, time);
      return;
    }
  }

  recordChannelMeterHit(laneId, velocityNorm, time) {
    const chGainVal = this.channelNodes[laneId]?.gain?.gain?.value ?? 1;
    if (chGainVal <= 0.001) return;
    const hitLvl = Math.max(0.08, Math.min(1, Math.pow(velocityNorm, 0.72) * Math.min(1.22, chGainVal)));
    const delayMs = Math.max(0, (time - (this.ctx?.currentTime || 0)) * 1000);
    const applyHit = () => {
      const st = this.laneHitLevels[laneId] || (this.laneHitLevels[laneId] = { level: 0, peak: 0, peakAt: 0 });
      if (hitLvl > st.level) st.level = hitLvl;
      if (hitLvl >= st.peak) {
        st.peak = hitLvl;
        st.peakAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    };
    if (delayMs <= 14) applyHit();
    else setTimeout(applyHit, delayMs);
  }
}
