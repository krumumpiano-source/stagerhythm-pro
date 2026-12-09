import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILTIN_VELOCITY_PRESETS,
  VELOCITY_PRESET_OFF_ID,
  VELOCITY_GRID_STEPS,
  clampVelocity,
  normalizeLaneId,
  mapStepToGrid16,
  resolvePresetVelocity,
  cloneVelocityGrid,
  computeVelocityBalanceTrims,
  getVelocityTierClass,
  findVelocityPresetById
} from '../js/velocity-presets.js';
import { GM_DRUM_LANES } from '../js/storage.js';

describe('clampVelocity', () => {
  test('bounds input to 1..127', () => {
    assert.equal(clampVelocity(200), 127);
    assert.equal(clampVelocity(-50), 1);
    assert.equal(clampVelocity(90), 90);
  });

  test('rounds to integer', () => {
    assert.equal(clampVelocity(88.6), 89);
    assert.equal(clampVelocity(88.4), 88);
  });

  test('returns fallback for non-finite input', () => {
    assert.equal(clampVelocity(NaN), 90);
    assert.equal(clampVelocity(undefined), 90);
    assert.equal(clampVelocity('abc'), 90);
    assert.equal(clampVelocity(Infinity), 90);
    assert.equal(clampVelocity(NaN, 60), 60);
  });
});

describe('normalizeLaneId', () => {
  test('maps known aliases to canonical lanes', () => {
    assert.equal(normalizeLaneId('hhp'), 'hhc');
    assert.equal(normalizeLaneId('crash1'), 'crash');
    assert.equal(normalizeLaneId('crash2'), 'crash');
    assert.equal(normalizeLaneId('splash'), 'crash');
    assert.equal(normalizeLaneId('china'), 'crash');
    assert.equal(normalizeLaneId('perc1'), 'cowbell');
    assert.equal(normalizeLaneId('perc2'), 'tambourine');
    assert.equal(normalizeLaneId('floor_tom2'), 'tom3');
    assert.equal(normalizeLaneId('snare_rimshot'), 'snare');
    assert.equal(normalizeLaneId('clap'), 'rim');
  });

  test('passes through unknown and empty values', () => {
    assert.equal(normalizeLaneId('splash'), 'crash');
    assert.equal(normalizeLaneId('kick'), 'kick');
    assert.equal(normalizeLaneId(''), '');
    assert.equal(normalizeLaneId(undefined), '');
  });
});

describe('mapStepToGrid16', () => {
  test('maps 4/4 step directly onto the 16 grid', () => {
    assert.equal(mapStepToGrid16(0, 4), 0);
    assert.equal(mapStepToGrid16(3, 4), 3);
    assert.equal(mapStepToGrid16(15, 4), 15);
  });

  test('wraps step that exceeds one bar in 4/4', () => {
    assert.equal(mapStepToGrid16(16, 4), 0);
    assert.equal(mapStepToGrid16(17, 4), 1);
  });

  test('handles negative step (wraps around)', () => {
    assert.equal(mapStepToGrid16(-1, 4), 15);
    assert.equal(mapStepToGrid16(-17, 4), 15);
  });

  test('maps 2/4 (8 steps) into first 8 grid slots', () => {
    assert.equal(mapStepToGrid16(0, 2), 0);
    assert.equal(mapStepToGrid16(7, 2), 7);
    assert.equal(mapStepToGrid16(9, 2), 1); // wrap the 8-step bar
  });

  test('maps 3/4 (12 steps) into first 12 grid slots', () => {
    assert.equal(mapStepToGrid16(0, 3), 0);
    assert.equal(mapStepToGrid16(11, 3), 11);
    assert.equal(mapStepToGrid16(13, 3), 1); // wrap the 12-step bar
  });

  test('maps 5/4 beyond step 16 into last 4 slots', () => {
    assert.equal(mapStepToGrid16(16, 5), 12);
    assert.equal(mapStepToGrid16(17, 5), 13);
    assert.equal(mapStepToGrid16(1, 5), 1);
  });

  test('maps 6/8 using the compound METER_6_8_MAP', () => {
    // beat 1 -> grid 0, beat 2 backbeat -> grid 4
    assert.equal(mapStepToGrid16(0, 6), 0);
    assert.equal(mapStepToGrid16(6, 6), 4);
    // off-beat of beat 1 (step 1) stays on grid 1
    assert.equal(mapStepToGrid16(1, 6), 1);
    // step 12 wraps back to beat 1
    assert.equal(mapStepToGrid16(12, 6), 0);
  });

  test('defaults to 4/4 when beats omitted', () => {
    assert.equal(mapStepToGrid16(5), 5);
    assert.equal(mapStepToGrid16(17), 1);
  });
});

