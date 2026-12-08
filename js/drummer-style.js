import { getStepsPerBar } from './storage.js';
import { getFillPattern, describeFillToken } from './fill-library.js';

export const DRUMMER_STYLES = {
  off: { id: 'off', name: 'Off (use raw placed pattern)', pocketMs: 0, swing: 50 },
  pop: { id: 'pop', name: 'Pop Drummer (clean, flowing, light ghost notes)', pocketMs: 5, swing: 50 },
  funk: { id: 'funk', name: 'Funk Drummer (tight groove, flowing ghosts)', pocketMs: 7, swing: 56 },
  rock: { id: 'rock', name: 'Rock Drummer (powerful, punchy)', pocketMs: 4, swing: 50 },
  lukthung: { id: 'lukthung', name: 'Lukthung / Samcha (syncopated upbeats)', pocketMs: 5, swing: 52 },
  jazz: { id: 'jazz', name: 'Jazz Swing (ride feather + snare comp)', pocketMs: 8, swing: 66 },
  bossa: { id: 'bossa', name: 'Bossa Nova (ride 8ths + cross-stick on 2/4)', pocketMs: 2, swing: 50 },
  shuffle: { id: 'shuffle', name: 'Blues / Half-Time Shuffle (triplet swing)', pocketMs: 6, swing: 70 },
  metal: { id: 'metal', name: 'Metal (heavy 8th kick + snare 2/4)', pocketMs: 2, swing: 50 },
  reggae: { id: 'reggae', name: 'Reggae One-Drop (kick on beat 3)', pocketMs: 8, swing: 50 },
  ska: { id: 'ska', name: 'Ska (upbeat hi-hat skank + rim/snare)', pocketMs: 4, swing: 54 },
  disco: { id: 'disco', name: 'Disco Four-on-the-Floor (kick every beat)', pocketMs: 3, swing: 50 },
  country: { id: 'country', name: 'Country Train Beat / Two-Beat', pocketMs: 6, swing: 58 },
  samba: { id: 'samba', name: 'Samba Batucada (lively latin)', pocketMs: 2, swing: 50 },
  salsa: { id: 'salsa', name: 'Salsa (clave + cascara)', pocketMs: 3, swing: 50 },
  hiphop: { id: 'hiphop', name: 'Hip-Hop Boom-Bap (kick 1/3 snare 2/4)', pocketMs: 6, swing: 58 },
  ballad: { id: 'ballad', name: 'Ballad Half-Time (snare on beat 3)', pocketMs: 7, swing: 50 },
  punk: { id: 'punk', name: 'Punk (fast, aggressive 8ths)', pocketMs: 2, swing: 50 },
  soul: { id: 'soul', name: 'Soul / Motown (soft backbeat)', pocketMs: 6, swing: 55 },
  waltz: { id: 'waltz', name: 'Waltz (3/4 um-pah-pah)', pocketMs: 2, swing: 50 },
  foxtrot: { id: 'foxtrot', name: 'Foxtrot / Quickstep (swing 8ths)', pocketMs: 4, swing: 60 },
  tango: { id: 'tango', name: 'Tango (habanera bass)', pocketMs: 2, swing: 50 },
  polka: { id: 'polka', name: 'Polka (oom-pah bounce)', pocketMs: 2, swing: 50 },
  house: { id: 'house', name: 'House / EDM (four-on-floor)', pocketMs: 2, swing: 50 },
  trap: { id: 'trap', name: 'Trap (half-time, 16th hats)', pocketMs: 2, swing: 50 },
  brush: { id: 'brush', name: 'Brush Ballad (subtle sweep)', pocketMs: 6, swing: 62 },
  reggaeton: { id: 'reggaeton', name: 'Reggaeton / Dembow', pocketMs: 2, swing: 50 },
  march: { id: 'march', name: 'March (military), 2/4 feel', pocketMs: 2, swing: 50 },

  // ---- Thai genres ----
  bighin: { id: 'bighin', name: 'Bighin (Beguine)', pocketMs: 3, swing: 50 },
  bolero: { id: 'bolero', name: 'Borelo / Bolero (slow Latin)', pocketMs: 5, swing: 50 },
  isan: { id: 'isan', name: 'Isan / Molam (2/4)', pocketMs: 4, swing: 50 },
  samcha: { id: 'samcha', name: 'Sam Cha relaxed (สามช่าสบาย ๆ)', pocketMs: 4, swing: 52 },
  samcha_e: { id: 'samcha_e', name: 'Sam Cha energetic (สามช่ามันส์)', pocketMs: 3, swing: 52 },
  ramwong: { id: 'ramwong', name: 'Ramwong 2/4', pocketMs: 3, swing: 50 },
  mayong: { id: 'mayong', name: 'Ma Yong / Offbeat (2/4)', pocketMs: 2, swing: 50 },
  talung: { id: 'talung', name: 'Talung', pocketMs: 4, swing: 52 },
  guaracha: { id: 'guaracha', name: 'Guaracha', pocketMs: 2, swing: 50 }
};

