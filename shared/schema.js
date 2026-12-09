/**
 * Stage Rhythm Suite — Shared Data Schema (Common UX Standard, Layer 3)
 * ---------------------------------------------------------------------
 * มาตรฐานโครงสร้างข้อมูลที่ Rhythm Box และ SoulCiety ใช้ส่งต่อกัน
 * แนวคิด: "Stage Package" = ห่อข้อมูลที่ผู้ใช้ตั้งค่าไว้ในแอพหนึ่ง
 * แล้วส่งเป็นไฟล์ .json (ข้าม origin ได้ ไม่ต้อง same-origin) เพื่อเปิดใช้ในอีกแอพ
 *
 * ฟังก์ชันนี้เป็น pure — import ได้ทั้งใน Node (เทสต์) และ browser
 */

export const SCHEMA_VERSION = '1.0';
export const VELOCITY_GRID_SIZE = 16;

/** ขอบเขตความแรงเวโลซิตี้ที่ปลอดภัย (ตาม velocity-presets.js) */
export const VEL_MIN = 1;
export const VEL_MAX = 127;

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** เอาเลนออกมาเป็น array ความยาว 16 (เติมด้วย fallback ถ้าขาด) */
function normalizeGrid(rawGrid = {}, fallback = 90) {
  const out = {};
  if (rawGrid && typeof rawGrid === 'object' && !Array.isArray(rawGrid)) {
    for (const laneId of Object.keys(rawGrid)) {
      const arr = rawGrid[laneId];
      if (Array.isArray(arr) && arr.some((v) => Number.isFinite(Number(v)))) {
        out[laneId] = Array.from({ length: VELOCITY_GRID_SIZE }, (_, i) =>
          clampInt(arr[i], VEL_MIN, VEL_MAX, fallback)
        );
      }
    }
  }
  return out;
}

/**
 * ทำข้อมูล velocity preset ให้เป็นมาตรฐาน (รับจาก file/import/localStorage)
 * - ถ้าไม่มี id หรือไม่มี grid เลย => คืน null (ใช้ไม่ได้)
 * - import เป็น user preset เสมอ (builtin:false)
 */
export function normalizeVelocityPreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawId = raw.id;
  const id = (typeof rawId === 'string' && rawId.trim()) ? rawId.trim() : null;
  if (!id) return null;
  const grid = normalizeGrid(raw.grid);
  const hasGrid = Object.keys(grid).length > 0;
  if (!hasGrid) return null;
  return {
    id,
    name: String(raw.name || 'Imported Formula').slice(0, 60),
    builtin: false,
    description: String(raw.description || '').slice(0, 200),
    grid
  };
}

/** ห่อจุดตั้งค่าหลักให้เป็น "Stage Package" มาตรฐาน */
export function buildStagePackage(input = {}) {
  return {
    schema: 'stage-rhythm/schema',
    version: SCHEMA_VERSION,
    exportedFrom: input.exportedFrom || 'rhythm-box',
    exportedAt: new Date().toISOString(),
    kit: input.kit && typeof input.kit === 'object'
      ? { id: String(input.kit.id || input.kit.name || ''), name: String(input.kit.name || input.kit.id || '') }
      : null,
    velocityPreset: normalizeVelocityPreset(input.velocityPreset),
    masterDrumVol: Number.isFinite(input.masterDrumVol) ? clampInt(input.masterDrumVol * 100, 0, 150) / 100 : null,
    routes: input.routes && typeof input.routes === 'object' ? { ...input.routes } : {}
  };
}

/**
 * ตรวจ + ทำ package จากไฟล์ json string
 * คืน `{ ok:true, package }` หรือ `{ ok:false, error }`
 */
export function parseStagePackage(jsonText) {
  try {
    const raw = JSON.parse(jsonText);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'Package ต้องเป็น JSON object' };
    }
    const pkg = buildStagePackage({
      kit: raw.kit,
      velocityPreset: raw.velocityPreset,
      masterDrumVol: raw.masterDrumVol,
      routes: raw.routes,
      exportedFrom: raw.exportedFrom
    });
    if (!pkg.kit && !pkg.velocityPreset && pkg.masterDrumVol === null) {
      return { ok: false, error: 'Package ไม่มีข้อมูลที่ใช้ได้' };
    }
    return { ok: true, package: pkg };
  } catch (e) {
    return { ok: false, error: `JSON ไม่ถูกต้อง: ${e.message}` };
  }
}

/**
 * แมป velocity (1..127) เป็นระดับ layer ของ SoulCiety percussion sequencer
 * (0 = เงียบ, 1 = soft layer, 2 = med layer, 3 = hard layer) — Phase 3/5
 */
export function velocityToLayer(v) {
  const n = Number(v);
  if (!(n > 0)) return 0;
  if (n <= 48) return 1;
  if (n <= 90) return 2;
  return 3;
}

/**
 * เอา velocity preset grid ไปใส่เป็น steps (0..3) ของ instrument แต่ละตัว
 * คืนเป็น { [instrumentId]: Array<number> } ความยาว maxSteps
 * ใช้ฝั่ง SoulCiety ตอนรับ Stage Package และฝั่ง test
 */
export function presetGridToSteps(grid, instrumentIds, maxSteps = 32) {
  const out = {};
  if (!grid || typeof grid !== 'object' || !Array.isArray(instrumentIds)) return out;
  for (const id of instrumentIds) {
    const row = grid[id];
    if (Array.isArray(row)) {
      const steps = row.slice(0, maxSteps).map(velocityToLayer);
      while (steps.length < maxSteps) steps.push(0);
      out[id] = steps;
    }
  }
  return out;
}
