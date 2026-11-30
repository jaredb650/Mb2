// ─────────────────────────────────────────────────────────────
// menu.js — everything that isn't the fight itself:
//
//   title → main menu → character/stage select → VS card → fight
//   pause · move list · options · match results · arcade ladder · ending
//   attract mode (CPU vs CPU demo when the title sits idle)
//
// Scenes run menuStep() (input drained from KeyQueue; gamepads push synthetic
// codes into the same queue) and draw via drawMenu(). The pause menu and the
// results screen are overlays on a live (frozen / idling) fight.
// ─────────────────────────────────────────────────────────────

const MENU_ITEMS = [
  { id: 'arcade',   label: 'ARCADE',    desc: 'FIGHT YOUR WAY THROUGH THE WHOLE ROSTER.' },
  { id: 'vscpu',    label: 'VS CPU',    desc: 'ONE MATCH AGAINST THE COMPUTER. PICK BOTH FIGHTERS.' },
  { id: 'versus',   label: 'VERSUS',    desc: 'TWO PLAYERS. ONE KEYBOARD OR TWO GAMEPADS.' },
  { id: 'training', label: 'TRAINING',  desc: 'LAB COMBOS ON A DUMMY: HITBOXES, FRAME DATA, FREE METER.' },
  { id: 'movelist', label: 'MOVE LIST', desc: 'EVERY FIGHTER, EVERY MOVE.' },
  { id: 'options',  label: 'OPTIONS',   desc: 'DIFFICULTY, ROUNDS, TIMER, VOLUME, DISPLAY.' },
];
const PAUSE_ITEMS = ['RESUME', 'MOVE LIST', 'RESTART MATCH', 'CHARACTER SELECT', 'MAIN MENU'];

// One-line fighting-style blurb shown when a fighter is highlighted on the select screen.
const CHAR_STYLE = {
  brawler: 'CYBORG STREET BRUISER. CLOSE-RANGE POWERHOUSE WITH DEEP COMBO ROUTES, AN ARMORED ROBOT ARM, AND A MECH ON SPEED DIAL.',
  vesper: 'GUN-KATA ASSASSIN. BLINK-FAST KNIFE STRINGS INTO POINT-BLANK GUNFIRE. AIR DASH, DOUBLE JUMP, WALL JUMP. GLASS CANNON.',
  xamora: 'FALLEN-ANGEL HEAVYWEIGHT. LONG STAFF SWEEPS AND BATTLE MAGIC THAT CONTROL THE WHOLE SCREEN. SLOW, HUGE HEALTH.',
  xamora2: 'XAMORA, REDRAWN AS ONE SET: EVERY FRAME FROM THE SAME REFERENCE, SAME SIZE, SAME FLOOR LINE. SAME KIT.',
  giiiooo: 'STREET BOXER. THE FASTEST HANDS AND FEET IN THE GAME: FLICKER JABS, FOOT JABS, TRIPLE AIR STRINGS. PAPER HEALTH... UNTIL MINDLESS RAMPAGE.',
  blackwill: 'HEAVY GRAPPLER. MACHETE REKKAS, ARMORED SWINGS, GRENADES, MOLOTOV FIRE AND THE CHAINSAW RIP COMMAND GRAB. SLOW. ENORMOUS.',
};
const CHAR_TITLE = { brawler: 'THE CYBORG', vesper: 'THE ASSASSIN', xamora: 'THE FALLEN', xamora2: 'THE FALLEN, REDRAWN', giiiooo: 'THE KID', blackwill: 'THE BUTCHER' };
const CHAR_ACCENT = { brawler: '#ff4d3a', vesper: '#b98cff', xamora: '#ffd24a', xamora2: '#ffe9a0', giiiooo: '#7ee08a', blackwill: '#9fb0c8' };
// relative ratings shown as pips on the select screen: power / speed / range / health / ease
const CHAR_RATING = {
  brawler: [4, 3, 3, 3, 5], vesper: [3, 5, 4, 2, 2], xamora: [5, 1, 5, 4, 2], xamora2: [5, 1, 5, 4, 2], giiiooo: [1, 5, 2, 1, 3], blackwill: [5, 1, 3, 5, 3],
};
// Fighters whose animation set isn't finished are shown on the grid but can't be picked.
const LOCKED_CHARS = {};