// ===== SAMPLER-FIT VELOCITY & MICRO-TIMING (natural, position-aware) =====
// Per-lane velocity range per a natural sampler: kick is the floor, hats are light unless
// they sit on a downbeat/offbeat, crash only where placed, toms cascade downward.
const LANE_VEL = {
  kick:  { min: 98,  max: 124, accent: 6  },
  snare: { min: 86,  max: 121, accent: 6, back: 10 },
  rim:   { min: 76,  max: 106, accent: 4 },
  hhc:   { min: 46,  max: 96,  accent: 10, anti: 7 },
  hho:   { min: 58,  max: 100, accent: 8 },
  ride:  { min: 52,  max: 98,  accent: 9, anti: 6 },
  crash: { min: 102, max: 124, accent: 3 },
  tom1:  { min: 92,  max: 120, accent: 5 },
  tom2:  { min: 90,  max: 120, accent: 5 },
  tom3:  { min: 88,  max: 120, accent: 5 },
  cowbell: { min: 66,  max: 96,  accent: 6 },
  tambourine: { min: 62, max: 94, accent: 6 },
  congas: { min: 64, max: 98, accent: 6 },
  bongos: { min: 60, max: 94, accent: 6 },
  shaker: { min: 58, max: 90, accent: 6 }
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function feelForStyle(styleId) {
  if (['waltz', 'brush', 'ballad', 'jazz', 'bossa', 'salsa', 'samba', 'soul', 'country', 'foxtrot', 'tango', 'polka', 'bolero', 'bighin'].includes(styleId)) return 'soft';
  if (['rock', 'metal', 'punk', 'house', 'disco', 'trap', 'reggaeton', 'march', 'lukthung', 'isan', 'ramwong', 'mayong', 'guaracha', 'samcha_e'].includes(styleId)) return 'hard';
  return 'normal';
}

// Final stage applied to every auto-generated pattern/fill. It does NOT move notes;
// it rebalances velocity and adds just-enough micro-timing so each hit sits naturally
// for the sampler and the style (soft vs hard feel), instead of random loud hits.
function smartSamplerFit(notes = [], o = {}) {
  const beats = o.beats || 4;
  const density = o.density || 0.65;
  const styleId = o.styleId || 'pop';
  const pocketMs = o.pocketMs || 0;
  const stepsPerBar = getStepsPerBar(beats);
  const beatInterval = beats === 6 ? 2 : 4;
  const velScale = feelForStyle(styleId) === 'soft' ? 0.9 : feelForStyle(styleId) === 'hard' ? 1.0 : 0.97;

  return notes.map((n) => {
    const local = n.step % stepsPerBar;
    const downbeat = local % beatInterval === 0;
    const offbeat = beatInterval === 4 ? local % 4 === 2 : local % 2 === 1;
    const weak16 = beatInterval === 4 && local % 2 === 1;
    const backSnare = beats === 6 ? local === 6 : (local === 4 || local === 12);
    const c = LANE_VEL[n.laneId] || { min: 60, max: 100, accent: 6, anti: 5 };

    let vel = Math.round(clamp(n.vel || 100, c.min, c.max));

    if (n.laneId === 'hhc' || n.laneId === 'hho' || n.laneId === 'ride' || n.laneId === 'tambourine' || n.laneId === 'shaker') {
      if (downbeat) vel = Math.round(vel + (c.accent || 0));
      else if (offbeat) vel = Math.round(vel + Math.round((c.accent || 0) * 0.7));
      else if (weak16) vel = Math.round(vel - (c.anti || 0));
    } else if (n.laneId === 'snare') {
      if (backSnare) {
        vel = Math.max(vel, c.min + (c.back || 0));
      } else if (vel >= 107 && vel <= 111) {
        // Keep rolling snare fill hits off the med(110)/hard(111) layer boundary
        // so per-hit jitter can't randomly flip the sample layer.
        vel = 114;
      }
    } else if (n.laneId === 'tom1' || n.laneId === 'tom2' || n.laneId === 'tom3') {
      // Toms switch med->hard at velocity 101 in the kit. Nudge hits that would
      // land inside the dead zone into a clear layer, so a descending fill keeps
      // a smooth med->hard crescendo instead of flapping samples between layers.
      if (vel >= 96 && vel <= 106) vel = vel >= 101 ? 109 : 90;
      else if (vel > 106) vel = Math.max(vel, 109);
    } else if (n.laneId === 'kick') {
      if (downbeat) vel = Math.round(vel + 4);
    }

    if (n.isGhost) vel = Math.min(vel, 74);

    vel = Math.round(clamp(vel * velScale, 34, 127));
    vel = clamp(vel + randInt(-3, 3), 34, 127);

    // Preserve intentional musical micro-timing (pocketMs, laid-back snare, pushed hats,
    // Thai upbeat bounce) instead of wiping it to zero, clamped to a tight musical window.
    const off = Number.isFinite(n.offsetMs) ? clamp(Math.round(n.offsetMs), -12, 14) : 0;

    return { ...n, vel, offsetMs: off };
  });
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function hasNoteAt(notes, laneId, step) {
  return notes.some((n) => n.laneId === laneId && n.step === step);
}

function pushUniqueNote(notes, note) {
  if (hasNoteAt(notes, note.laneId, note.step)) return;
  notes.push({
    step: note.step,
    laneId: note.laneId,
    vel: Math.max(20, Math.min(127, Math.round(note.vel))),
    offsetMs: note.offsetMs || 0,
    isGhost: Boolean(note.isGhost),
    ...(note.flam ? { flam: note.flam } : {})
  });
}

export function buildDrummerPattern(
  baseNotes = [],
  styleId = 'funk',
  beats = 4,
  density = 0.65,
  replaceBase = false,
  bars = 1
) {
  const stepsPerBar = getStepsPerBar(beats);
  const totalSteps = stepsPerBar * Math.max(1, bars);
  const styleCfg = DRUMMER_STYLES[styleId] || DRUMMER_STYLES.pop;
  const result = replaceBase
    ? []
    : baseNotes.map((n) => ({ ...n, offsetMs: n.offsetMs || 0 }));

  const is68 = beats === 6;
  const isWaltz = beats === 3;
  const is54 = beats === 5;
  const is2 = beats === 2;

  if (replaceBase) {
    for (let s = 0; s < totalSteps; s++) {
      const local = s % stepsPerBar;

      if (is68) {
        if (local % 2 === 0) {
          const accent = local === 0 ? 112 : local === 6 ? 100 : 78;
          pushUniqueNote(result, {
            step: s,
            laneId: styleId === 'rock' ? 'ride' : 'hhc',
            vel: accent + randInt(-5, 5),
            offsetMs: -1
          });
        }
        if (local === 0 || (density >= 0.5 && local === 4) || (density >= 0.75 && local === 10)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(108, 124), offsetMs: 0 });
        }
        if (local === 6) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 124), offsetMs: styleCfg.pocketMs });
        }
        continue;
      }

      if (isWaltz) {
        // 3/4 waltz "um-pah-pah": kick on 1, rim cross-stick on 2 & 3, hat/ride pulse per beat
        if (local % 4 === 0) {
          pushUniqueNote(result, {
            step: s,
            laneId: styleId === 'jazz' ? 'ride' : 'hhc',
            vel: local === 0 ? randInt(98, 108) : randInt(72, 84),
            offsetMs: -1
          });
        }
        if (local === 0 || (density >= 0.6 && local === 8)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(106, 118), offsetMs: 0 });
        }
        if (local === 4 || local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(88, 100), offsetMs: 3 });
        }
        continue;
      }

      if (is54) {
        // 5/4 (20 steps): kick 1/3/4, snare 2/5, hat 8ths
        if (local % 2 === 0) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: local % 4 === 0 ? randInt(98, 110) : randInt(74, 86),
            offsetMs: -1
          });
        }
        if (local === 0 || local === 8 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 124), offsetMs: 0 });
        }
        if (local === 4 || local === 16) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(114, 124), offsetMs: styleCfg.pocketMs });
        }
        continue;
      }

      if (is2) {
        // Thai two-beat styles (Ramwong, Isan/Molam, Ma Yong, Guaracha): 8 steps per bar.
        const isThai8 = local % 2 === 0;
        if (styleId === 'ramwong') {
          if (isThai8) pushUniqueNote(result, { step: s, laneId: 'hhc', vel: local % 4 === 0 ? randInt(96, 104) : randInt(74, 84), offsetMs: 0 });
          if (local === 0 || local === 6) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local === 4) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 120), offsetMs: 0 });
          if (local === 2) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(52, 64), offsetMs: 0, isGhost: true });
        } else if (styleId === 'isan') {
          if (isThai8) pushUniqueNote(result, { step: s, laneId: 'hhc', vel: local % 4 === 0 ? randInt(100, 110) : randInt(78, 88), offsetMs: 0 });
          if (local === 0 || local === 4) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(116, 124), offsetMs: 0 });
          if (local === 2 || local === 6) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(106, 116), offsetMs: 0 });
        } else if (styleId === 'mayong') {
          if (isThai8) pushUniqueNote(result, { step: s, laneId: 'hhc', vel: local % 4 === 0 ? randInt(96, 104) : randInt(80, 90), offsetMs: 0 });
          if (local === 0 || local === 4) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local % 2 === 1) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(98, 112), offsetMs: 0 }); // offbeat bounce
        } else if (styleId === 'guaracha') {
          if (isThai8) pushUniqueNote(result, { step: s, laneId: 'hhc', vel: local % 4 === 0 ? randInt(98, 108) : randInt(78, 88), offsetMs: 0 });
          if (local === 0 || local === 4) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local === 2 || local === 6) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(104, 116), offsetMs: 0 });
          if (local % 4 === 2) pushUniqueNote(result, { step: s, laneId: 'cowbell', vel: randInt(94, 106), offsetMs: 0 }); // cowbell
        } else {
          if (local === 0 || local === 4) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local === 2 || local === 6) pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(108, 118), offsetMs: 0 });
        }
        continue;
      }

      const isQuarter = local % 4 === 0;
      const isEighth = local % 2 === 0;

      if (styleId === 'rock') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(106, 118) : randInt(86, 98),
            offsetMs: -2
          });
        }
        if (local % 8 === 0 || local === stepsPerBar - 6) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(118, 127), offsetMs: 0 });
        }
        if (local % 8 === 4) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(118, 126), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'funk') {
        const stepJump = density >= 0.6 ? 1 : 2;
        if (local % stepJump === 0) {
          const accent = isQuarter ? 108 : local % 4 === 2 ? 92 : 68;
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: accent + randInt(-6, 6),
            offsetMs: -2
          });
        }
        if (local === 0 || local === 3 || local === 8 || (density > 0.5 && local === 11) || (density > 0.75 && local === 14)) {
          if (local < stepsPerBar) {
            pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(110, 124), offsetMs: 0 });
          }
        }
        if (local % 8 === 4) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(114, 124), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'lukthung') {
        if (isEighth) {
          const isOff = local % 4 === 2;
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isOff ? randInt(106, 118) : randInt(82, 94),
            offsetMs: isOff ? 2 : -1
          });
        }
        if (local % 8 === 0 || local % 8 === 6) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
        }
        if (local % 8 === 4) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 122), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'jazz') {
        // Authentic Jazz Ride "Spang-a-lang": 1, 2, &2, 3, 4, &4 (steps 0, 4, 6, 8, 12, 14).
        // Combined with swing=66 in the engine, steps 6 & 14 swing into true triplet skip-notes.
        if (local === 0 || local === 4 || local === 6 || local === 8 || local === 12 || local === 14) {
          const isSkip = local === 6 || local === 14;
          const isBack = local === 4 || local === 12;
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isBack ? randInt(94, 106) : isSkip ? randInt(72, 84) : randInt(82, 92),
            offsetMs: isSkip ? 2 : -1
          });
        }
        // Feathering Bass Drum: soft 4-on-the-floor pulse (felt more than heard)
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(44, 58), offsetMs: 0 });
        }
        // Crisp Hi-hat foot chick on beats 2 & 4
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(78, 92), offsetMs: 0 });
        }
        // Conversational Snare comping (varies across bars)
        const jazzBar = Math.floor(s / stepsPerBar) % 2;
        if (density >= 0.55 && ((jazzBar === 0 && (local === 6 || local === 14)) || (jazzBar === 1 && (local === 2 || local === 10)))) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(58, 76), offsetMs: 4 });
        }
      } else if (styleId === 'bossa') {
        // Smooth 8th-note Hi-hat / Ride pulse
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(82, 92) : randInt(64, 74),
            offsetMs: -1
          });
        }
        // Surdo-inspired Bossa Bass Drum: 1, &2, 3, &4 (steps 0, 6, 8, 14)
        if (local === 0 || local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(92, 104), offsetMs: 0 });
        }
        if (local === 6 || local === 14) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(74, 86), offsetMs: 1 });
        }
        // Authentic 2-bar Bossa Nova Clave (3-2) on Cross-Stick (rim):
        // Bar 1 (3-side): 1, &2, 4 (0, 6, 12) | Bar 2 (2-side): &1, 3 (2, 8)
        const bossaBar = Math.floor(s / stepsPerBar) % 2;
        const bossaClave = bossaBar === 0 ? new Set([0, 6, 12]) : new Set([2, 8]);
        if (bossaClave.has(local)) {
          pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(86, 98), offsetMs: 2 });
        }
      } else if (styleId === 'shuffle') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(100, 112) : randInt(72, 84),
            offsetMs: -2
          });
        }
        if (local === 0 || local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(116, 124), offsetMs: styleCfg.pocketMs });
        }
        if (local === 14 && density >= 0.6) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(52, 66), offsetMs: 4, isGhost: true });
        }
      } else if (styleId === 'metal') {
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(104, 116), offsetMs: -1 });
        }
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'kick',
            vel: isQuarter ? randInt(118, 127) : randInt(100, 112),
            offsetMs: 0
          });
        }
        if (local % 8 === 4) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(124, 127), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'reggae') {
        // Authentic Reggae One-Drop: space on Beat 1, heavy Kick + Cross-Stick together on Beat 3 (step 8).
        // No 2 & 4 snare/rim backbeat clutter!
        if (isEighth) {
          const isOff = local % 4 === 2;
          if (isOff || density >= 0.6) {
            pushUniqueNote(result, {
              step: s,
              laneId: 'hhc',
              vel: isOff ? randInt(80, 92) : randInt(56, 68),
              offsetMs: isOff ? 3 : 0
            });
          }
        }
        if (local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(106, 118), offsetMs: 0 });
          pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(98, 110), offsetMs: 4 });
        }
      } else if (styleId === 'ska') {
        // Upbeat Ska: crisp accented offbeat hi-hat (& of every beat), driving kick 1 & 3, crisp rim/snare 2 & 4
        if (isEighth) {
          const isOff = local % 4 === 2;
          pushUniqueNote(result, {
            step: s,
            laneId: isOff && density >= 0.85 ? 'hho' : 'hhc',
            vel: isOff ? randInt(96, 108) : randInt(60, 72),
            offsetMs: isOff ? 2 : -1
          });
        }
        if (local === 0 || local === 8 || (density >= 0.75 && local === 14)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(108, 118), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, {
            step: s,
            laneId: density >= 0.65 ? 'snare' : 'rim',
            vel: randInt(104, 116),
            offsetMs: styleCfg.pocketMs
          });
        }
      } else if (styleId === 'disco') {
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local !== 0) {
            pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(70, 80), offsetMs: -1 });
          }
        }
        if (local % 4 === 2) {
          pushUniqueNote(result, { step: s, laneId: 'hho', vel: randInt(76, 90), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(114, 122), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'country') {
        // Authentic Country Train Beat: continuous 16th-note snare with crisp accents on beats 2 & 4
        // over an alternating Two-Beat Kick (1 & 3) and light Hi-hat on beats 2 & 4.
        const isBack = local === 4 || local === 12;
        pushUniqueNote(result, {
          step: s,
          laneId: 'snare',
          vel: isBack ? randInt(106, 116) : (local % 2 === 0 ? randInt(54, 66) : randInt(38, 48)),
          offsetMs: isBack ? styleCfg.pocketMs : 0,
          isGhost: !isBack
        });
        if (local === 0 || local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(108, 118), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(76, 86), offsetMs: -1 });
        }
      } else if (styleId === 'samba') {
        // Authentic Brazilian Samba: Surdo bass ostinato (1, a1, 2, a2, 3, a3, 4, a4)
        // with heavier 2 & 4 surdo pulse, Hi-hat foot on 2 & 4, and Partido Alto rimshot clave.
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isQuarter ? randInt(86, 96) : randInt(68, 78),
            offsetMs: -1
          });
        }
        if (local === 0 || local === 4 || local === 8 || local === 12) {
          const isTwoFour = local === 4 || local === 12;
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: isTwoFour ? randInt(104, 114) : randInt(88, 98), offsetMs: 0 });
        }
        if (local === 3 || local === 7 || local === 11 || local === 15) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(78, 88), offsetMs: 1 });
        }
        const sambaBar = Math.floor(s / stepsPerBar) % 2;
        const partidoAlto = sambaBar === 0 ? new Set([0, 3, 6, 10, 12]) : new Set([0, 3, 6, 10, 14]);
        if (partidoAlto.has(local)) {
          pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(86, 98), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(74, 84), offsetMs: 0 });
        }
      } else if (styleId === 'salsa') {
        // Authentic Afro-Cuban Salsa: Cascara-like Ride, Tumbao Bass (& of 2 and 4 = steps 6, 14),
        // and 3-2 / 2-3 Son Clave on Cowbell.
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isQuarter ? randInt(88, 98) : randInt(70, 80),
            offsetMs: -1
          });
        }
        // Tumbao bass drum (syncopated anticipation, NOT rock 1 & 3)
        if (local === 6 || local === 14) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(104, 116), offsetMs: 1 });
        }
        if (local === 12 && density >= 0.7) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(84, 94), offsetMs: 0 });
        }
        // Conga slap/open accents on 2 and 4&
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'congas', vel: randInt(88, 100), offsetMs: 1 });
        }
        // Authentic cowbell son-clave (3-side: 0, 6, 12 | 2-side: 4, 8)
        const salsaBarParity = Math.floor(s / stepsPerBar) % 2;
        const claveSet = salsaBarParity === 0 ? new Set([0, 6, 12]) : new Set([4, 8]);
        if (claveSet.has(local)) {
          pushUniqueNote(result, { step: s, laneId: 'cowbell', vel: randInt(96, 110), offsetMs: 0 });
        }
      } else if (styleId === 'hiphop') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(92, 104) : randInt(66, 76),
            offsetMs: local % 4 === 2 ? 5 : -1
          });
        }
        if (local === 0 || local === 8 || (density >= 0.6 && local === 10)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(116, 127), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(116, 124), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'ballad') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isQuarter ? randInt(82, 92) : randInt(62, 72),
            offsetMs: -1
          });
        }
        if (local === 0) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(100, 112), offsetMs: 0 });
          // Crash ONLY on Bar 1 Beat 1 — never on every single bar!
          if (s === 0) {
            pushUniqueNote(result, { step: s, laneId: 'crash', vel: randInt(88, 98), offsetMs: 0 });
          }
        }
        if (local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(104, 114), offsetMs: styleCfg.pocketMs });
        }
        if (local === 10 && density >= 0.5) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(86, 98), offsetMs: 0 });
        }
      } else if (styleId === 'punk') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(108, 118) : randInt(86, 96),
            offsetMs: -1
          });
        }
        if (local === 0 || local === 8 || (density >= 0.7 && local === 14)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(120, 127), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(120, 127), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'soul') {
        if (isEighth) {
          const isOff = local % 4 === 2;
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isOff ? randInt(88, 98) : randInt(74, 84),
            offsetMs: isOff ? 3 : -1
          });
        }
        if (local === 0 || local === 8 || local === 10) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(114, 122), offsetMs: styleCfg.pocketMs });
        }
      } else if (styleId === 'waltz') {
        // 4/4 fallback (real waltz is 3/4 via isWaltz above): light 3-beat pulse feel
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(88, 98) : randInt(66, 76),
            offsetMs: -1
          });
        }
        if (local === 0 || (density >= 0.6 && local === 8)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(104, 116), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(82, 94), offsetMs: 3 });
        }
      } else if (styleId === 'foxtrot') {
        if (isEighth) {
          const isOff = local % 4 === 2;
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isOff ? randInt(98, 108) : randInt(76, 86),
            offsetMs: -1
          });
        }
        if (local === 0 || local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(98, 112), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(108, 118), offsetMs: styleCfg.pocketMs });
        }
        if (density >= 0.6 && local % 8 === 6) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(60, 72), offsetMs: -1 });
        }
      } else if (styleId === 'tango') {
        const habanera = [0, 3, 4, 6, 8, 11, 12, 14];
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(64, 76), offsetMs: -1 });
        }
        if (habanera.includes(local)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(96, 112), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(64, 78), offsetMs: 4 });
        }
      } else if (styleId === 'polka') {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(104, 112) : randInt(82, 92),
            offsetMs: -2
          });
        }
        if (local === 0 || local === 8 || (density >= 0.7 && local === 14)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(110, 120), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 120), offsetMs: styleCfg.pocketMs });
        }
        if (density >= 0.75 && (local === 2 || local === 6 || local === 10 || local === 14)) {
          pushUniqueNote(result, { step: s, laneId: 'hho', vel: randInt(66, 78), offsetMs: 0 });
        }
      } else if (styleId === 'house') {
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(116, 127), offsetMs: 0 });
        }
        if (local % 4 === 2) {
          pushUniqueNote(result, { step: s, laneId: 'hho', vel: randInt(82, 94), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 120), offsetMs: styleCfg.pocketMs });
        }
        // Subtle 16th-note closed hi-hat ghost ticks framing the open hi-hat upbeats
        if (density >= 0.6 && local % 2 === 1) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(48, 60), offsetMs: -1 });
        }
      } else if (styleId === 'trap') {
        const roller = density >= 0.8;
        const inRoll = roller && local >= 4 && local <= 7;
        const hVel = inRoll ? randInt(28, 92) : randInt(44, 62);
        pushUniqueNote(result, { step: s, laneId: 'hhc', vel: hVel, offsetMs: -1 });
        if (local === 8) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(116, 124), offsetMs: styleCfg.pocketMs });
        }
        if (local === 0 || local === 10 || (density >= 0.7 && local === 11)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(118, 127), offsetMs: 0 });
        }
      } else if (styleId === 'brush') {
        if (local === 0 || local === 4 || local === 6 || local === 8 || local === 12 || local === 14) {
          const isSkip = local === 6 || local === 14;
          pushUniqueNote(result, {
            step: s,
            laneId: 'ride',
            vel: isSkip ? randInt(60, 72) : randInt(72, 84),
            offsetMs: isSkip ? 2 : -1
          });
        }
        if (local === 0 || (density >= 0.5 && local === 8)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(76, 88), offsetMs: 0 });
        }
        if (local === 4 || local === 12) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(58, 72), offsetMs: styleCfg.pocketMs });
        }
        if (density >= 0.6 && local === 10) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(44, 56), offsetMs: 5, isGhost: true });
        }
      } else if (styleId === 'reggaeton') {
        // Authentic Reggaeton Dembow: Kick on 1, 2, 3, 4 (0, 4, 8, 12) + Snare on a1, &2, a3, &4 (3, 6, 11, 14)
        if (isEighth) {
          const isOff = local % 4 === 2;
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isOff ? randInt(82, 92) : randInt(64, 74),
            offsetMs: isOff ? 2 : 0
          });
        }
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(114, 124), offsetMs: 0 });
        }
        if (local === 3 || local === 6 || local === 11 || local === 14) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(106, 118), offsetMs: 2 });
        }
      } else if (styleId === 'march') {
        if (isQuarter) {
          pushUniqueNote(result, { step: s, laneId: 'hhc', vel: randInt(70, 82), offsetMs: -1 });
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(92, 104), offsetMs: 0 });
        }
        if (isEighth) {
          const acc = local % 4 === 0 ? randInt(96, 110) : randInt(70, 82);
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: acc, offsetMs: 0 });
        }
      } else if (styleId === 'bighin' || styleId === 'bolero' || styleId === 'samcha' || styleId === 'samcha_e' || styleId === 'talung') {
        // Thai 4/4 styles
        const hatAll = styleId === 'samcha_e';
        if (hatAll || isEighth) {
          const q = local % 4;
          const accented = styleId === 'samcha' || styleId === 'samcha_e';
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: q === 0 ? randInt(96, 104) : (accented && q === 2) ? randInt(98, 108) : randInt(76, 86),
            offsetMs: 0
          });
        }
        if (styleId === 'bighin') {
          if (local === 0 || local === 8) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
          if (local === 6 || local === 14) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(92, 104), offsetMs: 0 });
          if (local === 4 || local === 12) pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(96, 108), offsetMs: 0 });
        } else if (styleId === 'bolero') {
          if (local === 0 || local === 8) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(104, 116), offsetMs: 0 });
          if (local === 6) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(88, 100), offsetMs: 0 });
          if (local === 4 || local === 12) pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(78, 90), offsetMs: 0 });
        } else if (styleId === 'samcha' || styleId === 'samcha_e') {
          // Authentic Thai Sam Cha: syncopated kick (1, &2, 3, &4), snare backbeat + cha-cha pickup,
          // upbeat open hi-hat bark and conga slap accents.
          if (local === 0 || local === 6 || local === 8 || local === 14) {
            pushUniqueNote(result, { step: s, laneId: 'kick', vel: (local === 0 || local === 8) ? randInt(112, 122) : randInt(98, 110), offsetMs: 0 });
          }
          if (local === 4 || local === 12) {
            pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(112, 122), offsetMs: 3 });
          }
          if (local === 2 || local === 10 || local === 14) {
            pushUniqueNote(result, { step: s, laneId: 'congas', vel: randInt(86, 98), offsetMs: 2 });
          }
          if (styleId === 'samcha_e' && local === 14) {
            pushUniqueNote(result, { step: s, laneId: 'hho', vel: randInt(88, 98), offsetMs: 2 });
          }
          if (styleId === 'samcha_e' && (local === 7 || local === 15)) {
            pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(56, 70), offsetMs: 2, isGhost: true });
          }
        } else {
          if (local === 0 || local === 8) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(104, 116), offsetMs: 0 });
          if (local === 10 || local === 14) pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(92, 104), offsetMs: 0 });
          if (local === 4 || local === 12) pushUniqueNote(result, { step: s, laneId: 'rim', vel: randInt(96, 108), offsetMs: 0 });
        }
      } else {
        if (isEighth) {
          pushUniqueNote(result, {
            step: s,
            laneId: 'hhc',
            vel: isQuarter ? randInt(100, 110) : randInt(76, 88),
            offsetMs: -2
          });
        }
        if (local % 8 === 0 || (local % 8 === 6 && density >= 0.45)) {
          pushUniqueNote(result, { step: s, laneId: 'kick', vel: randInt(112, 122), offsetMs: 0 });
        }
        if (local % 8 === 4) {
          pushUniqueNote(result, { step: s, laneId: 'snare', vel: randInt(110, 120), offsetMs: styleCfg.pocketMs });
        }
      }
    }
  }

  // Ghost notes belong only to styles that genuinely use them, and they should form
  // short musical "runs" feeding into the backbeat snare - not be scattered randomly
  // across odd 16th subdivisions (which made clean beats sound sloppy/unrealistic).
  const GHOST_PROFILE = {
    funk:      { capPerBar: 3, vel: [40, 60] },
    hiphop:    { capPerBar: 3, vel: [40, 56] },
    soul:      { capPerBar: 2, vel: [44, 62] },
    jazz:      { capPerBar: 2, vel: [42, 58] },
    shuffle:   { capPerBar: 2, vel: [44, 60] },
    brush:     { capPerBar: 2, vel: [40, 54] },
    lukthung:  { capPerBar: 2, vel: [44, 60] },
    reggaeton: { capPerBar: 1, vel: [42, 56] },
    pop:       { capPerBar: 1, vel: [36, 50] }
  };

  // Snare backbeat steps (in local subdivisions) for each meter.
  const snareBackbeats = is68 ? [6] : beats === 5 ? [4, 16] : beats === 4 ? [4, 12] : [];

  if (GHOST_PROFILE[styleId] && snareBackbeats.length) {
    const g = GHOST_PROFILE[styleId];
    const candidates = [];
    for (let bar = 0; bar < Math.max(1, bars); bar++) {
      const base = bar * stepsPerBar;
      snareBackbeats.forEach((bb) => {
        [bb - 2, bb - 1, bb + 1, bb + 2].forEach((localGhost) => {
          if (localGhost < 0 || localGhost >= stepsPerBar) return;
          if (localGhost % 4 === 0) return; // don't ghost onto a downbeat
          candidates.push(base + localGhost);
        });
      });
    }
    const cap = Math.max(1, Math.round(g.capPerBar * Math.max(1, bars) * (0.3 + density * 0.7)));
    const picked = [...candidates].sort(() => Math.random() - 0.5).slice(0, cap);
    picked.forEach((step) => {
      pushUniqueNote(result, {
        step,
        laneId: 'snare',
        vel: randInt(g.vel[0], g.vel[1]),
        offsetMs: styleCfg.pocketMs + randInt(0, 4),
        isGhost: true
      });
    });
  }

  if (density >= 0.5 && totalSteps >= 8) {
    const lastStep = totalSteps - 1;
    if (styleId === 'funk' || styleId === 'lukthung') {
      pushUniqueNote(result, {
        step: totalSteps - 2,
        laneId: 'hho',
        vel: randInt(88, 102),
        offsetMs: 0
      });
    }
    if (styleId === 'rock' && Math.random() < density) {
      pushUniqueNote(result, {
        step: lastStep,
        laneId: 'kick',
        vel: randInt(114, 124),
        offsetMs: 0
      });
    }
  }

  return smartSamplerFit(result, { beats, density, styleId, bars, pocketMs: styleCfg.pocketMs });
}

