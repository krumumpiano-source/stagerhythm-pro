import { GM_NOTE_TO_LANE, getStepsPerBar, getBeatStepInterval } from './storage.js';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function triangularRand(range) {
  return (Math.random() + Math.random() - 1) * range;
}

/**
 * Velocity & Micro-Timing Humanizer
 * Supports alternating-hand velocity shading, pocket delay, and subtle timing drift.
 */
export function applyGrooveFormula(notes, formulaType, pocketMs = 6, beats = 4) {
  const stepsPerBar = getStepsPerBar(beats);
  const beatInterval = getBeatStepInterval(beats);

  // Track alternating hand index per rhythmic cymbal/snare lane for natural R/L shading
  const handCountByLane = {};

  const sorted = [...notes].sort((a, b) => a.step - b.step);

  return sorted.map((note) => {
    let vel = note.vel || 100;
    let offsetMs = Number.isFinite(note.offsetMs) ? note.offsetMs : 0;
    const stepInBar = note.step % stepsPerBar;
    const isDownbeat = stepInBar % beatInterval === 0;
    const isOffbeat = beatInterval === 4 ? stepInBar % 4 === 2 : stepInBar % 2 === 1;
    const isSixteenthWeak = beatInterval === 4 && stepInBar % 2 === 1;

    const handIdx = handCountByLane[note.laneId] || 0;
    handCountByLane[note.laneId] = handIdx + 1;
    const isWeakHand = handIdx % 2 === 1;

    const isBackbeatSnare =
      beats === 6
        ? stepInBar === 6
        : stepInBar === 4 || stepInBar === 12;

    if (formulaType === 'pop') {
      vel = isDownbeat ? 116 : isOffbeat ? 92 : 70;
      if (note.laneId === 'hhc' || note.laneId === 'ride') {
        vel -= isWeakHand ? 7 : 0;
      }
      offsetMs = isBackbeatSnare && note.laneId === 'snare'
        ? 0
        : note.laneId === 'hhc'
        ? -2 + Math.round(triangularRand(2))
        : Math.round(triangularRand(2));
    } else if (formulaType === 'lukthung') {
      vel = isOffbeat ? 115 : isDownbeat ? 105 : 82;
      if (note.laneId === 'hhc' || note.laneId === 'cowbell' || note.laneId === 'congas' || note.laneId === 'bongos') {
        vel += isOffbeat ? 5 : -4;
      }
      offsetMs = isBackbeatSnare && note.laneId === 'snare'
        ? 0
        : isOffbeat && note.laneId === 'hhc'
        ? 2
        : -1;
    } else if (formulaType === 'funk') {
      if (note.laneId === 'snare' && !isBackbeatSnare) {
        vel = 48 + Math.round(triangularRand(8));
      } else {
        vel = isDownbeat ? 118 : isOffbeat ? 94 : 74;
        if ((note.laneId === 'hhc' || note.laneId === 'ride') && isWeakHand) {
          vel -= 10;
        }
      }
      offsetMs = note.laneId === 'snare'
        ? (isBackbeatSnare ? 0 : Math.round(triangularRand(3)))
        : note.laneId === 'hhc'
        ? -2 + Math.round(triangularRand(2))
        : Math.round(triangularRand(2));
    } else if (formulaType === 'humanize') {
      // Preserve existing musical dynamics, add alternating-hand + micro-timing feel
      const handShade =
        (note.laneId === 'hhc' || note.laneId === 'ride' || note.laneId === 'tambourine' || note.laneId === 'shaker') && isWeakHand
          ? -6
          : isSixteenthWeak && note.laneId !== 'kick'
          ? -5
          : 0;
      vel = vel + handShade + Math.round(triangularRand(7));
      const baseDrift =
        note.laneId === 'snare' && isBackbeatSnare
          ? Math.round(triangularRand(2))
          : note.laneId === 'kick'
          ? Math.round(triangularRand(2))
          : note.laneId === 'hhc' || note.laneId === 'ride'
          ? -1 + Math.round(triangularRand(3.5))
          : Math.round(triangularRand(3));
      offsetMs = clamp(Math.round((offsetMs * 0.5) + baseDrift), -25, 25);
    } else if (formulaType === 'none') {
      // Keep original velocities & micro-timing intact; live POCKET slider handles backbeat pocket in audio-engine.js
      offsetMs = Number.isFinite(note.offsetMs) ? note.offsetMs : 0;
    }

    if (formulaType !== 'none' && formulaType !== 'humanize') {
      vel = vel + Math.round(triangularRand(7));
    }

    return {
      ...note,
      vel: clamp(Math.round(vel), 25, 127),
      offsetMs: clamp(Math.round(offsetMs), -35, 35)
    };
  });
}