// ── per-fighter move lists, each split into two columns (left/right) ──
const MOVELISTS = {
  brawler: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash (invuln)', 'dbl-tap away'],
        ['Block / low block', 'hold away · down-away'], ['Parry', 'tap away ≤7f pre-hit'],
      ] },
      { title: 'PUNCHES', rows: [
        ['Jab — range-finder', 'P'], ['Cross', '▶ P'], ['Hook (ender)', 'cross → ▶ P'],
        ['Uppercut (launch)', '↑ P'], ['Backfist', '◀ P'], ['Body jab', '↓ P'],
      ] },
      { title: 'KICKS', rows: [
        ['Leg kick (low)', 'K'], ['Front kick', '▶ K'], ['Sweep (low ender)', '↓ K'],
        ['Axe kick (overhead)', '↑ K'], ['Spinning back kick', '◀ K'], ['Soccer kick (OTG)', '▶ K vs downed'],
      ] },
      { title: 'AERIALS', rows: [
        ['Air punch / kick', 'P / K in air'], ['Divekick', '↓ K in air'],
      ] },
      { title: 'FLYING / DASH', rows: [
        ['Flying knee', '↑ K, tap JUMP'], ['Flying uppercut', '↑ P, tap JUMP'],
        ['Dash attack', 'run + P/K'], ['Slide tackle', 'run + ↓'],
      ] },
    ],
    R: [
      { title: 'CLINCH / THROWS', rows: [
        ['Clinch', 'P+K (neutral)'], ['  dirty punch / knee', 'P / K'], ['  judo throw', '◀ back'],
        ['Clinch throw', 'P+K mid-string'],
      ] },
      { title: 'STRING SPECIALS', rows: [
        ['Auto-combo (land full string)', 'P ▶P ↑P ▶P'], ['  └ Sword combo → side-spike', 'then ◀ K'],
        ['Machine-gun blows', '3 jabs (auto)'],
        ['Overhand (electric)', 'machinegun → ▶ P'], ['Superman punch', 'front kick → ▶ P'],
        ['Liver shot', 'body jab → ↓ P'], ['Gazelle hook', '2 jabs → ▶ P'],
        ['Spinning elbow', 'backfist → ▶ P'], ['Calf kick', 'leg kick → K'],
        ['Tornado kick', 'front kick → ◀ K'], ['Elbow drop (spike)', 'juggle: jump → ↓ P'],
        ['German suplex', 'clinch knee → ↑ P+K'],
      ] },
      { title: 'KNOCKDOWN TECH', rows: [
        ['Back-roll', 'tap away on bounce'], ['Kip-up', 'jump on landing'],
        ['Wakeup roll', 'tap dir on wakeup'], ['Throw tech', 'mash P+K'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['Mech Cannon', 'super (neutral)'], ['Overdrive Beam', 'super + ▶'],
        ['Super Combo → sword', 'super + ◀'],
      ] },
      { title: 'FINISHERS', rows: [
        ['Ground & Pound', 'P+K over downed'], ['Execution', 'P+K vs gassed <10%'],
        ['The Flatliner', 'just-frame overhand'],
      ] },
    ],
  },

  vesper: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash (invuln)', 'dbl-tap away'],
        ['Air-dash', 'dbl-tap in air'], ['Double / wall jump', 'jump in air / into wall'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'KNIFE  (P)', rows: [
        ['Stab', 'P'], ['Knife rekka 1-2-3', 'P, P, P'],
        ['Thrust', '▶ P'], ['Rising slash (launch)', '↑ P'],
        ['Hamstring (buckle)', '↓ P'], ['Pistol', '◀ P'],
      ] },
      { title: 'GUN-KATA  (K)', rows: [
        ['Gun kick', 'K'], ['Front kick', '▶ K'], ['Side kick', 'front kick → K'],
        ['Upshot (anti-air)', '↑ K'], ['Rifle', '↓ K'], ['Shotgun', '◀ K'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air slash', 'P'], ['Aerial upslash', '↑ P'], ['Iaido blink', '▶ P'],
        ['Triple-slash dive', '↓ P'], ['Jump kick', 'K'], ['Scissor takedown', '↑ K'],
        ['Air uzi', '▶ K'], ['Air spike', '↓ K'],
      ] },
      { title: 'SIGNATURE CHAINS', rows: [
        ['Aerial Rave', 'stab → thrust → rising slash'],
        ['Skyhook', 'rising slash  ×2'],
        ['Shish Kebab', 'stab → arc → thrust'],
        ['Execution', 'thrust → hamstring → pistol'],
        ['Skeet', 'thrust → hamstring → shotgun'],
        ['Bullet arts', 'hold P/K after a hit'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['Bullet Climax', 'super (neutral)'], ['Killer Tango', 'super + ▶'], ['Witch Time', 'super + ◀'],
      ] },
      { title: 'FINISHERS / TECH', rows: [
        ['Ground & Pound', 'P+K over downed'], ['Throw tech', 'mash P+K'],
        ['Back-roll / kip-up', 'tap away  /  jump on landing'],
      ] },
    ],
  },

  xamora: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['High jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Double jump', 'jump in air'], ['Glide', 'hold jump while falling'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'STAFF  (P)', rows: [
        ['Staff Swat', 'P'], ['Spear Flurry', 'P → P'], ['Ring Smash', 'P → P → P'],
        ['Extend Thrust', '▶ P'], ['Rising Pole (launch)', '↑ P'],
        ['Staff Sweep (low)', '↓ P'], ['Crescent Slam', '◀ P'],
      ] },
      { title: 'KICKS & SPELLS  (K)', rows: [
        ['Vacuum (pull-in)', 'K'], ['Spear Rush', '▶ K'], ['Skypillar (anti-air)', '↑ K'],
        ['Lantern (trap orb)', '↓ K'], ['Smite (electrocute)', '◀ K'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air Staff', 'P'], ['Wing Beat (air-to-air)', '↑ P'], ['Glide Poke', '▶ P'],
        ['Meteor Staff (spike)', '↓ P'], ['Falling Star', 'K'], ['Sky Talon (air grab)', '↑ K'],
        ['Dive Bomb', '↓ K'],
      ] },
      { title: "SUPER  (full meter,  H  ·  ')", rows: [
        ['Wrath of God', 'super  (meteor storm)'],
      ] },
      { title: 'FINISHERS / TECH', rows: [
        ['Talon Snatch (command grab)', 'P+K'], ['Ground & Pound', 'P+K over downed'],
        ['Throw tech', 'mash P+K'], ['Back-roll / kip-up', 'tap away  /  jump on landing'],
      ] },
    ],
  },
  giiiooo: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move (fastest in game)', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Double jump', 'jump in air'], ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'HANDS  (P) — the boxing', rows: [
        ['Flicker Jab', 'P'], ['One-Two (2 hits)', '▶ P'], ['Step-in Overhand', 'one-two → ▶ P'],
        ['Rising Hook (launch)', '↑ P'], ['Shovel Hook (body ×2)', '↓ P'], ['Check Hook (bait)', '◀ P'],
      ] },
      { title: 'FEET  (K) — the foot jabs', rows: [
        ['Foot Jab', 'K'], ['Shin Rain (rekka)', 'K → K → K'], ['Slide Kick (low)', '▶ K'],
        ['Snap Lift (launch)', '↑ K'], ['Ankle Flick (low / OTG)', '↓ K'], ['Whip Kick (his hardest)', '◀ K'],
      ] },
    ],
    R: [
      { title: 'AIR FREEDOM — 3 attacks per airtime', rows: [
        ['Air Flicker', 'P'], ['Cross Straight', '▶ P'], ['Sky One-Two (juggle up)', '↑ P'], ['Gut Drop', '↓ P'],
        ['Double Foot Jab', 'K'], ['Bicycle Kick (juggle glue)', '↑ K'], ['Jet Kick (surges forward)', '▶ K'], ['Stomp Dive (safe)', '↓ K'],
        ['Chain them!', 'up to 3 per jump · dbl-jump refreshes'],
      ] },
      { title: "SUPER  (full meter,  H  ·  ')", rows: [
        ['MINDLESS RAMPAGE', 'super  (install: ~8s of BEAST damage + speed)'],
        ['Rampage combo unlocks', 'overhand→whip kick · whip kick→rising hook · ↓P mid-Dempsey = ROLL AGAIN'],
        ['The crash', 'rampage ends in neutral = briefly winded'],
      ] },
      { title: 'BOXER TECH', rows: [
        ['THE WEAVE', 'back+JUMP mid-string (after a hit) — dissolve into the sway'],
        ['Weave counter', 'P out of the weave = CHECK HOOK (crumples!)'],
        ['PERFECT WEAVE', 'make them whiff through the sway → check hook = CINEMATIC counter'],
        ['PUNCTUATION', '3rd air attack of a string SPIKES them to the floor'],
        ['SKIP SMASH (overhead)', 'slide kick (hit) → ▶ P — the low/overhead mixup'],
        ['DEMPSEY ROLL', 'shovel hook (hit) → ▶ P — cancel into overhand to end it'],
        ['COMBINATION (keeps his turn)', 'jab → jab → one-two → overhand'],
        ['HAYMAKER (wall spike — always earned)', 'SHIN RAIN (hit) → ▶ P   ·   post-COMBINATION → ◀ P'],
        ['Pressure Rush / Sliding Jab', 'run + P / K'], ['Clinch', 'P+K'],
        ['Throw tech', 'mash P+K'],
      ] },
    ],
  },
  blackwill: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move (slowest, heaviest)', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'MACHETE  (P)', rows: [
        ['Machete Chop', 'P'], ['Backswing → CLEAVE (rekka)', 'P → P → P (cleave = overhead)'],
        ['Harpoon Chop (lunge)', '▶ P'], ['Ripper (2-hit rising swipe → launch)', '↑ P'],
        ['Gut Slash (low)', '↓ P'], ['EXECUTIONER (armor → GROUND CRUSH)', '◀ P'],
      ] },
      { title: 'BRUTE & ARSENAL  (K)', rows: [
        ['Boot (makes space)', 'K'], ['Saw Sweep (BLASTS · wall-spikes airborne)', '▶ K'],
        ['Saw Swing (4 bites LOCK them, armor)', '↑ K'], ['GRENADE (bounces → boom)', '↓ K'],
        ['MOLOTOV (long flat underhand → fire pool)', '◀ K'], ['Curb Stomp (OTG)', '▶ K vs downed'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air Machete', 'P'], ['Sky Cleave (air-to-air)', '↑ P'], ['Horizon Chop (reach)', '▶ P'], ['Grave Digger', '↓ P'],
        ['Body Splash', 'K'], ['AIR FRAG (grenade)', '↑ K'], ['Dropkick', '▶ K'], ['Saw Plunge (5 bites → ERUPTION on grounded)', '↓ K'],
      ] },
      { title: "SUPER  (full meter,  H  ·  ')", rows: [
        ['SCORCHED EARTH', 'super — grenade launcher: 6 impact rounds, then THE ROCKET'],
      ] },
      { title: 'THE GRAPPLER', rows: [
        ['CHAINSAW RIP (command grab)', 'P+K — longest grab range · they mash to escape'],
        ['LOCK → SHIP', 'saw swing (4 bites) → ▶ K saw sweep'],
        ['MEAT HOOK (chain)', 'machete → gut slash → harpoon — carried to the wall on the blade'],
        ['SAW REV', 'hold K through saw swing — charge 4 teeth up to EIGHT'],
        ['Saw ender choice', 'hold ◀ as the rip ends = toss BEHIND (side switch)'],
        ['Grenade COOK', 'HOLD K through the toss — shorter fuse'],
        ['Molotov aiming', 'hold ▶ = deep lob · hold ◀ = drop at his feet'],
        ['IRON WILL', 'below 35% HP his armor soaks +1 hit'],
        ['Throws hit 1.5x', 'judo toss / suplex'], ['Run Cleave / Tackle', 'run + P / K'],
      ] },
    ],
  },
};

function movelistFor(id) { return MOVELISTS[id] || MOVELISTS[(CHARACTERS[id] || {}).kit] || MOVELISTS.brawler; }