function alignKitLayerBoundaries(notes) {
  return notes.map((n) => {
    let v = n.vel;
    if (n.laneId === 'tom1' || n.laneId === 'tom2' || n.laneId === 'tom3') {
      if (v >= 96 && v <= 106) v = v >= 101 ? 109 : 90;
      else if (v > 106) v = Math.max(v, 109);
    } else if (n.laneId === 'snare' && !n.isGhost && v >= 107 && v <= 112) {
      v = 114;
    }
    return v === n.vel ? n : { ...n, vel: v };
  });
}

export function resolveDrummerFamily(styleId = 'pop') {
  const MAP = {
    waltz: 'waltz',
    foxtrot: 'jazz', brush: 'jazz', jazz: 'jazz', broadway: 'jazz', swing: 'jazz',
    shuffle: 'shuffle', blues: 'shuffle', shake: 'shuffle',
    bossa: 'latin', samba: 'latin', salsa: 'latin', bolero: 'latin', bighin: 'latin', tango: 'latin',
    reggaeton: 'reggaeton',
    reggae: 'reggae', ska: 'ska',
    polka: 'country', country: 'country',
    march: 'march',
    metal: 'metal', punk: 'rock', rock: 'rock', twist: 'rock', epic: 'rock',
    house: 'house', disco: 'house',
    trap: 'trap',
    hiphop: 'hiphop',
    soul: 'soul', funk: 'funk', 'r&b': 'soul',
    ballad: 'ballad', hollywood: 'ballad',
    samcha: 'thai', samcha_e: 'thai', lukthung: 'thai', talung: 'thai',
    ramwong: 'thai24', isan: 'thai24', mayong: 'thai24', mayawng: 'thai24', guaracha: 'thai24',
    pop: 'pop'
  };
  return MAP[styleId] || 'pop';
}

