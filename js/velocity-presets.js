import { GM_DRUM_LANES, getStepsPerBar } from './storage.js';

export const VELOCITY_GRID_STEPS = 16;
export const VELOCITY_PRESET_OFF_ID = 'off';
export const VELOCITY_STEP_LABELS = [
  '1', 'e', '&', 'a',
  '2', 'e', '&', 'a',
  '3', 'e', '&', 'a',
  '4', 'e', '&', 'a'
];

const LS_CUSTOM_PRESETS_KEY = 'stagerhythm_vel_presets_v1';
const LS_ACTIVE_PRESET_KEY = 'stagerhythm_vel_active_v1';
const LS_AUTO_BALANCE_KEY = 'stagerhythm_vel_autobal_v1';
export const VELOCITY_BALANCE_ANCHOR_ID = 'ballad_soft';

// 6/8 (12 steps) -> maps compound 2-beat feel into the 16-step grid:
// step 0 = Beat 1 (grid 0), step 6 = Beat 2 backbeat (grid 4)
const METER_6_8_MAP = [0, 1, 2, 3, 2, 3, 4, 5, 6, 7, 6, 7];

const LANE_ALIASES = {
  hhp: 'hhc',
  crash1: 'crash',
  crash2: 'crash',
  splash: 'crash',
  china: 'crash',
  perc1: 'cowbell',
  perc2: 'tambourine',
  floor_tom2: 'tom3',
  snare_rimshot: 'snare',
  clap: 'rim'
};

export function clampVelocity(v, fallback = 90) {
  const num = Number(v);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(127, Math.round(num)));
}

export function normalizeLaneId(laneId) {
  if (!laneId) return '';
  return LANE_ALIASES[laneId] || laneId;
}

/**
 * Maps a bar-local step index from any supported meter (4/4, 3/4, 2/4, 5/4, 6/8)
 * onto the canonical 16-step velocity grid (0..15).
 */
export function mapStepToGrid16(stepInBar = 0, beats = 4) {
  const stepsPerBar = getStepsPerBar(beats);
  const safeStep = ((Math.round(stepInBar) % stepsPerBar) + stepsPerBar) % stepsPerBar;

  if (beats === 4) return safeStep % 16;
  if (beats === 2) return safeStep % 8;
  if (beats === 3) return safeStep % 12;
  if (beats === 5) return safeStep < 16 ? safeStep : 12 + (safeStep - 16);
  if (beats === 6) return METER_6_8_MAP[safeStep % 12];

  return Math.floor((safeStep / Math.max(1, stepsPerBar)) * 16) % 16;
}

/**
 * Curated built-in 15-lane x 16-step velocity formulas tuned to AD2 GM Live Kit layers:
 * - kick:    soft 1-65 | med 66-105 | hard 106-127
 * - snare:   ghost 1-45 | soft 46-80 | med 81-110 | hard 111-127
 * - rim:     soft 1-80 | hard 81-127
 * - hhc:     soft 1-55 | med 56-95 | hard 96-127
 * - hho:     soft 1-60 | med 61-100 | hard 101-127
 * - toms:    soft 1-60 | med 61-100 | hard 101-127
 * - crash:   med 1-85 | hard 86-127
 * - ride:    soft 1-60 | med 61-100 | hard 101-127
 * - cowbell/tambourine/shaker: soft 1-80 | hard 81-127
 * - congas/bongos: soft 1-60 | med 61-100 | hard 101-127
 */
function repeat4(a, b, c, d) {
  return [a, b, c, d, a, b, c, d, a, b, c, d, a, b, c, d];
}

function flat16(v) {
  return new Array(16).fill(v);
}