// ── input ──────────────────────────────────────────────────────
// Discrete nav drained from KeyQueue. `p[0]` / `p[1]` split the keyboard into its two
// halves (and gamepad 1 → P1) for screens where both players act at once.
const NAV = {
  KeyW: [0, 'up'], KeyS: [0, 'down'], KeyA: [0, 'left'], KeyD: [0, 'right'], KeyF: [0, 'confirm'], Space: [0, 'confirm'], KeyG: [0, 'back'],
  ArrowUp: [1, 'up'], ArrowDown: [1, 'down'], ArrowLeft: [1, 'left'], ArrowRight: [1, 'right'], KeyK: [1, 'confirm'], Semicolon: [1, 'confirm'], KeyL: [1, 'back'],
  Enter: [-1, 'confirm'], NumpadEnter: [-1, 'confirm'], Escape: [-1, 'back'], Backspace: [-1, 'back'],
  PadUp: [0, 'up'], PadDown: [0, 'down'], PadLeft: [0, 'left'], PadRight: [0, 'right'], PadConfirm: [0, 'confirm'], PadBack: [0, 'back'], PadStart: [-1, 'confirm'],
};
function menuKeys() {
  const mk = () => ({ up: 0, down: 0, left: 0, right: 0, confirm: 0, back: 0 });
  const k = mk(); k.p = [mk(), mk()]; k.any = KeyQueue.length > 0;
  while (KeyQueue.length) {
    const e = NAV[KeyQueue.shift()];
    if (!e) continue;
    k[e[1]] = 1;
    if (e[0] >= 0) k.p[e[0]][e[1]] = 1; else { k.p[0][e[1]] = 1; k.p[1][e[1]] = 1; }
  }
  return k;
}
function anyKeyPressed() { const any = KeyQueue.length > 0; KeyQueue.length = 0; return any; }

// pull a pause keypress out of the queue WITHOUT draining the rest (training keys still reach the fight)
function consumePauseKey() {
  for (let i = KeyQueue.length - 1; i >= 0; i--) {
    if (['Escape', 'Enter', 'NumpadEnter', 'KeyP', 'PadStart'].includes(KeyQueue[i])) { KeyQueue.splice(i, 1); return true; }
  }
  return false;
}