function parseRawMidi(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 14 || view.getUint32(0) !== 0x4d546864) {
    throw new Error('Not a valid MIDI file');
  }

  const numTracks = view.getUint16(10);
  const rawDiv = view.getUint16(12);
  const ppq = (rawDiv & 0x8000) ? 480 : (rawDiv || 480);
  let pos = 14;

  let tsNum = 4;
  let tsDenom = 4;
  let tempoUsPerQuarter = 500000; // default 120 BPM
  let foundTempo = false;
  let maxTick = 0;
  const rawEvents = [];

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
          status = runningStatus;
        } else {
          pos++;
          if (status < 0xf0) runningStatus = status;
        }

        const cmd = status & 0xf0;
        const ch = status & 0x0f;

        if (cmd === 0x90) {
          if (pos + 2 > trackEnd) break;
          const noteNum = view.getUint8(pos++);
          const vel = view.getUint8(pos++);
          if (vel > 0) rawEvents.push({ tick, ch, noteNum, vel });
        } else if (cmd === 0x80 || cmd === 0xa0 || cmd === 0xb0 || cmd === 0xe0) {
          pos += 2;
        } else if (cmd === 0xc0 || cmd === 0xd0) {
          pos += 1;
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

          if (metaType === 0x58 && len >= 2 && tick === 0 && pos + 2 <= trackEnd) {
            tsNum = view.getUint8(pos) || 4;
            tsDenom = Math.pow(2, view.getUint8(pos + 1));
          } else if (metaType === 0x51 && len === 3 && !foundTempo && pos + 3 <= trackEnd) {
            tempoUsPerQuarter =
              (view.getUint8(pos) << 16) |
              (view.getUint8(pos + 1) << 8) |
              view.getUint8(pos + 2);
            if (tempoUsPerQuarter > 0) foundTempo = true;
          }
          pos = Math.min(trackEnd, pos + len);
        } else if (status === 0xf0 || status === 0xf7) {
          let len = 0;
          let sb;
          do {
            if (pos >= trackEnd) break;
            sb = view.getUint8(pos++);
            len = (len << 7) | (sb & 0x7f);
          } while (sb & 0x80);
          pos = Math.min(trackEnd, pos + len);
        } else {
          break;
        }
      }
    }
    pos = trackEnd;
  }

  const detectedBeats =
    tsNum === 6 && tsDenom === 8
      ? 6
      : [2, 3, 4, 5].includes(tsNum) && tsDenom === 4
      ? tsNum
      : 4;

  const detectedBpm = clamp(Math.round(60000000 / Math.max(100000, tempoUsPerQuarter)), 40, 260);
  const ticksPerQuarter = ppq;
  const ticksPerBar = Math.max(1, Math.round(ticksPerQuarter * (tsNum * (4 / tsDenom))));
  const totalBars = Math.max(1, Math.ceil(maxTick / ticksPerBar));
  const hasCh10 = rawEvents.some((ev) => ev.ch === 9);

  return {
    rawEvents,
    ppq,
    tsNum,
    tsDenom,
    detectedBeats,
    detectedBpm,
    tempoUsPerQuarter,
    ticksPerQuarter,
    ticksPerBar,
    totalBars,
    hasCh10
  };
}

export function inspectMidiFile(arrayBuffer) {
  const parsed = parseRawMidi(arrayBuffer);
  return {
    detectedBeats: parsed.detectedBeats,
    detectedBpm: parsed.detectedBpm,
    totalBars: parsed.totalBars,
    hasCh10: parsed.hasCh10,
    noteCount: parsed.rawEvents.length
  };
}