// Seeds a style-authentic groove pulse from step 0 up to startStep so that a fill
// triggered on Beat 1 or Beat 2 NEVER drops out into dead silence in the first half.
function addFillKeeperPrefix(notes, fam, rawStyleId, beats, stepsPerBar, startStep) {
  if (startStep <= 0) return;
  for (let s = 0; s < startStep; s++) {
    const local = s % stepsPerBar;
    if (beats === 6) {
      if (local % 2 === 0) {
        pushUniqueNote(notes, {
          step: s,
          laneId: fam === 'jazz' || fam === 'ballad' ? 'ride' : 'hhc',
          vel: local === 0 ? 102 : local === 6 ? 92 : 74,
          offsetMs: -1
        });
      }
      if (local === 0) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 112, offsetMs: 0 });
      if (local === 6) pushUniqueNote(notes, { step: s, laneId: rawStyleId === 'bossa' ? 'rim' : 'snare', vel: 108, offsetMs: 4 });
      continue;
    }
    if (beats === 3) {
      if (local % 4 === 0) {
        pushUniqueNote(notes, { step: s, laneId: fam === 'jazz' ? 'ride' : 'hhc', vel: local === 0 ? 96 : 76, offsetMs: -1 });
      }
      if (local === 0) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 108, offsetMs: 0 });
      if (local === 4 || local === 8) pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 88, offsetMs: 2 });
      continue;
    }
    if (beats === 2) {
      if (local % 2 === 0) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: local % 4 === 0 ? 96 : 78, offsetMs: -1 });
      if (local === 0 || (fam !== 'thai24' && local === 4)) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 112, offsetMs: 0 });
      if (rawStyleId === 'mayong' || fam === 'country') {
        if (local === 2 || local === 6) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 104, offsetMs: 0 });
      } else if (local === 4) {
        pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 110, offsetMs: 2 });
      }
      continue;
    }

    // 4/4 (and 5/4) genre-aware prefix
    const isQ = local % 4 === 0;
    const is8 = local % 2 === 0;
    if (fam === 'jazz') {
      if (local === 0 || local === 4 || local === 6 || local === 8 || local === 12) {
        pushUniqueNote(notes, { step: s, laneId: 'ride', vel: local % 4 === 2 ? 76 : 92, offsetMs: local % 4 === 2 ? 2 : -1 });
      }
      if (isQ) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 54, offsetMs: 0 });
      if (local === 4 || local === 12) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 84, offsetMs: 0 });
    } else if (fam === 'reggae' || fam === 'ska') {
      if (local % 4 === 2) {
        pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 94, offsetMs: 2 });
      } else if (isQ) {
        pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 64, offsetMs: 0 });
      }
      if (fam === 'ska') {
        if (local === 0 || local === 8) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 108, offsetMs: 0 });
        if (local === 4) pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 102, offsetMs: 2 });
      } else {
        if (local === 0) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 72, offsetMs: 0 });
        if (local === 8) {
          pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 112, offsetMs: 0 });
          pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 104, offsetMs: 3 });
        }
      }
    } else if (fam === 'latin') {
      if (is8) pushUniqueNote(notes, { step: s, laneId: 'ride', vel: isQ ? 88 : 72, offsetMs: -1 });
      if (local === 0 || local === 6 || local === 8) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: local === 6 ? 94 : 104, offsetMs: 0 });
      if (local === 4) pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 92, offsetMs: 2 });
    } else if (fam === 'reggaeton') {
      if (is8) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: isQ ? 86 : 72, offsetMs: 0 });
      if (isQ) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 });
      if (local === 3 || local === 6) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 108, offsetMs: 2 });
    } else if (fam === 'house') {
      if (isQ) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 });
      if (local % 4 === 2) pushUniqueNote(notes, { step: s, laneId: 'hho', vel: 88, offsetMs: 0 });
      if (local === 4) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 114, offsetMs: 2 });
    } else if (fam === 'trap') {
      pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: is8 ? 78 : 56, offsetMs: -1 });
      if (local === 0) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 120, offsetMs: 0 });
      if (local === 8) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 118, offsetMs: 2 });
    } else if (fam === 'thai') {
      if (is8) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: local % 4 === 2 ? 100 : 84, offsetMs: 0 });
      if (local === 0 || local === 6 || local === 8) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 });
      if (local === 4) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 114, offsetMs: 3 });
      if (local === 2) pushUniqueNote(notes, { step: s, laneId: 'congas', vel: 90, offsetMs: 1 });
    } else if (fam === 'country') {
      const isBack = local === 4 || local === 12;
      pushUniqueNote(notes, { step: s, laneId: 'snare', vel: isBack ? 110 : (is8 ? 58 : 44), offsetMs: 0, isGhost: !isBack });
      if (local === 0 || local === 8) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 112, offsetMs: 0 });
      if (isBack) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 80, offsetMs: -1 });
    } else if (fam === 'ballad') {
      if (is8) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: isQ ? 82 : 66, offsetMs: -1 });
      if (local === 0) pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 104, offsetMs: 0 });
      if (local === 4) pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 88, offsetMs: 3 });
      if (local === 8) pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 106, offsetMs: 5 });
    } else {
      // pop, rock, metal, funk, soul, shuffle, hiphop, march
      if (is8) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: isQ ? 96 : 76, offsetMs: -1 });
      if (local === 0 || local === 8 || (fam === 'metal' && is8)) {
        pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 });
      }
      if (local === 4 || local === 12) {
        pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 114, offsetMs: 4 });
      }
    }
  }
}