function stageList() {
  return (typeof Stage !== 'undefined' && Stage.list && Stage.list.length) ? Stage.list : [{ id: 'foundry', name: 'THE FOUNDRY', sub: '' }];
}
function stageInfo(id) { return stageList().find(s => s.id === id) || stageList()[0]; }
function randomStage() { const l = stageList(); return l[(Math.random() * l.length) | 0].id; }
function shuffled(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ── scene transitions ──────────────────────────────────────────
function gotoTitle(game) { game.scene = 'title'; game.menu = { sel: 0, t: 0 }; game.match = null; game.fade = 0; game.fadeTo = 0; game.ai = [null, null]; }
function gotoMenu(game) { game.scene = 'menu'; game.menu.t = 0; game.match = null; game.fade = 0; game.fadeTo = 0; }

function enterSelect(game, mode) {
  const m = game.menu, roster = CHAR_ROSTER;
  const prev = m.picks || [0, Math.min(1, roster.length - 1)];
  m.select = {
    mode, cur: prev.slice(), locked: [false, false], step: 'chars', t: 0,
    stage: m.stagePick == null ? -1 : m.stagePick,           // -1 = RANDOM
    solo: mode !== 'versus',                                   // one player drives both cursors in turn
    turn: 0,
  };
  for (const i of m.select.cur) Atlas.load(roster[i]);
  game.scene = 'select';
}

function buildLadder(player) {
  const others = playableRoster().filter(id => id !== player);
  const boss = player === 'blackwill' ? 'brawler' : 'blackwill';
  const mids = shuffled(others.filter(id => id !== boss));
  const list = mids.concat(others.includes(boss) ? [boss] : []).concat([player]);   // the last fight is yourself
  const base = Options.cpuLevel();
  const levels = list.map((_, i) => Math.max(1, Math.min(5, base - 1 + Math.round(2 * i / Math.max(1, list.length - 1)))));
  return { player, list, levels, idx: 0, time: 0, perfects: 0, continues: 0 };
}

function gotoVS(game, cfg) {
  game.scene = 'vs';
  game.menu.vs = { cfg, t: 0 };
  Atlas.loadMany(cfg.chars);
  if (typeof Stage !== 'undefined' && Stage.set) Stage.set(cfg.stage);
  playSfx('char_select');
}

function confirmSelection(game) {
  const s = game.menu.select, roster = CHAR_ROSTER;
  const chars = [roster[s.cur[0]], roster[s.cur[1]]];
  game.menu.picks = s.cur.slice(); game.menu.stagePick = s.stage;
  const stage = s.stage < 0 ? randomStage() : stageList()[s.stage].id;
  if (s.mode === 'arcade') {
    const ladder = buildLadder(chars[0]);
    gotoVS(game, { mode: 'arcade', chars: [chars[0], ladder.list[0]], cpu: [0, ladder.levels[0]], stage: HOME_STAGE[ladder.list[0]] || stage, ladder });
  } else if (s.mode === 'vscpu') gotoVS(game, { mode: 'vscpu', chars, cpu: [0, Options.cpuLevel()], stage });
  else if (s.mode === 'versus') gotoVS(game, { mode: 'versus', chars, cpu: [0, 0], stage });
  else gotoVS(game, { mode: 'training', chars, cpu: [0, 0], stage });
}

function startDemo(game) {
  const r = shuffled(playableRoster());
  beginMatch({ mode: 'demo', chars: [r[0], r[1 % r.length]], cpu: [3, 3], stage: randomStage(), rounds: 1, timer: 60 });
}
function leaveDemo(game) { gotoTitle(game); playSfx('ui_confirm'); }

function openPause(game) { game.scene = 'paused'; game.menu.sel = 0; game.menu.t = 0; playSfx('ui_move'); }

// ── options ────────────────────────────────────────────────────
const OPTION_ROWS = [
  { key: 'difficulty', label: 'DIFFICULTY', values: () => Options.DIFFICULTY.map((d, i) => i), show: v => Options.DIFFICULTY[v].name },
  { key: 'rounds', label: 'ROUNDS TO WIN', values: () => [1, 2, 3], show: v => String(v) },
  { key: 'timer', label: 'ROUND TIMER', values: () => [60, 99, 0], show: v => v ? v + ' SEC' : 'OFF' },
  { key: 'musicVol', label: 'MUSIC', values: () => [0, 0.15, 0.3, 0.45, 0.55, 0.7, 0.85, 1], show: v => volBar(v) },
  { key: 'sfxVol', label: 'SOUND FX', values: () => [0, 0.2, 0.4, 0.6, 0.8, 1], show: v => volBar(v) },
  { key: 'crt', label: 'CRT SCANLINES', values: () => [false, true], show: v => v ? 'ON' : 'OFF' },
  { key: 'shake', label: 'SCREEN SHAKE', values: () => [true, false], show: v => v ? 'ON' : 'OFF' },
  { key: 'blood', label: 'BLOOD', values: () => [true, false], show: v => v ? 'ON' : 'OFF' },
];
function volBar(v) { const n = Math.round(v * 10); return '|'.repeat(n) + '.'.repeat(10 - n); }
function applyOptions() {
  if (typeof SFX !== 'undefined') SFX.sfxVol = Options.get('sfxVol');
  if (typeof Music !== 'undefined' && Music.setVolume) Music.setVolume(Options.get('musicVol'));
}

// ── per-tick scene logic ───────────────────────────────────────
function menuStep(game) {
  const m = game.menu;
  m.t = (m.t || 0) + 1;
  const k = menuKeys();
  const nav = (n) => {
    if (k.down) m.sel = (m.sel + 1) % n;
    if (k.up) m.sel = (m.sel - 1 + n) % n;
    if (k.up || k.down) playSfx('ui_move');
  };

  if (game.scene === 'title') {
    if (k.any) { playSfx('ui_confirm'); gotoMenu(game); m.sel = 0; return; }
    if (m.t > 60 * 14) startDemo(game);                       // attract mode

  } else if (game.scene === 'menu') {
    nav(MENU_ITEMS.length);
    if (k.back) { playSfx('ui_back'); gotoTitle(game); return; }
    if (k.confirm) {
      playSfx('ui_confirm');
      const id = MENU_ITEMS[m.sel].id;
      if (id === 'movelist') { m.returnTo = 'menu'; m.mlChar = (m.picks && m.picks[0]) || 0; game.scene = 'movelist'; }
      else if (id === 'options') { m.optSel = 0; game.scene = 'options'; }
      else enterSelect(game, id);
    }

  } else if (game.scene === 'options') {
    const n = OPTION_ROWS.length + 1;
    if (k.down) { m.optSel = (m.optSel + 1) % n; playSfx('ui_move'); }
    if (k.up) { m.optSel = (m.optSel - 1 + n) % n; playSfx('ui_move'); }
    const row = OPTION_ROWS[m.optSel];
    if (row && (k.left || k.right || k.confirm)) {
      const vals = row.values(), cur = Math.max(0, vals.indexOf(Options.get(row.key)));
      const nx = (cur + (k.left ? -1 : 1) + vals.length) % vals.length;
      Options.set(row.key, vals[nx]); applyOptions(); playSfx('ui_move');
    }
    if (k.back || (!row && k.confirm)) { playSfx('ui_back'); game.scene = m.optReturn || 'menu'; m.optReturn = null; }

  } else if (game.scene === 'select') {
    selectStep(game, k);

  } else if (game.scene === 'vs') {
    const v = m.vs; v.t++;
    const ready = v.cfg.chars.every(id => Atlas.get(id));
    if (v.t === 96 || (v.t > 30 && k.confirm && ready)) v.t = Math.max(v.t, 96);
    if (v.t >= 96 && v.t < 200 && ready) { game.fadeTo = 1; v.t = 200; }
    if (v.t >= 200 && game.fade >= 0.99) beginMatch(v.cfg);

  } else if (game.scene === 'movelist') {
    const n = CHAR_ROSTER.length;
    if (m.mlChar == null) m.mlChar = 0;
    if (k.left) { m.mlChar = (m.mlChar - 1 + n) % n; m.mlPage = 0; playSfx('ui_move'); }
    if (k.right) { m.mlChar = (m.mlChar + 1) % n; m.mlPage = 0; playSfx('ui_move'); }
    if (k.down) { m.mlPage = (m.mlPage || 0) + 1; playSfx('ui_move'); }
    if (k.up) { m.mlPage = Math.max(0, (m.mlPage || 0) - 1); playSfx('ui_move'); }
    if (k.back || k.confirm) { game.scene = m.returnTo || 'menu'; playSfx('ui_back'); }

  } else if (game.scene === 'paused') {
    nav(PAUSE_ITEMS.length);
    if (k.back) { game.scene = 'fight'; playSfx('ui_back'); return; }
    if (k.confirm) {
      playSfx('ui_confirm');
      const mt = game.match;
      if (m.sel === 0) game.scene = 'fight';
      else if (m.sel === 1) { m.returnTo = 'paused'; m.mlChar = Math.max(0, CHAR_ROSTER.indexOf(game.fighters[0].charType)); game.scene = 'movelist'; }
      else if (m.sel === 2) { beginMatch({ mode: mt.mode, chars: mt.chars, cpu: mt.cpu, stage: mt.stage, ladder: mt.ladder }); }
      else if (m.sel === 3) { const mode = mt.mode === 'demo' ? 'vscpu' : mt.mode; game.match = null; enterSelect(game, mode); }
      else gotoMenu(game);
    }

  } else if (game.scene === 'ending') {
    if (m.t > 90 && k.confirm) { playSfx('ui_confirm'); gotoTitle(game); }
  }
}

function selectStep(game, k) {
  const s = game.menu.select, roster = CHAR_ROSTER, n = roster.length;
  s.t++;
  if (s.lockMsg > 0) s.lockMsg--;
  const moveCur = (i, d) => { s.cur[i] = (s.cur[i] + d + n) % n; Atlas.load(roster[s.cur[i]]); playSfx('ui_move'); };
  const tryLock = (i) => {
    const id = roster[s.cur[i]];
    if (LOCKED_CHARS[id] && s.mode !== 'training') { playSfx('ui_back'); s.lockMsg = 80; return false; }
    s.locked[i] = true; s.flash = [i, 14]; playSfx('char_select');
    return true;
  };
  if (s.flash && s.flash[1] > 0) s.flash[1]--;

  if (s.step === 'chars') {
    if (s.solo) {
      const any = k;                                           // one player, any nav keys
      const i = s.turn;
      if (any.left) moveCur(i, -1);
      if (any.right) moveCur(i, 1);
      if (any.back) {
        playSfx('ui_back');
        if (i === 1) { s.turn = 0; s.locked = [false, false]; } else { gotoMenu(game); return; }
      }
      if (any.confirm && tryLock(i)) {
        if (s.mode === 'arcade') { confirmSelection(game); return; }
        if (i === 0) s.turn = 1; else s.step = 'stage';
      }
    } else {
      for (let i = 0; i < 2; i++) {
        const p = k.p[i];
        if (!s.locked[i]) {
          if (p.left) moveCur(i, -1);
          if (p.right) moveCur(i, 1);
          if (p.confirm) tryLock(i);
        }
        if (p.back) {
          playSfx('ui_back');
          if (s.locked[i]) s.locked[i] = false; else if (!s.locked[1 - i]) { gotoMenu(game); return; }
        }
      }
      if (s.locked[0] && s.locked[1]) s.step = 'stage';
    }
  } else {                                                     // stage pick: RANDOM + every stage
    const total = stageList().length + 1;
    if (k.left) { s.stage = ((s.stage + 1 - 1 + total) % total) - 1; playSfx('ui_move'); }
    if (k.right) { s.stage = ((s.stage + 1 + 1) % total) - 1; playSfx('ui_move'); }
    if (k.back) { playSfx('ui_back'); s.step = 'chars'; s.locked = s.solo ? [true, false] : [false, false]; if (s.solo) s.turn = 1; }
    if (k.confirm) { confirmSelection(game); }
  }
}

// ── results / arcade ladder ────────────────────────────────────
function onMatchEnd(game, m) {
  const w = m.result.winner;
  if (m.mode === 'demo') { m.result.options = []; return; }
  if (m.mode === 'arcade') {
    const L = m.ladder;
    L.time += m.stats.time; L.perfects += m.stats.perfects;
    if (w === 0) m.result.options = [L.idx >= L.list.length - 1 ? 'FINISH' : 'NEXT FIGHT'];
    else m.result.options = ['CONTINUE', 'GIVE UP'];
  } else m.result.options = ['REMATCH', 'CHARACTER SELECT', 'MAIN MENU'];
}

function resultsStep(game) {
  const m = game.match, r = m.result, k = menuKeys();
  m.t++;
  if (m.mode === 'demo') { if (m.t > 150 || k.any) gotoTitle(game); return; }
  if (m.t < 50) return;                                        // let the win card breathe
  const n = r.options.length;
  if (k.down || k.right) { m.menuSel = (m.menuSel + 1) % n; playSfx('ui_move'); }
  if (k.up || k.left) { m.menuSel = (m.menuSel - 1 + n) % n; playSfx('ui_move'); }
  let choice = k.confirm ? r.options[m.menuSel] : null;
  if (m.mode === 'arcade' && r.winner !== 0) {                 // CONTINUE? countdown
    m.continueT--;
    if (m.continueT <= 0) choice = 'GIVE UP';
  }
  if (!choice) return;
  playSfx('ui_confirm');
  const L = m.ladder;
  if (choice === 'REMATCH') beginMatch({ mode: m.mode, chars: m.chars, cpu: m.cpu, stage: m.stage });
  else if (choice === 'CHARACTER SELECT') { const mode = m.mode; game.match = null; enterSelect(game, mode); }
  else if (choice === 'MAIN MENU' || choice === 'GIVE UP') gotoMenu(game);
  else if (choice === 'CONTINUE') { L.continues++; gotoVS(game, { mode: 'arcade', chars: m.chars, cpu: m.cpu, stage: m.stage, ladder: L }); }
  else if (choice === 'NEXT FIGHT') {
    L.idx++;
    const opp = L.list[L.idx];
    gotoVS(game, { mode: 'arcade', chars: [L.player, opp], cpu: [0, L.levels[L.idx]], stage: HOME_STAGE[opp] || randomStage(), ladder: L });
  } else if (choice === 'FINISH') {
    const best = Options.get('best') || {};
    best[L.player] = Math.max(best[L.player] == null ? -1 : best[L.player], Options.get('difficulty'));
    Options.set('best', best);
    game.scene = 'ending'; game.menu.t = 0; game.menu.ending = L; game.match = null; game.fade = 0; game.fadeTo = 0;
    if (typeof Music !== 'undefined') Music.sting('victory');
  }
}

// ═════════════════════════ drawing ═════════════════════════════
const UI = {
  ink: '#08080e', panel: 'rgba(10,10,18,0.82)', line: '#3b4054', dim: '#8d96ad', text: '#eef0f6',
  gold: ['#fff6c4', '#ffb300', '#ffe27a'], red: ['#ffe1d6', '#ff3b1f', '#ff8a70'], blue: ['#e6f8ff', '#3fb6ff', '#a8e2ff'],
  silver: ['#ffffff', '#9aa4b8', '#dfe5f0'],
};

// A looping sprite preview straight from the atlas (select screen, results, ending).
function drawSprite(ctx, charId, key, t, x, y, scale, facing, alpha) {
  const n = Anim.length(charId, key);
  if (!n) return false;
  const fps = (Anim.frameOf(charId, key, 0) || {}).fps || 10;
  const m = Anim.frameOf(charId, key, Math.floor(t * fps / 60) % n);
  if (!m || !m.page || !m.page.naturalWidth) return false;
  const fr = m.fr;
  ctx.save();
  if (alpha != null) ctx.globalAlpha *= alpha;
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(facing * scale, scale);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(m.page, fr[1], fr[2], fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
  ctx.restore();
  return true;
}

function drawPortrait(ctx, id, x, y, s, flip) {
  const img = HUD.portrait(id);
  ctx.fillStyle = '#16161f'; ctx.fillRect(x, y, s, s);
  if (!img) { Pix.text(ctx, (CHARACTERS[id] ? CHARACTERS[id].name : '?')[0], x + s / 2, y + s / 2 - 20, { scale: 6, color: CHAR_ACCENT[id] || '#888', align: 'center' }); return; }
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  if (flip) { ctx.translate(x + s, y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, s, s); }
  else ctx.drawImage(img, x, y, s, s);
  ctx.restore();
}

function panel(ctx, x, y, w, h, accent) {
  ctx.fillStyle = UI.ink; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.fillStyle = accent || UI.line; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = UI.ink; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  ctx.fillStyle = UI.panel; ctx.fillRect(x, y, w, h);
}

// The current stage, dimmed, as a living backdrop for the front end.
function menuBackdrop(ctx, env, dim, t) {
  const W = CFG.STAGE_W, H = CFG.STAGE_H;
  let drew = false;
  if (env && env.world && typeof Stage !== 'undefined' && Stage.drawBack) {
    try {
      Stage.drawBack(env.wctx, { frame: t, camPan: Math.sin(t * 0.004) * 0.6 });
      if (Stage.drawFront) Stage.drawFront(env.wctx, { frame: t, camPan: Math.sin(t * 0.004) * 0.6 });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(env.world, 0, 0, W, H);
      drew = true;
    } catch (e) { /* fall through to the flat backdrop */ }
  }
  if (!drew) { ctx.fillStyle = '#10101a'; ctx.fillRect(0, 0, W, H); }
  ctx.fillStyle = `rgba(6,6,12,${dim})`; ctx.fillRect(0, 0, W, H);
  // drifting diagonal speed bands — cheap motion so no screen ever sits dead still
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let i = 0; i < 9; i++) {
    const x = ((i * 190 + t * 0.6) % (W + 400)) - 200;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 70, 0); ctx.lineTo(x - 130, H); ctx.lineTo(x - 200, H); ctx.closePath(); ctx.fill();
  }
}