export function parseAndSliceMidi(
  arrayBuffer,
  startBar,
  endBar,
  quantizeDiv = 16,
  options = { drumChannelOnly: true, preserveFeel: true }
) {
  const parsed = parseRawMidi(arrayBuffer);
  const {
    rawEvents,
    detectedBeats,
    detectedBpm,
    tempoUsPerQuarter,
    ticksPerQuarter,
    ticksPerBar,
    totalBars,
    hasCh10
  } = parsed;

  const drumChannelOnly = options?.drumChannelOnly !== false;
  const preserveFeel = options?.preserveFeel !== false;

  // Prefer GM Drum Channel 10 (index 9). If none found, fall back to all channels (drum-only MIDI files often use Ch.1).
  const filteredEvents =
    drumChannelOnly && hasCh10
      ? rawEvents.filter((ev) => ev.ch === 9)
      : rawEvents;

  const stepsPerBar = getStepsPerBar(detectedBeats);
  const ticksPerStep = ticksPerBar / stepsPerBar;
  const msPerTick = (tempoUsPerQuarter / 1000) / ticksPerQuarter;

  const safeStart = Math.max(1, startBar || 1);
  const safeEnd = Math.max(safeStart, endBar || safeStart);
  const bars = Math.min(4, safeEnd - safeStart + 1);
  const startTick = (safeStart - 1) * ticksPerBar;
  const endTick = (safeStart - 1 + bars) * ticksPerBar;
  const maxStep = stepsPerBar * bars - 1;

  const dedupMap = new Map();
  let unmappedCount = 0;

  filteredEvents.forEach((ev) => {
    if (ev.tick >= startTick && ev.tick < endTick) {
      const laneId = GM_NOTE_TO_LANE[ev.noteNum];
      if (!laneId) {
        unmappedCount++;
        return;
      }

      const relTick = ev.tick - startTick;
      const exactStep = relTick / ticksPerStep;
      let step;
      if (quantizeDiv === 16) step = Math.round(exactStep);
      else if (quantizeDiv === 8) step = Math.round(exactStep / 2) * 2;
      else step = Math.round(exactStep);

      step = clamp(step, 0, maxStep);

      let offsetMs = 0;
      if (preserveFeel) {
        const residualTicks = relTick - step * ticksPerStep;
        offsetMs = clamp(Math.round(residualTicks * msPerTick), -35, 35);
      }

      const key = `${step}_${laneId}`;
      const existing = dedupMap.get(key);
      if (!existing || ev.vel > existing.vel) {
        dedupMap.set(key, {
          step,
          laneId,
          vel: clamp(ev.vel, 15, 127),
          offsetMs,
          isGhost: laneId === 'snare' && ev.vel <= 58
        });
      }
    }
  });

  return {
    notes: Array.from(dedupMap.values()).sort((a, b) => a.step - b.step),
    bars,
    totalBars,
    detectedBeats,
    detectedBpm,
    unmappedCount,
    preserveFeel,
    usedDrumChannelOnly: Boolean(drumChannelOnly && hasCh10)
  };
}

/**
 * Classifies an drum library MIDI filename or relative path
 * (e.g. "055-S021@INTRO/Intro 01.mid", "Chorus_02.mid", "Fill 03.mid", "Endings 03.mid")
 * into StageRhythm Pro section group: intro | var1 | var2 | var3 | var4 | fill | ending.
 */
export function classifySectionFromPath(filePathOrName = '') {
  // Drum-library filenames commonly use '_' (e.g. "Chorus_02.mid").
  // The `\b` word boundaries below treat '_' as a word character, so those would never match.
  // Normalise separators to spaces so the single-word section keywords match reliably.
  const s = String(filePathOrName).toUpperCase().replace(/[-_]+/g, ' ').trim();

  if (/\b(FILL|FILLS|TURNAROUND|ROLL)\b|@FILL/.test(s)) return 'fill';
  if (/\bOUTRO[\s_-]?GROOVE\b/.test(s)) return 'var4';
  if (/\b(END|ENDING|ENDINGS|OUTRO|FINALE)\b|@ENDING/.test(s)) return 'ending';
  if (/\b(INTRO|INTROS|COUNT|COUNTIN)\b|@INTRO/.test(s)) return 'intro';
  if (/\b(PRE[\s_-]?CHORUS|PRECHORUS|PRE[\s_-]?HOOK|BUILD)\b|@PRE_CHORUS/.test(s)) return 'var2';
  if (/\b(CHORUS|HOOK|MAIN[\s_-]?C)\b|@CHORUS/.test(s)) return 'var3';
  if (/\b(BRIDGE|SOLO|BREAKDOWN|HALF[\s_-]?TIME|DOUBLE[\s_-]?TIME)\b|@BRIDGE/.test(s)) return 'var4';
  if (/\b(VERSE|MAIN[\s_-]?A|GROOVE|BEAT)\b|@VERSE/.test(s)) return 'var1';

  return 'var1';
}