/**
 * Generates style-authentic Intros 1..4 across all meters.
 * Resolve Crash is ALWAYS placed at the very last step (totalSteps - 1), matching Fill mechanics.
 */
export function generateStyleIntro(styleId = 'pop', beats = 4, level = 1, bars = 1) {
  const stepsPerBar = getStepsPerBar(beats);
  const totalSteps = stepsPerBar * Math.max(1, bars);
  const endStep = totalSteps - 1;
  const lv = clamp(level, 1, 4);
  const fam = resolveDrummerFamily(styleId);
  const notes = [];

  if (beats === 6) {
    // 6/8 compound meter (12 steps: macro beats at 0 and 6)
    if (lv === 1) {
      [0, 2, 4, 6, 8, 10].forEach((s) => {
        pushUniqueNote(notes, { step: s, laneId: fam === 'jazz' ? 'hhc' : 'rim', vel: s === 0 ? 106 : s === 6 ? 96 : 76, offsetMs: 0 });
      });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 98, offsetMs: 0 });
    } else if (lv === 2) {
      [0, 2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: s === 0 ? 104 : 82, offsetMs: 0 }));
      pushUniqueNote(notes, { step: 6, laneId: 'kick', vel: 104, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 96, offsetMs: 2 });
      pushUniqueNote(notes, { step: 9, laneId: 'snare', vel: 64, offsetMs: 2, isGhost: true });
      pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 108, offsetMs: 0 });
      pushUniqueNote(notes, { step: 11, laneId: 'tom3', vel: 114, offsetMs: 0 });
    } else if (lv === 3) {
      [0, 2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 6 === 0 ? 96 : 76, offsetMs: -1 }));
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 108, offsetMs: 4 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 104, offsetMs: 0 });
      pushUniqueNote(notes, { step: 9, laneId: 'tom2', vel: 110, offsetMs: 0 });
      pushUniqueNote(notes, { step: 10, laneId: 'tom3', vel: 116, offsetMs: 0 });
      pushUniqueNote(notes, { step: 11, laneId: 'kick', vel: 114, offsetMs: 0 });
    } else {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
      [0, 4, 9].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
      [2, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'ride', vel: 88, offsetMs: -1 }));
      pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 116, offsetMs: 2 });
      pushUniqueNote(notes, { step: 7, laneId: 'snare', vel: 98, offsetMs: 2 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 10, laneId: 'tom2', vel: 116, offsetMs: 0 });
      pushUniqueNote(notes, { step: 11, laneId: 'tom3', vel: 120, offsetMs: 0 });
    }
  } else if (beats === 3) {
    // 3/4 Waltz / Swing Waltz (12 steps: beats at 0, 4, 8)
    const cym = fam === 'jazz' ? 'ride' : 'hhc';
    if (lv === 1) {
      [0, 4, 8].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: i === 0 ? 108 : 84, offsetMs: 0 }));
      pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 94, offsetMs: 2 });
    } else if (lv === 2) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 108, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: cym, vel: 94, offsetMs: -1 });
      pushUniqueNote(notes, { step: 4, laneId: 'rim', vel: 88, offsetMs: 2 });
      pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 102, offsetMs: 2 });
      pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 112, offsetMs: 2 });
    } else if (lv === 3) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
      [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: cym, vel: 92, offsetMs: -1 }));
      pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 98, offsetMs: 2 });
      pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 94, offsetMs: 2 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 110, offsetMs: 0 });
      pushUniqueNote(notes, { step: 10, laneId: 'tom3', vel: 116, offsetMs: 0 });
    } else {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 112, offsetMs: 0 });
      [0, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 96, offsetMs: 2 });
      pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 110, offsetMs: 2 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 9, laneId: 'tom2', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 10, laneId: 'tom3', vel: 120, offsetMs: 0 });
    }
  } else if (beats === 2) {
    // 2/4 (8 steps: beats at 0, 4) — Ramwong, Ma Yong, Isan, Polka, March, Trainbeat 2/4
    if (fam === 'thai24') {
      if (lv === 1) {
        pushUniqueNote(notes, { step: 0, laneId: 'rim', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 2, laneId: 'cowbell', vel: 88, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'rim', vel: 98, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 106, offsetMs: 2 });
      } else if (lv === 2) {
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 0, laneId: 'cowbell', vel: 96, offsetMs: 0 });
        pushUniqueNote(notes, { step: 2, laneId: 'congas', vel: 94, offsetMs: 1 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 106, offsetMs: 2 });
        pushUniqueNote(notes, { step: 5, laneId: 'snare', vel: 92, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom1', vel: 112, offsetMs: 0 });
      } else if (lv === 3) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
        [0, 2].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 90, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 98, offsetMs: 1 });
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 110, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom3', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'cowbell', vel: 98, offsetMs: 1 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
        [0, 3, 5].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 1, laneId: 'snare', vel: 96, offsetMs: 1 });
        pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 112, offsetMs: 1 });
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom2', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 7, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
    } else {
      // Polka / March / Country 2/4
      if (lv === 1) {
        [0, 4].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: i === 0 ? 108 : 92, offsetMs: 0 }));
        [6, 7].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 94 + i * 12, offsetMs: 0 }));
      } else if (lv === 2) {
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 96, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 108, offsetMs: 0 });
        pushUniqueNote(notes, { step: 5, laneId: 'snare', vel: 88, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 116, offsetMs: 0 });
      } else if (lv === 3) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 102, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 108, offsetMs: 0 });
        pushUniqueNote(notes, { step: 5, laneId: 'tom1', vel: 102, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom3', vel: 116, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 116, offsetMs: 0 });
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 }));
        [0, 1, 2].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 96 + i * 8, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 5, laneId: 'tom2', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
    }
  } else {
    // 4/4 (16 steps) & 5/4 (20 steps) — Genre-specific authentic intros!
    if (fam === 'thai') {
      // Authentic Sam Cha / Luk Thung stage intros
      if (lv === 1) {
        [0, 4, 8].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'cowbell', vel: i === 0 ? 104 : 88, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 106, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 116, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'kick', vel: 110, offsetMs: 0 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 96, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 6, laneId: 'congas', vel: 96, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 104, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 110, offsetMs: 2 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 114, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 118, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'cowbell', vel: 102, offsetMs: 2 });
      } else if (lv === 3) {
        [0, 2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 4 === 2 ? 102 : 84, offsetMs: 0 }));
        [0, 6, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 112, offsetMs: 3 });
        [2, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'congas', vel: 92, offsetMs: 2 }));
        pushUniqueNote(notes, { step: 9, laneId: 'snare', vel: 94, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 112, offsetMs: 2 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 13, laneId: 'tom2', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 120, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 116, offsetMs: 0 });
        [0, 6, 8, 13].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 }));
        [2, 6, 10, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'cowbell', vel: 100, offsetMs: 2 }));
        pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 102, offsetMs: 2 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 116, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 11, laneId: 'tom2', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 118, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 122, offsetMs: 0 });
      }
    } else if (fam === 'jazz' || fam === 'shuffle') {
      // Swung Ride / Hi-Hat Chick / Triplet-friendly 8th subdivisions (0, 2, 4, 6, 8, 10, 12, 14)
      if (lv === 1) {
        [4, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 92, offsetMs: 0 }));
        [0, 4, 6, 8, 12, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'ride', vel: s % 4 === 2 ? 76 : 94, offsetMs: s % 4 === 2 ? 2 : -1 }));
        pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 92, offsetMs: 4 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 88, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'hhc', vel: 86, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 94, offsetMs: 3 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 84, offsetMs: 3 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 102, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'kick', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 108, offsetMs: 3 });
      } else if (lv === 3) {
        [0, 4, 6, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'ride', vel: s === 6 ? 76 : 94, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'hhc', vel: 86, offsetMs: 0 });
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: fam === 'shuffle' ? 110 : 62, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 82, offsetMs: 4 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 100, offsetMs: 3 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 106, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 112, offsetMs: 2 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 108, offsetMs: 0 });
        [0, 6, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 108, offsetMs: 0 }));
        [4, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 90, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 92, offsetMs: 3 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 106, offsetMs: 3 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 108, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 104, offsetMs: 3 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom3', vel: 114, offsetMs: 2 });
      }
    } else if (fam === 'latin' || fam === 'reggaeton') {
      if (lv === 1) {
        [0, 6, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 96, offsetMs: 0 }));
        [0, 4, 8, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 76, offsetMs: -1 }));
        pushUniqueNote(notes, { step: 14, laneId: 'congas', vel: 98, offsetMs: 2 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'cowbell', vel: 94, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 6, laneId: 'kick', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'congas', vel: 96, offsetMs: 1 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 110, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: 'congas', vel: 104, offsetMs: 2 });
      } else if (lv === 3) {
        [0, 2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: fam === 'reggaeton' ? 'hhc' : 'ride', vel: 86, offsetMs: -1 }));
        [0, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 110, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 3, laneId: fam === 'reggaeton' ? 'snare' : 'rim', vel: 102, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 108, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'congas', vel: 100, offsetMs: 1 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 116, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
        [0, 6, 11, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
        [0, 6, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'cowbell', vel: 102, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 106, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'congas', vel: 100, offsetMs: 1 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
    } else if (fam === 'reggae' || fam === 'ska') {
      // Classic Reggae / Ska Timbale (High-Tom + Rimshot) upbeat pickup!
      if (lv === 1) {
        [2, 6, 10, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 92, offsetMs: 2 }));
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 88, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'rim', vel: 106, offsetMs: 3 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 90, offsetMs: 0 }));
        [2, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 92, offsetMs: 2 }));
        pushUniqueNote(notes, { step: 8, laneId: 'tom1', vel: 108, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 102, offsetMs: 2 });
        pushUniqueNote(notes, { step: 11, laneId: 'tom1', vel: 96, offsetMs: 2 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 114, offsetMs: 3 });
        pushUniqueNote(notes, { step: 14, laneId: 'kick', vel: 110, offsetMs: 0 });
      } else if (lv === 3) {
        [2, 6, 10].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 94, offsetMs: 2 }));
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom1', vel: 104, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'rim', vel: 108, offsetMs: 3 });
        pushUniqueNote(notes, { step: 11, laneId: 'snare', vel: 102, offsetMs: 3 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 114, offsetMs: 3 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom2', vel: 114, offsetMs: 2 });
      } else {
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 112, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom1', vel: 106, offsetMs: 2 });
        pushUniqueNote(notes, { step: 7, laneId: 'tom1', vel: 100, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 116, offsetMs: 3 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom2', vel: 112, offsetMs: 2 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 118, offsetMs: 3 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 118, offsetMs: 2 });
      }
    } else if (fam === 'house' || fam === 'trap' || fam === 'hiphop') {
      // Electronic & Urban Intros (NO cheesy 80s acoustic tom stairsteps!)
      if (lv === 1) {
        [0, 4, 8, 12].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: fam === 'house' ? 'hhc' : 'rim', vel: i === 0 ? 104 : 84, offsetMs: 0 }));
        if (fam === 'trap') {
          [12, 13, 14, 15].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 68 + i * 10, offsetMs: 0 }));
        } else {
          pushUniqueNote(notes, { step: 14, laneId: 'hho', vel: 92, offsetMs: 0 });
        }
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
        [2, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: fam === 'house' ? 'hho' : 'hhc', vel: 86, offsetMs: 0 }));
        [8, 10, 12, 13, 14].forEach((s, i) => {
          pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 84 + i * 8, offsetMs: 1 });
        });
      } else if (lv === 3) {
        if (fam === 'house') {
          [0, 4, 8, 10, 12, 13, 14].forEach((s, i) => {
            pushUniqueNote(notes, { step: s, laneId: 'kick', vel: Math.min(124, 104 + i * 3), offsetMs: 0 });
          });
          [8, 10, 12, 14].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 92 + i * 7, offsetMs: 0 }));
          pushUniqueNote(notes, { step: 6, laneId: 'hho', vel: 92, offsetMs: 0 });
        } else {
          // Trap / Hip-Hop stutter build
          [0, 7, 10].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 }));
          for (let s = 0; s < 12; s += 2) pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 80, offsetMs: 0 });
          [4, 12, 14, 15].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: i === 0 ? 110 : 94 + i * 8, offsetMs: 2 }));
        }
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
        [0, 4, 8, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 120, offsetMs: 0 }));
        for (let s = 8; s <= 14; s++) {
          pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 78 + (s - 8) * 6, offsetMs: 0 });
        }
        pushUniqueNote(notes, { step: 6, laneId: 'hho', vel: 96, offsetMs: 0 });
      }
    } else if (fam === 'funk' || fam === 'soul') {
      if (lv === 1) {
        [0, 2, 4, 6, 8, 10, 12, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 4 === 0 ? 96 : 74, offsetMs: -1 }));
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 110, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'hho', vel: 94, offsetMs: 0 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 94, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 7, laneId: 'snare', vel: 54, offsetMs: 4, isGhost: true });
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 9, laneId: 'snare', vel: 58, offsetMs: 4, isGhost: true });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 108, offsetMs: 4 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 110, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 118, offsetMs: 4 });
      } else if (lv === 3) {
        [0, 2, 4, 6, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 4 === 0 ? 98 : 76, offsetMs: -1 }));
        [0, 3, 8, 11].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 114, offsetMs: 5 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 106, offsetMs: 4 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 118, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 116, offsetMs: 0 });
        [0, 3, 8, 13].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 116, offsetMs: 4 });
        pushUniqueNote(notes, { step: 6, laneId: 'hho', vel: 96, offsetMs: 0 });
        pushUniqueNote(notes, { step: 9, laneId: 'snare', vel: 60, offsetMs: 4, isGhost: true });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 112, offsetMs: 3 });
        pushUniqueNote(notes, { step: 11, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
    } else if (fam === 'country' || fam === 'march') {
      if (lv === 1) {
        [0, 4, 8, 12].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: i === 0 ? 106 : 86, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 102, offsetMs: 0 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: 94, offsetMs: 0 }));
        [8, 9, 10, 11, 12, 14].forEach((s, i) => {
          const acc = s === 12 || s === 14;
          pushUniqueNote(notes, { step: s, laneId: 'snare', vel: acc ? 114 : 68 + i * 5, offsetMs: 0, isGhost: !acc });
        });
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 110, offsetMs: 0 });
      } else if (lv === 3) {
        [0, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 114, offsetMs: 0 }));
        for (let s = 0; s < 10; s++) {
          const acc = s === 4;
          pushUniqueNote(notes, { step: s, laneId: 'snare', vel: acc ? 112 : 54, offsetMs: 0, isGhost: !acc });
        }
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 110, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 118, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
        [0, 8, 12].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
        [4, 6, 8, 9, 10, 11].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: s % 2 === 0 ? 112 : 86, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
    } else if (fam === 'ballad') {
      if (lv === 1) {
        [0, 4, 8, 12].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'rim', vel: i === 0 ? 96 : 76, offsetMs: 0 }));
        [2, 6, 10, 14].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: 62, offsetMs: -1 }));
      } else if (lv === 2) {
        [0, 4, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'ride', vel: 82, offsetMs: -1 }));
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 96, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'rim', vel: 84, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 92, offsetMs: 3 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom1', vel: 98, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 106, offsetMs: 0 });
      } else if (lv === 3) {
        [0, 2, 4, 6, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 4 === 0 ? 84 : 66, offsetMs: -1 }));
        [0, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 102, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 104, offsetMs: 4 });
        pushUniqueNote(notes, { step: 11, laneId: 'tom1', vel: 98, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 104, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 112, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 104, offsetMs: 0 });
        [0, 6, 10].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 108, offsetMs: 0 }));
        [2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'ride', vel: 84, offsetMs: -1 }));
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 110, offsetMs: 4 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 110, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 116, offsetMs: 0 });
      }
    } else {
      // Pop / Rock / Metal
      const isHeavy = fam === 'rock' || fam === 'metal';
      if (lv === 1) {
        [0, 4, 8, 12].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: isHeavy ? 'hhc' : 'rim', vel: i === 0 ? 110 : 88, offsetMs: 0 }));
        if (isHeavy) pushUniqueNote(notes, { step: 14, laneId: 'snare', vel: 112, offsetMs: 0 });
      } else if (lv === 2) {
        [0, 4].forEach((s) => pushUniqueNote(notes, { step: s, laneId: isHeavy ? 'hhc' : 'rim', vel: 96, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 104, offsetMs: 2 });
        pushUniqueNote(notes, { step: 12, laneId: 'snare', vel: 114, offsetMs: 2 });
        pushUniqueNote(notes, { step: 14, laneId: isHeavy ? 'tom3' : 'snare', vel: 118, offsetMs: 0 });
      } else if (lv === 3) {
        [0, 2, 4, 6].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'hhc', vel: s % 4 === 0 ? 100 : 78, offsetMs: -1 }));
        [0, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 116, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 114, offsetMs: 3 });
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 110, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 120, offsetMs: 0 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 118, offsetMs: 0 });
        [0, 6, 8, 11].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 120, offsetMs: 0 }));
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 118, offsetMs: 2 });
        pushUniqueNote(notes, { step: 8, laneId: 'snare', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 9, laneId: 'snare', vel: 106, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom1', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 12, laneId: 'tom2', vel: 118, offsetMs: 0 });
        pushUniqueNote(notes, { step: 13, laneId: 'tom2', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 14, laneId: 'tom3', vel: 122, offsetMs: 0 });
      }
    }
  }

  // CRITICAL: Resolve Crash at the VERY LAST STEP of the intro bar (fires on Beat 1 of next bar)
  const crashVel = feelForStyle(styleId) === 'soft' ? 98 + lv * 4 : 108 + lv * 4;
  // Remove any existing crash at endStep before placing the authoritative resolve crash
  const filtered = notes.filter((n) => !(n.step === endStep && n.laneId === 'crash'));
  filtered.push({ step: endStep, laneId: 'crash', vel: clamp(crashVel, 92, 126), offsetMs: 0 });

  const fitted = smartSamplerFit(filtered, { beats, bars: Math.max(1, bars), density: 0.45 + lv * 0.14, styleId, pocketMs: 2 });
  return alignKitLayerBoundaries(fitted);
}

