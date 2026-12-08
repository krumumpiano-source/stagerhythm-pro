import {
  GM_DRUM_LANES,
  getStepsPerBar,
  getBeatStepInterval,
  ensureChannelEq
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

    this.currentSection = 'var1';
    this.queuedSection = null;
    this.returnVariation = 'var1';
    this.loopEditingSection = false;
    this.queuedCutBeats = null;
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
    this.reverbMuted = false;
    this.analogBusState = normalizeAnalogBusState(DEFAULT_ANALOG_BUS_STATE, true);
    this.analogBus = null;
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

    // True Stereo Drum Master Bus + Analog Master Channel Strip + Splitter + Mono Sum
    this.drumPreBus = this.ctx.createGain();
    this.analogBus = new AnalogMasterBus(this.ctx, this.analogBusState);

    this.drumMasterBus = this.ctx.createGain();
    this.drumMasterBus.gain.value = this.masterDrumVol;

    this.drumPreBus.connect(this.analogBus.input);
    this.analogBus.output.connect(this.drumMasterBus);

    this.drumSplitter = this.ctx.createChannelSplitter(2);
    this.drumMonoSum = this.ctx.createGain();
    this.drumMonoSum.channelCount = 1;
    this.drumMonoSum.channelCountMode = 'explicit';
    this.drumMonoSum.channelInterpretation = 'speakers';

    this.drumMasterBus.connect(this.drumSplitter);
    this.drumMasterBus.connect(this.drumMonoSum);

    this.clickBus = this.ctx.createGain();
    this.clickBus.gain.value = this.masterClickVol;

    this.merger = this.ctx.createChannelMerger(2);

    // Master Safety Limiter to prevent stage clipping
    this.masterLimiter = this.ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -2.0;
    this.masterLimiter.knee.value = 6.0;
    this.masterLimiter.ratio.value = 12.0;
    this.masterLimiter.attack.value = 0.002;
    this.masterLimiter.release.value = 0.12;

    this.merger.connect(this.masterLimiter);
    this.masterLimiter.connect(this.ctx.destination);

    // Master Reverb Bus
    this.reverbConvolver = this.ctx.createConvolver();
    this.reverbWetGain = this.ctx.createGain();
    this.reverbWetGain.gain.value = this.reverbMuted ? 0 : this.reverbReturnVol;
    this.rebuildReverbImpulse(this.reverbDecaySec);

    this.reverbConvolver.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.drumPreBus);

    // Per-Channel Strip: 4-Band EQ -> Analog Insert Chain (EQ/Comp/Color) -> StereoPanner -> Gain -> Output (Main or Bus) & Reverb Send
    const defaultEqSpecs = [
      { type: 'lowshelf',  freq: 80,   q: 0.7 },
      { type: 'peaking',   freq: 400,  q: 1.4 },
      { type: 'peaking',   freq: 2500, q: 1.4 },
      { type: 'highshelf', freq: 8000, q: 0.7 }
    ];
    GM_DRUM_LANES.forEach((lane) => {
      const eq = defaultEqSpecs.map((spec) => {
        const f = this.ctx.createBiquadFilter();
        f.type = spec.type;
        f.frequency.value = spec.freq;
        f.Q.value = spec.q;
        f.gain.value = 0;
        return f;
      });

      const insertChain = new AnalogMasterBus(this.ctx, createEmptyInsertChainState(), {
        defaultInserted: false,
        withAnalyser: false
      });
      const panner = this.ctx.createStereoPanner();
      const gain = this.ctx.createGain();
      const sendGain = this.ctx.createGain();
      sendGain.gain.value = lane.id === 'kick' ? 0.05 : 0.25;

      eq[0].connect(eq[1]);
      eq[1].connect(eq[2]);
      eq[2].connect(eq[3]);
      eq[3].connect(insertChain.input);
      insertChain.output.connect(panner);
      panner.connect(gain);
      gain.connect(this.drumPreBus);

      gain.connect(sendGain);
      sendGain.connect(this.reverbConvolver);

      this.channelNodes[lane.id] = {
        input: eq[0],
        low: eq[0],
        eq,
        insertChain,
        panner,
        gain,
        outputBus: 'main'
      };
      this.channelReverbSends[lane.id] = sendGain;
    });

    this.applyRouting();
    this.syncBusGroups(this.busGroupsState);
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

    for (const asset of this.pendingAudioAssets) {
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
  }

  async decodeKitManifest(manifest, rawBuffersMap) {
    const newKitLayers = {};
    for (const [laneId, laneCfg] of Object.entries(manifest.lanes || {})) {
      newKitLayers[laneId] = [];
      for (const layer of laneCfg.layers || []) {
        const buffers = [];
        for (const fileName of layer.files || []) {
          const rawBuf = rawBuffersMap[fileName];
          if (rawBuf) {
            const copy = rawBuf.slice(0);
            const decoded = await this.ctx.decodeAudioData(copy);
            buffers.push(decoded);
          }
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
        const env = Math.pow(1 - i / len, 2.4);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    this.reverbConvolver.buffer = impulse;
  }

  setReverbParams({ returnVol, decaySec, muted }) {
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
    if (typeof decaySec === 'number') {
      this.reverbDecaySec = decaySec;
      if (this.ctx) {
        this.rebuildReverbImpulse(decaySec);
      }
    }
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
      let node = this.busGroupNodes[bus.id];
      if (!node) {
        const input = this.ctx.createGain();
        const insertChain = new AnalogMasterBus(this.ctx, bus.inserts || createEmptyInsertChainState(), {
          defaultInserted: false,
          withAnalyser: false
        });
        const panner = this.ctx.createStereoPanner();
        const gain = this.ctx.createGain();
        const reverbSend = this.ctx.createGain();

        input.connect(insertChain.input);
        insertChain.output.connect(panner);
        panner.connect(gain);
        gain.connect(this.drumPreBus);
        gain.connect(reverbSend);
        reverbSend.connect(this.reverbConvolver);

        node = { input, insertChain, panner, gain, reverbSend };
        this.busGroupNodes[bus.id] = node;
      }

      const audible = anyBusSolo ? Boolean(bus.solo) : !bus.mute;
      const rawBusGain = Number(bus.gain);
      const busGainVal = Number.isFinite(rawBusGain) ? rawBusGain : 1.0;
      node.gain.gain.setTargetAtTime(audible ? busGainVal : 0, now, 0.015);
      node.panner.pan.setTargetAtTime(Number(bus.pan) || 0, now, 0.015);
      const revVal = bus.reverbMuted ? 0 : Math.max(0, Math.min(1.5, Number(bus.reverbSend) || 0));
      node.reverbSend.gain.setTargetAtTime(revVal, now, 0.015);
      node.insertChain.applyState(bus.inserts || createEmptyInsertChainState());
    });

    // Re-route drum channels to their target Bus or Main Out
    if (this.rhythm) {
      this.updateAllChannelMixers();
    }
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
    const effectiveGain = Math.max(0, Math.min(2.0, (Number(cfg.gain) || 0) * trim));
    ch.gain.gain.setTargetAtTime(audible ? effectiveGain : 0, now, 0.015);
    ch.panner.pan.setTargetAtTime(cfg.pan, now, 0.015);

    const allowedTypes = new Set(['peaking', 'lowshelf', 'highshelf', 'highpass', 'lowpass', 'notch']);
    const bypassed = Boolean(cfg.eqBypass);

    ch.eq.forEach((node, idx) => {
      const b = cfg.eq[idx];
      if (!b || bypassed || !b.enabled) {
        // Transparent bypass: peaking with 0 dB gain passes signal completely flat
        if (node.type !== 'peaking') node.type = 'peaking';
        node.gain.setTargetAtTime(0, now, 0.015);
        return;
      }
      const nextType = allowedTypes.has(b.type) ? b.type : 'peaking';
      if (node.type !== nextType) node.type = nextType;
      const safeFreq = Math.max(20, Math.min(20000, Number(b.freq) || 1000));
      const safeQ = Math.max(0.2, Math.min(12, Number(b.q) || 1.0));
      const safeGain = Math.max(-18, Math.min(18, Number(b.gain) || 0));
      node.frequency.setTargetAtTime(safeFreq, now, 0.015);
      node.Q.setTargetAtTime(safeQ, now, 0.015);
      node.gain.setTargetAtTime(safeGain, now, 0.015);
    });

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
    this.initAudio();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this.isPlaying) return;

    this.cancelFadeOut();
    this.isPlaying = true;
    this.isBreakActive = false;
    this.currentStep = 0;
    this.currentBarInSection = 0;
    this.remainingCountInBars = this.countInBars;

    const secObj = this.rhythm.sections[this.currentSection];
    this.activeBeatsInBar = this.remainingCountInBars > 0
      ? (secObj.beats || 4)
      : (this.queuedCutBeats || secObj.beats || 4);

    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.timerID = setInterval(() => this.scheduler(), 20);
  }

  stop() {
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
    this.isBreakActive = false;
    this.remainingCountInBars = 0;
    this.currentBarInSection = 0;
  }

  scheduler() {
    if (!this.isPlaying || !this.ctx) return;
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
      this.triggerClick(time, isDownbeat, isSecondaryAccent);
    }

    const sectionStep = barIndex * stepsPerBar + stepInBar;
    const secBars = Math.max(1, secObj.bars || 1);
    const stepMeta = {
      barIndex,
      secBars,
      remainingCountInBars: this.remainingCountInBars,
      isBreakActive: this.isBreakActive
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

        // Live POCKET offset: apply rhythm.pocketMs to snare/rim backbeats when note has no custom offsetMs
        const isBackbeatLane = n.laneId === 'snare' || n.laneId === 'rim';
        const livePocketMs = (isBackbeatLane && !n.offsetMs && Number.isFinite(Number(this.rhythm.pocketMs)))
          ? Number(this.rhythm.pocketMs)
          : 0;
        const microOffset = ((n.offsetMs || 0) + livePocketMs) / 1000;
        const playTime = Math.max(this.ctx.currentTime, time + effectiveSwingDelay + microOffset + humanJitter);
        const formulaVel = resolvePresetVelocity(this.velocityPreset, n.laneId, stepInBar, this.activeBeatsInBar);
        let vel;
        if (formulaVel !== null) {
          // Fixed Grid Velocity Formula active: enforce exact preset velocity with zero random jitter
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
        this.triggerDrum(n.laneId, vel / 127, playTime);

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
      this.queuedCutBeats = null;
    } else {
      this.activeBeatsInBar = secObj.beats || 4;
    }

    if (this.onSectionChangeCallback) {
      this.onSectionChangeCallback(this.currentSection, false);
    }
  }

  triggerClick(time, isDownbeat, isSecondaryAccent = false) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = isDownbeat ? 1250 : isSecondaryAccent ? 980 : 800;
    gain.gain.setValueAtTime(isDownbeat ? 0.4 : 0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(gain);
    gain.connect(this.clickBus);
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
