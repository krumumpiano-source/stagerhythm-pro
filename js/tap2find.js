import { getStepsPerBar } from './storage.js';

export const T2F_ROLES = [
  { id: 'kick',  label: 'Kick',       previewLane: 'kick',    weight: 3.0 },
  { id: 'snare', label: 'Snare/Rim',  previewLane: 'snare',   weight: 3.0 },
  { id: 'hat',   label: 'Hat/Ride',   previewLane: 'hhc',     weight: 1.8 },
  { id: 'perc',  label: 'Percussion', previewLane: 'cowbell', weight: 1.4 },
  { id: 'tom',   label: 'Tom',        previewLane: 'tom2',    weight: 1.2 }
];

const LANE_TO_T2F_ROLE = {
  kick: 'kick',
  snare: 'snare',
  rim: 'snare',
  hhc: 'hat',
  hho: 'hat',
  ride: 'hat',
  shaker: 'hat',
  cowbell: 'perc',
  tambourine: 'perc',
  congas: 'perc',
  conga_hi_m: 'perc',
  conga_lo: 'perc',
  conga_lo_m: 'perc',
  bongos: 'perc',
  bongo_hi_m: 'perc',
  bongo_lo: 'perc',
  bongo_lo_m: 'perc',
  ching: 'perc',
  chub: 'perc',
  chab: 'perc',
  gong: 'perc',
  tom1: 'tom',
  tom2: 'tom',
  tom3: 'tom'
};

export function mapLaneToT2fRole(laneId) {
  return LANE_TO_T2F_ROLE[laneId] || null;
}

/**
 * Folds a multi-bar section into a 1-bar normalized hit density array per role.
 * Each step in [0..stepsPerBar-1] holds a value in [0..1] representing how often
 * that role hits on that step across the section's bars.
 */
function buildSectionRoleVectors(secObj) {
  const beats = secObj?.beats || 4;
  const bars = Math.max(1, secObj?.bars || 1);
  const stepsPerBar = getStepsPerBar(beats);
  const vectors = {};
  for (const r of T2F_ROLES) {
    vectors[r.id] = new Float32Array(stepsPerBar);
  }
  const notes = secObj?.notes || [];
  for (const n of notes) {
    const role = mapLaneToT2fRole(n.laneId);
    if (!role) continue;
    const stepInBar = ((n.step % stepsPerBar) + stepsPerBar) % stepsPerBar;
    const velWeight = (n.isGhost || (n.vel ?? 100) <= 50) ? 0.55 : 1.0;
    vectors[role][stepInBar] = Math.min(1, vectors[role][stepInBar] + velWeight / bars);
  }
  return { beats, stepsPerBar, vectors };
}

/**
 * Computes similarity [0..1] between a user's tapped 1-bar role vector (binary/float)
 * and a candidate section's folded 1-bar role vector (same length).
 * Includes slight ±1 16th-step forgiveness for human tap timing.
 */
function scoreRoleVector(queryVec, candVec) {
  const len = queryVec.length;
  let querySum = 0;
  let candSum = 0;
  let recallHits = 0;
  let precisionHits = 0;

  for (let i = 0; i < len; i++) {
    const q = queryVec[i];
    const c = candVec[i];
    querySum += q;
    candSum += c;

    if (q > 0) {
      const prev = candVec[(i - 1 + len) % len];
      const next = candVec[(i + 1) % len];
      const bestMatch = Math.max(c, Math.max(prev, next) * 0.25);
      recallHits += Math.min(q, bestMatch);
    }
    if (c > 0) {
      const prevQ = queryVec[(i - 1 + len) % len];
      const nextQ = queryVec[(i + 1) % len];
      const bestQ = Math.max(q, Math.max(prevQ, nextQ) * 0.25);
      precisionHits += Math.min(c, bestQ);
    }
  }

  if (querySum <= 0) return null;
  const recall = recallHits / querySum;
  const precision = candSum > 0 ? precisionHits / candSum : 0;
  return 0.68 * recall + 0.32 * precision;
}

/**
 * Ranks all rhythms in `rhythms` against the user's tapped 1-bar pattern.
 *
 * @param {Array} rhythms
 * @param {{ beats: number, bpm?: number, pattern: Record<string, Set<number>|Array<number>> }} query
 * @param {number} limit
 * @returns {Array<{ rhythm: object, sectionKey: string, score: number, matchPct: number }>}
 */
export function findMatchingRhythms(rhythms, query, limit = 14) {
  const queryBeats = query?.beats || 4;
  const querySteps = getStepsPerBar(queryBeats);
  const queryBpm = Number(query?.bpm) || 0;

  const activeRoles = [];
  const queryVectors = {};
  for (const role of T2F_ROLES) {
    const rawSteps = query?.pattern?.[role.id];
    const stepArr = rawSteps instanceof Set ? Array.from(rawSteps) : Array.isArray(rawSteps) ? rawSteps : [];
    const vec = new Float32Array(querySteps);
    let count = 0;
    for (const s of stepArr) {
      if (s >= 0 && s < querySteps) {
        vec[s] = 1;
        count++;
      }
    }
    queryVectors[role.id] = vec;
    if (count > 0) activeRoles.push(role);
  }

  if (activeRoles.length === 0) return [];

  const results = [];
  const varKeys = ['var1', 'var2', 'var3', 'var4'];

  for (const r of rhythms || []) {
    let bestScore = -1;
    let bestSecKey = 'var1';

    for (const secKey of varKeys) {
      const secObj = r.sections?.[secKey];
      if (!secObj || !secObj.notes?.length) continue;

      const { beats: secBeats, stepsPerBar: secSteps, vectors: candVectors } = buildSectionRoleVectors(secObj);
      const meterMatch = secBeats === queryBeats;

      let weightedSum = 0;
      let totalWeight = 0;

      for (const role of activeRoles) {
        let candVec = candVectors[role.id];
        if (secSteps !== querySteps) {
          // Resample candidate steps proportionally when meter differs
          const resampled = new Float32Array(querySteps);
          for (let i = 0; i < secSteps; i++) {
            if (candVec[i] > 0) {
              const mapped = Math.min(querySteps - 1, Math.round((i / secSteps) * querySteps));
              resampled[mapped] = Math.max(resampled[mapped], candVec[i]);
            }
          }
          candVec = resampled;
        }
        const roleScore = scoreRoleVector(queryVectors[role.id], candVec);
        if (roleScore !== null) {
          weightedSum += roleScore * role.weight;
          totalWeight += role.weight;
        }
      }

      if (totalWeight <= 0) continue;
      let score = weightedSum / totalWeight;

      // Meter match is critical for musical feel (e.g. 6/8 vs 4/4 vs 2/4)
      if (!meterMatch) {
        score *= 0.4;
      }

      // Subtle tempo closeness tie-breaker (up to +0.05)
      if (queryBpm >= 40 && Number.isFinite(Number(r.bpm))) {
        const diff = Math.abs(Number(r.bpm) - queryBpm);
        if (diff <= 20) {
          score += (1 - diff / 20) * 0.05;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestSecKey = secKey;
      }
    }

    if (bestScore > 0.05) {
      const matchPct = Math.max(1, Math.min(99, Math.round(bestScore * 100)));
      results.push({
        rhythm: r,
        sectionKey: bestSecKey,
        score: bestScore,
        matchPct
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}