export const BUILTIN_VELOCITY_PRESETS = [
  {
    id: 'pop_live',
    name: 'Pop / Live Balanced',
    builtin: true,
    description: 'บาลานซ์สดสไตล์ Pop/Live: Kick จังหวะ 1-3 แน่น, Snare จังหวะ 2-4 ชัด, Hi-Hat เน้นตก-ยกนุ่มไม่บาดหู',
    grid: {
      //           1    e    &    a    2    e    &    a    3    e    &    a    4    e    &    a
      kick:       [114,  82,  92,  84, 102,  80,  90,  84, 108,  82,  94,  84, 102,  80,  92,  86],
      snare:      [ 88,  42,  74,  44, 108,  42,  76,  44,  86,  42,  74,  44, 108,  42,  78,  46],
      rim:        [ 70,  54,  62,  54,  78,  54,  64,  54,  70,  54,  62,  54,  78,  54,  64,  56],
      hhc:        [ 84,  44,  62,  42,  78,  44,  62,  42,  82,  44,  62,  42,  78,  44,  64,  46],
      hho:        [ 86,  64,  76,  64,  82,  64,  76,  64,  84,  64,  76,  64,  82,  64,  78,  66],
      tom1:       [ 96,  78,  88,  78,  94,  78,  86,  78,  96,  78,  88,  78,  94,  78,  88,  80],
      tom2:       [ 96,  78,  88,  78,  94,  78,  86,  78,  96,  78,  88,  78,  94,  78,  88,  80],
      tom3:       [ 98,  80,  90,  80,  96,  80,  88,  80,  98,  80,  90,  80,  96,  80,  90,  82],
      crash:      [ 94,  74,  82,  74,  84,  74,  80,  74,  88,  74,  82,  74,  84,  74,  82,  76],
      ride:       [ 82,  50,  64,  48,  76,  50,  64,  48,  80,  50,  64,  48,  76,  50,  66,  50],
      cowbell:    [ 78,  56,  68,  56,  74,  56,  68,  56,  78,  56,  68,  56,  74,  56,  70,  58],
      tambourine: [ 74,  50,  64,  48,  78,  50,  64,  48,  74,  50,  64,  48,  78,  50,  66,  50],
      congas:     [ 84,  58,  74,  58,  80,  58,  76,  58,  84,  58,  74,  58,  80,  58,  76,  60],
      conga_hi_m: [ 76,  52,  66,  52,  74,  52,  68,  52,  76,  52,  66,  52,  74,  52,  68,  54],
      conga_lo:   [ 86,  60,  76,  60,  82,  60,  78,  60,  86,  60,  76,  60,  82,  60,  78,  62],
      conga_lo_m: [ 76,  52,  66,  52,  74,  52,  68,  52,  76,  52,  66,  52,  74,  52,  68,  54],
      bongos:     [ 82,  56,  72,  56,  78,  56,  74,  56,  82,  56,  72,  56,  78,  56,  74,  58],
      bongo_hi_m: [ 74,  50,  64,  50,  72,  50,  66,  50,  74,  50,  64,  50,  72,  50,  66,  52],
      bongo_lo:   [ 84,  58,  74,  58,  80,  58,  76,  58,  84,  58,  74,  58,  80,  58,  76,  60],
      bongo_lo_m: [ 74,  50,  64,  50,  72,  50,  66,  50,  74,  50,  64,  50,  72,  50,  66,  52],
      shaker:     [ 72,  46,  62,  46,  68,  46,  62,  46,  72,  46,  62,  46,  68,  46,  64,  48],
      ching:      [ 78,  56,  68,  56,  76,  56,  68,  56,  78,  56,  68,  56,  76,  56,  70,  58],
      chub:       [ 82,  60,  72,  60,  80,  60,  72,  60,  82,  60,  72,  60,  80,  60,  74,  62],
      chab:       [ 74,  54,  68,  54,  72,  54,  68,  54,  74,  54,  68,  54,  72,  54,  70,  56],
      gong:       [ 88,  70,  76,  70,  80,  70,  76,  70,  84,  70,  76,  70,  80,  70,  78,  72]
    }
  },
  {
    id: 'rock_punchy',
    name: 'Rock / Punchy',
    builtin: true,
    description: 'หนักแน่นพุ่งหน้าเวที: Kick/Snare/Tom เข้าเลเยอร์ Hard เต็มแรง, Hi-Hat และ Crash ชัดเจน',
    grid: {
      //           1    e    &    a    2    e    &    a    3    e    &    a    4    e    &    a
      kick:       [122,  96, 104,  96, 112,  94, 104,  96, 118,  96, 106,  96, 112,  94, 106,  98],
      snare:      [102,  68,  92,  68, 122,  68,  94,  70, 100,  68,  92,  68, 122,  68,  96,  72],
      rim:        [ 84,  66,  74,  66,  94,  66,  76,  66,  84,  66,  74,  66,  94,  66,  76,  68],
      hhc:        [ 92,  66,  82,  64,  88,  66,  82,  64,  90,  66,  82,  64,  88,  66,  84,  68],
      hho:        [ 98,  78,  88,  78,  94,  78,  88,  78,  96,  78,  88,  78,  94,  78,  90,  80],
      tom1:       [112,  92, 104,  92, 108,  92, 102,  92, 112,  92, 104,  92, 110,  92, 106,  96],
      tom2:       [112,  92, 104,  92, 108,  92, 102,  92, 112,  92, 104,  92, 110,  92, 106,  96],
      tom3:       [114,  94, 106,  94, 110,  94, 104,  94, 114,  94, 106,  94, 112,  94, 108,  98],
      crash:      [112,  90,  98,  90, 102,  90,  96,  90, 106,  90,  98,  90, 102,  90,  98,  92],
      ride:       [ 94,  68,  82,  66,  90,  68,  82,  66,  92,  68,  82,  66,  90,  68,  84,  70],
      cowbell:    [ 92,  70,  82,  70,  88,  70,  82,  70,  92,  70,  82,  70,  88,  70,  84,  72],
      tambourine: [ 86,  64,  76,  64,  90,  64,  76,  64,  86,  64,  76,  64,  90,  64,  78,  66],
      congas:     [ 94,  72,  84,  72,  90,  72,  84,  72,  94,  72,  84,  72,  90,  72,  86,  74],
      conga_hi_m: [ 86,  64,  76,  64,  82,  64,  76,  64,  86,  64,  76,  64,  82,  64,  78,  66],
      conga_lo:   [ 96,  74,  86,  74,  92,  74,  86,  74,  96,  74,  86,  74,  92,  74,  88,  76],
      conga_lo_m: [ 86,  64,  76,  64,  82,  64,  76,  64,  86,  64,  76,  64,  82,  64,  78,  66],
      bongos:     [ 92,  70,  82,  70,  88,  70,  82,  70,  92,  70,  82,  70,  88,  70,  84,  72],
      bongo_hi_m: [ 84,  62,  74,  62,  80,  62,  74,  62,  84,  62,  74,  62,  80,  62,  76,  64],
      bongo_lo:   [ 94,  72,  84,  72,  90,  72,  84,  72,  94,  72,  84,  72,  90,  72,  86,  74],
      bongo_lo_m: [ 84,  62,  74,  62,  80,  62,  74,  62,  84,  62,  74,  62,  80,  62,  76,  64],
      shaker:     [ 80,  58,  72,  58,  78,  58,  72,  58,  80,  58,  72,  58,  78,  58,  74,  60],
      ching:      [ 88,  66,  78,  66,  86,  66,  78,  66,  88,  66,  78,  66,  86,  66,  80,  68],
      chub:       [ 92,  70,  82,  70,  90,  70,  82,  70,  92,  70,  82,  70,  90,  70,  84,  72],
      chab:       [ 84,  64,  76,  64,  82,  64,  76,  64,  84,  64,  76,  64,  82,  64,  78,  66],
      gong:       [ 98,  80,  86,  80,  90,  80,  86,  80,  94,  80,  86,  80,  90,  80,  88,  82]
    }
  },
  {
    id: 'funk_groove',
    name: 'Funk / Groove',
    builtin: true,
    description: 'กรูฟแน่นคม: Snare จังหวะ 2-4 กระชับ, ช่อง e/a เป็น Ghost Note ชัด, Hi-Hat 16th หนัก-เบาสลับมือ',
    grid: {
      //           1    e    &    a    2    e    &    a    3    e    &    a    4    e    &    a
      kick:       [116,  86,  96,  98, 102,  84,  96,  96, 112,  86,  98,  98, 104,  84,  96, 100],
      snare:      [ 84,  38,  72,  40, 114,  36,  74,  40,  84,  38,  72,  40, 114,  36,  76,  42],
      rim:        [ 72,  48,  64,  48,  82,  48,  64,  48,  72,  48,  64,  48,  82,  48,  66,  50],
      hhc:        [ 86,  40,  68,  38,  80,  40,  68,  38,  84,  40,  68,  38,  80,  40,  70,  42],
      hho:        [ 84,  58,  78,  58,  80,  58,  80,  58,  82,  58,  78,  58,  80,  58,  82,  62],
      tom1:       [ 96,  70,  86,  70,  94,  70,  86,  70,  96,  70,  86,  70,  94,  70,  88,  74],
      tom2:       [ 96,  70,  86,  70,  94,  70,  86,  70,  96,  70,  86,  70,  94,  70,  88,  74],
      tom3:       [ 98,  72,  88,  72,  96,  72,  88,  72,  98,  72,  88,  72,  96,  72,  90,  76],
      crash:      [ 92,  70,  80,  70,  84,  70,  78,  70,  88,  70,  80,  70,  84,  70,  80,  72],
      ride:       [ 82,  44,  68,  42,  78,  44,  68,  42,  80,  44,  68,  42,  78,  44,  70,  46],
      cowbell:    [ 84,  54,  74,  54,  78,  54,  74,  54,  84,  54,  74,  54,  78,  54,  76,  56],
      tambourine: [ 78,  46,  68,  46,  82,  46,  68,  46,  78,  46,  68,  46,  82,  46,  70,  48],
      congas:     [ 88,  56,  78,  58,  82,  56,  80,  58,  88,  56,  78,  58,  82,  56,  80,  60],
      conga_hi_m: [ 80,  50,  70,  52,  74,  50,  72,  52,  80,  50,  70,  52,  74,  50,  72,  54],
      conga_lo:   [ 90,  58,  80,  60,  84,  58,  82,  60,  90,  58,  80,  60,  84,  58,  82,  62],
      conga_lo_m: [ 80,  50,  70,  52,  74,  50,  72,  52,  80,  50,  70,  52,  74,  50,  72,  54],
      bongos:     [ 86,  54,  76,  56,  80,  54,  78,  56,  86,  54,  76,  56,  80,  54,  78,  58],
      bongo_hi_m: [ 78,  48,  68,  50,  72,  48,  70,  50,  78,  48,  68,  50,  72,  48,  70,  52],
      bongo_lo:   [ 88,  56,  78,  58,  82,  56,  80,  58,  88,  56,  78,  58,  82,  56,  80,  60],
      bongo_lo_m: [ 78,  48,  68,  50,  72,  48,  70,  50,  78,  48,  68,  50,  72,  48,  70,  52],
      shaker:     [ 76,  42,  66,  42,  72,  42,  66,  42,  76,  42,  66,  42,  72,  42,  68,  44],
      ching:      [ 80,  54,  70,  54,  76,  54,  70,  54,  80,  54,  70,  54,  76,  54,  72,  56],
      chub:       [ 84,  58,  74,  58,  80,  58,  74,  58,  84,  58,  74,  58,  80,  58,  76,  60],
      chab:       [ 76,  50,  68,  50,  72,  50,  68,  50,  76,  50,  68,  50,  72,  50,  70,  52],
      gong:       [ 88,  68,  76,  68,  80,  68,  76,  68,  84,  68,  76,  68,  80,  68,  78,  70]
    }
  },
  {
    id: 'ballad_soft',
    name: 'Ballad / Soft Acoustic',
    builtin: true,
    description: 'นุ่มละมุนเพลงช้า/อะคูสติก: เลเยอร์ Soft-Med อุ่นหู ไม่กระแทก Rimshot ไม้ชัดเจน Ride พลิ้ว',
    grid: {
      //           1    e    &    a    2    e    &    a    3    e    &    a    4    e    &    a
      kick:       [ 96,  66,  78,  66,  86,  64,  76,  66,  92,  66,  78,  66,  86,  64,  78,  68],
      snare:      [ 72,  34,  58,  34,  90,  34,  60,  36,  76,  34,  58,  34,  90,  34,  62,  36],
      rim:        [ 64,  48,  56,  48,  74,  48,  58,  48,  64,  48,  56,  48,  74,  48,  58,  50],
      hhc:        [ 64,  36,  50,  36,  60,  36,  50,  36,  62,  36,  50,  36,  60,  36,  52,  38],
      hho:        [ 68,  50,  60,  50,  64,  50,  60,  50,  66,  50,  60,  50,  64,  50,  62,  52],
      tom1:       [ 80,  62,  72,  62,  78,  62,  70,  62,  80,  62,  72,  62,  78,  62,  72,  64],
      tom2:       [ 80,  62,  72,  62,  78,  62,  70,  62,  80,  62,  72,  62,  78,  62,  72,  64],
      tom3:       [ 82,  64,  74,  64,  80,  64,  72,  64,  82,  64,  74,  64,  80,  64,  74,  66],
      crash:      [ 78,  60,  68,  60,  72,  60,  66,  60,  74,  60,  68,  60,  72,  60,  68,  62],
      ride:       [ 68,  40,  54,  40,  64,  40,  54,  40,  66,  40,  54,  40,  64,  40,  56,  42],
      cowbell:    [ 64,  46,  56,  46,  60,  46,  56,  46,  64,  46,  56,  46,  60,  46,  58,  48],
      tambourine: [ 62,  42,  52,  42,  66,  42,  52,  42,  62,  42,  52,  42,  66,  42,  54,  44],
      congas:     [ 70,  48,  60,  48,  66,  48,  62,  48,  70,  48,  60,  48,  66,  48,  62,  50],
      conga_hi_m: [ 64,  44,  54,  44,  60,  44,  56,  44,  64,  44,  54,  44,  60,  44,  56,  46],
      conga_lo:   [ 72,  50,  62,  50,  68,  50,  64,  50,  72,  50,  62,  50,  68,  50,  64,  52],
      conga_lo_m: [ 64,  44,  54,  44,  60,  44,  56,  44,  64,  44,  54,  44,  60,  44,  56,  46],
      bongos:     [ 68,  46,  58,  46,  64,  46,  60,  46,  68,  46,  58,  46,  64,  46,  60,  48],
      bongo_hi_m: [ 62,  42,  52,  42,  58,  42,  54,  42,  62,  42,  52,  42,  58,  42,  54,  44],
      bongo_lo:   [ 70,  48,  60,  48,  66,  48,  62,  48,  70,  48,  60,  48,  66,  48,  62,  50],
      bongo_lo_m: [ 62,  42,  52,  42,  58,  42,  54,  42,  62,  42,  52,  42,  58,  42,  54,  44],
      shaker:     [ 60,  38,  50,  38,  56,  38,  50,  38,  60,  38,  50,  38,  56,  38,  52,  40],
      ching:      [ 66,  46,  56,  46,  64,  46,  56,  46,  66,  46,  56,  46,  64,  46,  58,  48],
      chub:       [ 70,  50,  60,  50,  68,  50,  60,  50,  70,  50,  60,  50,  68,  50,  62,  52],
      chab:       [ 62,  44,  54,  44,  60,  44,  54,  44,  62,  44,  54,  44,  60,  44,  56,  46],
      gong:       [ 76,  58,  64,  58,  68,  58,  64,  58,  72,  58,  64,  58,  68,  58,  66,  60]
    }
  },
  {
    id: 'lukthung_samcha',
    name: 'ลูกทุ่ง / สามช่า (Upbeat)',
    builtin: true,
    description: 'เด้งสนุกสไตล์ไทย: เน้นจังหวะยก (&) ของ Hi-Hat, Cowbell, Congas/Bongos และ Kick-Snare แน่นกระชับ',
    grid: {
      //           1    e    &    a    2    e    &    a    3    e    &    a    4    e    &    a
      kick:       [116,  90, 106,  92, 108,  88, 104,  92, 116,  90, 106,  92, 108,  88, 106,  94],
      snare:      [ 92,  50,  86,  52, 112,  50,  88,  54,  92,  50,  86,  52, 112,  50,  90,  56],
      rim:        [ 76,  58,  78,  58,  86,  58,  78,  58,  76,  58,  78,  58,  86,  58,  80,  60],
      hhc:        [ 76,  48,  88,  48,  74,  48,  88,  48,  76,  48,  88,  48,  74,  48,  90,  50],
      hho:        [ 82,  66,  92,  66,  80,  66,  92,  66,  82,  66,  92,  66,  80,  66,  94,  68],
      tom1:       [ 98,  80,  94,  80,  96,  80,  94,  80,  98,  80,  94,  80,  98,  80,  96,  84],
      tom2:       [ 98,  80,  94,  80,  96,  80,  94,  80,  98,  80,  94,  80,  98,  80,  96,  84],
      tom3:       [100,  82,  96,  82,  98,  82,  96,  82, 100,  82,  96,  82, 100,  82,  98,  86],
      crash:      [ 98,  78,  88,  78,  88,  78,  86,  78,  94,  78,  88,  78,  88,  78,  88,  80],
      ride:       [ 78,  52,  84,  52,  76,  52,  84,  52,  78,  52,  84,  52,  76,  52,  86,  54],
      cowbell:    [ 84,  62,  96,  62,  82,  62,  96,  62,  84,  62,  96,  62,  82,  62,  98,  64],
      tambourine: [ 76,  54,  88,  54,  80,  54,  88,  54,  76,  54,  88,  54,  80,  54,  90,  56],
      congas:     [ 86,  64,  92,  66,  84,  64,  94,  66,  86,  64,  92,  66,  84,  64,  94,  68],
      conga_hi_m: [ 78,  56,  84,  58,  76,  56,  86,  58,  78,  56,  84,  58,  76,  56,  86,  60],
      conga_lo:   [ 88,  66,  94,  68,  86,  66,  96,  68,  88,  66,  94,  68,  86,  66,  96,  70],
      conga_lo_m: [ 78,  56,  84,  58,  76,  56,  86,  58,  78,  56,  84,  58,  76,  56,  86,  60],
      bongos:     [ 84,  62,  90,  64,  82,  62,  92,  64,  84,  62,  90,  64,  82,  62,  92,  66],
      bongo_hi_m: [ 76,  54,  82,  56,  74,  54,  84,  56,  76,  54,  82,  56,  74,  54,  84,  58],
      bongo_lo:   [ 86,  64,  92,  66,  84,  64,  94,  66,  86,  64,  92,  66,  84,  64,  94,  68],
      bongo_lo_m: [ 76,  54,  82,  56,  74,  54,  84,  56,  76,  54,  82,  56,  74,  54,  84,  58],
      shaker:     [ 68,  48,  80,  48,  66,  48,  80,  48,  68,  48,  80,  48,  66,  48,  82,  50],
      ching:      [ 84,  58,  76,  58,  84,  58,  76,  58,  84,  58,  76,  58,  84,  58,  78,  60],
      chub:       [ 88,  62,  80,  62,  88,  62,  80,  62,  88,  62,  80,  62,  88,  62,  82,  64],
      chab:       [ 76,  56,  88,  56,  76,  56,  88,  56,  76,  56,  88,  56,  76,  56,  90,  58],
      gong:       [ 94,  72,  80,  72,  84,  72,  80,  72,  90,  72,  80,  72,  84,  72,  82,  74]
    }
  },
  {
    id: 'studio_flat',
    name: 'Studio Flat (คงที่ทุกช่อง)',
    builtin: true,
    description: 'ค่าคงที่บาลานซ์ทุกช่องกริดต่อชิ้นกลอง เหมาะสำหรับคุมความดังให้นิ่งสนิททุกเพลง',
    grid: {
      kick:       flat16(108),
      snare:      flat16(104),
      rim:        flat16(76),
      hhc:        flat16(72),
      hho:        flat16(78),
      tom1:       flat16(94),
      tom2:       flat16(94),
      tom3:       flat16(96),
      crash:      flat16(90),
      ride:       flat16(76),
      cowbell:    flat16(74),
      tambourine: flat16(72),
      congas:     flat16(78),
      conga_hi_m: flat16(72),
      conga_lo:   flat16(80),
      conga_lo_m: flat16(72),
      bongos:     flat16(76),
      bongo_hi_m: flat16(70),
      bongo_lo:   flat16(78),
      bongo_lo_m: flat16(70),
      shaker:     flat16(66),
      ching:      flat16(74),
      chub:       flat16(78),
      chab:       flat16(72),
      gong:       flat16(84)
    }
  }
];