function drawLogo(ctx, cx, y, s, t) {
  const wob = Math.round(Math.sin(t * 0.05) * 2);
  Pix.text(ctx, 'MINDLESS', cx, y + wob, { scale: s, grad: UI.red, outline: '#2a0400', shadow: 'rgba(0,0,0,0.55)', italic: true, bold: true, align: 'center' });
  Pix.text(ctx, 'BRAWLER', cx - s * 6, y + s * 8 + 6 - wob, { scale: s, grad: UI.blue, outline: '#04182a', shadow: 'rgba(0,0,0,0.55)', italic: true, bold: true, align: 'center' });
  Pix.text(ctx, 'II', cx + Pix.width('BRAWLER', s) / 2 + s * 2, y + s * 8 + 6 - wob - s * 2, { scale: s + 4, grad: UI.gold, outline: '#3a1c00', shadow: 'rgba(0,0,0,0.55)', italic: true, bold: true });
}

function footer(ctx, text) {
  Pix.text(ctx, text, CFG.STAGE_W / 2, CFG.STAGE_H - 26, { scale: 1, color: UI.dim, outline: UI.ink, align: 'center' });
}

function drawTitle(ctx, game, env) {
  const t = game.menu.t, W = CFG.STAGE_W;
  menuBackdrop(ctx, env, 0.62, t);
  drawLogo(ctx, W / 2, 150, 14, t);
  Pix.text(ctx, 'MMA IN A PHONE BOOTH THAT OCCASIONALLY SUMMONS A MECH', W / 2, 430, { scale: 2, color: '#c9cfdd', outline: UI.ink, align: 'center' });
  if (t % 50 < 34) Pix.text(ctx, 'PRESS ANY BUTTON', W / 2, 520, { scale: 4, grad: UI.gold, outline: '#3a1c00', italic: true, align: 'center' });
  footer(ctx, 'KEYBOARD OR GAMEPAD   ·   [M] MUTE   ·   [V] CRT FILTER');
}

function drawMainMenu(ctx, game, env) {
  const m = game.menu, W = CFG.STAGE_W;
  menuBackdrop(ctx, env, 0.7, m.t + 600);
  drawLogo(ctx, 330, 60, 7, m.t);
  const x = 150, y0 = 250;
  for (let i = 0; i < MENU_ITEMS.length; i++) {
    const on = i === m.sel, y = y0 + i * 58;
    if (on) {
      ctx.fillStyle = 'rgba(255,60,30,0.2)'; ctx.fillRect(x - 40, y - 10, 470, 48);
      ctx.fillStyle = '#ff3b1f'; ctx.fillRect(x - 40, y - 10, 8, 48);
    }
    Pix.text(ctx, MENU_ITEMS[i].label, x + (on ? 12 : 0), y, { scale: 4, grad: on ? UI.gold : UI.silver, outline: UI.ink, italic: true, alpha: on ? 1 : 0.72 });
  }
  panel(ctx, 700, 250, 470, 330, '#3b4054');
  const it = MENU_ITEMS[m.sel];
  Pix.text(ctx, it.label, 724, 272, { scale: 3, grad: UI.gold, outline: UI.ink, italic: true });
  Pix.wrap(ctx, it.desc, 724, 318, 420, { scale: 2, color: UI.text, lineHeight: 11 });
  // a rotating fighter shows off in the info panel
  const roster = playableRoster(), who = roster[Math.floor(m.t / 240) % roster.length];
  Atlas.load(who);
  ctx.save(); ctx.beginPath(); ctx.rect(700, 250, 470, 330); ctx.clip();
  drawSprite(ctx, who, 'idle', m.t, 1050, 576, 1, -1);
  ctx.restore();
  Pix.text(ctx, CHARACTERS[who].name, 724, 548, { scale: 2, color: CHAR_ACCENT[who], outline: UI.ink });
  const diff = Options.difficultyName();
  footer(ctx, `W/S OR ARROWS: MOVE    F / K / ENTER: SELECT    G / L / ESC: BACK        DIFFICULTY: ${diff}`);
}

