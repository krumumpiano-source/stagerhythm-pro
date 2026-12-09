import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  VELOCITY_GRID_SIZE,
  VEL_MIN,
  VEL_MAX,
  normalizeVelocityPreset,
  buildStagePackage,
  parseStagePackage,
  velocityToLayer,
  presetGridToSteps,
  SCHEMA_VERSION
} from '../shared/schema.js';

describe('normalizeVelocityPreset', () => {
  test('returns null for falsy or non-object', () => {
    assert.equal(normalizeVelocityPreset(null), null);
    assert.equal(normalizeVelocityPreset(undefined), null);
    assert.equal(normalizeVelocityPreset('x'), null);
    assert.equal(normalizeVelocityPreset(42), null);
  });

  test('returns null without an id or without a usable grid', () => {
    assert.equal(normalizeVelocityPreset({ grid: { kick: [100] } }), null); // id missing
    assert.equal(normalizeVelocityPreset({ id: 'a', grid: {} }), null); // no grid
    assert.equal(normalizeVelocityPreset({ id: 'a', grid: { kick: [] } }), null);
  });

  test('normalizes a grid to 16 entries per lane, clamped 1..127', () => {
    const out = normalizeVelocityPreset({
      id: 'x1',
      name: 'Mine',
      grid: { kick: [0, 300, 60], snare: [50] }
    });
    assert.equal(out.id, 'x1');
    assert.equal(out.builtin, false);
    assert.equal(out.grid.kick.length, VELOCITY_GRID_SIZE);
    assert.equal(out.grid.kick[0], VEL_MIN); // 0 -> 1
    assert.equal(out.grid.kick[1], VEL_MAX); // 300 -> 127
    assert.equal(out.grid.kick[2], 60);
    // missing tail entries filled with fallback 90
    assert.equal(out.grid.kick[3], 90);
    assert.equal(out.grid.snare.length, VELOCITY_GRID_SIZE);
  });

  test('round-trips a full 16-step lane unchanged', () => {
    const full = Array.from({ length: 16 }, (_, i) => 40 + i * 5);
    const out = normalizeVelocityPreset({ id: 'ok', grid: { kick: full } });
    assert.deepEqual(out.grid.kick, full);
  });
});

describe('buildStagePackage', () => {
  test('builds a canonical package with schema/version', () => {
    const pkg = buildStagePackage({
      kit: { id: 'perc-soulciety', name: 'SoulCiety Percussion' },
      velocityPreset: { id: 'p1', grid: { kick: [100] } },
      masterDrumVol: 1.2
    });
    assert.equal(pkg.schema, 'stage-rhythm/schema');
    assert.equal(pkg.version, SCHEMA_VERSION);
    assert.equal(pkg.kit.id, 'perc-soulciety');
    assert.equal(pkg.velocityPreset.id, 'p1');
    assert.equal(pkg.masterDrumVol, 1.2);
    assert.equal(typeof pkg.exportedAt, 'string');
  });

  test('normalizes masterDrumVol into 0..1.5 range', () => {
    assert.equal(buildStagePackage({ masterDrumVol: 2 }).masterDrumVol, 1.5);
    assert.equal(buildStagePackage({ masterDrumVol: -1 }).masterDrumVol, 0);
    assert.equal(buildStagePackage({}).masterDrumVol, null);
  });

  test('strips invalid kit/velocity', () => {
    const pkg = buildStagePackage({ kit: 'not-an-object', velocityPreset: null });
    assert.equal(pkg.kit, null);
    assert.equal(pkg.velocityPreset, null);
  });
});

describe('parseStagePackage', () => {
  test('accepts a valid JSON and returns a usable package', () => {
    const json = JSON.stringify({
      kit: { id: 'k', name: 'K' },
      velocityPreset: { id: 'v', grid: { kick: [100] } },
      masterDrumVol: 0.9
    });
    const res = parseStagePackage(json);
    assert.equal(res.ok, true);
    assert.equal(res.package.kit.id, 'k');
    assert.equal(res.package.velocityPreset.id, 'v');
    assert.equal(res.package.masterDrumVol, 0.9);
  });

  test('rejects malformed JSON', () => {
    const res = parseStagePackage('{nope');
    assert.equal(res.ok, false);
    assert.match(res.error, /JSON/);
  });

  test('rejects empty / unusable object', () => {
    const res = parseStagePackage('{"a":1}');
    assert.equal(res.ok, false);
  });
});

describe('velocityToLayer', () => {
  test('maps velocity tiers to 4 layers', () => {
    assert.equal(velocityToLayer(0), 0);
    assert.equal(velocityToLayer(30), 1);
    assert.equal(velocityToLayer(48), 1);
    assert.equal(velocityToLayer(49), 2);
    assert.equal(velocityToLayer(80), 2);
    assert.equal(velocityToLayer(90), 2);
    assert.equal(velocityToLayer(91), 3);
    assert.equal(velocityToLayer(127), 3);
  });

  test('non-positive / NaN become silent', () => {
    assert.equal(velocityToLayer(-5), 0);
    assert.equal(velocityToLayer('abc'), 0);
    assert.equal(velocityToLayer(null), 0);
  });
});

describe('presetGridToSteps', () => {
  test('maps a grid to per-instrument steps padded to maxSteps', () => {
    const steps = presetGridToSteps(
      { conga_lo: [30, 80, 120, 0], cowbell: [100] },
      ['conga_lo', 'cowbell', 'missing'],
      16
    );
    assert.deepEqual(steps.conga_lo.slice(0, 4), [1, 2, 3, 0]);
    assert.equal(steps.conga_lo.length, 16);
    assert.deepEqual(steps.cowbell, [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(steps.missing, undefined); // no row in grid -> skip
  });

  test('handles missing grid / instruments', () => {
    assert.deepEqual(presetGridToSteps(null, ['a']), {});
    assert.deepEqual(presetGridToSteps({}, null), {});
  });
});