export function cloneVelocityGrid(grid = {}) {
  const safeGrid = (grid && typeof grid === 'object') ? grid : {};
  const out = {};
  const fallback = BUILTIN_VELOCITY_PRESETS[0].grid;
  GM_DRUM_LANES.forEach((lane) => {
    const src = Array.isArray(safeGrid[lane.id]) ? safeGrid[lane.id] : fallback[lane.id];
    out[lane.id] = Array.from({ length: VELOCITY_GRID_STEPS }, (_, idx) =>
      clampVelocity(src?.[idx], fallback[lane.id][idx])
    );
  });
  return out;
}

export function cloneVelocityPreset(preset) {
  if (!preset) return null;
  return {
    id: preset.id,
    name: preset.name,
    builtin: Boolean(preset.builtin),
    description: preset.description || '',
    grid: cloneVelocityGrid(preset.grid)
  };
}

/**
 * Resolves the exact fixed velocity (1..127) for a drum hit at (laneId, stepInBar, beats).
 * Returns null if preset is null/undefined or is 'off'.
 */
export function resolvePresetVelocity(preset, laneId, stepInBar = 0, beats = 4) {
  if (!preset || preset.id === VELOCITY_PRESET_OFF_ID || !preset.grid) return null;
  const normLane = normalizeLaneId(laneId);
  const row = preset.grid[normLane];
  if (!Array.isArray(row) || row.length === 0) return null;
  const idx = mapStepToGrid16(stepInBar, beats);
  return clampVelocity(row[idx], 90);
}

