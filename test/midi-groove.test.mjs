import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyGrooveFormula,
  classifySectionFromPath,
  inspectMidiFile,
  parseAndSliceMidi
} from '../js/midi-groove.js';

/* ------------------------------------------------------------------ *
 * Deterministic RNG stub: the humanizer uses Math.random() via        *
 * triangularRand. Pinning Math.random to a constant collapses all     *
 * random drifts to 0, so results become fully deterministic.          *
 * ------------------------------------------------------------------ */
function withFixedRandom(fn) {
  const original = Math.random;
  Math.random = () => 0.5; // (0.5 + 0.5 - 1) * range = 0
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

describe('classifySectionFromPath', () => {
  test('classifies intro paths', () => {
    assert.equal(classifySectionFromPath('055-S021@INTRO/Intro 01.mid'), 'intro');
    assert.equal(classifySectionFromPath('Intros 02.mid'), 'intro');
    assert.equal(classifySectionFromPath('COUNt/Count-in.mid'), 'intro');
  });

  test('classifies fill paths', () => {
    assert.equal(classifySectionFromPath('Fill 03.mid'), 'fill');
    assert.equal(classifySectionFromPath('S021@FILL/Fill 1.mid'), 'fill');
    assert.equal(classifySectionFromPath('Turnaround 1.mid'), 'fill');
    assert.equal(classifySectionFromPath('Roll 2.mid'), 'fill');
  });

  test('classifies ending paths', () => {
    assert.equal(classifySectionFromPath('Endings 03.mid'), 'ending');
    assert.equal(classifySectionFromPath('Ending 1 (cut).mid'), 'ending');
    assert.equal(classifySectionFromPath('Outro.mid'), 'ending');
    assert.equal(classifySectionFromPath('FINALE 2.mid'), 'ending');
  });

  test('classifies chorus/main as var3', () => {
    assert.equal(classifySectionFromPath('Chorus_02.mid'), 'var3');
    assert.equal(classifySectionFromPath('Chorus 02.mid'), 'var3');
    assert.equal(classifySectionFromPath('MAIN C.mid'), 'var3');
  });

  test('classifies pre-chorus/build as var2', () => {
    assert.equal(classifySectionFromPath('Pre-Chorus 1.mid'), 'var2');
    assert.equal(classifySectionFromPath('PRECHORUS 2.mid'), 'var2');
    assert.equal(classifySectionFromPath('Build 01.mid'), 'var2');
  });

  test('classifies bridge/solo/half-time as var4', () => {
    assert.equal(classifySectionFromPath('Bridge 1.mid'), 'var4');
    assert.equal(classifySectionFromPath('SOLO 2.mid'), 'var4');
    assert.equal(classifySectionFromPath('Half-Time 03.mid'), 'var4');
    assert.equal(classifySectionFromPath('OUTRO GROOVE.mid'), 'var4');
  });

  test('classifies verse/groove/beat as var1', () => {
    assert.equal(classifySectionFromPath('Verse 01.mid'), 'var1');
    assert.equal(classifySectionFromPath('Verse_02.mid'), 'var1');
    assert.equal(classifySectionFromPath('MAIN A.mid'), 'var1');
    assert.equal(classifySectionFromPath('Groove 2.mid'), 'var1');
  });

  test('defaults unrecognised input to var1', () => {
    assert.equal(classifySectionFromPath('weird-name.mid'), 'var1');
    assert.equal(classifySectionFromPath(''), 'var1');
    assert.equal(classifySectionFromPath(undefined), 'var1');
    assert.equal(classifySectionFromPath(null), 'var1');
  });

  test('fill takes precedence over verse-style tokens', () => {
    assert.equal(classifySectionFromPath('Verse Fill 01.mid'), 'fill');
  });
});

describe('applyGrooveFormula', () => {
  const base = (step, laneId, vel = 100) => ({ step, laneId, vel, offsetMs: 0 });

  test('formula "none" preserves velocity and offset untouched', () => {
    const out = withFixedRandom(() =>
      applyGrooveFormula(
        [{ step: 0, laneId: 'hhc', vel: 66, offsetMs: 9 }],
        'none',
        6,
        4
      )
    );
    assert.equal(out[0].vel, 66);
    assert.equal(out[0].offsetMs, 9);
  });

  test('pop: backbeat snare keeps grid-locked timing (offsetMs 0)', () => {
    const out = withFixedRandom(() => applyGrooveFormula([base(4, 'snare')], 'pop', 6, 4));
    assert.equal(out[0].offsetMs, 0);
  });

  test('pop: downbeat hit gets the strong velocity tier', () => {
    const out = withFixedRandom(() => applyGrooveFormula([base(0, 'kick')], 'pop', 6, 4));
    assert.equal(out[0].vel, 116);
  });

  test('pop: hi-hat downbeat picks the tight -2ms pocket', () => {
    const out = withFixedRandom(() => applyGrooveFormula([base(0, 'hhc')], 'pop', 6, 4));
    assert.equal(out[0].offsetMs, -2);
  });

  test('lukthung: emphasizes offbeats (115) over downbeats (105)', () => {
    const off = withFixedRandom(() => applyGrooveFormula([base(2, 'cowbell')], 'lukthung', 6, 4));
    const down = withFixedRandom(() => applyGrooveFormula([base(0, 'cowbell')], 'lukthung', 6, 4));
    assert.equal(off[0].vel, 120); // 115 + 5 (offbeat cowbell boost)
    assert.equal(down[0].vel, 101); // 105 - 4 (non-offbeat cowbell)
  });

  test('funk: non-backbeat snare becomes a low ghost note', () => {
    const out = withFixedRandom(() => applyGrooveFormula([base(2, 'snare')], 'funk', 6, 4));
    assert.ok(out[0].vel >= 40 && out[0].vel <= 56, `ghost snare vel ${out[0].vel}`);
  });

  test('humanize: micro-timing is clamped to +-25ms', () => {
    const out = withFixedRandom(() =>
      applyGrooveFormula([{ step: 0, laneId: 'hhc', vel: 90, offsetMs: 30 }], 'humanize', 6, 4)
    );
    assert.ok(out[0].offsetMs >= -25 && out[0].offsetMs <= 25, `offset ${out[0].offsetMs}`);
  });

  test('all formulas clamp velocity to the 25..127 safe window', () => {
    for (const formula of ['pop', 'funk', 'lukthung', 'humanize']) {
      const out = withFixedRandom(() => applyGrooveFormula([base(3, 'kick', 10)], formula, 6, 4));
      assert.ok(out[0].vel >= 25 && out[0].vel <= 127, `${formula} vel ${out[0].vel}`);
    }
  });

  test('alternating-hand shading reduces velocity on the weak hand for hi-hat', () => {
    const save = Math.random;
    try {
      Math.random = () => 0.5; // constant -> zero drift
      const a = applyGrooveFormula([base(0, 'hhc'), base(0, 'hhc')], 'pop', 6, 4);
      // first hit: strong hand (no -7), second: weak hand (-7)
      assert.equal(a[0].vel, 116);
      assert.equal(a[1].vel, 109);
    } finally {
      Math.random = save;
    }
  });

  test('returns notes sorted by step regardless of input order', () => {
    const out = withFixedRandom(() => applyGrooveFormula([base(8, 'snare'), base(0, 'kick')], 'pop', 6, 4));
    assert.deepEqual(out.map((n) => n.step), [0, 8]);
  });
});

/* ------------------------------------------------------------------ *
 * MIDI buffer builders for parse/slice tests.
 * Builds a single-track 4/4 @120bpm @480ppq file.                     *
 * Meta events (time-sig, tempo) are emitted at tick 0 BEFORE notes,   *
 * and every event writes its full status byte (valid, no running).    *
 * ------------------------------------------------------------------ */
const PPQ = 480;
const TEMPO_US = 500000; // 120 BPM
const MS_PER_TICK = TEMPO_US / 1000 / PPQ;

function vlq(value) {
  let v = value;
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

/**
 * @param {Array<[deltaTicks, number[]]>} events list of [delta, [status, ...data]]
 */
function buildMidi(events) {
  const parts = [];
  const meta = (d, ...b) => parts.push([d, [...b]]);
  // Time signature 4/4 and tempo @120bpm at tick 0 (the parser only reads
  // time-sig/tempo on the first tick), then caller events, then end-of-track.
  meta(0, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);
  meta(0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);
  for (const e of events) parts.push(e);
  parts.push([0, [0xff, 0x2f, 0x00]]); // end of track

  // Serialize. Always write the full status byte (no running-status dependency).
  const trackData = [];
  for (const [delta, bytes] of parts) {
    trackData.push(...vlq(delta), ...bytes);
  }

  const header = new Uint8Array(14);
  header.set([0x4d, 0x54, 0x68, 0x64], 0); // "MThd"
  new DataView(header.buffer).setUint32(4, 6); // header length
  new DataView(header.buffer).setUint16(8, 1); // format 1
  new DataView(header.buffer).setUint16(10, 1); // 1 track
  new DataView(header.buffer).setUint16(12, PPQ);

  const track = new Uint8Array(8 + trackData.length);
  track.set([0x4d, 0x54, 0x72, 0x6b], 0); // "MTrk"
  new DataView(track.buffer).setUint32(4, trackData.length);
  track.set(trackData, 8);

  const out = new Uint8Array(header.length + track.length);
  out.set(header, 0);
  out.set(track, header.length);
  return out.buffer;
}

const CH10_NOTE_ON = 0x90 | 9; // 0x99
const CH1_NOTE_ON = 0x90 | 0; // 0x90

function noteOn(chStatus, note, vel) {
  return [chStatus, note, vel];
}

describe('inspectMidiFile', () => {
  test('detects 4/4 @120bpm, kick (36) + snare (38) on ch10', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 100)], // kick, step 0
      [120, noteOn(CH10_NOTE_ON, 38, 90)] // snare, step 1 (120 ticks at 120bpm)
    ]);
    const info = inspectMidiFile(buf);
    assert.equal(info.detectedBeats, 4);
    assert.equal(info.detectedBpm, 120);
    assert.equal(info.hasCh10, true);
    assert.equal(info.totalBars, 1);
    assert.equal(info.noteCount, 2);
  });

  test('throws on a non-MIDI buffer', () => {
    assert.throws(() => inspectMidiFile(new ArrayBuffer(8)), /Not a valid MIDI file/);
  });
});

