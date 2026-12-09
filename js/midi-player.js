import { GM_NOTE_TO_LANE, STANDARD_GM_DRUM_MAP, getStepsPerBar } from './storage.js';
import { resolvePresetVelocity } from './velocity-presets.js';

export const MIDI_DRUM_CHANNEL = 9; // 0-indexed channel 9 = MIDI Channel 10 (GM Drums)

/**
 * Parse any Standard MIDI File (Format 0 or 1, single or multi-channel).
 * Automatically separates clean Tempo/TimeSig metadata from raw events and
 * records junk/artifact statistics (CC, SysEx, PitchBend, Aftertouch, non-drum channels).
 */
export function parseFullMidiFile(arrayBuffer, fileName = 'Untitled.mid') {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 14 || view.getUint32(0) !== 0x4d546864) {
    throw new Error('Not a valid MIDI file (.mid)');
  }

  const midiFormat = view.getUint16(8);
  const numTracks = view.getUint16(10);
  const rawDivision = view.getUint16(12);
  const ppq = (rawDivision & 0x8000) ? 480 : Math.max(1, rawDivision);
  let pos = 14;

  const rawEvents = [];
  const tempoEvents = [{ tick: 0, usPerBeat: 500000 }]; // default 120 BPM
  let tsNum = 4;
  let tsDenom = 4;
  let tsFound = false;
  let maxTick = 0;

  const channelNoteCounts = new Array(16).fill(0);
  let mappedDrumNoteCount = 0;
  const drumLanesSet = new Set();

  // Auto-Cleaner diagnostic counters
  let strippedJunkCount = 0; // SysEx, CC, PitchBend, Aftertouch, ProgramChange, etc.
  let strippedLowVelCount = 0; // Ultra-low velocity glitches (< 8)
  let strippedUnmappedDrumCount = 0; // Ch.10 notes not in GM drum map

  for (let t = 0; t < numTracks; t++) {
    if (pos + 8 > view.byteLength) break;
    const chunkId = view.getUint32(pos);
    const chunkLen = view.getUint32(pos + 4);
    pos += 8;
    const trackEnd = Math.min(view.byteLength, pos + chunkLen);

    if (chunkId === 0x4d54726b) {
      let tick = 0;
      let runningStatus = 0;

      while (pos < trackEnd) {
        let delta = 0;
        let b;
        do {
          if (pos >= trackEnd) break;
          b = view.getUint8(pos++);
          delta = (delta << 7) | (b & 0x7f);
        } while (b & 0x80);
        tick += delta;
        if (tick > maxTick) maxTick = tick;

        if (pos >= trackEnd) break;
        let status = view.getUint8(pos);
        if (status < 0x80) {
          if (!runningStatus) break;
          status = runningStatus;
        } else {
          pos++;
          if (status < 0xf0) runningStatus = status;
        }

        const cmd = status & 0xf0;
        const ch = status & 0x0f;

        if (cmd === 0x90) {
          if (pos + 2 > trackEnd) break;
          const note = view.getUint8(pos++);
          const vel = view.getUint8(pos++);
          if (vel > 0) {
            channelNoteCounts[ch]++;
            rawEvents.push({ tick, type: 'noteOn', ch, note, vel });
          } else {
            rawEvents.push({ tick, type: 'noteOff', ch, note, vel: 0 });
          }
        } else if (cmd === 0x80) {
          if (pos + 2 > trackEnd) break;
          const note = view.getUint8(pos++);
          pos++; // release vel
          rawEvents.push({ tick, type: 'noteOff', ch, note, vel: 0 });
        } else if (cmd === 0xc0) {
          if (pos + 1 > trackEnd) break;
          const program = view.getUint8(pos++);
          strippedJunkCount++;
          rawEvents.push({ tick, type: 'program', ch, program });
        } else if (cmd === 0xb0) {
          if (pos + 2 > trackEnd) break;
          const cc = view.getUint8(pos++);
          const val = view.getUint8(pos++);
          strippedJunkCount++;
          if (cc === 7) {
            rawEvents.push({ tick, type: 'vol', ch, val });
          }
        } else if (cmd === 0xa0 || cmd === 0xe0) {
          // Polyphonic Key Pressure / Pitch Bend -> cleaned automatically
          strippedJunkCount++;
          pos = Math.min(trackEnd, pos + 2);
        } else if (cmd === 0xd0) {
          // Channel Pressure (Aftertouch) -> cleaned automatically
          strippedJunkCount++;
          pos = Math.min(trackEnd, pos + 1);
        } else if (status === 0xff) {
          if (pos >= trackEnd) break;
          const metaType = view.getUint8(pos++);
          let len = 0;
          let mb;
          do {
            if (pos >= trackEnd) break;
            mb = view.getUint8(pos++);
            len = (len << 7) | (mb & 0x7f);
          } while (mb & 0x80);

          if (metaType === 0x51 && len === 3 && pos + 3 <= trackEnd) {
            const usPerBeat =
              (view.getUint8(pos) << 16) |
              (view.getUint8(pos + 1) << 8) |
              view.getUint8(pos + 2);
            if (usPerBeat > 0) tempoEvents.push({ tick, usPerBeat });
          } else if (metaType === 0x58 && len >= 2 && !tsFound && pos + 2 <= trackEnd) {
            tsNum = view.getUint8(pos) || 4;
            tsDenom = Math.pow(2, view.getUint8(pos + 1)) || 4;
            tsFound = true;
          } else if (metaType !== 0x2f) {
            // Text, lyrics, sequencer-specific meta, etc. -> cleaned from playback stream
            strippedJunkCount++;
          }
          pos = Math.min(trackEnd, pos + len);
        } else if (status === 0xf0 || status === 0xf7) {
          // SysEx (GM/GS/XG resets, manufacturer dumps) -> cleaned automatically
          strippedJunkCount++;
          let len = 0;
          let sb;
          do {
            if (pos >= trackEnd) break;
            sb = view.getUint8(pos++);
            len = (len << 7) | (sb & 0x7f);
          } while (sb & 0x80);
          pos = Math.min(trackEnd, pos + len);
        } else {
          pos = trackEnd;
        }
      }
      pos = trackEnd;
    } else {
      pos = trackEnd;
    }
  }

  // Sort & deduplicate tempo map (preserves original song tempo & tempo changes)
  tempoEvents.sort((a, b) => a.tick - b.tick);
  const tempoMap = [];
  let accSec = 0;
  let lastTick = 0;
  let lastUs = 500000;

  for (const te of tempoEvents) {
    if (te.tick > lastTick) {
      accSec += ((te.tick - lastTick) / ppq) * (lastUs / 1_000_000);
      lastTick = te.tick;
    }
    lastUs = te.usPerBeat;
    if (tempoMap.length && tempoMap[tempoMap.length - 1].tick === te.tick) {
      tempoMap[tempoMap.length - 1] = { tick: te.tick, sec: accSec, usPerBeat: te.usPerBeat };
    } else {
      tempoMap.push({ tick: te.tick, sec: accSec, usPerBeat: te.usPerBeat });
    }
  }

  function tickToSec(tick) {
    const safeTick = Math.max(0, tick);
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i++) {
      if (tempoMap[i].tick <= safeTick) seg = tempoMap[i];
      else break;
    }
    return seg.sec + ((safeTick - seg.tick) / ppq) * (seg.usPerBeat / 1_000_000);
  }

  function secToTick(sec) {
    const safeSec = Math.max(0, sec);
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i++) {
      if (tempoMap[i].sec <= safeSec) seg = tempoMap[i];
      else break;
    }
    const dt = Math.max(0, safeSec - seg.sec);
    return seg.tick + (dt / (seg.usPerBeat / 1_000_000)) * ppq;
  }

  const detectedChannels = [];
  for (let ch = 0; ch < 16; ch++) {
    if (channelNoteCounts[ch] > 0) detectedChannels.push(ch + 1);
  }

  // Auto Drum Channel Detection: prefer Ch.10 (index 9), otherwise auto-fallback for drum-only MIDI files (e.g. Ch.1)
  let activeDrumChannel = MIDI_DRUM_CHANNEL;
  let drumChannelAutoFallback = false;
  if (channelNoteCounts[MIDI_DRUM_CHANNEL] === 0 && detectedChannels.length > 0) {
    if (detectedChannels.length === 1) {
      activeDrumChannel = detectedChannels[0] - 1;
      drumChannelAutoFallback = true;
    } else {
      // Score each active channel by % of notes in standard GM drum range (35..59)
      let bestCh = -1;
      let bestCount = 0;
      for (const ch1 of detectedChannels) {
        const chIdx = ch1 - 1;
        const chNotes = rawEvents.filter((ev) => ev.type === 'noteOn' && ev.ch === chIdx);
        if (chNotes.length < 8) continue;
        const inDrumRange = chNotes.filter((ev) => ev.note >= 35 && ev.note <= 59).length;
        if (inDrumRange / chNotes.length >= 0.8 && chNotes.length > bestCount) {
          bestCh = chIdx;
          bestCount = chNotes.length;
        }
      }
      if (bestCh >= 0) {
        activeDrumChannel = bestCh;
        drumChannelAutoFallback = true;
      }
    }
  }

  // Auto Drum Map Profile Detection: drum library extended articulations vs Standard GM/XG/GS
  let hasExtSignatureNotes = false;
  for (const ev of rawEvents) {
    if (ev.type === 'noteOn' && ev.ch === activeDrumChannel) {
      if ((ev.note >= 7 && ev.note <= 26) || (ev.note >= 94 && ev.note <= 127)) {
        hasExtSignatureNotes = true;
        break;
      }
    }
  }
  const drumMapProfile = hasExtSignatureNotes ? 'ext' : 'gm';
  const activeDrumMap = hasExtSignatureNotes ? GM_NOTE_TO_LANE : STANDARD_GM_DRUM_MAP;

  // Map drum channel noteOn events using the auto-selected drum map and strip low-vel glitches
  const normalizedRawEvents = [];
  for (const ev of rawEvents) {
    if (ev.type === 'noteOn' && ev.ch === activeDrumChannel) {
      if (ev.vel < 8) {
        strippedLowVelCount++;
        continue;
      }
      const lane = activeDrumMap[ev.note];
      if (lane) {
        mappedDrumNoteCount++;
        drumLanesSet.add(lane);
        normalizedRawEvents.push({ ...ev, laneId: lane });
      } else {
        strippedUnmappedDrumCount++;
      }
    } else {
      normalizedRawEvents.push(ev);
    }
  }

  normalizedRawEvents.sort((a, b) => a.tick - b.tick);
  const events = normalizedRawEvents.map((ev) => ({
    ...ev,
    timeSec: tickToSec(ev.tick)
  }));

  const drumNoteCount = channelNoteCounts[activeDrumChannel] || 0;
  const durationSec = Math.max(0.5, tickToSec(maxTick) + 0.5);
  const initialBpm = Math.round(60_000_000 / (tempoMap[0]?.usPerBeat || 500000));
  const ticksPerBar = Math.max(1, Math.round(ppq * (tsNum * (4 / tsDenom))));
  const totalBars = Math.max(1, Math.ceil(maxTick / ticksPerBar));

  // Auto-detect whether this MIDI file is triplet/shuffle-based or straight 16th-based
  const detectedGridFeel = detectDrumGridFeel(events, ppq, activeDrumChannel);

  return {
    fileName,
    midiFormat,
    numTracks,
    ppq,
    tsNum,
    tsDenom,
    ticksPerBar,
    totalBars,
    initialBpm,
    durationSec,
    detectedChannels,
    activeDrumChannel,
    drumChannelAutoFallback,
    drumMapProfile,
    drumNoteCount,
    mappedDrumNoteCount,
    drumLanesUsed: Array.from(drumLanesSet),
    detectedGridFeel,
    cleanStats: {
      strippedJunkCount,
      strippedLowVelCount,
      strippedUnmappedDrumCount
    },
    tempoMap,
    tickToSec,
    secToTick,
    events
  };
}