export function loadCustomVelocityPresets() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && p.id !== VELOCITY_PRESET_OFF_ID)
      .map((p) => ({
        id: p.id,
        name: String(p.name || 'Custom Formula'),
        builtin: false,
        description: String(p.description || 'สูตรเวโลซิตี้กำหนดเอง'),
        grid: cloneVelocityGrid(p.grid)
      }));
  } catch {
    return [];
  }
}

export function saveCustomVelocityPresets(presets = []) {
  if (typeof localStorage === 'undefined') return;
  try {
    const clean = presets
      .filter((p) => p && !p.builtin && p.id && p.id !== VELOCITY_PRESET_OFF_ID)
      .map((p) => ({
        id: p.id,
        name: String(p.name || 'Custom Formula'),
        builtin: false,
        description: String(p.description || 'สูตรเวโลซิตี้กำหนดเอง'),
        grid: cloneVelocityGrid(p.grid)
      }));
    localStorage.setItem(LS_CUSTOM_PRESETS_KEY, JSON.stringify(clean));
  } catch {}
}

export function loadActiveVelocityPresetId() {
  if (typeof localStorage === 'undefined') return VELOCITY_PRESET_OFF_ID;
  try {
    return localStorage.getItem(LS_ACTIVE_PRESET_KEY) || VELOCITY_PRESET_OFF_ID;
  } catch {
    return VELOCITY_PRESET_OFF_ID;
  }
}

