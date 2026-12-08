// Drum-fill phrase library: rudiment-based (paradiddles, double strokes, 6-stroke feel,
// hemiola groupings) and linear (no two limbs at once) phrases, grouped per genre family.
//
// Notation: each phrase is a list of 16th-note steps aligned to the END of the bar
// (the last token sits on the last step; the resolve crash is added by the generator).
//   .  rest         S snare   T tom1   M tom2   F floor tom   K kick   B rim
//   H  closed HH    O open HH R ride   C congas G bongos      W cowbell A tambourine
//   UPPER = accented stroke, lower = soft/ghost stroke.  "K+S" = two limbs together.
// Jazz / shuffle phrases live on even steps (the engine swings the off-beat 8ths).

const P = (s) => s.trim().split(/\s+/);

// pool[level-1] = array of phrases
const BASE = {
  rock: [
    [P('S . S . M F'), P('. S . S T F'), P('K . S . S F'), P('S S . . T F')],
    [P('S s S s T T M F'), P('S S S S T T F F'), P('T m t t M t m m'), P('K S K S T M F F'), P('S . S . S T M F')],
    [P('S s S s S s T T M M F F'), P('S S s s S S T T M M F F'), P('K S . K S . K T M . F F'),
     P('S s s S s s T t t M . F'), P('S . S S . S T . T M . F')],
    [P('S S s s T T t t M M m m F F F K'), P('S T K K S T K K M F K K S M F K'),
     P('S s S S s s T t T T m m F f F F'), P('S s S s S s S s T T M M F F F K'),
     P('K . S . K K S . T . M . F F K K')]
  ],
  pop: [
    [P('S . S . S M'), P('. S . S T M'), P('K . S S . T'), P('S s S s . F')],
    [P('S s S s . T M F'), P('. S . S S . T F'), P('S S . S S . M F'), P('K . S . S s T F'), P('T t T T M m M M')],
    [P('S . S . S s S s . T M F'), P('S S s S S s T T t M M F'), P('K . S . K . S . T M F F'),
     P('S s s S s s S s T M F F')],
    [P('S . S . S s S s T . T . M . F F'), P('S S s s S S s s T T M M F F K K'),
     P('K S K S K S K S T T M M F F F K'), P('S s S S s S s s T t T T m T m m'),
     P('S . . S . . S . T . . M . . F F')]
  ],
  funk: [
    [P('. s S s . K'), P('s . S s . K'), P('s S . s S K'), P('K . s S . T')],
    [P('S K S s K S T F'), P('s s S K . S T F'), P('S s s K S s T F'), P('K S K S s S M F'), P('S s K S s K T F')],
    [P('S K S S K S s T K M K F'), P('s S s S K s S s T K M F'), P('S T K K S T K K M F K F'),
     P('S s K S s K T t K M . F')],
    [P('S T K K S T K K M F K K S M F K'), P('S s K S s K S s K T K M K F K F'),
     P('K S s K S s K S T K M K F K F F'), P('S K S S K S S K T T K M M K F F')]
  ],
  hiphop: [
    [P('. . S . s S'), P('. . s S . K'), P('. S . . s S'), P('K . . . S S')],
    [P('S . s S . s T F'), P('. . S . s S T F'), P('S S . . T T . F'), P('K . S . . s S F')],
    [P('K . S . s S K . T . M F'), P('S . s S . s S . T . M F'), P('. . S S . s S . T M F F'),
     P('S s . S . s K . T . F F')],
    [P('S . s S . s S K . T s M . F K F'), P('K . S . s S . K S . s S T . M F'),
     P('S S . . S S . . T T . . M M F F')]
  ],
  trap: [
    [P('H H H H S S'), P('h . h . H S'), P('K . . K S S'), P('H h H h S S')],
    [P('h H h H S S S S'), P('H h H H K . S S'), P('K K . . S S S S'), P('H H H H K . S S')],
    [P('H h H h H H H H S S S S'), P('K . . K . K S S S S S S'), P('H H h h H H K . S S S S'),
     P('K . K . H H H H S S S S')],
    [P('h h h h H H H H S S S S S S S S'), P('K . K . . K S S S S S S S S K K'),
     P('H h H h H H H H K K . K S S S S'), P('K . . K . . K . H H H H S S S S')]
  ],
  house: [
    [P('. . S . S S'), P('K . . . S S'), P('. . O . S S'), P('S . . . S S')],
    [P('S . S . S S S S'), P('K . K . S S S S'), P('. . O . . . S S'), P('S . . S . . S S')],
    [P('S . S . S S S S S S S S'), P('K . K . K . K . S S S S'), P('S . . S . . S . S S S S'),
     P('K . S . K . S . S S S S')],
    [P('K . K . K K K K S S S S S S S S'), P('S . . S . . S . S S S S S S S S'),
     P('S . S . S . S . S S S S S S S S'), P('K . . K . . K . S . S . S S S S')]
  ],
  jazz: [
    [P('s . S . . .'), P('. . S . s .'), P('S . s . T .'), P('s . . . S .')],
    [P('s . S . T . M .'), P('S . . s S . T .'), P('S . s . S . F .'), P('K . S . s . T .')],
    [P('S . s . S . T . M . F .'), P('s . S . s . S . T . F .'), P('S . . s . S . T . M . K .'),
     P('K . s . S . s . T . F .')],
    [P('S . s . S . s . T . T . M . F .'), P('s . S . s . S . T . M . F . K .'),
     P('S . . s S . s . T . . T M . F .'), P('K . S . K . S . T . M . F . S .')]
  ],
  shuffle: [
    [P('S . s . S .'), P('. . S . S .'), P('s . S . T .'), P('S . . . S .')],
    [P('S . s . S . F .'), P('T . M . F . S .'), P('S . S . s . S .'), P('K . S . K . S .')],
    [P('S . s . S . s . T . F .'), P('K . S . K . S . T . M .'), P('S . S . S . T . T . F .'),
     P('s . S . s . S . M . F .')],
    [P('S . s . S . s . S . T . M . F .'), P('K . S . K . S . K . T . M . F .'),
     P('S . S . s . S . T . T . F . F .'), P('s . S . S . s . T . M . F . K .')]
  ],
  latin: [
    [P('C . C . G G'), P('B . . B . C'), P('. . G G C C'), P('W . . W . C')],
    [P('C . C G C . T F'), P('B . C . G G T F'), P('C G C G C . M F'), P('W . C . G . T F'), P('K . C . S . T F')],
    [P('C . C G . C G . T M F F'), P('B . . B . . C . G G T F'), P('C G C G C G T T M M F F'),
     P('W . C . W . G . T M . F')],
    [P('C . C G . C G . C G T T M M F F'), P('B . . B . . B . C C G G T M F F'),
     P('C G C G C G C G T M F K T M F K'), P('W . C . W . C . G G G G T T F F')]
  ],
  reggaeton: [
    [P('S . . S . S'), P('. S . . S S'), P('K . S . . S'), P('S . . S . K')],
    [P('S . . S . S T F'), P('K . S . . S T F'), P('S . S . . S S F'), P('S . . S . . S F')],
    [P('S . . S . S . S T . M F'), P('K . . K . S . S T T F F'), P('S . S . S . . S T M F F')],
    [P('S . . S . S . S S . . S T T F F'), P('K . . K . S . S K . . K T M F F'),
     P('S s S S s S T T t M M m F F K K')]
  ],
  reggae: [
    [P('. . B . T T'), P('. . T . T S'), P('B . . T . T'), P('. . . T . S')],
    [P('. . B . T T M S'), P('B . T . T T M F'), P('. . T T S . T F'), P('B . . T . T M F')],
    [P('B . . T . T T M . S M F'), P('. . T . T . T T M M S F'), P('B . B . T . T T M . F F')],
    [P('B . . T . T T . M . M S T T M F'), P('T . T . T T M . M . S . T M F K'),
     P('B . B . B . T T M M S S T T F F')]
  ],
  thai: [
    [P('S . S . T F'), P('. S . S . W'), P('K . S . S F'), P('S s S . W F')],
    [P('S . S . T . T F'), P('S s S s T . W F'), P('K . S . S . T F'), P('S . S S . S T W')],
    [P('S . S . S s T . T M F W'), P('K . S . S . T T M . W F'), P('S s S s S s T . M . F W'),
     P('C . S . C . S . T M F W')],
    [P('S . S . S s S s T . T . M . F W'), P('K . S . K . S . T T M M F F W K'),
     P('S s S S s S T . T T M M F . F W'), P('C . S . C . S . C . T T M M F F')]
  ],
  thai24: [
    [P('. . S T'), P('. S . S'), P('K . S F'), P('S . . S')],
    [P('S . S . T . F W'), P('S s S s T . M F'), P('K . S S . T F W')],
    [P('S s S s S T M F'), P('S . S S . S T F'), P('C . S . S T M F')],
    [P('S S s s T T M F'), P('S s S S s T M F'), P('K S K S T M F F')]
  ],
  country: [
    [P('S s S s S S'), P('K . S s S s'), P('. S S . S S'), P('S . S s S .')],
    [P('S s S s S s T F'), P('S S s S S s S F'), P('K . S s S s T F'), P('S . S s S . T M')],
    [P('S s S s S s S s T T M F'), P('K . S S . S S . S T M F'), P('S S s S S s S S T M F F'),
     P('S s S s S s T . T M . F')],
    [P('S* s S s S* s S s S* s T* T M* M F* F'), P('S s S s S s S s S s T T M M F F'), P('K . S s S s K . S s S s T M F F'),
     P('S S s S S s S S s T T M M F F K'), P('S s S s S s S s T t T T M m M M')]
  ],
  march: [
    [P('S* . S . S S'), P('S . S s S .'), P('. S S . S S'), P('S s . S . S')],
    [P('S* s S s S* s S S'), P('S s S s S s S S'), P('S . S s S . S S'), P('S S s S S s S* S')],
    [P('S s S s S s S s S s S S'), P('S . S s S . S s S . S S'), P('S s S S s S S s T T M F')],
    [P('S s S s S s S s S s S s T T M F'), P('S . S s S . S s S . S s T M F F'),
     P('S S s S S s S S s S S s T T M F')]
  ],
  ballad: [
    [P('. . t . m F'), P('. . S . . F'), P('. s . S . M'), P('. . . t m F')],
    [P('. . S . t . m F'), P('s . S . . t m F'), P('. . S . . S . F'), P('K . . . S . m F')],
    [P('S . . . t . t . m . m F'), P('. . S . . s S . t m f F'), P('K . . . S . . S . T M F'),
     P('. s S . . s S . t . m F')],
    [P('S . . S . . S . t . t . m . m F'), P('K . S . . S . . t t m m f f F F'),
     P('. s S . . s S . T t M m F f F F'), P('S . . . S . . . T . t . M . m F')]
  ],
  metal: [
    [P('S S . . T F'), P('K K S S T F'), P('S . S . K K'), P('K . K S . F')],
    [P('K K S S T T F F'), P('S S S S K K K K'), P('K S K S T T F F'), P('S s S s K K T F')],
    [P('K K S S K K S S T T F F'), P('S S s s K K K K T M F F'), P('K S K S K S K S T M F F'),
     P('S s S s S s K K T T F F')],
    [P('K K S S K K S S T T M M F F K K'), P('S S s s K K K K T T M M F F F K'),
     P('K S K S K S K S T M F K T M F K'), P('S s S s K K K K S s S s T M F K')]
  ]
};