/**
 * Detect whether a MIDI drum track aligns better to straight 1/16ths or triplet 1/8T (shuffle).
 */
function detectDrumGridFeel(events, ppq, drumChannel = MIDI_DRUM_CHANNEL) {
  const step16 = ppq / 4;
  const stepTriplet = ppq / 3;
  let err16 = 0;
  let errTriplet = 0;
  let count = 0;

  for (const ev of events) {
    if (ev.ch !== drumChannel || ev.type !== 'noteOn') continue;
    const d16 = Math.abs(ev.tick - Math.round(ev.tick / step16) * step16);
    const dTrip = Math.abs(ev.tick - Math.round(ev.tick / stepTriplet) * stepTriplet);
    err16 += d16;
    errTriplet += dTrip;
    count++;
    if (count >= 240) break;
  }

  if (count < 12) return '16';
  return errTriplet < err16 * 0.78 ? '12' : '16';
}

/**
 * Detect downbeat phase offset (in whole beats) for MIDI files whose pickup/count-in shifts
 * Beat 1 away from tick 0. Only shifts when evidence beats phase 0 by a strong margin.
 */
function detectDownbeatPhaseOffset(drumHits, ppq, ticksPerBar, beatsPerBar) {
  const beatsInt = Math.max(2, Math.round(beatsPerBar));
  if (beatsInt < 3 || beatsInt > 6 || drumHits.length < 16) return 0;

  const scores = new Array(beatsInt).fill(0);
  let quarterHits = 0;
  const limit = Math.min(drumHits.length, 400);

  for (let i = 0; i < limit; i++) {
    const hit = drumHits[i];
    const tickInBar = hit.tick % ticksPerBar;
    const beatFloat = (tickInBar / ppq) % beatsInt;
    const step16 = Math.round(beatFloat * 4) % (beatsInt * 4);
    if (step16 % 4 !== 0) continue; // Only evaluate on-beat quarter hits
    quarterHits++;
    const rawBeat = Math.floor(step16 / 4);

    for (let shift = 0; shift < beatsInt; shift++) {
      const b = (rawBeat + beatsInt - shift) % beatsInt;
      if (hit.laneId === 'kick') {
        if (b === 0) scores[shift] += 30;
        else if (beatsInt === 4 && b === 2) scores[shift] += 14;
      } else if (hit.laneId === 'snare' || hit.laneId === 'rim') {
        if (beatsInt === 4 && (b === 1 || b === 3)) scores[shift] += 26;
        else if (beatsInt === 3 && (b === 1 || b === 2)) scores[shift] += 18;
        else if (beatsInt === 6 && b === 3) scores[shift] += 26;
      } else if (hit.laneId === 'crash' || hit.laneId === 'crash1' || hit.laneId === 'crash2') {
        if (b === 0) scores[shift] += 22;
      }
    }
  }

  if (quarterHits < 12) return 0;
  let bestShift = 0;
  for (let s = 1; s < beatsInt; s++) {
    if (scores[s] > scores[bestShift]) bestShift = s;
  }
  return bestShift !== 0 && scores[bestShift] > scores[0] * 1.25 ? bestShift : 0;
}

function percentileSorted(sortedArr, p) {
  if (!sortedArr.length) return 100;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor((sortedArr.length - 1) * p)));
  return sortedArr[idx];
}

/**
 * Deterministic tiny pseudo-random value in [-1, 1] for subtle organic velocity variation
 * without changing sound randomly on every loop pass.
 */