function drawOptions(ctx, game, env) {
  const m = game.menu, W = CFG.STAGE_W;
  menuBackdrop(ctx, env, 0.78, m.t + 300);
  Pix.text(ctx, 'OPTIONS', W / 2, 60, { scale: 6, grad: UI.gold, outline: '#3a1c00', italic: true, align: 'center' });
  panel(ctx, 250, 140, 780, 470);
  for (let i = 0; i <= OPTION_ROWS.length; i++) {
    const row = OPTION_ROWS[i], y = 166 + i * 48, on = i === m.optSel;
    if (on) { ctx.fillStyle = 'rgba(255,60,30,0.2)'; ctx.fillRect(254, y - 10, 772, 40); ctx.fillStyle = '#ff3b1f'; ctx.fillRect(254, y - 10, 6, 40); }
    if (!row) { Pix.text(ctx, 'BACK', W / 2, y, { scale: 3, grad: on ? UI.gold : UI.silver, outline: UI.ink, align: 'center', italic: true }); continue; }
    Pix.text(ctx, row.label, 290, y, { scale: 3, grad: on ? UI.gold : UI.silver, outline: UI.ink, italic: true });
    const val = row.show(Options.get(row.key));
    Pix.text(ctx, (on ? '◀ ' : '') + val + (on ? ' ▶' : ''), 990, y, { scale: 3, color: on ? '#ffffff' : '#aab2c6', outline: UI.ink, align: 'right' });
  }
  footer(ctx, 'UP/DOWN: SELECT    LEFT/RIGHT: CHANGE    ESC: BACK');
}

function ratingPips(ctx, id, x, y, align) {
  const names = ['POWER', 'SPEED', 'RANGE', 'HEALTH', 'EASE'], r = CHAR_RATING[id] || [3, 3, 3, 3, 3];
  for (let i = 0; i < 5; i++) {
    const yy = y + i * 16;
    const lx = align === 'right' ? x - 60 : x;
    Pix.text(ctx, names[i], align === 'right' ? x : x, yy, { scale: 1, color: UI.dim, outline: UI.ink, align });
    for (let p = 0; p < 5; p++) {
      const px = align === 'right' ? lx - 14 - p * 13 : lx + 56 + p * 13;
      ctx.fillStyle = UI.ink; ctx.fillRect(px - 1, yy - 1, 12, 9);
      ctx.fillStyle = p < r[i] ? (CHAR_ACCENT[id] || '#fff') : '#2c2f3c'; ctx.fillRect(px, yy, 10, 7);
    }
  }
}

function drawSelect(ctx, game, env) {
  const m = game.menu, s = m.select, roster = CHAR_ROSTER, W = CFG.STAGE_W, H = CFG.STAGE_H;
  menuBackdrop(ctx, env, 0.74, s.t + 900);
  const title = s.step === 'stage' ? 'CHOOSE THE STAGE' : (s.mode === 'arcade' ? 'ARCADE: CHOOSE YOUR FIGHTER' : s.solo && s.turn === 1 ? 'CHOOSE THE OPPONENT' : 'CHOOSE YOUR FIGHTER');
  Pix.text(ctx, title, W / 2, 26, { scale: 4, grad: UI.gold, outline: '#3a1c00', italic: true, align: 'center' });

  // roster strip
  const cs = 132, gap = 16, total = roster.length * cs + (roster.length - 1) * gap, x0 = Math.round((W - total) / 2), y0 = 84;
  for (let i = 0; i < roster.length; i++) {
    const id = roster[i], x = x0 + i * (cs + gap);
    const c0 = s.cur[0] === i, c1 = s.cur[1] === i && s.mode !== 'arcade' && (!s.solo || s.turn === 1 || s.locked[1]);
    ctx.fillStyle = UI.ink; ctx.fillRect(x - 5, y0 - 5, cs + 10, cs + 10);
    const blink = s.t % 16 < 8;
    if (c0 && c1) { ctx.fillStyle = HUD.P_COL[0]; ctx.fillRect(x - 4, y0 - 4, cs / 2 + 4, cs + 8); ctx.fillStyle = HUD.P_COL[1]; ctx.fillRect(x + cs / 2, y0 - 4, cs / 2 + 4, cs + 8); }
    else if (c0) { ctx.fillStyle = s.locked[0] || blink ? HUD.P_COL[0] : '#d6f1ff'; ctx.fillRect(x - 4, y0 - 4, cs + 8, cs + 8); }
    else if (c1) { ctx.fillStyle = s.locked[1] || blink ? HUD.P_COL[1] : '#ffd9d6'; ctx.fillRect(x - 4, y0 - 4, cs + 8, cs + 8); }
    else { ctx.fillStyle = '#3b4054'; ctx.fillRect(x - 2, y0 - 2, cs + 4, cs + 4); }
    drawPortrait(ctx, id, x, y0, cs);
    if (LOCKED_CHARS[id]) {
      ctx.fillStyle = 'rgba(6,6,12,0.72)'; ctx.fillRect(x, y0, cs, cs);
      Pix.text(ctx, s.mode === 'training' ? 'PREVIEW' : 'COMING', x + cs / 2, y0 + 44, { scale: 2, color: '#c9cfdd', outline: UI.ink, align: 'center' });
      Pix.text(ctx, s.mode === 'training' ? 'ONLY' : 'SOON', x + cs / 2, y0 + 66, { scale: 2, color: '#c9cfdd', outline: UI.ink, align: 'center' });
    } else if (!c0 && !c1) { ctx.fillStyle = 'rgba(6,6,12,0.35)'; ctx.fillRect(x, y0, cs, cs); }
    ctx.fillStyle = 'rgba(6,6,12,0.78)'; ctx.fillRect(x, y0 + cs - 20, cs, 20);
    Pix.text(ctx, CHARACTERS[id].name, x + cs / 2, y0 + cs - 16, { scale: 1, color: c0 || c1 ? '#ffffff' : '#aab2c6', align: 'center' });
    if (c0) Pix.text(ctx, '1P', x + 5, y0 + 5, { scale: 2, color: HUD.P_COL[0], outline: UI.ink });
    if (c1) Pix.text(ctx, s.mode === 'versus' ? '2P' : (s.mode === 'training' ? 'DUMMY' : 'CPU'), x + cs - 5, y0 + 5, { scale: 2, color: HUD.P_COL[1], outline: UI.ink, align: 'right' });
    if (s.flash && s.flash[1] > 0 && s.cur[s.flash[0]] === i) { ctx.fillStyle = `rgba(255,255,255,${s.flash[1] / 16})`; ctx.fillRect(x, y0, cs, cs); }
  }

  // the two corners
  for (let side = 0; side < 2; side++) {
    const show = side === 0 || s.mode !== 'arcade';
    const id = roster[s.cur[side]], left = side === 0, al = left ? 'left' : 'right';
    const px = left ? 60 : W - 60, cx = left ? 250 : W - 250;
    ctx.fillStyle = 'rgba(6,6,12,0.5)'; ctx.fillRect(left ? 40 : W - 460, 250, 420, 400);
    ctx.fillStyle = HUD.P_COL[side]; ctx.fillRect(left ? 40 : W - 46, 250, 6, 400);
    if (!show) {
      Pix.text(ctx, '?', cx, 360, { scale: 16, color: '#2c3040', outline: UI.ink, align: 'center' });
      Pix.text(ctx, 'THE WHOLE ROSTER', cx, 520, { scale: 2, color: UI.dim, outline: UI.ink, align: 'center' });
      continue;
    }
    const pending = s.solo && side === 1 && s.turn === 0 && !s.locked[1];
    const a = pending ? 0.35 : 1;
    ctx.save(); ctx.globalAlpha = a;
    if (Atlas.get(id)) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(cx + (left ? 70 : -70), 632, 84, 12, 0, 0, Math.PI * 2); ctx.fill();
      const anim = s.locked[side] && Anim.has(id, 'superstart') ? 'superstart' : 'idle';
      drawSprite(ctx, id, anim, s.t, cx + (left ? 70 : -70), 630, 1.5, left ? 1 : -1);
    } else drawPortrait(ctx, id, cx - 110 + (left ? 70 : -70), 400, 220, !left);
    Pix.text(ctx, CHARACTERS[id].name, px, 264, { scale: 4, color: CHAR_ACCENT[id], outline: UI.ink, italic: true, align: al });
    Pix.text(ctx, CHAR_TITLE[id] || '', px, 300, { scale: 2, color: UI.text, outline: UI.ink, align: al });
    ratingPips(ctx, id, px, 334, al);
    ctx.restore();
    if (s.locked[side]) Pix.text(ctx, 'READY!', cx + (left ? 70 : -70), 300, { scale: 3, grad: UI.gold, outline: '#3a1c00', italic: true, align: 'center' });
  }

  // centre column: blurb or the stage picker
  const focus = s.solo ? s.turn : (s.locked[0] && !s.locked[1] ? 1 : 0);
  const fid = roster[s.cur[s.mode === 'arcade' ? 0 : focus]];
  if (s.step === 'chars') {
    panel(ctx, 480, 300, 320, 250, CHAR_ACCENT[fid]);
    Pix.text(ctx, CHARACTERS[fid].name, 640, 316, { scale: 3, color: CHAR_ACCENT[fid], outline: UI.ink, italic: true, align: 'center' });
    Pix.wrap(ctx, LOCKED_CHARS[fid] ? LOCKED_CHARS[fid] : CHAR_STYLE[fid] || '', 494, 354, 296, { scale: 1, color: UI.text, lineHeight: 13 });
    const st = CHARACTERS[fid].stats;
    Pix.text(ctx, 'HEALTH ' + st.maxHp, 494, 500, { scale: 1, color: '#ffcf3d', outline: UI.ink });
    Pix.text(ctx, 'SUPER: ' + [...new Set(Object.values(CHARACTERS[fid].superMap || {}))].map(k => SUPER_NAMES[k] || k).join(' / '), 494, 514, { scale: 1, color: '#8fd3ff', outline: UI.ink });
    const best = (Options.get('best') || {})[fid];
    if (best != null && best >= 0) Pix.text(ctx, '★ ARCADE CLEAR: ' + Options.DIFFICULTY[best].name, 640, 526, { scale: 1, color: '#ffcf3d', outline: UI.ink, align: 'center' });
    if (s.lockMsg > 0) Pix.text(ctx, 'TRAINING MODE ONLY FOR NOW', 640, 570, { scale: 2, color: '#ff6b6b', outline: UI.ink, align: 'center' });
    footer(ctx, s.solo ? 'LEFT/RIGHT: CHOOSE    F / K / ENTER: LOCK IN    G / L / ESC: BACK'
      : 'P1: A/D + F        P2: ARROWS + K        (GAMEPADS: D-PAD + A)        BACK: G / L');
  } else {
    const list = stageList(), idx = s.stage;
    const info = idx < 0 ? { name: 'RANDOM', sub: 'LET THE CITY DECIDE' } : list[idx];
    panel(ctx, 470, 290, 340, 280, '#ffb300');
    if (idx >= 0 && typeof Stage !== 'undefined' && Stage.thumb) {
      try { const th = Stage.thumb(list[idx].id); if (th) { ctx.imageSmoothingEnabled = false; ctx.drawImage(th, 480, 300, 320, 180); } } catch (e) { /* no thumb */ }
    } else {
      ctx.fillStyle = '#16161f'; ctx.fillRect(480, 300, 320, 180);
      Pix.text(ctx, '?', 640, 340, { scale: 12, color: '#3b4054', align: 'center' });
    }
    Pix.text(ctx, '◀', 440, 380, { scale: 4, grad: UI.gold, outline: UI.ink, align: 'center' });
    Pix.text(ctx, '▶', 840, 380, { scale: 4, grad: UI.gold, outline: UI.ink, align: 'center' });
    Pix.text(ctx, info.name, 640, 496, { scale: 3, grad: UI.gold, outline: UI.ink, italic: true, align: 'center' });
    Pix.text(ctx, info.sub || '', 640, 532, { scale: 1, color: UI.dim, outline: UI.ink, align: 'center' });
    footer(ctx, 'LEFT/RIGHT: STAGE    F / K / ENTER: FIGHT!    G / L / ESC: BACK');
  }
}