describe('resolvePresetVelocity', () => {
  test('returns null for off id, missing preset, or missing grid', () => {
    assert.equal(resolvePresetVelocity(null, 'kick', 0), null);
    assert.equal(resolvePresetVelocity({ id: VELOCITY_PRESET_OFF_ID }, 'kick', 0), null);
    assert.equal(resolvePresetVelocity({ id: 'x', grid: null }, 'kick', 0), null);
  });

  test('resolves exact fixed velocity from a builtin preset grid', () => {
    const preset = findVelocityPresetById('pop_live');
    // pop_live.kick[0] = 114
    assert.equal(resolvePresetVelocity(preset, 'kick', 0, 4), 114);
    // pop_live.hhc[0] = 84
    assert.equal(resolvePresetVelocity(preset, 'hhc', 0, 4), 84);
  });

  test('normalizes lane aliases before lookup', () => {
    const preset = findVelocityPresetById('pop_live');
    assert.equal(resolvePresetVelocity(preset, 'hhp', 0, 4), resolvePresetVelocity(preset, 'hhc', 0, 4));
  });

  test('honours step mapping for non-4/4 meters', () => {
    const preset = findVelocityPresetById('lukthung_samcha');
    // 6/8 beat 2 backbeat maps to grid 4 -> kick[4]
    const expected = preset.grid.kick[4];
    assert.equal(resolvePresetVelocity(preset, 'kick', 6, 6), expected);
  });
});

describe('cloneVelocityGrid', () => {
  test('produces a full grid for every drum lane with 16 valid entries', () => {
    const grid = cloneVelocityGrid({});
    for (const lane of GM_DRUM_LANES) {
      assert.ok(Array.isArray(grid[lane.id]), `missing lane ${lane.id}`);
      assert.equal(grid[lane.id].length, VELOCITY_GRID_STEPS, `lane ${lane.id} length`);
      for (const v of grid[lane.id]) {
        assert.ok(Number.isInteger(v) && v >= 1 && v <= 127, `lane ${lane.id} bad vel ${v}`);
      }
    }
  });

  test('falls back to the first builtin grid for missing/partial grids', () => {
    const grid = cloneVelocityGrid({ kick: [] });
    assert.equal(grid.kick.length, VELOCITY_GRID_STEPS);
    assert.equal(grid.snare.length, VELOCITY_GRID_STEPS);
  });

  test('does not mutate the source grid', () => {
    const src = { kick: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] };
    const grid = cloneVelocityGrid(src);
    grid.kick[0] = 127;
    assert.equal(src.kick[0], 1);
  });
});

describe('builtin presets integrity', () => {
  test('every builtin preset covers every GM drum lane with 16 valid entries', () => {
    assert.ok(BUILTIN_VELOCITY_PRESETS.length >= 5, 'expected builtin presets');
    for (const preset of BUILTIN_VELOCITY_PRESETS) {
      assert.equal(preset.builtin, true, `preset ${preset.id} must be builtin`);
      for (const lane of GM_DRUM_LANES) {
        const row = preset.grid[lane.id];
        assert.ok(Array.isArray(row), `preset ${preset.id} missing lane ${lane.id}`);
        assert.equal(row.length, VELOCITY_GRID_STEPS, `preset ${preset.id} lane ${lane.id} length`);
        for (const v of row) {
          assert.ok(Number.isInteger(v) && v >= 1 && v <= 127, `preset ${preset.id} lane ${lane.id} bad vel ${v}`);
        }
      }
    }
  });

  test('preset ids are unique', () => {
    const ids = new Set(BUILTIN_VELOCITY_PRESETS.map((p) => p.id));
    assert.equal(ids.size, BUILTIN_VELOCITY_PRESETS.length);
  });
});

describe('computeVelocityBalanceTrims', () => {
  test('anchor preset produces unity gain (0 dB) for every lane', () => {
    const anchor = findVelocityPresetById('ballad_soft');
    const trims = computeVelocityBalanceTrims(anchor);
    for (const lane of GM_DRUM_LANES) {
      assert.equal(trims[lane.id].gainMult, 1);
      assert.equal(trims[lane.id].db, 0);
    }
  });

  test('disabled balance returns unity for every lane', () => {
    const pop = findVelocityPresetById('pop_live');
    const trims = computeVelocityBalanceTrims(pop, { enabled: false });
    for (const lane of GM_DRUM_LANES) {
      assert.equal(trims[lane.id].gainMult, 1);
      assert.equal(trims[lane.id].db, 0);
    }
  });

  test('off preset returns unity for every lane', () => {
    const trims = computeVelocityBalanceTrims({ id: VELOCITY_PRESET_OFF_ID });
    for (const lane of GM_DRUM_LANES) {
      assert.equal(trims[lane.id].gainMult, 1);
    }
  });

  test('switching to a louder preset keeps every gain within safety bounds', () => {
    const pop = findVelocityPresetById('pop_live');
    const trims = computeVelocityBalanceTrims(pop);
    for (const lane of GM_DRUM_LANES) {
      const t = trims[lane.id];
      assert.ok(Number.isFinite(t.gainMult), `lane ${lane.id}`);
      assert.ok(t.gainMult >= 0.3 && t.gainMult <= 1.6, `lane ${lane.id} gain ${t.gainMult}`);
      assert.ok(Number.isFinite(t.db), `lane ${lane.id}`);
    }
  });
});

describe('getVelocityTierClass', () => {
  test('classifies velocity into ghost/soft/med/hard tiers', () => {
    assert.equal(getVelocityTierClass(40), 'vel-tier-ghost');
    assert.equal(getVelocityTierClass(60), 'vel-tier-soft');
    assert.equal(getVelocityTierClass(90), 'vel-tier-med');
    assert.equal(getVelocityTierClass(120), 'vel-tier-hard');
  });

  test('clamps out-of-range before classifying', () => {
    assert.equal(getVelocityTierClass(1), 'vel-tier-ghost'); // -> 1 (ghost)
    assert.equal(getVelocityTierClass(999), 'vel-tier-hard');
  });
});