/**
 * Generates style-authentic Endings 1..4 across all meters.
 * Unlike Intros/Fills, Endings stop playback at the end of the bar, so the final
 * Crash + Kick MUST land cleanly on an in-bar musical beat and ring out naturally.
 */
export function generateStyleEnding(styleId = 'pop', beats = 4, level = 1, bars = 1) {
  const stepsPerBar = getStepsPerBar(beats);
  const lv = clamp(level, 1, 4);
  const fam = resolveDrummerFamily(styleId);
  const soft = feelForStyle(styleId) === 'soft';
  const notes = [];

  const finalCrashVel = soft ? 106 + lv * 3 : 116 + lv * 3;
  const finalKickVel = soft ? 108 + lv * 3 : 118 + lv * 2;

  if (beats === 6) {
    // 6/8 (12 steps: macro beats at 0 and 6)
    if (lv === 1) {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 2) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 110, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'hhc', vel: 92, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'hhc', vel: 74, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 106, offsetMs: 2 });
      pushUniqueNote(notes, { step: 6, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 6, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 3) {
      // Broad ritardando cadence landing on Beat 4 (step 6) or Beat 5 (step 8)
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 108, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 98, offsetMs: 4 });
      pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 104, offsetMs: 7 });
      pushUniqueNote(notes, { step: 6, laneId: 'tom2', vel: 110, offsetMs: 10 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom3', vel: 114, offsetMs: 12 });
      pushUniqueNote(notes, { step: 8, laneId: 'crash', vel: finalCrashVel, offsetMs: 12 });
      pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: finalKickVel, offsetMs: 12 });
    } else {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 106, offsetMs: 0 });
      pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 98, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 6, laneId: 'tom2', vel: 116, offsetMs: 0 });
      pushUniqueNote(notes, { step: 7, laneId: 'kick', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom3', vel: 118, offsetMs: 0 });
      pushUniqueNote(notes, { step: 9, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 9, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    }
  } else if (beats === 3) {
    // 3/4 (12 steps: beats at 0, 4, 8)
    if (lv === 1) {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 2) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 110, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 104, offsetMs: 2 });
      pushUniqueNote(notes, { step: 8, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 3) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 108, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 96, offsetMs: 4 });
      pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 104, offsetMs: 7 });
      pushUniqueNote(notes, { step: 6, laneId: 'tom2', vel: 110, offsetMs: 10 });
      pushUniqueNote(notes, { step: 8, laneId: 'tom3', vel: 114, offsetMs: 12 });
      pushUniqueNote(notes, { step: 8, laneId: 'crash', vel: finalCrashVel, offsetMs: 12 });
      pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: finalKickVel, offsetMs: 12 });
    } else {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 106, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 6, laneId: 'tom3', vel: 116, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    }
  } else if (beats === 2) {
    // 2/4 (8 steps: beats at 0, 4)
    if (lv === 1) {
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 2) {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: fam === 'thai24' ? 'cowbell' : 'hhc', vel: 94, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'snare', vel: 108, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 3) {
      pushUniqueNote(notes, { step: 0, laneId: 'snare', vel: 102, offsetMs: 2 });
      pushUniqueNote(notes, { step: 2, laneId: 'tom1', vel: 108, offsetMs: 6 });
      pushUniqueNote(notes, { step: 3, laneId: 'tom2', vel: 112, offsetMs: 9 });
      pushUniqueNote(notes, { step: 4, laneId: 'tom3', vel: 116, offsetMs: 12 });
      pushUniqueNote(notes, { step: 4, laneId: 'crash', vel: finalCrashVel, offsetMs: 12 });
      pushUniqueNote(notes, { step: 4, laneId: 'kick', vel: finalKickVel, offsetMs: 12 });
    } else {
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 116, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'snare', vel: 110, offsetMs: 0 });
      pushUniqueNote(notes, { step: 1, laneId: 'snare', vel: 102, offsetMs: 0 });
      pushUniqueNote(notes, { step: 2, laneId: 'tom1', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 3, laneId: 'tom3', vel: 118, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    }
  } else {
    // 4/4 (16 steps: beats at 0, 4, 8, 12)
    if (lv === 1) {
      // Clean Band Cut on Beat 1
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 2) {
      // Half-bar style tag stopping squarely on Beat 3 (step 8)
      if (fam === 'thai') {
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 2, laneId: 'congas', vel: 96, offsetMs: 1 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 114, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'cowbell', vel: 100, offsetMs: 1 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 110, offsetMs: 2 });
      } else if (fam === 'jazz' || fam === 'shuffle') {
        pushUniqueNote(notes, { step: 0, laneId: 'ride', vel: 96, offsetMs: 0 });
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 94, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'hhc', vel: 88, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 102, offsetMs: 3 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 110, offsetMs: 3 });
      } else if (fam === 'latin' || fam === 'reggaeton') {
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 114, offsetMs: 0 });
        pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 108, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'congas', vel: 104, offsetMs: 1 });
        pushUniqueNote(notes, { step: 6, laneId: 'kick', vel: 110, offsetMs: 0 });
      } else if (fam === 'reggae' || fam === 'ska') {
        pushUniqueNote(notes, { step: 2, laneId: 'hhc', vel: 94, offsetMs: 2 });
        pushUniqueNote(notes, { step: 4, laneId: 'tom1', vel: 108, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 112, offsetMs: 3 });
      } else {
        pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 2, laneId: 'hhc', vel: 82, offsetMs: -1 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 114, offsetMs: 3 });
        pushUniqueNote(notes, { step: 6, laneId: 'snare', vel: 108, offsetMs: 2 });
      }
      pushUniqueNote(notes, { step: 8, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 8, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    } else if (lv === 3) {
      // Measured decelerating / ritardando cadence landing on Beat 4 (step 12)
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 112, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: fam === 'jazz' || fam === 'latin' ? 'ride' : 'hhc', vel: 90, offsetMs: 0 });
      pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 108, offsetMs: 4 });
      pushUniqueNote(notes, { step: 6, laneId: fam === 'latin' ? 'congas' : 'snare', vel: 102, offsetMs: 6 });
      pushUniqueNote(notes, { step: 8, laneId: fam === 'house' || fam === 'trap' ? 'snare' : 'tom1', vel: 108, offsetMs: 9 });
      pushUniqueNote(notes, { step: 10, laneId: fam === 'house' || fam === 'trap' ? 'hho' : 'tom2', vel: 112, offsetMs: 11 });
      pushUniqueNote(notes, { step: 12, laneId: 'tom3', vel: 114, offsetMs: 13 });
      pushUniqueNote(notes, { step: 12, laneId: 'crash', vel: finalCrashVel, offsetMs: 13 });
      pushUniqueNote(notes, { step: 12, laneId: 'kick', vel: finalKickVel, offsetMs: 13 });
    } else {
      // Grand Finale Showstopper — big genre flourish landing decisively on Beat 4 (step 12)
      pushUniqueNote(notes, { step: 0, laneId: 'crash', vel: 114, offsetMs: 0 });
      pushUniqueNote(notes, { step: 0, laneId: 'kick', vel: 118, offsetMs: 0 });
      if (fam === 'thai') {
        pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 108, offsetMs: 2 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 116, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'cowbell', vel: 104, offsetMs: 1 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom2', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom3', vel: 118, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'kick', vel: 116, offsetMs: 0 });
      } else if (fam === 'jazz' || fam === 'shuffle') {
        // Classic Big-Band "ba-da-BOP ... BAM!" (1, &2, 4)
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 104, offsetMs: 3 });
        pushUniqueNote(notes, { step: 6, laneId: 'crash', vel: 112, offsetMs: 2 });
        pushUniqueNote(notes, { step: 6, laneId: 'kick', vel: 114, offsetMs: 2 });
        pushUniqueNote(notes, { step: 10, laneId: 'snare', vel: 112, offsetMs: 3 });
      } else if (fam === 'house' || fam === 'trap' || fam === 'hiphop') {
        [4, 6, 8, 9, 10, 11].forEach((s, i) => pushUniqueNote(notes, { step: s, laneId: 'snare', vel: 92 + i * 5, offsetMs: 0 }));
        [4, 8].forEach((s) => pushUniqueNote(notes, { step: s, laneId: 'kick', vel: 118, offsetMs: 0 }));
      } else {
        pushUniqueNote(notes, { step: 3, laneId: 'snare', vel: 104, offsetMs: 0 });
        pushUniqueNote(notes, { step: 4, laneId: 'snare', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 6, laneId: 'tom1', vel: 112, offsetMs: 0 });
        pushUniqueNote(notes, { step: 8, laneId: 'tom2', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 9, laneId: 'kick', vel: 116, offsetMs: 0 });
        pushUniqueNote(notes, { step: 10, laneId: 'tom3', vel: 120, offsetMs: 0 });
      }
      pushUniqueNote(notes, { step: 12, laneId: 'crash', vel: finalCrashVel, offsetMs: 0 });
      pushUniqueNote(notes, { step: 12, laneId: 'kick', vel: finalKickVel, offsetMs: 0 });
    }
  }

  const fitted = smartSamplerFit(notes, { beats, bars: Math.max(1, bars), density: 0.5 + lv * 0.12, styleId, pocketMs: 2 });
  return alignKitLayerBoundaries(fitted);
}