// Family -> pool alias (families not listed use their own key)
const ALIAS = {
  soul: 'funk',
  ska: 'reggae',
  waltz: 'ballad',
  thai24: 'thai24'
};

function kickLace(pat) {
  let changed = false;
  const out = pat.map((t, i) => {
    if (t === '.' && i > 0 && i % 2 === 0 && i < pat.length - 2) { changed = true; return 'k'; }
    return t;
  });
  return changed ? out : null;
}

function ghostLace(pat) {
  let changed = false;
  const out = pat.slice();
  for (let i = 1; i < pat.length - 1; i++) {
    if (pat[i] === '.' && (pat[i - 1] === 'S' || pat[i - 1] === 's') && pat[i + 1] !== '.') {
      out[i] = 's';
      changed = true;
    }
  }
  return changed ? out : null;
}

// Flam transform: '*' after a token = flam (soft grace note a few ms before the stroke).
// Flams the first accented stroke on a beat and the final big stroke of the phrase.
function flamAccent(pat) {
  const cand = [];
  pat.forEach((t, i) => { if (/^[STMFCGB]$/.test(t)) cand.push(i); });
  if (cand.length < 3) return null;
  const picks = new Set();
  const onBeat = cand.find((i) => i % 4 === 0);
  if (onBeat !== undefined) picks.add(onBeat);
  picks.add(cand[cand.length - 1]);
  if (cand.length >= 6) picks.add(cand[Math.floor(cand.length / 2)]);
  return pat.map((t, i) => (picks.has(i) ? t + '*' : t));
}

