// ─────────────────────────────────────────────────────────────
// options.js — player settings, persisted in localStorage.
// ─────────────────────────────────────────────────────────────
const Options = (() => {
  const KEY = 'mindless-brawler-2';
  const DEFAULTS = {
    difficulty: 1,        // index into DIFFICULTY (0 EASY · 1 NORMAL · 2 HARD · 3 BRUTAL · 4 MINDLESS)
    rounds: 2,            // rounds needed to win a match
    timer: 99,            // seconds per round, 0 = infinite
    sfxVol: 0.8,
    musicVol: 0.55,
    crt: false,           // scanline filter
    shake: true,          // screen shake
    blood: true,
    best: {},             // arcade clears per character id → best difficulty index
  };
  const DIFFICULTY = [
    { name: 'EASY', level: 1 }, { name: 'NORMAL', level: 2 }, { name: 'HARD', level: 3 },
    { name: 'BRUTAL', level: 4 }, { name: 'MINDLESS', level: 5 },
  ];
  let data = Object.assign({}, DEFAULTS);
  try {
    const raw = typeof localStorage !== 'undefined' && localStorage.getItem(KEY);
    if (raw) data = Object.assign(data, JSON.parse(raw));
  } catch (e) { /* private mode / file:// quirks → defaults */ }
  if (!(data.difficulty >= 0 && data.difficulty < DIFFICULTY.length)) data.difficulty = DEFAULTS.difficulty;

  function save() {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
  }
  return {
    get: k => data[k],
    set(k, v) { data[k] = v; save(); },
    all: () => data,
    DIFFICULTY,
    cpuLevel: () => DIFFICULTY[data.difficulty].level,
    difficultyName: () => DIFFICULTY[data.difficulty].name,
    save,
  };
})();