export function generateStyleFill(
  styleId = 'pop',
  beats = 4,
  intensity = 2,
  targetSection = '',
  bars = 1,
  variantIndex = null
) {
  if (typeof targetSection === 'string' && targetSection.startsWith('intro')) {
    const m = targetSection.match(/([1-4])$/);
    return generateStyleIntro(styleId, beats, m ? parseInt(m[1], 10) : intensity, bars);
  }
  if (typeof targetSection === 'string' && targetSection.startsWith('ending')) {
    const m = targetSection.match(/([1-4])$/);
    return generateStyleEnding(styleId, beats, m ? parseInt(m[1], 10) : intensity, bars);
  }

  const rawStyleId = styleId;
  const fam = resolveDrummerFamily(styleId);
  const stepsPerBar = getStepsPerBar(beats);
  const totalSteps = stepsPerBar * Math.max(1, bars);
  const level = Math.max(1, Math.min(4, intensity));
  const swingy = fam === 'jazz' || fam === 'shuffle';
  const pocket = (DRUMMER_STYLES[rawStyleId] || DRUMMER_STYLES.pop).pocketMs;
  // Flam grace-note gap (ms): tight for march/rock, open and relaxed for ballad/jazz
  const flamGapMs =
    fam === 'march' || fam === 'rock' || fam === 'metal' ? 22 :
    fam === 'ballad' || fam === 'waltz' || fam === 'jazz' || fam === 'shuffle' ? 32 : 26;

  // Rudiment / linear phrase from the genre library, aligned to the end of the bar
  const phrase = getFillPattern(fam, level, variantIndex);
  const W = Math.min(phrase.length, totalSteps);
  const tokens = phrase.slice(phrase.length - W);
  const startStep = totalSteps - W;
  const notes = [];

  // Groove keeps playing before the phrase starts (fill can be triggered on any beat)
  addFillKeeperPrefix(notes, fam, rawStyleId, beats, stepsPerBar, startStep);

  tokens.forEach((tok, i) => {
    if (tok === '.') return;
    const step = startStep + i;
    const progress = W > 1 ? i / (W - 1) : 1;
    const base = 82 + progress * (26 + level * 3);
    tok.split('+').forEach((rawPart) => {
      const isFlam = rawPart.endsWith('*');
      const part = isFlam ? rawPart.slice(0, -1) : rawPart;
      const d = describeFillToken(part);
      if (!d) return;
      const lane = d.lane;
      let vel;
      let isGhost = false;
      let offsetMs = 0;
      if (lane === 'snare') {
        offsetMs = d.soft ? pocket + randInt(0, 3) : (swingy ? 3 : Math.min(pocket, 4));
        if (d.soft) { vel = randInt(46, 62); isGhost = true; } else vel = base + randInt(-3, 5);
      } else if (lane === 'kick') {
        vel = d.soft ? randInt(70, 84) : base + 8;
      } else if (lane === 'hhc' || lane === 'hho') {
        vel = d.soft ? base * 0.55 : base - 8;
        offsetMs = -1;
      } else if (lane === 'ride') {
        vel = d.soft ? base * 0.6 : base - 6;
        offsetMs = -1;
      } else if (lane === 'tom1' || lane === 'tom2' || lane === 'tom3') {
        vel = d.soft ? base * 0.62 : base + randInt(0, 6);
      } else {
        vel = d.soft ? base * 0.62 : base - 4;
        offsetMs = step % 4 === 2 ? 2 : 0;
      }
      pushUniqueNote(notes, {
        step,
        laneId: lane,
        vel: clamp(Math.round(vel), 30, 124),
        offsetMs,
        isGhost,
        flam: isFlam && !d.soft ? flamGapMs : 0
      });
    });
  });

  // Resolve Crash ALWAYS on the very last step (engine fires it on Beat 1 of the next bar)
  const endStep = totalSteps - 1;
  const withoutEndCrash = notes.filter((n) => !(n.step === endStep && n.laneId === 'crash'));
  withoutEndCrash.push({ step: endStep, laneId: 'crash', vel: 112 + level * 3, offsetMs: 0 });

  const fillRes = smartSamplerFit(withoutEndCrash, { beats, bars: Math.max(1, bars), density: level / 4, styleId: rawStyleId, pocketMs: 2 });
  const fillLoud = [0.88, 1.0, 1.1, 1.18][level - 1];
  const scaled = fillRes.map((n) => ({
    ...n,
    vel: clamp(Math.round(n.vel * fillLoud), 28, 127)
  }));
  return alignKitLayerBoundaries(scaled);
}