export function saveActiveVelocityPresetId(presetId) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_ACTIVE_PRESET_KEY, presetId || VELOCITY_PRESET_OFF_ID);
  } catch {}
}

export function getAllVelocityPresets(customPresets = []) {
  return [
    ...BUILTIN_VELOCITY_PRESETS.map(cloneVelocityPreset),
    ...customPresets.map(cloneVelocityPreset)
  ];
}

export function findVelocityPresetById(presetId, customPresets = []) {
  if (!presetId || presetId === VELOCITY_PRESET_OFF_ID) return null;
  const builtin = BUILTIN_VELOCITY_PRESETS.find((p) => p.id === presetId);
  if (builtin) return cloneVelocityPreset(builtin);
  const custom = customPresets.find((p) => p.id === presetId);
  return custom ? cloneVelocityPreset(custom) : null;
}

export function loadAutoBalanceEnabled() {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(LS_AUTO_BALANCE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function saveAutoBalanceEnabled(enabled) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_AUTO_BALANCE_KEY, enabled ? '1' : '0');
  } catch {}
}

function getRepresentativeLaneVelocity(row) {
  if (!Array.isArray(row) || row.length === 0) return 80;
  // RMS of the top 50% loudest steps captures primary hits (downbeats/backbeats)
  // without letting soft ghost notes skew the perceived channel loudness.
  const sorted = row.map((v) => clampVelocity(v, 80)).sort((a, b) => b - a);
  const topCount = Math.max(1, Math.ceil(sorted.length / 2));
  const top = sorted.slice(0, topCount);
  const sumSq = top.reduce((acc, v) => acc + v * v, 0);
  return Math.max(1, Math.sqrt(sumSq / top.length));
}