function drawVS(ctx, game, env) {
  const v = game.menu.vs, t = v.t, W = CFG.STAGE_W, H = CFG.STAGE_H, cfg = v.cfg;
  menuBackdrop(ctx, env, 0.66, t + 200);
  const slide = Math.min(1, t / 14), ease = 1 - Math.pow(1 - slide, 3);
  for (let side = 0; side < 2; side++) {
    const id = cfg.chars[side], left = side === 0;
    const x = left ? Math.round(-420 + ease * 480) : Math.round(W + 60 - ease * 480);
    ctx.fillStyle = UI.ink; ctx.fillRect(x - 6, 148, 372, 372);
    ctx.fillStyle = HUD.P_COL[side]; ctx.fillRect(x - 4, 150, 368, 368);
    drawPortrait(ctx, id, x, 154, 360, !left);
    Pix.text(ctx, CHARACTERS[id].name, x + 180, 536, { scale: 5, color: CHAR_ACCENT[id], outline: UI.ink, italic: true, align: 'center' });
    const tag = cfg.cpu[side] ? 'CPU · ' + Options.DIFFICULTY[Math.max(0, cfg.cpu[side] - 1)].name : (side === 0 ? 'PLAYER 1' : cfg.mode === 'training' ? 'DUMMY' : 'PLAYER 2');
    Pix.text(ctx, tag, x + 180, 584, { scale: 2, color: UI.text, outline: UI.ink, align: 'center' });
  }
  const pop = t < 14 ? 0 : Math.min(1, (t - 14) / 6);
  if (pop > 0) Pix.text(ctx, 'VS', W / 2, 280, { scale: 16, grad: UI.gold, outline: '#3a1c00', shadow: 'rgba(0,0,0,0.6)', italic: true, align: 'center', zoom: 1 + (1 - pop) * 1.5, alpha: pop });
  const st = stageInfo(cfg.stage);
  Pix.text(ctx, st.name, W / 2, 60, { scale: 3, grad: UI.silver, outline: UI.ink, italic: true, align: 'center' });
  if (st.sub) Pix.text(ctx, st.sub, W / 2, 96, { scale: 1, color: UI.dim, outline: UI.ink, align: 'center' });
  if (cfg.ladder) Pix.text(ctx, `ARCADE · FIGHT ${cfg.ladder.idx + 1} OF ${cfg.ladder.list.length}`, W / 2, 648, { scale: 2, grad: UI.gold, outline: UI.ink, align: 'center' });
  if (t > 40 && !cfg.chars.every(id => Atlas.get(id))) Pix.text(ctx, 'LOADING…', W / 2, 680, { scale: 1, color: UI.dim, align: 'center' });
}

function drawMoveList(ctx, game, env) {
  const m = game.menu, W = CFG.STAGE_W, H = CFG.STAGE_H, id = CHAR_ROSTER[m.mlChar || 0], ml = movelistFor(id);
  if (env) menuBackdrop(ctx, env, 0.86, m.t); else { ctx.fillStyle = 'rgba(6,6,12,0.92)'; ctx.fillRect(0, 0, W, H); }
  Pix.text(ctx, '◀  ' + CHARACTERS[id].name + '  ▶', W / 2, 16, { scale: 4, color: CHAR_ACCENT[id], outline: UI.ink, italic: true, align: 'center' });
  // both columns flow as one scrolling page of lines
  const top = 66, bottom = H - 44, lh = 20;
  const perCol = Math.floor((bottom - top) / lh), perPage = perCol * 2;
  const lines = [];
  for (const sec of ml.L.concat(ml.R)) {
    // never strand a heading at the foot of a column: push it (and at least two rows) to the next one
    while (lines.length % perCol > perCol - 3) lines.push({});
    if (lines.length % perCol === 0) while (lines.length && !lines[lines.length - 1].title && !lines[lines.length - 1].name && lines.length % perCol !== 0) lines.pop();
    lines.push({ title: sec.title });
    for (const r of sec.rows) lines.push({ name: r[0], input: r[1] });
    if (lines.length % perCol !== 0) lines.push({});
  }
  const pages = Math.max(1, Math.ceil(lines.length / perPage));
  m.mlPage = Math.max(0, Math.min(pages - 1, m.mlPage || 0));
  const start = m.mlPage * perPage;
  for (let i = 0; i < perPage && start + i < lines.length; i++) {
    const ln = lines[start + i], colN = i < perCol ? 0 : 1, x = colN ? 660 : 40, y = top + (i % perCol) * lh;
    if (ln.title) {
      Pix.text(ctx, ln.title, x, y + 2, { scale: 2, color: '#ffcf3d', outline: UI.ink });
      ctx.fillStyle = '#3b4054'; ctx.fillRect(x, y + 18, 580, 1);
    } else if (ln.name) {
      Pix.text(ctx, ln.name, x + 6, y + 2, { scale: 2, color: UI.text });
      Pix.text(ctx, ln.input, x + 580, y + 2, { scale: 2, color: '#8fd3ff', align: 'right' });
    }
  }
  if (pages > 1) Pix.text(ctx, `PAGE ${m.mlPage + 1} / ${pages}   ↑ ↓`, W / 2, H - 46, { scale: 1, color: '#ffcf3d', outline: UI.ink, align: 'center' });
  footer(ctx, 'LEFT/RIGHT: FIGHTER    UP/DOWN: PAGE    CONFIRM / BACK: CLOSE        ▶ = TOWARD THE OPPONENT   ◀ = AWAY   P = PUNCH   K = KICK');
}