function seededJitter(tick, note) {
  const x = Math.sin(tick * 12.9898 + note * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Auto-Clean, Smart Groove Quantize, and Intelligent Beat-Position Velocity Engine
 * for MIDI Channel 10 Drum events.
 *
 * Non-destructive: transforms raw parsed events into a clean playback stream.
 */
export function buildProcessedDrumEvents(song, options = {}) {
  if (!song) {
    return {
      events: [],
      trimOffsetSec: 0,
      trimOffsetTicks: 0,
      leadInBars: 0,
      effectiveDurationSec: 0,
      effectiveTotalBars: 1,
      report: { removedDuplicates: 0, quantizedCount: 0, velocityAdjustedCount: 0, leadInBarsTrimmed: 0, phaseOffsetBeats: 0, normalizedGainPct: 100, balancedLanesCount: 0 }
    };
  }

  const {
    autoClean = true,
    quantizeMode = 'auto', // 'auto' | '16' | '8' | '12' (triplet) | 'off'
    smartVelocity = true,
    autoTrimLeadIn = true,
    autoGapHiHat = true,
    velocityPreset = null
  } = options;

  const ppq = song.ppq || 480;
  const ticksPerBar = song.ticksPerBar || ppq * 4;
  const beatsPerBar = Math.max(1, song.tsNum * (4 / (song.tsDenom || 4)));
  const drumChannel = song.activeDrumChannel ?? MIDI_DRUM_CHANNEL;

  // Step 1: Filter to active drum channel mapped noteOn events (clean out all non-drum/CC/SysEx clutter)
  let drumHits = song.events
    .filter((ev) => ev.ch === drumChannel && ev.type === 'noteOn' && ev.laneId)
    .map((ev) => ({
      tick: ev.tick,
      origTick: ev.tick,
      type: 'noteOn',
      ch: drumChannel,
      note: ev.note,
      vel: ev.vel,
      origVel: ev.vel,
      laneId: ev.laneId
    }));

  let removedDuplicates = 0;
  let quantizedCount = 0;
  let velocityAdjustedCount = 0;
  let phaseOffsetBeats = 0;
  let normalizedGainPct = 100;
  let balancedLanesCount = 0;
  let timingShiftTicks = 0;
  let gapHiHatCount = 0;

  // Step 2: Auto-Clean (remove double-triggers / flam glitches / simultaneous HHO+HHC collisions)
  if (autoClean && drumHits.length > 0) {
    const dedupeWindowTicks = Math.max(6, Math.round(ppq / 16)); // ~1/64th note window
    const lastHitByLane = new Map();
    const cleaned = [];

    for (const hit of drumHits) {
      const prev = lastHitByLane.get(hit.laneId);
      if (prev && (hit.tick - prev.tick) <= dedupeWindowTicks) {
        // Merge duplicate double-trigger: keep stronger velocity
        if (hit.vel > prev.vel) prev.vel = hit.vel;
        removedDuplicates++;
        continue;
      }
      lastHitByLane.set(hit.laneId, hit);
      cleaned.push(hit);
    }

    // Hi-Hat choke hygiene: if Closed HH and Open HH land on the exact same tick, drop Open HH
    const hhcTicks = new Set(cleaned.filter((h) => h.laneId === 'hhc' || h.laneId === 'hhp').map((h) => Math.round(h.tick / 4)));
    drumHits = cleaned.filter((h) => {
      if (h.laneId === 'hho' && hhcTicks.has(Math.round(h.tick / 4))) {
        removedDuplicates++;
        return false;
      }
      return true;
    });
  }

  // Step 2.5: Auto Global Timing-Shift Alignment (fixes source MIDI files shifted consistently off-grid)
  if (quantizeMode !== 'off' && drumHits.length >= 12) {
    const grid16 = ppq / 4;
    const sampleCount = Math.min(drumHits.length, 240);
    const errors = [];
    for (let i = 0; i < sampleCount; i++) {
      const t = drumHits[i].tick;
      const err = t - Math.round(t / grid16) * grid16;
      errors.push(err);
    }
    errors.sort((a, b) => a - b);
    const medianErr = errors[Math.floor(errors.length / 2)];
    if (Math.abs(medianErr) >= 10 && Math.abs(medianErr) <= grid16 * 0.48) {
      timingShiftTicks = Math.round(medianErr);
      for (const hit of drumHits) {
        hit.tick = Math.max(0, hit.tick - timingShiftTicks);
      }
    }
  }

  // Step 3: Smart Groove Quantize
  if (quantizeMode !== 'off' && drumHits.length > 0) {
    const effectiveGrid = quantizeMode === 'auto' ? (song.detectedGridFeel || '16') : quantizeMode;
    let gridTicks = ppq / 4; // default 1/16
    if (effectiveGrid === '8') gridTicks = ppq / 2;
    else if (effectiveGrid === '12') gridTicks = ppq / 3; // 1/8 triplet / shuffle

    // Auto mode uses musical 65% groove pull (tightens timing while preserving human micro-feel & 32nd rolls)
    const strength = quantizeMode === 'auto' ? 0.65 : 1.0;
    const rollThresholdTicks = ppq / 7; // Preserve fast 32nd-note fills/flams in auto mode

    for (let i = 0; i < drumHits.length; i++) {
      const hit = drumHits[i];
      // In auto mode, detect fast intentional rolls/flams on snare/toms and don't collapse them onto one tick
      if (quantizeMode === 'auto' && (hit.laneId === 'snare' || hit.laneId.startsWith('tom'))) {
        const prev = drumHits[i - 1];
        if (prev && prev.laneId === hit.laneId && (hit.origTick - prev.origTick) < rollThresholdTicks) {
          continue;
        }
      }

      const nearest = Math.round(hit.tick / gridTicks) * gridTicks;
      const diff = nearest - hit.tick;
      if (Math.abs(diff) >= 1) {
        hit.tick = Math.max(0, Math.round(hit.tick + diff * strength));
        quantizedCount++;
      }
    }

    drumHits.sort((a, b) => a.tick - b.tick);

    // Post-quantize deduplication so two quantized hits don't stack on the exact same tick & lane
    if (autoClean) {
      const postClean = [];
      const seenKey = new Map();
      for (const hit of drumHits) {
        const key = `${hit.tick}_${hit.laneId}`;
        const existing = seenKey.get(key);
        if (existing) {
          if (hit.vel > existing.vel) existing.vel = hit.vel;
          removedDuplicates++;
        } else {
          seenKey.set(key, hit);
          postClean.push(hit);
        }
      }
      drumHits = postClean;
    }
  }

  // Step 3.5: Auto Empty Bar / Lead-in Silence Trim (cuts full silent lead-in bars only, keeping bar alignment intact)
  let leadInBars = 0;
  let trimOffsetTicks = 0;
  let trimOffsetSec = 0;
  if (autoTrimLeadIn && drumHits.length > 0) {
    const firstDrumTick = drumHits[0].tick;
    const candidateBars = Math.floor(firstDrumTick / ticksPerBar);
    if (candidateBars >= 1 && candidateBars < (song.totalBars || 1)) {
      leadInBars = candidateBars;
      trimOffsetTicks = leadInBars * ticksPerBar;
      trimOffsetSec = song.tickToSec ? song.tickToSec(trimOffsetTicks) : 0;
    }
  }

  // Detect downbeat phase offset (used by both Velocity Formula, Smart Velocity and Auto Hi-Hat Gap-Keeper)
  if (drumHits.length > 0) {
    phaseOffsetBeats = detectDownbeatPhaseOffset(drumHits, ppq, ticksPerBar, beatsPerBar);
  }

  // Stamp canonical grid position (gridStep, gridBeats) onto every drum hit for Fixed Velocity Formula lookup
  const gridBeats = (song.tsNum === 6 && song.tsDenom === 8) ? 6 : Math.max(1, Math.round(beatsPerBar));
  const stepsPerBarGrid = getStepsPerBar(gridBeats);
  const phaseStepOffset = gridBeats === 6 ? 0 : phaseOffsetBeats * 4;
  for (const hit of drumHits) {
    const tickInBar = (((hit.tick - trimOffsetTicks) % ticksPerBar) + ticksPerBar) % ticksPerBar;
    const rawStep = Math.round((tickInBar / ticksPerBar) * stepsPerBarGrid) % stepsPerBarGrid;
    hit.gridStep = ((rawStep - phaseStepOffset) % stepsPerBarGrid + stepsPerBarGrid) % stepsPerBarGrid;
    hit.gridBeats = gridBeats;
  }

  const hasFormulaPreset = Boolean(velocityPreset && velocityPreset.id && velocityPreset.id !== 'off');

  // Step 4: Fixed Velocity Formula Preset (strict override) OR Smart Velocity Sculpting
  if (hasFormulaPreset && drumHits.length > 0) {
    for (const hit of drumHits) {
      const fVel = resolvePresetVelocity(velocityPreset, hit.laneId, hit.gridStep, hit.gridBeats);
      if (fVel !== null) {
        if (fVel !== hit.vel) velocityAdjustedCount++;
        hit.vel = fVel;
      }
      hit.humanizeSec = 0;
    }
  } else if (smartVelocity && drumHits.length > 0) {
    const beatsInt = Math.max(1, Math.round(beatsPerBar));

    // 4b. Auto-Loudness Normalization (aligns quiet & hot songs to acoustic sweet-spot p90 = 100 so hits sit in warm 'med' layer)
    const coreVels = drumHits
      .filter((h) => h.laneId === 'kick' || h.laneId === 'snare')
      .map((h) => h.vel);
    const refVels = (coreVels.length >= 6 ? coreVels : drumHits.map((h) => h.vel)).sort((a, b) => a - b);
    const p90 = percentileSorted(refVels, 0.9);
    const gainScale = Math.max(0.68, Math.min(1.70, 100 / Math.max(30, p90)));
    normalizedGainPct = Math.round(gainScale * 100);

    if (Math.abs(gainScale - 1.0) >= 0.04) {
      for (const h of drumHits) {
        h.vel = Math.max(22, Math.min(116, Math.round(h.vel * gainScale)));
      }
    }

    // Measure velocity spread AFTER loudness normalization to detect flat/robotic MIDI files
    let sumVel = 0;
    for (const h of drumHits) sumVel += h.vel;
    const meanVel = sumVel / drumHits.length;
    let varSum = 0;
    for (const h of drumHits) varSum += Math.pow(h.vel - meanVel, 2);
    const stdDev = Math.sqrt(varSum / drumHits.length);
    const isFlatMidi = stdDev < 9.5; // Flat karaoke/sequencer MIDI needs stronger musical sculpting

    // Track alternating R/L drummer hand count per lane for organic velocity shading
    const handCountByLane = {};

    // 4c. Beat-Position Musical Velocity Sculpting + Live-Drummer Pocket Micro-Timing (phase-aligned)
    for (let i = 0; i < drumHits.length; i++) {
      const hit = drumHits[i];
      const tickInBar = hit.tick % ticksPerBar;
      const beatFloat = (tickInBar / ppq) % beatsPerBar; // e.g., 0.0 = Beat 1, 1.0 = Beat 2, 1.5 = 2&, 1.25 = 2e
      const step16 = Math.round(beatFloat * 4) % Math.max(4, Math.round(beatsPerBar * 4));
      const subPos = step16 % 4; // 0 = quarter downbeat, 1 = 'e', 2 = '&' upbeat, 3 = 'a'
      const rawBeatIndex = Math.floor(step16 / 4);
      const beatIndex = (rawBeatIndex + beatsInt - phaseOffsetBeats) % beatsInt;

      const lane = hit.laneId;
      const handIdx = handCountByLane[lane] || 0;
      handCountByLane[lane] = handIdx + 1;
      const isWeakHand = handIdx % 2 === 1;

      let targetVel = hit.vel;
      let pocketMs = 0;

      if (lane === 'kick') {
        if (beatIndex === 0 && subPos === 0) {
          targetVel = isFlatMidi ? 100 : Math.max(88, Math.min(108, hit.vel * 1.03));
        } else if (beatIndex === 2 && subPos === 0) {
          targetVel = isFlatMidi ? 93 : Math.max(82, Math.min(102, hit.vel * 0.97));
        } else if (subPos === 2) {
          // Upbeat (&) kick
          targetVel = isFlatMidi ? 82 : hit.vel * 0.87;
        } else {
          // 16th-note pickup / syncopation kick (soften for natural foot bounce)
          targetVel = isFlatMidi ? 70 : hit.vel * 0.76;
        }
        pocketMs = seededJitter(hit.tick, hit.note + 1) * 2.0; // Tight anchor ±2ms
      } else if (lane === 'snare') {
        const isBackbeat = (beatIndex === 1 || beatIndex === 3) && subPos === 0;
        if (isBackbeat) {
          // Warm fat 'med' layer (81-110); only genuinely accented source notes cross into 'hard'
          targetVel = isFlatMidi ? 101 : Math.max(88, Math.min(112, hit.vel * 1.02));
          pocketMs = 5.0 + seededJitter(hit.tick, hit.note + 2) * 2.0; // Laid-back live pocket (+3..+7ms)
        } else if (subPos === 1 || subPos === 3) {
          // 16th-note 'e' / 'a' snare -> authentic ghost note layer (1-45) unless strongly accented
          if (isFlatMidi || hit.origVel < 105) {
            targetVel = Math.min(44, Math.max(28, hit.vel * 0.44));
          } else {
            targetVel = hit.vel * 0.76;
          }
          pocketMs = 3.0 + seededJitter(hit.tick, hit.note + 2) * 2.5;
        } else if (subPos === 2) {
          targetVel = isFlatMidi ? 72 : hit.vel * 0.78;
          pocketMs = 2.0 + seededJitter(hit.tick, hit.note + 2) * 2.5;
        } else {
          targetVel = isFlatMidi ? 82 : hit.vel * 0.86;
          pocketMs = 2.5 + seededJitter(hit.tick, hit.note + 2) * 2.0;
        }
        if (isWeakHand && !isBackbeat) targetVel -= 5;
      } else if (lane === 'rim') {
        // Woody sidestick in 'rim_soft' sweet spot (1-80)
        const isBackbeat = (beatIndex === 1 || beatIndex === 3) && subPos === 0;
        targetVel = isBackbeat
          ? (isFlatMidi ? 74 : Math.min(79, hit.vel * 0.82))
          : (isFlatMidi ? 60 : Math.min(72, hit.vel * 0.70));
        pocketMs = 3.5 + seededJitter(hit.tick, hit.note + 3) * 2.0;
      } else if (lane === 'hhc' || lane === 'hhp') {
        // Silky right-hand hi-hat in 'hhc_soft'/'hhc_med' (34-80), avoiding harsh 'hhc_hard' (96+)
        if (subPos === 0) {
          targetVel = isFlatMidi ? (beatIndex === 0 ? 76 : 70) : Math.min(84, hit.vel * 0.78);
        } else if (subPos === 2) {
          targetVel = isFlatMidi ? 56 : Math.min(68, hit.vel * 0.62);
        } else {
          targetVel = isFlatMidi ? 42 : Math.min(54, hit.vel * 0.48);
        }
        if (isWeakHand) targetVel -= 7;
        pocketMs = -2.0 + seededJitter(hit.tick, hit.note + 4) * 2.5; // Slight forward push separates transient from kick/snare
      } else if (lane === 'hho') {
        // Controlled airy open hat in 'hho_soft'/'hho_med' (55-82), never harsh 'hho_hard' (101+)
        targetVel = subPos === 0
          ? (isFlatMidi ? 74 : Math.min(84, hit.vel * 0.78))
          : (isFlatMidi ? 66 : Math.min(78, hit.vel * 0.70));
        pocketMs = -1.5 + seededJitter(hit.tick, hit.note + 5) * 2.5;
      } else if (lane === 'ride') {
        // Musical ride phrasing in 'ride_soft'/'ride_med' (40-82)
        if (subPos === 0) {
          targetVel = isFlatMidi ? (beatIndex === 0 ? 78 : 72) : Math.min(84, hit.vel * 0.78);
        } else if (subPos === 2) {
          targetVel = isFlatMidi ? 58 : Math.min(70, hit.vel * 0.64);
        } else {
          targetVel = isFlatMidi ? 44 : Math.min(56, hit.vel * 0.50);
        }
        if (isWeakHand) targetVel -= 6;
        pocketMs = -1.5 + seededJitter(hit.tick, hit.note + 6) * 2.5;
      } else if (lane === 'tom1' || lane === 'tom2' || lane === 'tom3') {
        // Warm resonant tom fills in 'tom_med' (61-100) with R/L stick shading
        if (subPos === 0) {
          targetVel = isFlatMidi ? 88 : Math.min(98, hit.vel * 0.90);
        } else if (subPos === 2) {
          targetVel = isFlatMidi ? 76 : Math.min(88, hit.vel * 0.80);
        } else {
          targetVel = isFlatMidi ? 64 : Math.min(78, hit.vel * 0.70);
        }
        if (isWeakHand) targetVel -= 6;
        pocketMs = seededJitter(hit.tick, hit.note + 7) * 3.5;
      } else if (lane === 'crash' || lane === 'crash1' || lane === 'crash2') {
        // Warm crash bloom (mostly 'crash1_med' 1-85, only strong downbeat accents touch 'hard')
        targetVel = (beatIndex === 0 && subPos === 0)
          ? (isFlatMidi ? 83 : Math.max(74, Math.min(92, hit.vel * 0.84)))
          : (isFlatMidi ? 74 : Math.min(84, hit.vel * 0.76));
        pocketMs = 2.0 + seededJitter(hit.tick, hit.note + 8) * 1.5; // Slight +2ms bloom so kick transient hits cleanly first
      } else {
        // Percussion (cowbell, tambourine, congas) in 'perc_soft' (1-80) so it never pokes out harshly
        targetVel = subPos === 0
          ? (isFlatMidi ? 66 : Math.min(76, hit.vel * 0.72))
          : (isFlatMidi ? 50 : Math.min(64, hit.vel * 0.58));
        if (isWeakHand) targetVel -= 5;
        pocketMs = seededJitter(hit.tick, hit.note + 9) * 3.0;
      }

      // Add subtle organic ±4 velocity drift so consecutive hits never sound like machine-gun clones
      const organicDrift = seededJitter(hit.tick, hit.note) * 4.0;
      const finalVel = Math.max(20, Math.min(116, Math.round(targetVel + organicDrift)));

      if (finalVel !== hit.vel) {
        hit.vel = finalVel;
        velocityAdjustedCount++;
      }
      hit.humanizeSec = pocketMs / 1000;
    }

    // 4d. Studio Per-Lane Acoustic Balance (keeps Kick/Snare anchored and Hats, Ride, Crash, Toms & Perc balanced around them)
    const kickHits = drumHits.filter((h) => h.laneId === 'kick');
    const snareMainHits = drumHits.filter((h) => h.laneId === 'snare' && h.vel >= 55);
    if (kickHits.length >= 4 && snareMainHits.length >= 4) {
      const kAvg = kickHits.reduce((a, h) => a + h.vel, 0) / kickHits.length;
      const sAvg = snareMainHits.reduce((a, h) => a + h.vel, 0) / snareMainHits.length;
      if (kAvg < sAvg * 0.92 && kAvg > 0) {
        const kBoost = Math.min(1.32, (sAvg * 0.96) / kAvg);
        balancedLanesCount++;
        for (const h of kickHits) h.vel = Math.max(20, Math.min(112, Math.round(h.vel * kBoost)));
      } else if (sAvg < kAvg * 0.88 && sAvg > 0) {
        const sBoost = Math.min(1.32, (kAvg * 0.95) / sAvg);
        balancedLanesCount++;
        for (const h of snareMainHits) h.vel = Math.max(20, Math.min(114, Math.round(h.vel * sBoost)));
      }
    }

    const anchorHits = drumHits.filter((h) => h.laneId === 'kick' || (h.laneId === 'snare' && h.vel >= 55));
    if (anchorHits.length >= 4) {
      const anchorAvg = anchorHits.reduce((acc, h) => acc + h.vel, 0) / anchorHits.length;
      const balanceGroup = (predicate, maxRatio, minRatio = 0) => {
        const group = drumHits.filter(predicate);
        if (group.length < 2) return;
        const avg = group.reduce((acc, h) => acc + h.vel, 0) / group.length;
        const maxAllowed = anchorAvg * maxRatio;
        const minAllowed = minRatio > 0 ? anchorAvg * minRatio : 0;
        let ratio = 1.0;
        if (avg > maxAllowed && avg > 0) ratio = maxAllowed / avg;
        else if (minAllowed > 0 && avg < minAllowed && avg > 0) ratio = minAllowed / avg;
        if (Math.abs(ratio - 1.0) >= 0.04) {
          balancedLanesCount++;
          for (const h of group) {
            h.vel = Math.max(20, Math.min(116, Math.round(h.vel * ratio)));
          }
        }
      };

      balanceGroup((h) => h.laneId === 'hhc' || h.laneId === 'hhp', 0.68);
      balanceGroup((h) => h.laneId === 'hho', 0.74);
      balanceGroup((h) => h.laneId === 'ride', 0.72);
      balanceGroup((h) => h.laneId === 'rim', 0.78);
      balanceGroup((h) => h.laneId === 'cowbell' || h.laneId === 'tambourine' || h.laneId === 'congas' || h.laneId === 'bongos' || h.laneId === 'shaker', 0.64);
      balanceGroup((h) => h.laneId === 'tom1' || h.laneId === 'tom2' || h.laneId === 'tom3', 0.88);
      balanceGroup((h) => h.laneId === 'crash' || h.laneId === 'crash1' || h.laneId === 'crash2', 0.86, 0.72);
    }
  }

  // Step 5: Auto Hi-Hat Gap-Keeper (wherever drums stop for >= 2 consecutive beats, count with Hi-Hat emphasizing Beats 3 & 4)
  if (autoGapHiHat && drumHits.length > 0) {
    const beatsInt = Math.max(2, Math.round(beatsPerBar));
    const beatTicks = ticksPerBar / beatsInt;
    const lastDrumTick = drumHits[drumHits.length - 1].tick;
    const totalBeats = Math.max(1, Math.ceil((lastDrumTick - trimOffsetTicks) / beatTicks));
    const occupiedBeats = new Uint8Array(totalBeats);

    for (const h of drumHits) {
      if (h.tick < trimOffsetTicks) continue;
      const bIdx = Math.floor((h.tick - trimOffsetTicks + beatTicks * 0.15) / beatTicks);
      if (bIdx >= 0 && bIdx < totalBeats) {
        occupiedBeats[bIdx] = 1;
      }
    }

    const gapHits = [];
    let runStart = -1;
    for (let b = 0; b <= totalBeats; b++) {
      const isSilent = b < totalBeats && occupiedBeats[b] === 0;
      if (isSilent && runStart < 0) {
        runStart = b;
      } else if (!isSilent && runStart >= 0) {
        const runLen = b - runStart;
        if (runLen >= 2) {
          for (let g = runStart; g < b; g++) {
            const tick = Math.round(trimOffsetTicks + g * beatTicks);
            const rawBeatInBar = Math.floor(((tick % ticksPerBar) / beatTicks) + 0.01) % beatsInt;
            const beatInBar = (rawBeatInBar + beatsInt - phaseOffsetBeats) % beatsInt;
            // Emphasize Beats 3 & 4 in warm AD2 hhc_soft / hhc_med layers (never harsh hhc_hard 96+)
            let vel = 42;
            if (beatsInt === 4) {
              if (beatInBar === 2) vel = 72;       // Beat 3 accent (warm hhc_med)
              else if (beatInBar === 3) vel = 84;  // Beat 4 accent (clear hhc_med)
            } else if (beatInBar === beatsInt - 2) {
              vel = 72;
            } else if (beatInBar === beatsInt - 1) {
              vel = 84;
            }
            const gapGridStep = (beatInBar * 4) % stepsPerBarGrid;
            const gapFormulaVel = hasFormulaPreset
              ? resolvePresetVelocity(velocityPreset, 'hhc', gapGridStep, gridBeats)
              : null;
            const finalGapVel = gapFormulaVel !== null ? gapFormulaVel : vel;
            gapHits.push({
              tick,
              origTick: tick,
              type: 'noteOn',
              ch: drumChannel,
              note: 42,
              vel: finalGapVel,
              origVel: vel,
              laneId: 'hhc',
              gridStep: gapGridStep,
              gridBeats,
              isGapKeeper: true
            });
            gapHiHatCount++;
          }
        }
        runStart = -1;
      }
    }

    if (gapHits.length > 0) {
      drumHits = drumHits.concat(gapHits).sort((a, b) => a.tick - b.tick);
    }
  }

  // Recompute exact timestamps from song's original tempoMap (offset by trimmed lead-in bars + pocket humanize)
  const processedEvents = drumHits
    .map((h) => ({
      ...h,
      timeSec: Math.max(0, song.tickToSec(h.tick) - trimOffsetSec + (h.humanizeSec || 0))
    }))
    .sort((a, b) => a.timeSec - b.timeSec);
  const effectiveDurationSec = Math.max(0.5, (song.durationSec || 0.5) - trimOffsetSec);
  const effectiveTotalBars = Math.max(1, (song.totalBars || 1) - leadInBars);

  // Detect whether Bar 1 (after lead-in trim) is already a baked-in MIDI count-in
  // (e.g. 2–8 hits of Hi-Hat / Rim / Stick / Cowbell / Perc with NO Kick/Snare/Crash/Toms,
  // followed by real Kick/Snare groove in Bar 2–4).
  const CORE_GROOVE_LANES = new Set(['kick', 'snare', 'crash', 'tom1', 'tom2', 'tom3']);
  const bar1Hits = processedEvents.filter((e) => e.type === 'noteOn' && (e.tick - trimOffsetTicks) >= 0 && (e.tick - trimOffsetTicks) < ticksPerBar);
  const bar2to4Hits = processedEvents.filter((e) => e.type === 'noteOn' && (e.tick - trimOffsetTicks) >= ticksPerBar && (e.tick - trimOffsetTicks) < ticksPerBar * 4);
  const bar1HasCore = bar1Hits.some((e) => CORE_GROOVE_LANES.has(e.laneId));
  const laterHasCore = bar2to4Hits.some((e) => e.laneId === 'kick' || e.laneId === 'snare');
  const hasBakedCountInBar = bar1Hits.length >= 2 && bar1Hits.length <= 8 && !bar1HasCore && laterHasCore;

  // Detect Double-Time-written MIDI songs (e.g., 60 BPM feel written at 120 BPM):
  // In 4/4 at >= 110 BPM, if Snare/Rim backbeats land overwhelmingly on Beat 3 (gridStep 8)
  // rather than Beats 2 & 4 (gridStep 4 & 12), the musical feel is Half-Time (½x).
  let snareOnBeat3 = 0;
  let snareOn2and4 = 0;
  if (gridBeats === 4 && (song.initialBpm || 120) >= 110) {
    for (const e of processedEvents) {
      if (e.type !== 'noteOn' || (e.laneId !== 'snare' && e.laneId !== 'rim')) continue;
      if ((e.vel || 0) < 48) continue;
      if (e.gridStep === 8) snareOnBeat3++;
      else if (e.gridStep === 4 || e.gridStep === 12) snareOn2and4++;
    }
  }
  const detectedHalfTime = snareOnBeat3 >= 4 && snareOnBeat3 >= snareOn2and4 * 2.2;

  return {
    events: processedEvents,
    trimOffsetSec,
    trimOffsetTicks,
    leadInBars,
    hasBakedCountInBar,
    detectedHalfTime,
    effectiveDurationSec,
    effectiveTotalBars,
    report: {
      removedDuplicates,
      quantizedCount,
      velocityAdjustedCount,
      strippedJunkCount: song.cleanStats?.strippedJunkCount || 0,
      strippedLowVelCount: song.cleanStats?.strippedLowVelCount || 0,
      strippedUnmappedDrumCount: song.cleanStats?.strippedUnmappedDrumCount || 0,
      effectiveGrid: quantizeMode === 'auto' ? (song.detectedGridFeel || '16') : quantizeMode,
      leadInBarsTrimmed: leadInBars,
      hasBakedCountInBar,
      detectedHalfTime,
      phaseOffsetBeats,
      normalizedGainPct,
      balancedLanesCount,
      timingShiftTicks,
      gapHiHatCount,
      drumMapProfile: song.drumMapProfile || 'gm',
      drumChannelAutoFallback: Boolean(song.drumChannelAutoFallback),
      activeDrumChannel: drumChannel
    }
  };
}

/**
 * Modular MIDI Sequencer Player.
 * - Plays MIDI Channel 10 (Drums) strictly, with Auto-Clean, Smart Groove Quantize,
 *   Intelligent Beat-Position Velocity Humanizer, and Original/Live BPM Tempo Control.
 * - Extensible for future instruments via `registerChannelHandler(channelIndex, handlerFn)`.
 */
export class FullMidiPlayer {
  constructor(audioEngine) {
    this.audioEngine = audioEngine;
    this.song = null;
    this.playbackEvents = [];
    this.processReport = null;

    this.isPlaying = false;
    this.loop = false;
    this.tempoRatio = 1.0;

    // Channel 10 Drum-only mode & Smart Processing flags
    this.drumOnlyMode = true;
    this.muteDrums = false;
    this.autoClean = true;
    this.quantizeMode = 'auto'; // 'auto' | '16' | '8' | '12' | 'off'
    this.smartVelocity = true;
    this.autoTrimLeadIn = true;
    this.countInMode = 'auto'; // 'auto' | 'force' | 'off'
    this.autoCountIn = true;
    this.hasBakedCountInBar = false;
    this.detectedHalfTime = false;
    this.clickMultiplier = 1.0; // 0.5 (Half-Time) | 1.0 (Normal) | 2.0 (Double-Time)
    this.autoGapHiHat = true;
    this.velocityPreset = null;

    this.trimOffsetSec = 0;
    this.leadInBars = 0;
    this.effectiveDurationSec = 0;
    this.effectiveTotalBars = 1;

    this.countInEvents = [];
    this.countInCursor = 0;
    this.countInClickEvents = [];
    this.countInClickCursor = 0;
    this.countInDurationSec = 0;
    this.countInBeats = 4;
    this.clickEvents = [];
    this.clickCursor = 0;
    this.lastBeatKey = '';

    this.songPosSec = 0;
    this.lastWallTime = 0;
    this.eventCursor = 0;
    this.timerID = null;

    this.channelPrograms = new Array(16).fill(0);
    this.channelVolumes = new Array(16).fill(1.0);
    this.lastScheduledSongSec = -Infinity;

    // Extensible per-channel routing table (0-indexed MIDI channels 0..15)
    this.channelHandlers = new Map();
    this.registerChannelHandler(MIDI_DRUM_CHANNEL, (ev, playTime) => this.handleDrumChannelEvent(ev, playTime));

    this.onProgressCallback = null;
    this.onStateChangeCallback = null;
    this.onDrumHitCallback = null;
    this.onBeatCallback = null;
  }

  registerChannelHandler(channelIndex, handlerFn) {
    if (channelIndex >= 0 && channelIndex < 16 && typeof handlerFn === 'function') {
      this.channelHandlers.set(channelIndex, handlerFn);
    }
  }

  unregisterChannelHandler(channelIndex) {
    this.channelHandlers.delete(channelIndex);
  }

  setMuteDrums(muted) {
    this.muteDrums = Boolean(muted);
  }

  setVelocityPreset(preset) {
    this.velocityPreset = preset || null;
    if (!this.song) return;
    if (this.isPlaying) {
      // Live mid-song switch: update velocities in-place with zero cursor jump / zero dropped hits
      const hasFormula = Boolean(this.velocityPreset && this.velocityPreset.id && this.velocityPreset.id !== 'off');
      for (const ev of this.playbackEvents) {
        if (ev.type !== 'noteOn' || ev.isCountIn) continue;
        if (hasFormula) {
          const fVel = resolvePresetVelocity(this.velocityPreset, ev.laneId, ev.gridStep ?? 0, ev.gridBeats ?? 4);
          if (fVel !== null) ev.vel = fVel;
        } else if (Number.isFinite(ev.origVel)) {
          ev.vel = ev.origVel;
        }
      }
      return;
    }
    this.rebuildPlaybackEvents();
    if (this.onProgressCallback) this.emitProgress();
  }

  setProcessingOptions({ autoClean, quantizeMode, smartVelocity, autoTrimLeadIn, autoCountIn, autoGapHiHat } = {}) {
    if (typeof autoClean === 'boolean') this.autoClean = autoClean;
    if (typeof quantizeMode === 'string') this.quantizeMode = quantizeMode;
    if (typeof smartVelocity === 'boolean') this.smartVelocity = smartVelocity;
    if (typeof autoTrimLeadIn === 'boolean') this.autoTrimLeadIn = autoTrimLeadIn;
    if (typeof autoCountIn === 'boolean') this.autoCountIn = autoCountIn;
    if (typeof autoGapHiHat === 'boolean') this.autoGapHiHat = autoGapHiHat;
    this.rebuildPlaybackEvents();
    if (this.onProgressCallback) this.emitProgress();
  }

  rebuildPlaybackEvents() {
    if (!this.song) {
      this.playbackEvents = [];
      this.processReport = null;
      this.trimOffsetSec = 0;
      this.leadInBars = 0;
      this.effectiveDurationSec = 0;
      this.effectiveTotalBars = 1;
      return null;
    }
    const result = buildProcessedDrumEvents(this.song, {
      autoClean: this.autoClean,
      quantizeMode: this.quantizeMode,
      smartVelocity: this.smartVelocity,
      autoTrimLeadIn: this.autoTrimLeadIn,
      autoGapHiHat: this.autoGapHiHat,
      velocityPreset: this.velocityPreset
    });
    this.playbackEvents = result.events;
    this.processReport = result.report;
    this.trimOffsetSec = result.trimOffsetSec || 0;
    this.trimOffsetTicks = result.trimOffsetTicks || 0;
    this.leadInBars = result.leadInBars || 0;
    this.hasBakedCountInBar = Boolean(result.hasBakedCountInBar);
    this.detectedHalfTime = Boolean(result.detectedHalfTime);
    this.effectiveDurationSec = result.effectiveDurationSec || this.song.durationSec || 0.5;
    this.effectiveTotalBars = result.effectiveTotalBars || this.song.totalBars || 1;
    if (this.songPosSec >= 0) {
      this.songPosSec = Math.max(0, Math.min(this.effectiveDurationSec, this.songPosSec));
    }

    // Re-align eventCursor to current songPosSec (or last scheduled lookahead horizon when playing)
    // so live option/preset changes never double-trigger events already queued in Web Audio.
    const alignPos = this.isPlaying && Number.isFinite(this.lastScheduledSongSec)
      ? Math.max(0, this.songPosSec, this.lastScheduledSongSec)
      : Math.max(0, this.songPosSec);
    let idx = 0;
    while (
      idx < this.playbackEvents.length &&
      (this.isPlaying ? this.playbackEvents[idx].timeSec <= alignPos : this.playbackEvents[idx].timeSec < alignPos)
    ) {
      idx++;
    }
    this.eventCursor = idx;
    this.buildClickEvents(alignPos);
    return this.processReport;
  }

  buildClickEvents(alignPos = 0) {
    this.clickEvents = [];
    this.clickCursor = 0;
    if (!this.song || !this.song.tickToSec || !this.song.ticksPerBar) return;

    const beatsPerBar = Math.max(2, Math.round((this.song.tsNum || 4) * (4 / (this.song.tsDenom || 4))));
    const beatTicks = this.song.ticksPerBar / beatsPerBar;
    const mult = this.clickMultiplier || 1.0;
    const clickStepTicks = beatTicks / mult;
    if (!Number.isFinite(clickStepTicks) || clickStepTicks <= 0) return;

    const startTick = this.song.secToTick ? this.song.secToTick(this.trimOffsetSec) : 0;
    const firstClickIdx = Math.max(0, Math.ceil((startTick - 1e-3) / clickStepTicks));
    const endSec = this.effectiveDurationSec || this.song.durationSec || 0;

    const overlayVoiceOnBar1 = this.countInMode === 'auto' && this.hasBakedCountInBar;
    for (let b = firstClickIdx; b < firstClickIdx + 24000; b++) {
      const absSec = this.song.tickToSec(b * clickStepTicks);
      const relSec = absSec - this.trimOffsetSec;
      if (relSec > endSec - 0.02) break;
      if (relSec < -0.001) continue;
      const beatInBar = (b - firstClickIdx) % beatsPerBar;
      const isBar1Voice = overlayVoiceOnBar1 && (b - firstClickIdx) < beatsPerBar && beatInBar < 4;
      this.clickEvents.push({
        timeSec: Math.max(0, relSec),
        isDownbeat: beatInBar === 0,
        isSecondaryAccent: beatsPerBar === 6 && beatInBar === 3,
        voiceCountIdx: isBar1Voice ? beatInBar : -1
      });
    }

    let cIdx = 0;
    while (cIdx < this.clickEvents.length && this.clickEvents[cIdx].timeSec < alignPos) {
      cIdx++;
    }
    this.clickCursor = cIdx;
  }

  setClickMultiplier(mult) {
    const num = Number(mult);
    this.clickMultiplier = (num === 0.5 || num === 2) ? num : 1.0;
    if (this.song) {
      const alignPos = this.isPlaying && Number.isFinite(this.lastScheduledSongSec)
        ? Math.max(0, this.songPosSec, this.lastScheduledSongSec)
        : Math.max(0, this.songPosSec);
      this.buildClickEvents(alignPos);
    }
  }

  setCountInMode(mode) {
    const valid = new Set(['auto', 'force', 'off']);
    this.countInMode = valid.has(mode) ? mode : 'auto';
    this.autoCountIn = this.countInMode !== 'off';
    if (this.song) {
      const alignPos = this.isPlaying && Number.isFinite(this.lastScheduledSongSec)
        ? Math.max(0, this.songPosSec, this.lastScheduledSongSec)
        : Math.max(0, this.songPosSec);
      this.buildClickEvents(alignPos);
    }
  }

  extractGrooveFingerprint() {
    if (!this.song || !this.playbackEvents.length) return null;
    const is68 = (this.song.tsNum === 6 && this.song.tsDenom === 8) || (this.song.tsNum === 12 && this.song.tsDenom === 8);
    const beats = is68 ? 6 : Math.max(2, Math.min(5, Math.round((this.song.tsNum || 4) * (4 / (this.song.tsDenom || 4)))));
    const stepCount = beats === 6 ? 12 : beats * 4;
    const ticksPerBar = this.song.ticksPerBar || (this.song.ppq || 480) * 4;
    const skipBars = this.hasBakedCountInBar ? 1 : 0;
    const trimTicks = this.trimOffsetTicks || 0;

    const buckets = {
      kick: new Float32Array(stepCount),
      snare: new Float32Array(stepCount),
      hat: new Float32Array(stepCount),
      perc: new Float32Array(stepCount),
      tom: new Float32Array(stepCount)
    };
    const laneToGroup = (lane) => {
      if (lane === 'kick') return 'kick';
      if (lane === 'snare' || lane === 'rim') return 'snare';
      if (lane === 'hhc' || lane === 'hho' || lane === 'hhp' || lane === 'ride' || lane === 'crash') return 'hat';
      if (lane === 'tom1' || lane === 'tom2' || lane === 'tom3') return 'tom';
      return 'perc';
    };

    const barSet = new Set();
    for (const ev of this.playbackEvents) {
      if (ev.type !== 'noteOn' || ev.isAutoGap) continue;
      const relTick = (ev.tick || 0) - trimTicks;
      if (relTick < skipBars * ticksPerBar) continue;
      const barIdx = Math.floor(relTick / ticksPerBar);
      if (barIdx >= skipBars + 16) break; // sample up to 16 main groove bars
      barSet.add(barIdx);
      const frac = ((relTick % ticksPerBar) + ticksPerBar) % ticksPerBar / ticksPerBar;
      const step = Math.min(stepCount - 1, Math.floor(frac * stepCount + 0.5) % stepCount);
      const grp = laneToGroup(ev.laneId);
      buckets[grp][step] += (ev.vel || 90) / 127;
    }

    const barCount = Math.max(1, barSet.size);
    Object.values(buckets).forEach((arr) => {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.min(1, arr[i] / barCount);
    });
    return {
      beats,
      stepCount,
      bpm: Math.max(40, Math.min(240, Math.round(this.getCurrentBaseBpm() * this.tempoRatio * (this.clickMultiplier || 1.0)))),
      buckets
    };
  }

  prepareCountIn() {
    if (!this.song) return;
    const beatsPerBar = Math.max(2, Math.round((this.song.tsNum || 4) * (4 / (this.song.tsDenom || 4))));
    const baseBpm = this.getCurrentBaseBpm();
    const mult = this.clickMultiplier || 1.0;
    const secPerBeat = (60 / Math.max(30, baseBpm)) / mult;
    const totalSec = beatsPerBar * secPerBeat;
    const activeDrumCh = this.song.activeDrumChannel ?? MIDI_DRUM_CHANNEL;

    this.countInBeats = beatsPerBar;
    this.countInDurationSec = totalSec;
    this.countInEvents = [];
    this.countInClickEvents = [];
    for (let b = 0; b < beatsPerBar; b++) {
      // Accent beats 3 & 4 in warm AD2 hhc_soft / hhc_med layers (clear & musical, never harsh)
      let vel = 46;
      if (b === beatsPerBar - 2) vel = 76;
      else if (b === beatsPerBar - 1) vel = 88;
      const tSec = -totalSec + b * secPerBeat;
      this.countInEvents.push({
        timeSec: tSec,
        type: 'noteOn',
        ch: activeDrumCh,
        note: 42,
        vel,
        laneId: 'hhc',
        isCountIn: true,
        beatIndex: b
      });
      this.countInClickEvents.push({
        timeSec: tSec,
        beatIndex: b,
        isDownbeat: b === 0,
        isSecondaryAccent: beatsPerBar === 6 && b === 3
      });
    }
    this.countInCursor = 0;
    this.countInClickCursor = 0;
    this.clickCursor = 0;
    this.songPosSec = -totalSec;
    this.eventCursor = 0;
    this.lastBeatKey = '';
  }

  getEffectiveDurationSec() {
    if (!this.song) return 0;
    return this.effectiveDurationSec > 0 ? this.effectiveDurationSec : (this.song.durationSec || 0);
  }

  setTempoRatio(ratio) {
    this.tempoRatio = Math.max(0.4, Math.min(2.0, ratio));
    if (this.onProgressCallback) this.emitProgress();
  }

  getCurrentBaseBpm() {
    if (!this.song) return 120;
    const map = this.song.tempoMap;
    if (!map || !map.length) return Math.max(30, this.song.initialBpm || 120);
    const absPosSec = this.songPosSec + this.trimOffsetSec;
    let seg = map[0];
    for (let i = 1; i < map.length; i++) {
      if (map[i].sec <= absPosSec) seg = map[i];
      else break;
    }
    return Math.max(30, 60_000_000 / seg.usPerBeat);
  }

  setLiveBpm(targetBpm) {
    if (!this.song) return;
    const baseBpm = this.getCurrentBaseBpm();
    const clampedBpm = Math.max(40, Math.min(240, Math.round(targetBpm)));
    this.setTempoRatio(clampedBpm / baseBpm);
  }

  resetToOriginalTempo() {
    this.setTempoRatio(1.0);
  }

  loadSong(arrayBuffer, fileName) {
    this.stop();
    this.song = parseFullMidiFile(arrayBuffer, fileName);
    this.tempoRatio = 1.0; // Always preserve original song tempo on load
    this.songPosSec = 0;
    this.channelPrograms.fill(0);
    this.channelVolumes.fill(1.0);
    this.rebuildPlaybackEvents();
    if (this.onProgressCallback) this.emitProgress();
    return this.song;
  }

  play() {
    if (!this.song) return false;
    this.audioEngine.initAudio();
    const ctx = this.audioEngine.ctx;
    if (ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
      ctx.resume().catch(() => {});
    }

    if (this.isPlaying) return true;
    const dur = this.getEffectiveDurationSec();
    if (this.songPosSec >= dur - 0.05) {
      this.seek(0);
    }

    // Smart Count-In:
    // - 'force': always prepend 1-bar Hi-Hat + 1-2-3-4 count-in
    // - 'auto': prepend ONLY if Bar 1 doesn't already have a baked-in MIDI count-in
    //           (if Bar 1 already has count-in hits, 1-2-3-4 overlays Bar 1 directly via clickEvents!)
    const shouldPrependCountIn =
      this.countInMode === 'force' ||
      (this.countInMode === 'auto' && !this.hasBakedCountInBar);
    if (shouldPrependCountIn && this.songPosSec <= 0.02 && this.songPosSec >= 0) {
      this.prepareCountIn();
    }

    this.isPlaying = true;
    this.lastWallTime = ctx.currentTime;
    this.timerID = setInterval(() => this.tick(), 25);
    this.tick();
    if (this.onStateChangeCallback) this.onStateChangeCallback(true);
    return true;
  }

  pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    clearInterval(this.timerID);
    this.timerID = null;
    this.lastScheduledSongSec = -Infinity;
    if (this.songPosSec < 0) {
      // If paused mid-count-in, reset cleanly back to start
      this.songPosSec = 0;
      this.countInCursor = this.countInEvents.length;
      this.countInClickCursor = this.countInClickEvents.length;
    }
    if (this.onStateChangeCallback) this.onStateChangeCallback(false);
  }

  stop() {
    this.isPlaying = false;
    clearInterval(this.timerID);
    this.timerID = null;
    this.songPosSec = 0;
    this.eventCursor = 0;
    this.clickCursor = 0;
    this.lastScheduledSongSec = -Infinity;
    this.countInEvents = [];
    this.countInCursor = 0;
    this.countInClickEvents = [];
    this.countInClickCursor = 0;
    this.countInDurationSec = 0;
    this.lastBeatKey = '';
    this.channelPrograms.fill(0);
    this.channelVolumes.fill(1.0);
    if (this.onProgressCallback) this.emitProgress();
    if (this.onStateChangeCallback) this.onStateChangeCallback(false);
  }

  unloadSong() {
    this.stop();
    this.song = null;
    this.playbackEvents = [];
    this.clickEvents = [];
    this.clickCursor = 0;
    this.processReport = null;
    this.trimOffsetSec = 0;
    this.leadInBars = 0;
    this.effectiveDurationSec = 0;
    this.effectiveTotalBars = 1;
    this.tempoRatio = 1.0;
    this.songPosSec = 0;
    this.eventCursor = 0;
    this.lastScheduledSongSec = -Infinity;
  }

  seek(targetSec) {
    if (!this.song) return;
    const dur = this.getEffectiveDurationSec();
    const clamped = Math.max(0, Math.min(dur, targetSec));
    this.songPosSec = clamped;
    this.lastScheduledSongSec = -Infinity;
    this.countInCursor = this.countInEvents.length;
    this.countInClickCursor = this.countInClickEvents.length;
    this.lastBeatKey = '';

    const evs = this.playbackEvents;
    let idx = 0;
    while (idx < evs.length && evs[idx].timeSec < clamped) {
      idx++;
    }
    this.eventCursor = idx;
    let cIdx = 0;
    while (cIdx < this.clickEvents.length && this.clickEvents[cIdx].timeSec < clamped) {
      cIdx++;
    }
    this.clickCursor = cIdx;
    if (this.audioEngine.ctx) {
      this.lastWallTime = this.audioEngine.ctx.currentTime;
    }
    if (this.onProgressCallback) this.emitProgress();
  }

  tick() {
    if (!this.isPlaying || !this.song) return;
    const ctx = this.audioEngine.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // Clamp elapsed wall time so backgrounded/throttled tabs never fire a burst of stale drum hits
    const elapsedWall = Math.max(0, Math.min(0.1, now - this.lastWallTime));
    this.lastWallTime = now;

    this.songPosSec += elapsedWall * this.tempoRatio;
    const lookaheadSongSec = 0.12 * this.tempoRatio;
    const windowEndSec = this.songPosSec + lookaheadSongSec;

    // 1. Dispatch Auto Hi-Hat Count-In events & Count-In Metronome Clicks (when songPosSec < 0)
    while (this.countInCursor < this.countInEvents.length && this.countInEvents[this.countInCursor].timeSec <= windowEndSec) {
      const ev = this.countInEvents[this.countInCursor++];
      const deltaSong = Math.max(0, ev.timeSec - this.songPosSec);
      const playTime = now + deltaSong / this.tempoRatio;
      this.handleDrumChannelEvent(ev, playTime);
    }
    while (this.countInClickCursor < this.countInClickEvents.length && this.countInClickEvents[this.countInClickCursor].timeSec <= windowEndSec) {
      const cev = this.countInClickEvents[this.countInClickCursor++];
      const deltaSong = Math.max(0, cev.timeSec - this.songPosSec);
      const playTime = now + deltaSong / this.tempoRatio;
      if (typeof this.audioEngine.triggerVoiceCount === 'function' && cev.beatIndex < 4) {
        this.audioEngine.triggerVoiceCount(cev.beatIndex, playTime);
      } else {
        this.audioEngine.triggerClick(playTime, cev.isDownbeat, cev.isSecondaryAccent);
      }
    }

    // 2. Dispatch Song Metronome Clicks (with overlaid 1-2-3-4 voice count on Bar 1 when baked count-in detected)
    while (this.clickCursor < this.clickEvents.length && this.clickEvents[this.clickCursor].timeSec <= windowEndSec) {
      const cev = this.clickEvents[this.clickCursor++];
      const deltaSong = Math.max(0, cev.timeSec - this.songPosSec);
      const playTime = now + deltaSong / this.tempoRatio;
      if (cev.voiceCountIdx >= 0 && typeof this.audioEngine.triggerVoiceCount === 'function') {
        this.audioEngine.triggerVoiceCount(cev.voiceCountIdx, playTime, null, true);
      } else {
        this.audioEngine.triggerClick(playTime, cev.isDownbeat, cev.isSecondaryAccent);
      }
    }

    // 3. Dispatch Song Drum events (including Auto Gap-Keeper Hi-Hat hits)
    const evs = this.playbackEvents;
    while (this.eventCursor < evs.length && evs[this.eventCursor].timeSec <= windowEndSec) {
      const ev = evs[this.eventCursor++];
      const deltaSong = Math.max(0, ev.timeSec - this.songPosSec);
      const playTime = now + deltaSong / this.tempoRatio;
      this.dispatchEvent(ev, playTime);
    }
    this.lastScheduledSongSec = windowEndSec;

    if (this.onProgressCallback || this.onBeatCallback) this.emitProgress();

    if (this.songPosSec >= this.getEffectiveDurationSec()) {
      if (this.loop) {
        this.seek(0);
      } else {
        this.stop();
      }
    }
  }

  dispatchEvent(ev, playTime) {
    if (ev.type === 'program') {
      this.channelPrograms[ev.ch] = ev.program;
      return;
    }
    if (ev.type === 'vol') {
      this.channelVolumes[ev.ch] = ev.val / 127;
      return;
    }

    const activeDrumCh = this.song?.activeDrumChannel ?? MIDI_DRUM_CHANNEL;

    // In Drum-Only mode, play the song's detected drum channel (Ch.10 by default, or auto-fallback Ch.1..16)
    if (this.drumOnlyMode) {
      if (ev.ch !== activeDrumCh) return;
      this.handleDrumChannelEvent(ev, playTime);
      return;
    }

    const handler = this.channelHandlers.get(ev.ch);
    if (handler) {
      handler(ev, playTime);
    }
  }

  handleDrumChannelEvent(ev, playTime) {
    if (ev.type !== 'noteOn' || this.muteDrums) return;
    const laneId = ev.laneId || GM_NOTE_TO_LANE[ev.note];
    if (!laneId) return;

    let effectiveVel = ev.vel;
    if (!ev.isCountIn && this.velocityPreset) {
      const formulaVel = resolvePresetVelocity(
        this.velocityPreset,
        laneId,
        ev.gridStep ?? 0,
        ev.gridBeats ?? 4
      );
      if (formulaVel !== null) {
        effectiveVel = formulaVel;
      }
    }

    const velNorm = Math.max(0.05, Math.min(1, effectiveVel / 127));
    this.audioEngine.triggerDrum(laneId, velNorm, playTime);

    if (this.onDrumHitCallback) {
      const delayMs = Math.max(0, (playTime - (this.audioEngine.ctx?.currentTime || 0)) * 1000);
      if (delayMs <= 12) {
        this.onDrumHitCallback(laneId, velNorm, ev.note);
      } else {
        setTimeout(() => {
          if (this.isPlaying && this.onDrumHitCallback) {
            this.onDrumHitCallback(laneId, velNorm, ev.note);
          }
        }, delayMs);
      }
    }
  }

  getCurrentBpm() {
    if (!this.song) return 120;
    return Math.round(this.getCurrentBaseBpm() * this.tempoRatio);
  }

  emitProgress() {
    const dur = this.getEffectiveDurationSec();
    const isCountIn = this.songPosSec < 0 && this.countInDurationSec > 0;
    const pos = isCountIn ? 0 : Math.min(dur, Math.max(0, this.songPosSec));
    const beatsPerBar = this.song
      ? Math.max(2, Math.round((this.song.tsNum || 4) * (4 / (this.song.tsDenom || 4))))
      : 4;

    let barEst = 1;
    let beatIndex = 0;
    let countInBeat = 0;

    if (isCountIn) {
      const elapsedCI = Math.max(0, this.songPosSec + this.countInDurationSec);
      const secPerBeat = this.countInDurationSec / Math.max(1, this.countInBeats);
      beatIndex = Math.min(this.countInBeats - 1, Math.floor(elapsedCI / secPerBeat));
      countInBeat = beatIndex + 1;
    } else if (this.song) {
      const absPosSec = pos + this.trimOffsetSec;
      const currentTick = this.song.secToTick ? this.song.secToTick(absPosSec) : 0;
      const rawBar = Math.floor(currentTick / this.song.ticksPerBar) + 1;
      barEst = Math.min(this.effectiveTotalBars, Math.max(1, rawBar - this.leadInBars));
      const beatTicks = this.song.ticksPerBar / beatsPerBar;
      const clickStepTicks = beatTicks / (this.clickMultiplier || 1.0);
      const startTick = this.song.secToTick ? this.song.secToTick(this.trimOffsetSec) : 0;
      const relTicks = Math.max(0, currentTick - startTick);
      beatIndex = Math.floor(relTicks / clickStepTicks) % beatsPerBar;
    }

    if (this.onBeatCallback && this.isPlaying) {
      const beatKey = isCountIn ? `ci_${countInBeat}` : `b_${barEst}_${beatIndex}`;
      if (beatKey !== this.lastBeatKey) {
        this.lastBeatKey = beatKey;
        this.onBeatCallback({
          beatIndex,
          beatsPerBar,
          bar: Math.max(1, barEst),
          totalBars: this.effectiveTotalBars || this.song?.totalBars || 1,
          isCountIn,
          countInBeat,
          countInTotal: this.countInBeats,
          tsNum: this.song?.tsNum || 4,
          tsDenom: this.song?.tsDenom || 4
        });
      }
    }

    if (!this.onProgressCallback) return;
    this.onProgressCallback({
      posSec: pos,
      durationSec: dur,
      bar: Math.max(1, barEst),
      totalBars: this.effectiveTotalBars || this.song?.totalBars || 1,
      bpm: this.getCurrentBpm(),
      origBpm: this.song?.initialBpm || 120,
      tempoRatio: this.tempoRatio,
      isPlaying: this.isPlaying,
      isCountIn,
      countInBeat,
      countInTotal: this.countInBeats
    });
  }
}