const FLAM_FAMS = new Set(['rock', 'pop', 'funk', 'soul', 'jazz', 'shuffle', 'country', 'march',
  'thai', 'thai24', 'ballad', 'waltz', 'hiphop', 'reggaeton', 'metal', 'latin', 'reggae', 'ska']);

const LACE_KICK_FAMS = new Set(['rock', 'pop', 'funk', 'soul', 'hiphop', 'metal', 'thai', 'country']);
const LACE_GHOST_FAMS = new Set(['rock', 'pop', 'funk', 'soul', 'hiphop', 'country', 'thai', 'reggaeton']);

const cache = new Map();

function buildPool(fam, level) {
  const key = `${fam}:${level}`;
  if (cache.has(key)) return cache.get(key);
  const src = (BASE[ALIAS[fam] || fam] || BASE.pop)[level - 1];
  const pool = [...src];
  if (level >= 2 && LACE_KICK_FAMS.has(fam)) {
    src.forEach((p) => { const v = kickLace(p); if (v) pool.push(v); });
  }
  if (level >= 2 && LACE_GHOST_FAMS.has(fam)) {
    src.forEach((p) => { const v = ghostLace(p); if (v) pool.push(v); });
  }
  if (level >= 2 && FLAM_FAMS.has(fam)) {
    src.forEach((p) => { const v = flamAccent(p); if (v) pool.push(v); });
  }
  cache.set(key, pool);
  return pool;
}

export function getFillPoolSize(fam, level) {
  return buildPool(fam, Math.max(1, Math.min(4, level))).length;
}

/**
 * Returns a phrase (array of step tokens) for the genre family and level 1..4.
 * variantIndex = null -> random pick (Studio "Generate Fill" never repeats the same lick);
 * integer -> deterministic pick so different rhythms of one family get different fills.
 */
export function getFillPattern(fam, level, variantIndex = null) {
  const lv = Math.max(1, Math.min(4, level));
  const pool = buildPool(fam, lv);
  const idx = Number.isInteger(variantIndex)
    ? (((variantIndex + lv * 2) % pool.length) + pool.length) % pool.length
    : Math.floor(Math.random() * pool.length);
  return pool[idx];
}

const LANES = {
  S: 'snare', T: 'tom1', M: 'tom2', F: 'tom3', K: 'kick', B: 'rim',
  H: 'hhc', O: 'hho', R: 'ride', C: 'congas', G: 'bongos', W: 'cowbell', A: 'tambourine'
};

export function describeFillToken(ch) {
  const lane = LANES[ch.toUpperCase()];
  if (!lane) return null;
  return { lane, soft: ch !== ch.toUpperCase() };
}