describe('parseAndSliceMidi', () => {
  test('slices 4/4 ch10 kick+snare into correct steps and lanes', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 100)],
      [120, noteOn(CH10_NOTE_ON, 38, 90)]
    ]);
    const { notes, bars, detectedBeats, detectedBpm, usedDrumChannelOnly } = parseAndSliceMidi(buf, 1, 1, 16);

    assert.equal(bars, 1);
    assert.equal(detectedBeats, 4);
    assert.equal(detectedBpm, 120);
    assert.equal(usedDrumChannelOnly, true);

    assert.equal(notes.length, 2);
    assert.equal(notes[0].step, 0);
    assert.equal(notes[0].laneId, 'kick');
    assert.equal(notes[0].vel, 100);
    assert.ok(Math.abs(notes[0].offsetMs) <= 35);

    assert.equal(notes[1].step, 1);
    assert.equal(notes[1].laneId, 'snare');
    assert.equal(notes[1].vel, 90);
  });

  test('preserveFeel encodes residual timing into offsetMs', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 100)],
      [30, noteOn(CH10_NOTE_ON, 38, 90)] // 30 ticks late -> positive offset
    ]);
    const { notes } = parseAndSliceMidi(buf, 1, 1, 16);
    const snare = notes.find((n) => n.laneId === 'snare');
    assert.equal(snare.step, 0); // 30 ticks < 60 ticks half-step, rounds down to 0
    assert.ok(snare.offsetMs > 0, `expected positive offset, got ${snare.offsetMs}`);
    const expectedMs = Math.max(-35, Math.min(35, Math.round(Math.round(30 * MS_PER_TICK))));
    assert.equal(snare.offsetMs, expectedMs);
  });

  test('drumChannelOnly filters to ch10 when present, ignoring other channels', () => {
    const buf = buildMidi([
      [0, noteOn(CH1_NOTE_ON, 60, 100)], // ch1 melody -> ignored
      [0, noteOn(CH10_NOTE_ON, 36, 90)] // ch10 kick -> kept
    ]);
    const { notes, usedDrumChannelOnly, unmappedCount } = parseAndSliceMidi(buf, 1, 1, 16);
    assert.equal(usedDrumChannelOnly, true);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].laneId, 'kick');
    assert.equal(unmappedCount, 0);
  });

  test('falls back to all channels when no ch10 exists', () => {
    const buf = buildMidi([
      [0, noteOn(CH1_NOTE_ON, 36, 90)] // kick GM note on ch1
    ]);
    const { notes, usedDrumChannelOnly } = parseAndSliceMidi(buf, 1, 1, 16);
    assert.equal(usedDrumChannelOnly, false);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].laneId, 'kick');
  });

  test('deduplicates simultaneous hits on the same step+lane, keeping the louder', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 80)],
      [0, noteOn(CH10_NOTE_ON, 36, 110)]
    ]);
    const { notes } = parseAndSliceMidi(buf, 1, 1, 16);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].vel, 110);
  });

  test('unmapped notes (non-drum GM notes) are counted, not included', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 100, 100)] // 100 is outside the GM drum-note map
    ]);
    const { notes, unmappedCount } = parseAndSliceMidi(buf, 1, 1, 16);
    assert.equal(notes.length, 0);
    assert.equal(unmappedCount, 1);
  });

  test('clamps start/end bar ranges to max 4 bars', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 100)]
    ]);
    const { bars } = parseAndSliceMidi(buf, 3, 20, 16);
    assert.equal(bars, 4);
  });

  test('quantizeDiv 8 snaps steps to even 8th-note slots', () => {
    const buf = buildMidi([
      [0, noteOn(CH10_NOTE_ON, 36, 100)],
      [240, noteOn(CH10_NOTE_ON, 38, 90)] // tick 240 = the 2nd 8th-note -> snaps to step 2 when div 8
    ]);
    const { notes } = parseAndSliceMidi(buf, 1, 1, 8);
    const snare = notes.find((n) => n.laneId === 'snare');
    assert.equal(notes[0].step, 0); // kick at tick 0
    assert.equal(snare.step, 2);
  });
});