// ===== EZDRUMMER 3-INSPIRED "EDIT PLAY STYLE" (POWER HAND & PER-LANE AMOUNT) =====

const LEAD_HAND_LANES = ['hhc', 'hho', 'ride', 'cowbell', 'tambourine', 'congas', 'bongos', 'shaker'];

/**
 * Moves the leading rhythm hand (Hi-Hat / Ride / Percussion) to targetLane,
 * just like EZdrummer 3's Power Hand drag-and-drop.
 */
export function applyPowerHand(notes = [], targetLane = 'ride') {
  if (!LEAD_HAND_LANES.includes(targetLane)) return notes.map((n) => ({ ...n }));

  // Detect the dominant leading hand currently in the pattern
  const counts = {};
  notes.forEach((n) => {
    if (LEAD_HAND_LANES.includes(n.laneId)) {
      counts[n.laneId] = (counts[n.laneId] || 0) + 1;
    }
  });

  // When switching between cymbal lanes (hhc/hho/ride), move all cymbal-hand hits together
  // except keep occasional accent open-HH if target is hhc.
  const sourceLanes = new Set();
  if (targetLane === 'hhc') {
    sourceLanes.add('ride');
    sourceLanes.add('hho');
    sourceLanes.add('cowbell');
    sourceLanes.add('tambourine');
  } else if (targetLane === 'ride' || targetLane === 'hho') {
    sourceLanes.add('hhc');
    sourceLanes.add('hho');
    sourceLanes.add('ride');
  } else {
    // cowbell/tambourine/congas/bongos/shaker: move the single most active cymbal/perc hand
    let dominant = 'hhc';
    let maxCount = -1;
    LEAD_HAND_LANES.forEach((lane) => {
      if (lane !== targetLane && (counts[lane] || 0) > maxCount) {
        maxCount = counts[lane] || 0;
        dominant = lane;
      }
    });
    if (maxCount > 0) sourceLanes.add(dominant);
    else {
      sourceLanes.add('hhc');
      sourceLanes.add('ride');
    }
  }

  const dedup = new Map();
  notes.forEach((n) => {
    let nextLane = n.laneId;
    let nextVel = n.vel || 100;
    if (sourceLanes.has(n.laneId)) {
      nextLane = targetLane;
      if (targetLane === 'hho') {
        nextVel = Math.max(70, Math.min(115, Math.round(nextVel * 0.94)));
      } else if (targetLane === 'ride') {
        nextVel = Math.max(68, Math.min(118, Math.round(nextVel * 0.98)));
      }
    }
    const key = `${n.step}_${nextLane}`;
    const existing = dedup.get(key);
    if (!existing || nextVel > existing.vel) {
      dedup.set(key, { ...n, laneId: nextLane, vel: nextVel });
    }
  });

  return Array.from(dedup.values()).sort((a, b) => a.step - b.step);
}

function getStylePrioritySteps(laneGroup, styleId, beats) {
  if (beats === 6) {
    if (laneGroup === 'kick') return [0, 4, 10, 2, 8, 5, 11];
    if (laneGroup === 'snare') return [6, 5, 7, 9, 11, 3, 1];
    return [0, 6, 2, 4, 8, 10, 1, 3, 5, 7, 9, 11];
  }

  if (laneGroup === 'kick') {
    if (styleId === 'funk') return [0, 8, 3, 11, 14, 6, 10, 2, 7, 15];
    if (styleId === 'rock') return [0, 8, 10, 6, 14, 2, 15, 3, 11];
    if (styleId === 'lukthung') return [0, 8, 6, 14, 2, 10, 3, 11];
    return [0, 8, 10, 6, 14, 3, 11, 2, 15]; // pop
  }

  if (laneGroup === 'snare') {
    if (styleId === 'funk') return [4, 12, 7, 9, 15, 1, 3, 11, 5, 13, 6, 14];
    if (styleId === 'lukthung') return [4, 12, 15, 7, 11, 3, 14, 6];
    if (styleId === 'rock') return [4, 12, 15, 14, 7, 11, 9, 1];
    return [4, 12, 7, 15, 9, 11, 3, 1, 14]; // pop
  }

  // Hat / Ride
  return [0, 4, 8, 12, 2, 6, 10, 14, 1, 3, 5, 7, 9, 11, 13, 15];
}

/**
 * EZdrummer 3-inspired Per-Lane Amount (+/-) controller.
 * Adds or removes musically prioritized notes for 'kick', 'snare', or 'hat'
 * without breaking core downbeats/backbeats.
 */
export function adjustLaneAmount(
  notes = [],
  laneGroup = 'kick',
  delta = 1,
  styleId = 'pop',
  beats = 4,
  bars = 1
) {
  const stepsPerBar = getStepsPerBar(beats);
  const totalSteps = stepsPerBar * Math.max(1, bars);
  const styleCfg = DRUMMER_STYLES[styleId] || DRUMMER_STYLES.pop;
  const result = notes.map((n) => ({ ...n }));

  // Determine actual target lane for 'hat' (follow current leading cymbal if ride is dominant)
  let targetLane = laneGroup;
  if (laneGroup === 'hat') {
    const rideCount = result.filter((n) => n.laneId === 'ride').length;
    const hhCount = result.filter((n) => n.laneId === 'hhc' || n.laneId === 'hho').length;
    targetLane = rideCount > hhCount ? 'ride' : 'hhc';
  }

  const priorityLocalSteps = getStylePrioritySteps(laneGroup, styleId, beats)
    .filter((s) => s < stepsPerBar);

  // Build ordered list of global steps across all bars
  const orderedSteps = [];
  for (let p = 0; p < priorityLocalSteps.length; p++) {
    for (let b = 0; b < Math.max(1, bars); b++) {
      const globalStep = b * stepsPerBar + priorityLocalSteps[p];
      if (globalStep < totalSteps) {
        orderedSteps.push({ step: globalStep, local: priorityLocalSteps[p], rank: p });
      }
    }
  }

  const changeCount = Math.max(1, Math.min(4, Math.abs(delta) * Math.max(1, bars)));

  if (delta > 0) {
    // MORE: add highest-priority missing steps
    let added = 0;
    for (const item of orderedSteps) {
      if (added >= changeCount) break;
      const exists = laneGroup === 'hat'
        ? result.some((n) => (n.laneId === 'hhc' || n.laneId === 'hho' || n.laneId === 'ride') && n.step === item.step)
        : hasNoteAt(result, targetLane, item.step);
      if (exists) continue;

      let vel = 104;
      let offsetMs = 0;
      let isGhost = false;

      if (laneGroup === 'kick') {
        vel = item.rank < 2 ? randInt(114, 124) : randInt(98, 114);
      } else if (laneGroup === 'snare') {
        const isBackbeat = beats === 6 ? item.local === 6 : (item.local === 4 || item.local === 12);
        isGhost = !isBackbeat;
        vel = isBackbeat ? randInt(112, 124) : randInt(38, 56);
        offsetMs = isBackbeat ? styleCfg.pocketMs : styleCfg.pocketMs + randInt(-1, 2);
      } else {
        const isQuarter = beats === 6 ? item.local % 6 === 0 : item.local % 4 === 0;
        const isEighth = item.local % 2 === 0;
        vel = isQuarter ? randInt(100, 112) : isEighth ? randInt(82, 94) : randInt(62, 76);
        offsetMs = -1;
      }

      pushUniqueNote(result, {
        step: item.step,
        laneId: targetLane,
        vel,
        offsetMs,
        isGhost
      });
      added++;
    }
  } else if (delta < 0) {
    // LESS: remove lowest-priority existing hits while protecting core anchor beats
    const protectedLocal =
      laneGroup === 'kick'
        ? new Set([0])
        : laneGroup === 'snare'
        ? new Set(beats === 6 ? [6] : [4, 12])
        : new Set(beats === 6 ? [0, 6] : [0, 4, 8, 12]);

    const removable = [];
    for (let i = orderedSteps.length - 1; i >= 0; i--) {
      const item = orderedSteps[i];
      if (protectedLocal.has(item.local)) continue;
      const idx = result.findIndex((n) =>
        laneGroup === 'hat'
          ? (n.laneId === 'hhc' || n.laneId === 'hho' || n.laneId === 'ride') && n.step === item.step
          : n.laneId === targetLane && n.step === item.step
      );
      if (idx !== -1) removable.push(idx);
    }

    const toRemove = new Set(removable.slice(0, changeCount));
    return result.filter((_, idx) => !toRemove.has(idx)).sort((a, b) => a.step - b.step);
  }

  return result.sort((a, b) => a.step - b.step);
}