function drawPauseOverlay(ctx, game) {
  const m = game.menu, W = CFG.STAGE_W, H = CFG.STAGE_H;
  ctx.fillStyle = 'rgba(6,6,12,0.74)'; ctx.fillRect(0, 0, W, H);
  Pix.text(ctx, 'PAUSED', W / 2, 96, { scale: 8, grad: UI.gold, outline: '#3a1c00', italic: true, align: 'center' });
  for (let i = 0; i < PAUSE_ITEMS.length; i++) {
    const on = i === m.sel, y = 220 + i * 50;
    if (on) { ctx.fillStyle = 'rgba(255,60,30,0.22)'; ctx.fillRect(W / 2 - 250, y - 10, 500, 44); }
    Pix.text(ctx, PAUSE_ITEMS[i], W / 2, y, { scale: 3, grad: on ? UI.gold : UI.silver, outline: UI.ink, italic: true, align: 'center', alpha: on ? 1 : 0.7 });
  }
  panel(ctx, 190, 500, 900, 150);
  const rows = [
    ['P1', 'A/D MOVE · S CROUCH · W UP-MODIFIER · F PUNCH · G KICK · SPACE JUMP · H SUPER'],
    ['P2', "ARROWS · K PUNCH · L KICK · ; JUMP · ' SUPER"],
    ['PAD', 'D-PAD MOVE · X PUNCH · A KICK · B JUMP · Y SUPER · RB GRAB'],
    ['', 'DOUBLE-TAP TOWARD = RUN · DOUBLE-TAP AWAY = BACKDASH · HOLD AWAY = BLOCK'],
    ['', 'TAP AWAY JUST BEFORE IMPACT = PARRY · PUNCH+KICK = GRAB · DIRECTION + BUTTON = DIFFERENT MOVE'],
  ];
  rows.forEach((r, i) => {
    Pix.text(ctx, r[0], 214, 518 + i * 24, { scale: 2, color: '#ffcf3d', outline: UI.ink });
    Pix.text(ctx, r[1], 280, 521 + i * 24, { scale: 1, color: UI.text });
  });
}

function drawResults(ctx, game) {
  const m = game.match, r = m.result, W = CFG.STAGE_W, H = CFG.STAGE_H;
  if (!r || m.mode === 'demo') return;
  const a = Math.min(1, m.t / 30);
  ctx.fillStyle = `rgba(6,6,12,${0.62 * a})`; ctx.fillRect(0, 0, W, H);
  if (m.t < 20) return;
  const w = r.winner, f = w >= 0 ? game.fighters[w] : null;
  const head = w < 0 ? 'DRAW GAME' : f.char.name + ' WINS';
  const lose = m.mode === 'arcade' && w !== 0;
  Pix.text(ctx, lose ? 'YOU LOSE' : head, W / 2, 130, { scale: 9, grad: lose ? UI.red : (w === 1 ? UI.red : UI.blue), outline: UI.ink, shadow: 'rgba(0,0,0,0.6)', italic: true, align: 'center' });
  if (f) {
    drawPortrait(ctx, f.charType, W / 2 - 90, 226, 180, w === 1);
    ctx.fillStyle = HUD.P_COL[w]; ctx.fillRect(W / 2 - 94, 406, 188, 4);
  }
  Pix.text(ctx, `${m.wins[0]}  -  ${m.wins[1]}`, W / 2, 430, { scale: 4, grad: UI.silver, outline: UI.ink, align: 'center' });
  if (m.mode === 'arcade' && !lose) Pix.text(ctx, `FIGHT ${m.ladder.idx + 1} OF ${m.ladder.list.length} CLEARED`, W / 2, 476, { scale: 2, color: '#ffcf3d', outline: UI.ink, align: 'center' });
  if (lose) Pix.text(ctx, 'CONTINUE?  ' + Math.max(0, Math.ceil(m.continueT / 60)), W / 2, 476, { scale: 4, grad: UI.gold, outline: UI.ink, italic: true, align: 'center' });
  if (m.t < 50) return;
  const n = r.options.length;
  for (let i = 0; i < n; i++) {
    const on = i === m.menuSel, y = 536 + i * 44;
    if (on) { ctx.fillStyle = 'rgba(255,60,30,0.24)'; ctx.fillRect(W / 2 - 240, y - 8, 480, 38); }
    Pix.text(ctx, r.options[i], W / 2, y, { scale: 3, grad: on ? UI.gold : UI.silver, outline: UI.ink, italic: true, align: 'center', alpha: on ? 1 : 0.7 });
  }
}

function drawEnding(ctx, game, env) {
  const m = game.menu, L = m.ending, W = CFG.STAGE_W, t = m.t;
  menuBackdrop(ctx, env, 0.6, t);
  Pix.text(ctx, 'ARCADE CLEAR', W / 2, 70, { scale: 9, grad: UI.gold, outline: '#3a1c00', shadow: 'rgba(0,0,0,0.6)', italic: true, align: 'center' });
  const id = L.player;
  ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(W / 2, 612, 110, 14, 0, 0, Math.PI * 2); ctx.fill();
  drawSprite(ctx, id, Anim.has(id, 'superstart') ? 'superstart' : 'idle', t, W / 2, 610, 2, 1);
  Pix.text(ctx, CHARACTERS[id].name, W / 2, 180, { scale: 5, color: CHAR_ACCENT[id], outline: UI.ink, italic: true, align: 'center' });
  const secs = Math.round(L.time / 60);
  const rows = [['DIFFICULTY', Options.difficultyName()], ['FIGHT TIME', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`], ['PERFECT ROUNDS', String(L.perfects)], ['CONTINUES', String(L.continues)]];
  rows.forEach((r, i) => {
    Pix.text(ctx, r[0], 150, 300 + i * 40, { scale: 2, color: UI.dim, outline: UI.ink });
    Pix.text(ctx, r[1], 430, 296 + i * 40, { scale: 3, grad: UI.silver, outline: UI.ink, align: 'right' });
  });
  Pix.wrap(ctx, 'THE BOOTH IS QUIET. FOR NOW.', 860, 320, 340, { scale: 2, color: UI.text, lineHeight: 12 });
  if (t > 90 && t % 50 < 34) Pix.text(ctx, 'PRESS A BUTTON', W / 2, 660, { scale: 3, grad: UI.gold, outline: UI.ink, italic: true, align: 'center' });
}

function drawLoading(ctx) {
  const W = CFG.STAGE_W, H = CFG.STAGE_H;
  ctx.fillStyle = '#08080e'; ctx.fillRect(0, 0, W, H);
  Pix.text(ctx, 'LOADING…', W / 2, H / 2 - 10, { scale: 3, grad: UI.silver, align: 'center', italic: true });
}

// env = { world, wctx } — the 1280×720 world buffer, borrowed to paint stage backdrops
function drawMenu(ctx, game, env) {
  switch (game.scene) {
    case 'title': drawTitle(ctx, game, env); break;
    case 'menu': drawMainMenu(ctx, game, env); break;
    case 'options': drawOptions(ctx, game, env); break;
    case 'select': drawSelect(ctx, game, env); break;
    case 'vs': drawVS(ctx, game, env); break;
    case 'movelist': drawMoveList(ctx, game, env); break;
    case 'ending': drawEnding(ctx, game, env); break;
  }
}