// Cymbals (crash/ride) cross into much louder acoustic wash layers above Ballad velocities,
// so they need stronger auto-balance attenuation on harder presets while keeping Ballad at 0.0 dB.
const LANE_BALANCE_PROFILE = {
  crash: { exp: 1.65, hardThreshold: 86, hardLayerPadDb: -2.2, minMult: 0.30 },
  ride:  { exp: 1.45, hardThreshold: 76, hardLayerPadDb: -1.0, minMult: 0.35 }
};

/**
 * Computes per-lane mixer auto-balance gain multipliers anchored to
 * `Ballad / Soft Acoustic` (`ballad_soft`), so switching Velocity Presets
 * preserves the acoustic mix balance without pieces jumping too loud or sinking.
 * Returns { [laneId]: { gainMult, db } }.
 */
export function computeVelocityBalanceTrims(
  preset,
  { anchorId = VELOCITY_BALANCE_ANCHOR_ID, enabled = true } = {}
) {
  const trims = {};
  const anchor = BUILTIN_VELOCITY_PRESETS.find((p) => p.id === anchorId) || BUILTIN_VELOCITY_PRESETS[0];
  const isActive = Boolean(enabled && preset && preset.id !== VELOCITY_PRESET_OFF_ID && preset.grid);

  GM_DRUM_LANES.forEach((lane) => {
    if (!isActive || preset.id === anchor.id) {
      trims[lane.id] = { gainMult: 1.0, db: 0 };
      return;
    }
    const refVel = getRepresentativeLaneVelocity(anchor.grid[lane.id]);
    const curVel = getRepresentativeLaneVelocity(preset.grid[lane.id]);
    const profile = LANE_BALANCE_PROFILE[lane.id];
    const exp = profile ? profile.exp : 1.15;
    const minMult = profile ? profile.minMult : 0.4;

    const peakVel = Math.max(...(preset.grid[lane.id] || [curVel]).map((v) => clampVelocity(v, curVel)));
    let rawMult = Math.pow(refVel / curVel, exp);
    if (profile && curVel > refVel && peakVel >= profile.hardThreshold) {
      rawMult *= Math.pow(10, profile.hardLayerPadDb / 20);
    }

    const gainMult = Math.round(Math.max(minMult, Math.min(1.6, rawMult)) * 10000) / 10000;
    const db = Math.round(20 * Math.log10(gainMult) * 10) / 10;
    trims[lane.id] = { gainMult, db: Object.is(db, -0) ? 0 : db };
  });

  return trims;
}

export function getVelocityTierClass(vel) {
  const v = clampVelocity(vel, 80);
  if (v <= 45) return 'vel-tier-ghost';
  if (v <= 75) return 'vel-tier-soft';
  if (v <= 105) return 'vel-tier-med';
  return 'vel-tier-hard';
}

// Keep helper exported for potential pattern-level tools
export { repeat4, flat16 };
