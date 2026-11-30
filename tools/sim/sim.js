#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// tools/sim/sim.js — headless match simulator for Mindless Brawler II.
//
// Loads the REAL game scripts (the list is parsed out of index.html, in order) into a
// Node `vm` context with just enough DOM / canvas / audio stubs for them to boot, then
// drives `logicStep()` directly — no browser, no rendering, no sound, no npm deps.
//
//   node tools/sim/sim.js --matches 20                    round-robin, every pairing, L3 v L3
//   node tools/sim/sim.js --matches 10 --levels 1,5       level pairing (both seatings are played)
//   node tools/sim/sim.js --matches 40 --chars brawler,xamora
//   node tools/sim/sim.js --ladder --matches 6            every level-vs-level pairing (strength check)
//   node tools/sim/sim.js --script "P 8 fP 8 fP" --char brawler [--vs xamora] [--dist 90] [--dummy idle]
//   node tools/sim/sim.js --help
//
// Every simulated frame runs the invariant checks (see checkInvariants). A violation prints
// the frame, both fighters, the last 30 frames of inputs, and exits non-zero.
//
// Also usable as a library:  const sim = require('./tools/sim/sim.js');  (see module.exports)
// ─────────────────────────────────────────────────────────────────────────────
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const FPS = 60;

// ── tiny seeded PRNG (mulberry32) — the game's Math.random is replaced by this so a
//    (seed, matchup) pair replays bit-for-bit ─────────────────────────────────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── script list: parsed from index.html so added/renamed files are picked up automatically ──
function scriptList(indexPath) {
  const html = fs.readFileSync(indexPath || path.join(ROOT, 'index.html'), 'utf8');
  const out = [];
  const re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const src = m[1].split('?')[0];
    if (/^(https?:)?\/\//.test(src)) continue;   // never fetch remote scripts
    out.push(src);
  }
  if (!out.length) throw new Error('sim: no <script src> tags found in index.html');
  return out;
}

// ── DOM stubs ─────────────────────────────────────────────────────────────────────
// A callable "black hole": any property read / call / construct returns itself, numeric
// coercion gives 0. Stands in for the 2D context, gradients, audio nodes, etc.
function blackHole() {
  const target = function () {};
  const p = new Proxy(target, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;          // never look like a thenable
      if (k === 'toString') return () => '';
      if (k === 'valueOf') return () => 0;
      if (k === 'length') return 0;
      return p;
    },
    set() { return true; },
    apply() { return p; },
    construct() { return p; },
    has() { return true; },
  });
  return p;
}

function makeElement(tag) {
  const hole = blackHole();
  return {
    tagName: String(tag || 'div').toUpperCase(),
    width: 1280, height: 720, style: {}, dataset: {}, children: [],
    getContext() { return hole; },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { return c; }, removeChild(c) { return c; }, remove() {},
    setAttribute() {}, getAttribute() { return null },
    getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 720 }; },
    play() { return Promise.resolve(); }, pause() {}, load() {},
    focus() {}, blur() {},
  };
}

// Build the vm context and load every game script. Returns a handle `G` with the game's
// globals pulled out (top-level const/let/class live in the context's script scope, not on
// the global object, so they are fetched with an in-context expression).
function loadGame(opts) {
  opts = opts || {};
  const rand = mulberry32(opts.seed != null ? opts.seed : 1);
  const elements = {};
  const sandbox = {
    console,
    setTimeout() { return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
    requestAnimationFrame() { return 0; },        // the render loop never runs — the sim calls logicStep()
    cancelAnimationFrame() {},
    performance: { now: () => 0 },
    navigator: { userAgent: 'mb2-sim', getGamepads: () => [] },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: 'http://localhost/', search: '', hash: '' },
    addEventListener() {}, removeEventListener() {},
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    // NOTE: no AudioContext / fetch on purpose — the sound engine feature-tests those and goes
    // silent when they are absent. Image / Audio are inert stubs (never fire onload).
    Image: class { constructor() { this.complete = false; this.width = 0; this.height = 0; this.src = ''; } addEventListener() {} removeEventListener() {} decode() { return new Promise(() => {}); } },
    Audio: class { constructor() { this.paused = true; this.volume = 1; this.loop = false; this.src = ''; this.currentTime = 0; } addEventListener() {} removeEventListener() {} play() { return new Promise(() => {}); } pause() {} load() {} },
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {} }; },
  };
  sandbox.document = {
    getElementById(id) { return elements[id] || (elements[id] = makeElement('canvas')); },
    createElement(tag) { return makeElement(tag); },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    head: makeElement('head'), body: makeElement('body'), documentElement: makeElement('html'),
    hidden: false, visibilityState: 'visible',
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext('Math.random = __r; ', Object.assign(ctx, { __r: rand }));

  const files = opts.scripts || scriptList(opts.index);
  for (const rel of files) {
    const file = path.join(ROOT, rel);
    const override = opts.override && opts.override[rel];
    const code = override != null ? fs.readFileSync(override, 'utf8') : fs.readFileSync(file, 'utf8');
    vm.runInContext(code, ctx, { filename: override || file });
  }

  // Pull out what the sim needs. Anything optional is feature-tested so a rename elsewhere
  // produces a clear error here instead of a crash mid-match.
  const G = vm.runInContext(`({
    CFG, game, CHARACTERS, MOVES,
    CHAR_ROSTER: (typeof CHAR_ROSTER !== 'undefined' ? CHAR_ROSTER : Object.keys(CHARACTERS)),
    CPU: (typeof CPU !== 'undefined' ? CPU : null),
    Fighter, Pad,
    Projectiles: (typeof Projectiles !== 'undefined' ? Projectiles : []),
    logicStep,
    resetMatch: (typeof resetMatch !== 'undefined' ? resetMatch : null),
    beginMatch: (typeof beginMatch !== 'undefined' ? beginMatch : null),
    startRound: (typeof startRound !== 'undefined' ? startRound : null),
    canExecute: (typeof canExecute !== 'undefined' ? canExecute : null),
    canGroundPound: (typeof canGroundPound !== 'undefined' ? canGroundPound : null),
  })`, ctx);
  G.ctx = ctx;
  G.files = files;
  G.rand = rand;
  G.reseed = (seed) => { const r = mulberry32(seed); ctx.__r = r; vm.runInContext('Math.random = __r;', ctx); G.rand = r; };
  installHooks(G);
  return G;
}

// ── instrumentation ───────────────────────────────────────────────────────────────
// Non-invasive wrappers installed INSIDE the context (the game files are untouched):
//   Fighter.startMove  → move-usage histogram (which moves actually came out)
//   landAttack         → outcome of every strike/projectile (hit / block / parry / armor)
//   pushFeed           → the kill-feed doubles as an event log (PARRY!, PUSHBLOCK!, cinematics…)
//   Fighter.setState   → state-entry counts (supers, techs, rolls, gassed…)
// All of them funnel into G.hook.* callbacks, which the match runner swaps per match.
function installHooks(G) {
  G.hook = { move: null, land: null, feed: null, state: null };
  G.ctx.__hook = G.hook;
  vm.runInContext(`(() => {
    const H = __hook;
    const sm = Fighter.prototype.startMove;
    Fighter.prototype.startMove = function (name, isAir) {
      if (H.move) H.move(this, name, !!isAir);
      return sm.call(this, name, isAir);
    };
    const ss = Fighter.prototype.setState;
    Fighter.prototype.setState = function (name) {
      if (H.state) H.state(this, name, this.state);
      return ss.call(this, name);
    };
    if (typeof landAttack === 'function') {
      const la = landAttack;
      landAttack = function (att, vic, move, game, sourceX, cp) {
        if (!H.land) return la(att, vic, move, game, sourceX, cp);
        const hp0 = vic.hp, st0 = vic.state, m0 = vic.meter, live = att.move === move, name = att.moveName;
        const vmv = vic.move, vf = vic.f, vmc = vic.madeContact;   // what the victim was doing (analysis scripts)
        const r = la(att, vic, move, game, sourceX, cp);
        let out = 'other';
        if (vic.hp === hp0 && vic.meter > m0 && vic.state === st0) out = 'parry';
        else if (vic.state === 'blockstun' && vic.f === 0) out = 'block';
        else if (vic.hp < hp0 || vic.state !== st0) out = 'hit';
        H.land(att, vic, move, live, name, out, hp0 - vic.hp, st0, vmv, vf, vmc);
        return r;
      };
    }
    if (typeof pushFeed === 'function') {
      const pf = pushFeed;
      pushFeed = function (text, color) { if (H.feed) H.feed(text, color); return pf(text, color); };
    }
  })();`, G.ctx);
}

// ══ MATCH ADAPTER ════════════════════════════════════════════════════════════════
// The ONLY place that knows how a match is started, how its end is detected, and who won.
// Today: a match is one round; it ends when a fighter's hp <= 0 (game.matchState === 'ko').
// When rounds / a round timer land in main.js, update these three functions and nothing
// else in this file needs to change.
const Match = {
  // Put both fighters on their characters, reset everything, hand each side its driver.
  // `drivers[i]` is anything with update(self, opp, game) → synth, or null for "no input".
  //
  // Uses the engine's own match entry (game.js beginMatch): a one-round VERSUS match with the
  // round timer off — the sim applies its own time cap and reports it as a timeout. Versus is
  // used rather than the legacy resetMatch() because that starts a TRAINING match, and training
  // regenerates health and auto-restarts the round. beginMatch waits on the sprite atlases
  // before it starts round 1; there is nothing to load headless, so the round is started here.
  // opts.skipIntro jumps the "ROUND 1 / FIGHT!" cards (input is locked while they play).
  start(G, chars, drivers, opts) {
    const g = G.game;
    if (G.beginMatch && G.startRound) {
      G.beginMatch({ mode: 'versus', chars: chars.slice(), cpu: [0, 0], rounds: 1, timer: 0, stage: 'foundry' });
      G.startRound(1);
      g.fade = 0; g.fadeTo = 0;
      const m = g.match;
      if (opts && opts.skipIntro && m && m.phase === 'intro') { m.phase = 'fight'; m.t = 0; }
    } else {
      g.fighters[0].setCharacter(chars[0]);
      g.fighters[1].setCharacter(chars[1]);
      G.resetMatch();
    }
    g.scene = 'fight';
    g.paused = false;
    g.dummyMode = 0;                       // no legacy dummy path — both sides come from game.ai
    g.ai = [drivers[0] || IDLE_DRIVER, drivers[1] || IDLE_DRIVER];
  },
  // has control been handed to the fighters yet? (false during the intro cards)
  started(G) {
    const m = G.game.match;
    return !m || !m.phase || (m.phase !== 'intro' && m.phase !== 'load');
  },
  // true while the round is being fought (both alive, engine not in a KO / time-over / results phase)
  live(G) {
    const g = G.game, [a, b] = g.fighters, m = g.match;
    if (a.hp <= 0 || b.hp <= 0 || g.matchState === 'ko') return false;
    if (m && m.phase && m.phase !== 'fight' && m.phase !== 'intro' && m.phase !== 'load') return false;
    return true;
  },
  // null while the match is live; otherwise { winner: 0 | 1 | -1 (draw) }.
  result(G) {
    if (Match.live(G)) return null;
    const [a, b] = G.game.fighters;
    if (a.hp <= 0 && b.hp <= 0) return { winner: -1 };
    if (a.hp <= 0) return { winner: 1 };
    if (b.hp <= 0) return { winner: 0 };
    return { winner: Match.leader(G) };    // the engine called time
  },
  // Who is ahead if the clock runs out (life-lead by fraction — the same rule as game.js roundWinner).
  leader(G) {
    const [a, b] = G.game.fighters;
    const fa = a.hp / a.stats.maxHp, fb = b.hp / b.stats.maxHp;
    return Math.abs(fa - fb) < 1e-9 ? -1 : (fa > fb ? 0 : 1);
  },
};
const IDLE_DRIVER = { update() { return {}; } };

// ── invariants ────────────────────────────────────────────────────────────────────
// States a body may legitimately rest in for a long time. Everything else is "non-neutral"
// and must release within STUCK_LIMIT frames (the longest legit ones: electrified 168,
// clinch 150, downed 55+40, a full cine ~150).
const NEUTRAL_STATES = new Set(['idle', 'walk', 'crouch']);
const STUCK_LIMIT = 420;        // 7s in one non-neutral state = stuck
const CINE_LIMIT = 600;         // 10s for any cinematic slot (cine / execution / counter)
const FREEZE_LIMIT = 300;       // hitstop / superFreeze / koFreeze must drain

class Violation extends Error {}

function fmtFighter(f) {
  const n = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? +v.toFixed(2) : String(v)) : v);
  return `${f.charType.padEnd(9)} state=${String(f.state).padEnd(11)} f=${f.f} move=${f.moveName || '-'} x=${n(f.x)} y=${n(f.y)} vx=${n(f.vx)} vy=${n(f.vy)} hp=${n(f.hp)}/${f.stats.maxHp} stam=${n(f.stamina)} meter=${n(f.meter)} facing=${f.facing} invuln=${f.invuln}`;
}
function fmtInput(s) {
  let o = '';
  o += s.left ? '<' : '.'; o += s.right ? '>' : '.'; o += s.up ? '^' : '.'; o += s.down ? 'v' : '.';
  o += s.punch ? 'P' : '.'; o += s.kick ? 'K' : '.'; o += s.jump ? 'J' : '.'; o += s.super ? 'S' : '.';
  return o;
}

function makeWatch(G) {
  return {
    frame: 0,
    warn: G.warnings || (G.warnings = {}),   // known-engine-issue tallies, shared across matches
    strict: !!G.strict,
    stuck: [{ state: null, since: 0 }, { state: null, since: 0 }],
    cineSince: -1, execSince: -1, counterSince: -1, freezeSince: -1,
    inputs: [[], []],
  };
}

function checkInvariants(G, W) {
  const g = G.game, C = G.CFG;
  const fail = (msg) => { throw new Violation(msg); };
  for (let i = 0; i < 2; i++) {
    const f = g.fighters[i];
    for (const k of ['x', 'y', 'vx', 'vy', 'hp', 'stamina', 'meter']) {
      if (!Number.isFinite(f[k])) fail(`P${i + 1} ${k} is ${f[k]}`);
    }
    // arena: Fighter.update clamps bodies to [WALL_L+30, WALL_R-30] and nothing may leave the
    // hard walls. KNOWN ENGINE ISSUE (reported, not ours to fix): a canned cinematic that pins the
    // victim relative to the attacker without clamping can push it through a wall when the pair
    // is in the corner (cine.js runGroundPoundCine: `vic.x += (att.x + att.facing*40 - vic.x)*0.2`).
    // Those excursions are tallied as warnings (bounded to 60px, cinematic only); --strict makes
    // them fatal. Anything outside a cinematic, or further out, is always a violation.
    if (f.x < C.WALL_L || f.x > C.WALL_R) {
      const over = f.x < C.WALL_L ? C.WALL_L - f.x : f.x - C.WALL_R;
      // (the body is only re-clamped by its next own update, which a hitstop can delay — so the
      //  tolerance covers the frames right after the cinematic releases as well)
      let kind = g.cine ? g.cine.kind : g.execution ? 'execution' : g.counter ? 'counter' : '';
      if (kind) { W.cineKind = kind; W.cineAt = W.frame; } else if (W.cineKind && W.frame - W.cineAt <= 45) kind = W.cineKind;
      if (!kind || over > 60 || W.strict) fail(`P${i + 1} x=${f.x} outside the arena [${C.WALL_L}, ${C.WALL_R}]${kind ? ' during the ' + kind + ' cinematic' : ''}`);
      const key = `body pushed through the wall during the '${kind}' cinematic`;
      const w = W.warn[key] || (W.warn[key] = { frames: 0, max: 0, events: 0, last: -9 });
      if (W.frame - w.last > 1 || w.lastW !== W) w.events++;
      w.frames++; w.last = W.frame; w.lastW = W; if (over > w.max) w.max = over;
    }
    if (f.y > C.FLOOR_Y + 2) fail(`P${i + 1} y=${f.y} below the floor (${C.FLOOR_Y})`);
    if (f.y < -900) fail(`P${i + 1} y=${f.y} far above the stage`);
    if (f.stamina < -0.001 || f.stamina > f.stats.maxStamina + 0.001) fail(`P${i + 1} stamina=${f.stamina} out of [0, ${f.stats.maxStamina}]`);
    if (f.meter < -0.001 || f.meter > C.MAX_METER + 0.001) fail(`P${i + 1} meter=${f.meter} out of [0, ${C.MAX_METER}]`);
    if (f.hp > f.stats.maxHp + 0.001) fail(`P${i + 1} hp=${f.hp} above max ${f.stats.maxHp}`);
    // stuck-state watchdog (dead bodies are allowed to lie there)
    const s = W.stuck[i];
    if (s.state !== f.state) { s.state = f.state; s.since = W.frame; }
    else if (f.hp > 0 && !NEUTRAL_STATES.has(f.state) && W.frame - s.since > STUCK_LIMIT) {
      fail(`P${i + 1} stuck in state '${f.state}' for ${W.frame - s.since} frames`);
    }
  }
  const slot = (name, key, limit) => {
    if (g[name]) { if (W[key] < 0) W[key] = W.frame; else if (W.frame - W[key] > limit) fail(`game.${name} has not released for ${W.frame - W[key]} frames (kind=${g[name].kind || name})`); }
    else W[key] = -1;
  };
  if (g.cine) { W.cineKind = g.cine.kind; W.cineAt = W.frame; }
  slot('cine', 'cineSince', CINE_LIMIT);
  slot('execution', 'execSince', CINE_LIMIT);
  slot('counter', 'counterSince', CINE_LIMIT);
  const frozen = (g.hitstop > 0) || (g.superFreeze > 0) || (g.koFreeze > 0);
  if (frozen) { if (W.freezeSince < 0) W.freezeSince = W.frame; else if (W.frame - W.freezeSince > FREEZE_LIMIT) fail(`freeze (hitstop=${g.hitstop} superFreeze=${g.superFreeze} koFreeze=${g.koFreeze}) has not drained for ${W.frame - W.freezeSince} frames`); }
  else W.freezeSince = -1;
  for (const p of G.Projectiles) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) fail(`projectile (${p.kind || 'cannon'}) has non-finite position`);
  }
}

function dumpViolation(G, W, err, meta) {
  const g = G.game;
  const lines = [];
  lines.push('');
  lines.push('════════ INVARIANT VIOLATION ════════');
  lines.push(String(err && err.message || err));
  if (meta) lines.push(`match: ${meta}`);
  lines.push(`frame ${W.frame} (game.frame=${g.frame})  matchState=${g.matchState}  hitstop=${g.hitstop} superFreeze=${g.superFreeze} koFreeze=${g.koFreeze} slowmo=${g.slowmo}`);
  lines.push(`cine=${g.cine ? g.cine.kind + '@' + g.cine.f : '-'}  execution=${g.execution ? '@' + g.execution.f : '-'}  counter=${g.counter ? '@' + g.counter.f : '-'}  projectiles=${G.Projectiles.length}`);
  lines.push('P1 ' + fmtFighter(g.fighters[0]));
  lines.push('P2 ' + fmtFighter(g.fighters[1]));
  lines.push('last inputs  (<>^v PKJS, oldest first)   P1        P2');
  const a = W.inputs[0], b = W.inputs[1], n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) lines.push(`  f${String(W.frame - n + 1 + i).padStart(6)}   ${a[i] || '........'}  ${b[i] || '........'}`);
  if (err && err.stack && !(err instanceof Violation)) lines.push(err.stack);
  lines.push('═════════════════════════════════════');
  return lines.join('\n');
}

// Wrap a driver so the last N frames of its inputs are kept for the violation dump.
function recordInputs(driver, log, keep) {
  return {
    inner: driver,
    update(self, opp, game) {
      const s = driver.update(self, opp, game) || {};
      log.push(fmtInput(s));
      if (log.length > keep) log.shift();
      return s;
    },
  };
}

// ── statistics collection ─────────────────────────────────────────────────────────
function newUsage() { return { moves: {}, events: {}, states: {}, proj: {} }; }
function bump(obj, k, field) {
  const e = obj[k] || (obj[k] = { n: 0, hit: 0, block: 0, parry: 0, dmg: 0 });
  e[field || 'n']++;
  return e;
}

// Jump-converted flight moves (flying knee / flying uppercut) swap the live move in place
// without going through startMove, so they are picked up by polling after each frame.
function makeFlyWatch(G, onMove) {
  const noted = [null, null], started = [null, null];
  const prev = G.hook.move;
  G.hook.move = (f, name, isAir) => { const i = f === G.game.fighters[0] ? 0 : 1; started[i] = name; if (prev) prev(f, name, isAir); };
  return function poll() {
    for (let i = 0; i < 2; i++) {
      const f = G.game.fighters[i];
      if (f.state === 'flyattack' && f.moveName) {
        if (noted[i] !== f.moveName) { noted[i] = f.moveName; if (started[i] !== f.moveName) onMove(f, f.moveName); }
      } else noted[i] = null;
    }
  };
}

// Attach the per-match hooks. `usage[i]` accumulates for fighter i.
function attachHooks(G, usage) {
  const fs_ = G.game.fighters;
  const idx = (f) => (f === fs_[0] ? 0 : f === fs_[1] ? 1 : -1);
  const pending = [null, null];   // the live move record per fighter (first outcome wins)
  G.hook.move = (f, name) => {
    const i = idx(f); if (i < 0) return;
    pending[i] = { name, scored: false };
    bump(usage[i].moves, name);
  };
  G.hook.land = (att, vic, move, live, name, out, dmg) => {
    const i = idx(att); if (i < 0) return;
    if (live && name) {
      const e = bump(usage[i].moves, name, '_');
      delete e._;
      const p = pending[i];
      if (p && p.name === name && !p.scored && (out === 'hit' || out === 'block' || out === 'parry')) { p.scored = true; e[out]++; }
      if (dmg > 0) e.dmg += dmg;
    } else {
      const key = (move && (move.label || move.anim)) || 'projectile';
      const e = bump(usage[i].proj, key);
      if (out === 'hit' || out === 'block' || out === 'parry') e[out]++;
      if (dmg > 0) e.dmg += dmg;
    }
  };
  G.hook.feed = (text, color) => {
    const i = fs_[0].color === color ? 0 : fs_[1].color === color ? 1 : -1;
    if (i < 0) return;
    const t = String(text);
    if (/blocked$/.test(t)) return;
    // only the "event" class of feed lines — plain strike labels are already in the move table
    if (/PARRY|PUSHBLOCK|FEINT|TECH|CLINCH|TOSS|SUPLEX|MOUNT|GROUND & POUND|SHOVED|EXECUT|COUNTER|COMBO|CHAINSAW|TALON|KEBAB|MEAT HOOK|RAVE|SKYHOOK|IAIDO|TRIPLE|RISING SLASH|SKEET|SCISSOR|FLATLIN|WALL S|SPIKE|CRUSHED|METEOR|SLAM|TIP|WITCH|HAYMAKER|PUNCTUATION|FULL REV|DECAP|HEEL|TOSSED|GASSED|ARMOR/i.test(t)) {
      usage[i].events[t.replace(/\s*—.*$/, '').replace(/\s*\d+!?$/, '')] = (usage[i].events[t.replace(/\s*—.*$/, '').replace(/\s*\d+!?$/, '')] || 0) + 1;
    }
  };
  G.hook.state = (f, name, prev) => {
    const i = idx(f); if (i < 0 || name === prev) return;
    if (name === 'superstart') return;   // counted with its kind below (superKind is set before setState)
    if (STATE_EVENTS.has(name)) usage[i].states[name] = (usage[i].states[name] || 0) + 1;
  };
  // supers: superKind is assigned just before setState('superstart') in tryActions
  const prevState = G.hook.state;
  G.hook.state = (f, name, prev) => {
    if (name === 'superstart') { const i = idx(f); if (i >= 0) { const k = 'super:' + (f.superKind || '?'); usage[i].states[k] = (usage[i].states[k] || 0) + 1; } }
    prevState(f, name, prev);
  };
}
const STATE_EVENTS = new Set(['run', 'backdash', 'prejump', 'gassed', 'parried', 'clinchgrab', 'clinch', 'throwgrab', 'throwanim',
  'backroll', 'kipup', 'wakeuproll', 'crumple', 'electrified', 'wallsplat', 'downed', 'blockstun', 'hitstun', 'launched']);
function detachHooks(G) { G.hook.move = G.hook.land = G.hook.feed = G.hook.state = null; }

function mergeUsage(into, from) {
  for (const sect of ['moves', 'proj']) {
    for (const k in from[sect]) {
      const a = into[sect][k] || (into[sect][k] = { n: 0, hit: 0, block: 0, parry: 0, dmg: 0 });
      const b = from[sect][k];
      a.n += b.n; a.hit += b.hit; a.block += b.block; a.parry += b.parry; a.dmg += b.dmg;
    }
  }
  for (const sect of ['events', 'states']) for (const k in from[sect]) into[sect][k] = (into[sect][k] || 0) + from[sect][k];
}

// ── run one match ─────────────────────────────────────────────────────────────────
// opts: { chars:[a,b], levels:[la,lb], seed, maxFrames, tail, drivers:[..] (override the CPUs) }
// Returns { winner, timeout, frames, hpFrac:[..], usage:[..], violation }
function runMatch(G, opts) {
  const maxFrames = opts.maxFrames || 90 * FPS;
  const tail = opts.tail != null ? opts.tail : 150;   // keep stepping after the KO so the finisher states must release too
  if (opts.seed != null) G.reseed(opts.seed);
  const W = makeWatch(G);
  const mk = (i) => (opts.drivers && opts.drivers[i] !== undefined) ? opts.drivers[i] : new G.CPU(opts.levels ? opts.levels[i] : undefined);
  const drivers = [0, 1].map((i) => { const d = mk(i); return d ? recordInputs(d, W.inputs[i], 30) : null; });
  const usage = [newUsage(), newUsage()];
  Match.start(G, opts.chars, drivers);
  attachHooks(G, usage);
  const flyPoll = makeFlyWatch(G, (f, name) => { bump(usage[f === G.game.fighters[0] ? 0 : 1].moves, name); });
  const meta = `${opts.chars[0]}(L${opts.levels ? opts.levels[0] : '?'}) vs ${opts.chars[1]}(L${opts.levels ? opts.levels[1] : '?'}) seed=${opts.seed}`;
  let res = null, endFrame = -1, timeout = false;
  try {
    // the intro cards: input is locked, nothing to measure yet
    for (let n = 0; !Match.started(G); n++) {
      if (n > 600) throw new Violation('the match never left its intro phase');
      G.logicStep();
    }
    for (;;) {
      G.logicStep();
      W.frame++;
      flyPoll();
      checkInvariants(G, W);
      if (opts.onFrame) opts.onFrame(G, W);
      if (!res) {
        res = Match.result(G);
        if (res) endFrame = W.frame;
        else if (W.frame >= maxFrames) { timeout = true; res = { winner: Match.leader(G) }; endFrame = W.frame; break; }
      } else if (W.frame - endFrame >= tail || Match.live(G)) break;   // tail done, or the engine already restarted the round
    }
  } catch (err) {
    detachHooks(G);
    return { violation: dumpViolation(G, W, err, meta), crashed: !(err instanceof Violation), winner: -1, frames: W.frame, usage, timeout: false, hpFrac: [0, 0] };
  }
  detachHooks(G);
  const [a, b] = G.game.fighters;
  return { winner: res.winner, timeout, frames: endFrame, hpFrac: [Math.max(0, a.hp) / a.stats.maxHp, Math.max(0, b.hp) / b.stats.maxHp], usage };
}

// ── scripted input playback (combo-route validation) ──────────────────────────────
// A tiny input DSL, whitespace separated:
//     12          wait 12 frames (nothing held)
//     P K J S     tap punch / kick / jump / super          (a tap = 2 frames down)
//     PK          tap both together (clinch / throw / grab / pushblock)
//     fP bK uP dK direction + button; f=forward(toward opp) b=back u=up d=down, combinable (dbK)
//     f*20        hold a direction for 20 frames (walk); works on any token: dK*30 holds the kick
//     ff / bb     double-tap forward / back (run / backdash)
//     +f +b +d +u start holding a direction until  -f -b -d -u  (overlay under later tokens)
// After a button tap its direction stays held 2 extra frames and the script auto-inserts a
// 1-frame release so the next tap of the same button is a fresh edge.
function compileScript(text) {
  const steps = [];   // each: { frames, dirs:Set('f','b','u','d'), btns:Set }
  const sticky = new Set();
  const push = (frames, dirs, btns) => steps.push({ frames, dirs: new Set([...dirs, ...sticky]), btns: new Set(btns) });
  const BTN = { P: 'punch', K: 'kick', J: 'jump', S: 'super' };
  for (const tok of String(text).trim().split(/\s+/)) {
    if (!tok) continue;
    if (/^\d+$/.test(tok)) { push(+tok, [], []); continue; }
    if (/^[+-][fbud]+$/.test(tok)) { for (const c of tok.slice(1)) { if (tok[0] === '+') sticky.add(c); else sticky.delete(c); } continue; }
    if (tok === 'ff' || tok === 'bb') { const d = tok[0]; push(2, [d], []); push(2, [], []); push(8, [d], []); continue; }
    const m = /^([fbud]*)([PKJS]*)(?:\*(\d+))?$/.exec(tok);
    if (!m || (!m[1] && !m[2])) throw new Error(`sim script: bad token "${tok}"`);
    const dirs = m[1].split(''), btns = m[2].split('').map((c) => BTN[c]);
    if (m[3]) { push(+m[3], dirs, btns); if (btns.length) push(1, [], []); continue; }
    if (btns.length) { push(2, dirs, btns); push(2, dirs, []); push(1, [], []); }
    else push(4, dirs, []);
  }
  return steps;
}

class ScriptDriver {
  constructor(text) { this.steps = compileScript(text); this.i = 0; this.t = 0; this.done = false; }
  update(self, opp) {
    const s = {};
    while (this.i < this.steps.length && this.t >= this.steps[this.i].frames) { this.i++; this.t = 0; }
    if (this.i >= this.steps.length) { this.done = true; return s; }
    const st = this.steps[this.i];
    this.t++;
    const toward = opp.x >= self.x ? 'right' : 'left', away = toward === 'right' ? 'left' : 'right';
    for (const d of st.dirs) { if (d === 'f') s[toward] = true; else if (d === 'b') s[away] = true; else if (d === 'u') s.up = true; else if (d === 'd') s.down = true; }
    for (const b of st.btns) s[b] = true;
    return s;
  }
}

// Dummy behaviours for the scripted fighter's opponent.
function dummyDriver(kind) {
  if (!kind || kind === 'idle') return IDLE_DRIVER;
  if (kind === 'block') return { update(self, opp) { return opp.x >= self.x ? { left: true } : { right: true }; } };
  if (kind === 'crouchblock') return { update(self, opp) { return opp.x >= self.x ? { left: true, down: true } : { right: true, down: true }; } };
  if (kind === 'crouch') return { update() { return { down: true }; } };
  if (kind === 'jump') return { t: 0, update() { this.t++; return (this.t % 50) < 3 ? { jump: true } : {}; } };
  if (kind === 'walk') return { update(self, opp) { return opp.x >= self.x ? { right: true } : { left: true }; } };
  if (kind === 'mash') return { t: 0, update() { this.t++; return (this.t % 3) === 0 ? { punch: true } : {}; } };
  throw new Error(`sim: unknown dummy "${kind}" (idle|block|crouchblock|crouch|jump|walk|mash)`);
}

// Play `script` for `char` (P1) against a dummy `vs`. Returns a timeline of what came out.
// opts: { char, vs, script, dist, dummy, meter, oppHp, oppState, settle, seed, quiet }
function playScript(G, opts) {
  const g = G.game;
  if (opts.seed != null) G.reseed(opts.seed);
  const driver = new ScriptDriver(opts.script);
  const W = makeWatch(G);
  const d0 = recordInputs(driver, W.inputs[0], 30);
  const d1 = recordInputs(typeof opts.dummy === 'object' && opts.dummy ? opts.dummy : dummyDriver(opts.dummy), W.inputs[1], 30);
  Match.start(G, [opts.char || 'brawler', opts.vs || 'brawler'], [d0, d1], { skipIntro: true });
  const [a, b] = g.fighters;
  if (opts.dist != null) { const mid = (G.CFG.WALL_L + G.CFG.WALL_R) / 2; a.x = mid - opts.dist / 2; b.x = mid + opts.dist / 2; a.prevX = a.x; b.prevX = b.x; }
  if (opts.x != null) { a.x = opts.x; a.prevX = a.x; }
  if (opts.oppX != null) { b.x = opts.oppX; b.prevX = b.x; }
  if (opts.meter != null) a.meter = opts.meter;
  if (opts.stamina != null) a.stamina = opts.stamina;
  if (opts.oppHp != null) b.hp = opts.oppHp;
  if (opts.oppStamina != null) b.stamina = opts.oppStamina;
  if (opts.oppState) b.setState(opts.oppState);
  const timeline = [];
  const hpStart = b.hp, selfHpStart = a.hp;
  let cur = null;
  G.hook.move = (f, name) => { const who = f === a ? 'P1' : 'P2'; cur = { frame: W.frame, who, name, out: 'whiff' }; timeline.push(cur); if (f !== a) cur = null; };
  G.hook.land = (att, vic, move, live, name, out, dmg) => {
    if (att !== a) { timeline.push({ frame: W.frame, who: 'P2', name: (live && name) || (move && (move.label || move.anim)), out, dmg }); return; }
    if (live && cur && cur.name === name) { cur.out = cur.out === 'whiff' ? out : cur.out; cur.dmg = (cur.dmg || 0) + dmg; cur.hits = (cur.hits || 0) + 1; }
    else timeline.push({ frame: W.frame, who: 'P1', name: 'proj:' + ((move && (move.label || move.anim)) || '?'), out, dmg });
  };
  G.hook.feed = (text, color) => { timeline.push({ frame: W.frame, who: color === a.color ? 'P1' : color === b.color ? 'P2' : '--', event: String(text) }); };
  G.hook.state = (f, name, prev) => {
    if (name === prev) return;
    if (f === b && ['hitstun', 'launched', 'crumple', 'fallheavy', 'downed', 'blockstun', 'wallsplat', 'electrified', 'gassed', 'getup', 'thrown', 'clinched'].includes(name)) timeline.push({ frame: W.frame, who: 'P2', state: name });
    if (f === a && ['run', 'backdash', 'prejump', 'air', 'clinchgrab', 'clinch', 'throwgrab', 'throwanim', 'superstart', 'gassed', 'land', 'crouch', 'gpmount', 'sawgrab', 'parried'].includes(name)) timeline.push({ frame: W.frame, who: 'P1', state: name + (name === 'superstart' ? ':' + a.superKind : '') });
  };
  const settle = opts.settle != null ? opts.settle : 150;
  let violation = null, after = 0;
  try {
    for (let n = 0; n < 60 * 40; n++) {
      G.logicStep(); W.frame++;
      checkInvariants(G, W);
      if (opts.onFrame) opts.onFrame(G, W);
      if (driver.done && ++after >= settle) break;
    }
  } catch (err) { violation = dumpViolation(G, W, err, `script "${opts.script}"`); }
  detachHooks(G);
  return {
    timeline, violation, frames: W.frame,
    damage: hpStart - b.hp, selfDamage: selfHpStart - a.hp,
    moves: timeline.filter((t) => t.who === 'P1' && t.name && !/^proj:/.test(t.name)).map((t) => t.name),
    final: [fmtFighter(a), fmtFighter(b)],
  };
}

function printScript(res, opts) {
  console.log(`script  : ${opts.script}`);
  console.log(`fighter : ${opts.char || 'brawler'} vs ${opts.vs || 'brawler'} (${opts.dummy || 'idle'} dummy)`);
  for (const t of res.timeline) {
    if (t.name) console.log(`  f${String(t.frame).padStart(4)} ${t.who} ${String(t.name).padEnd(16)} ${String(t.out || '').padEnd(6)}${t.hits ? ' x' + t.hits : ''}${t.dmg ? '  dmg ' + Math.round(t.dmg) : ''}`);
    else if (t.event) console.log(`  f${String(t.frame).padStart(4)} ${t.who} » ${t.event}`);
    else if (t.state) console.log(`  f${String(t.frame).padStart(4)} ${t.who} [${t.state}]`);
  }
  console.log(`moves out: ${res.moves.join(' → ') || '(none)'}`);
  console.log(`damage dealt ${Math.round(res.damage)}, taken ${Math.round(res.selfDamage)}, ${res.frames} frames`);
  console.log('P1 ' + res.final[0]);
  console.log('P2 ' + res.final[1]);
  if (res.violation) console.log(res.violation);
}

// ── route verification: every route in the AI's plan tables, against the real engine ──
// The CPU's own route runner plays each route (brain off, perfect hands) into an idle dummy
// staged for that route (downed for floor routes, at the route's own start range otherwise).
// PASS = every step's expected move / state actually came out, in order.
function verifyRoutes(G, ids, opts) {
  opts = opts || {};
  const out = [];
  const STATEX = { clinchgrab: 1, throwgrab: 1, backdash: 1, suplexthrow: 1, throwanim: 1, gpmount: 1, superstart: 1, prejump: 1, run: 1 };
  for (const id of ids) {
    const ch = G.CHARACTERS[id];
    const plan = G.CPU.plan(ch);
    for (const r of plan.routes) {
      const floor = r.use.indexOf('o') >= 0 && r.use.indexOf('n') < 0;
      let dist, expect, kick;
      if (r.special === 'jump') { dist = Math.round((r.min + r.max) / 2); expect = [r.air.x]; kick = (c, self) => c._go(r, self); }
      else if (r.special === 'dash') { dist = 470; expect = [r.goal.x]; kick = (c, self) => c._go(r, self); }
      else if (r.special === 'meteor') { dist = 110; expect = ['elbowdrop']; kick = (c) => c._startJump(1, c._meteorAir(), 46, 1); }
      else {
        expect = r.steps.map((st) => st.x);
        const zone = r.use.indexOf('z') >= 0;
        dist = zone ? Math.min(Math.round((r.min + Math.min(r.max, 700)) / 2), 520) : Math.max(r.min + 12, Math.min(r.max - 14, 600));
        if (r.special === 'gp') dist = 84;
        if (floor && !r.special) dist = Math.min(dist, 110);
        kick = (c, self) => c._startRoute(r, self);
      }
      const cpu = new G.CPU(5);
      cpu.L = Object.assign({}, cpu.L, { link: 1, linkJit: 0, confirm: 0, stam: 0 });   // perfect hands, no hit-confirm bail
      cpu.drill = (c, self, opp) => kick(c, self, opp);
      const seen = [];
      const W = makeWatch(G);
      Match.start(G, [id, opts.vs || 'brawler'], [recordInputs(cpu, W.inputs[0], 30), IDLE_DRIVER], { skipIntro: true });
      const [a, b] = G.game.fighters;
      const mid = (G.CFG.WALL_L + G.CFG.WALL_R) / 2;
      a.x = mid - dist / 2; b.x = mid + dist / 2; a.prevX = a.x; b.prevX = b.x;
      a.meter = G.CFG.MAX_METER;
      if (floor || r.special === 'meteor') b.setState('downed');
      const hp0 = b.hp;
      G.hook.move = (f, name) => { if (f === a) seen.push(name); };
      G.hook.state = (f, name, prev) => { if (f === a && name !== prev && STATEX[name]) seen.push(name); };
      const events = [];
      G.hook.feed = (text, color) => { if (color === a.color && !/blocked$/.test(text)) events.push(String(text)); };
      let violation = null, idle = 0;
      const flyPoll = makeFlyWatch(G, (f, name) => { if (f === a) seen.push(name); });
      try {
        for (let n = 0; n < 60 * 14; n++) {
          G.logicStep(); W.frame++;
          flyPoll();
          checkInvariants(G, W);
          if (floor && b.state === 'downed' && b.f > 20 && seen.length === 0) b.f = 20;      // keep the body on the floor until the route starts
          if (cpu.drillOn && !cpu.run && !cpu.seq && !G.game.cine && (a.state === 'idle' || a.state === 'walk')) { if (++idle > 40) break; } else idle = 0;
          if (!Match.live(G)) break;
        }
      } catch (err) { violation = dumpViolation(G, W, err, `route ${id}/${r.id}`); }
      detachHooks(G);
      // the expected names must appear in order (other auto-moves may be interleaved)
      let k = 0;
      for (const s of seen) if (k < expect.length && s === expect[k]) k++;
      out.push({ char: id, id: r.id, use: r.use, ok: k === expect.length && !violation, expect, seen, dmg: Math.round(hp0 - Math.max(0, b.hp)), dist, events, violation, min: Math.round(r.min), max: Math.round(r.max) });
    }
  }
  return out;
}

function printRoutes(rows) {
  let bad = 0, cur = '';
  for (const r of rows) {
    if (r.char !== cur) { cur = r.char; console.log(`\n── ${cur.toUpperCase()} ──`); }
    if (!r.ok) bad++;
    const range = `[${r.min}-${r.max}]`;
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${pad(r.id, 22)} ${pad(r.use, 4)} ${pad(range, 11)} @${padL(r.dist, 3)}  dmg ${padL(r.dmg, 4)}  ${r.seen.join(' → ') || '(nothing came out)'}${r.ok ? '' : '   ≠ expected ' + r.expect.join(' → ')}`);
    const ev = r.events.filter((e) => /!!|COMBO|EXECUT|SUPLEX|MOUNT|TOSS|CLINCH|SPIKE|CRUSH|METEOR|HOOK|KEBAB|RAVE|SKEET|SKYHOOK|TALON|CHAINSAW|HAYMAKER|FLATLIN/i.test(e));
    if (ev.length) console.log(`        » ${[...new Set(ev)].join(' · ')}`);
    if (r.violation) console.log(r.violation);
  }
  console.log(`\n${rows.length - bad}/${rows.length} routes shown passed${bad ? ` — ${bad} FAILED` : ''}`);
  return bad;
}

// ── trace: one match, the AI's reasoning printed whenever it changes ────────────────
function traceMatch(G, opts) {
  if (opts.seed != null) G.reseed(opts.seed);
  const W = makeWatch(G);
  const cpus = [new G.CPU(opts.levels[0]), new G.CPU(opts.levels[1])];
  Match.start(G, opts.chars, [recordInputs(cpus[0], W.inputs[0], 30), recordInputs(cpus[1], W.inputs[1], 30)], { skipIntro: true });
  const [a, b] = G.game.fighters;
  const last = ['', ''];
  const from = opts.from || 0, to = opts.to || 90 * FPS;
  G.hook.feed = (text, color) => { if (W.frame >= from) console.log(`f${String(W.frame).padStart(5)}      » ${color === a.color ? 'P1' : color === b.color ? 'P2' : '--'} ${text}`); };
  const only = opts.only;   // 0 / 1 / undefined
  try {
    for (;;) {
      G.logicStep(); W.frame++;
      checkInvariants(G, W);
      if (W.frame >= from) {
        for (let i = 0; i < 2; i++) {
          if (only != null && only !== i) continue;
          const f = G.game.fighters[i], c = cpus[i];
          const key = `${f.state}/${f.moveName || '-'}|${c.why}|${c.run ? c.run.id + '#' + c.ri : ''}|${c.seq}|${c.intent ? c.intent.id : ''}`;
          if (key !== last[i]) {
            last[i] = key;
            console.log(`f${String(W.frame).padStart(5)} P${i + 1} ${pad(f.state + (f.moveName ? ':' + f.moveName : ''), 22)} ${pad(W.inputs[i][W.inputs[i].length - 1] || '', 9)} hp ${padL(Math.round(f.hp), 4)} st ${padL(Math.round(f.stamina), 3)} d ${padL(Math.round(Math.abs(a.x - b.x)), 4)}  ${c.why}${c.run ? '  run=' + c.run.id + '#' + c.ri + '/' + c.rph : ''}${c.seq ? '  seq=' + c.seq + '/' + c.sp : ''}${c.intent ? '  intent=' + c.intent.id : ''}${c.cool > 0 ? '  cool=' + c.cool : ''}`);
          }
        }
      }
      if (!Match.live(G) || W.frame >= to) break;
    }
  } catch (err) { console.log(dumpViolation(G, W, err, 'trace')); detachHooks(G); return 1; }
  detachHooks(G);
  console.log(`end f${W.frame}: P1 ${Math.round(a.hp)}/${a.stats.maxHp}  P2 ${Math.round(b.hp)}/${b.stats.maxHp}`);
  return 0;
}

// ── gauntlet: the CPU against passive / turtling / awkward dummies ───────────────────
// A CPU that only works against another CPU is no use: here it has to open up an opponent who
// never attacks (idle), never stops blocking (block / crouchblock), jumps on the spot, walks
// into it, or mashes — and close the round out without stalling.
function runGauntlet(G, cfg) {
  const rows = [];
  const dummies = cfg.dummies || ['idle', 'block', 'crouchblock', 'crouch', 'jump', 'walk', 'mash'];
  let n = 0;
  for (const lv of cfg.levels) for (const c of cfg.chars) for (const d of dummies) {
    let wins = 0, timeouts = 0, frames = 0, left = 0, violation = null;
    for (let k = 0; k < cfg.matches; k++) {
      const swap = k % 2 === 1;
      const cpu = new G.CPU(lv), dum = dummyDriver(d);
      const r = runMatch(G, { chars: swap ? [cfg.vs, c] : [c, cfg.vs], levels: swap ? ['-', lv] : [lv, '-'], seed: (cfg.seed + 977 * n++) >>> 0,
        drivers: swap ? [dum, cpu] : [cpu, dum], maxFrames: cfg.maxFrames });
      if (r.violation) { violation = r.violation; break; }
      const me = swap ? 1 : 0;
      if (r.winner === me && !r.timeout) wins++;
      if (r.timeout) { timeouts++; left += r.hpFrac[1 - me]; }
      frames += r.frames;
    }
    rows.push({ lv, c, d, wins, timeouts, n: cfg.matches, avg: frames / cfg.matches, left: timeouts ? left / timeouts : 0, violation });
    if (violation) return rows;
  }
  return rows;
}

function printGauntlet(rows, dummies) {
  console.log('\n── gauntlet: CPU vs dummies — KOs / matches (avg seconds), T = timeouts ──');
  let cur = '';
  const head = '   ' + pad('', 14) + dummies.map((d) => padL(d, 15)).join('');
  for (const r of rows) {
    const key = `L${r.lv} ${r.c}`;
    if (key !== cur) { if (!cur || cur[1] !== key[1]) console.log('\n' + head); cur = key; process.stdout.write('   ' + pad(key, 14)); }
    process.stdout.write(padL(`${r.wins}/${r.n} ${(r.avg / FPS).toFixed(0)}s${r.timeouts ? ' T' + r.timeouts : ''}`, 15));
    if (r.d === dummies[dummies.length - 1]) process.stdout.write('\n');
  }
  process.stdout.write('\n');
  let bad = 0;
  for (const r of rows) { if (r.violation) { console.log(r.violation); bad++; } }
  const to = rows.filter((r) => r.timeouts);
  if (to.length) console.log('   timeouts: ' + to.map((r) => `L${r.lv} ${r.c} vs ${r.d} ×${r.timeouts} (dummy left on ${(100 * r.left).toFixed(0)}% hp)`).join(' · '));
  return bad;
}

// ── flow: a whole match through the ENGINE's own match flow ─────────────────────────
// beginMatch in 'vscpu' mode with the engine building its own CPUs (makeCPU), the real round
// timer, intros, KO settle, round-end cards, several rounds — all the way to the results phase.
// Proves the CPU survives input locks and round resets, and that the match flow releases.
function runFlow(G, cfg) {
  const g = G.game;
  G.reseed(cfg.seed);
  const W = makeWatch(G);
  G.beginMatch({ mode: 'vscpu', chars: cfg.chars.slice(), cpu: cfg.levels.slice(), rounds: cfg.rounds || 2, timer: cfg.timer != null ? cfg.timer : 99, stage: 'foundry' });
  G.startRound(1);
  g.fade = 0; g.fadeTo = 0; g.scene = 'fight';
  const log = [];
  let lastPhase = '', lastRound = 0;
  try {
    for (let n = 0; n < 60 * 60 * 12; n++) {
      // keep the input recorders on whatever CPU objects the engine is using
      for (let i = 0; i < 2; i++) if (g.ai[i] && !g.ai[i].inner) g.ai[i] = recordInputs(g.ai[i], W.inputs[i], 30);
      G.logicStep(); W.frame++;
      checkInvariants(G, W);
      const m = g.match;
      if (!m) break;
      if (m.phase !== lastPhase || m.round !== lastRound) {
        lastPhase = m.phase; lastRound = m.round;
        log.push(`f${String(W.frame).padStart(6)}  round ${m.round}  ${pad(m.phase, 9)} wins ${m.wins.join('-')}  hp ${Math.round(g.fighters[0].hp)}/${Math.round(g.fighters[1].hp)}  timer ${m.timerSecs ? Math.ceil(m.timer / 60) : '∞'}`);
      }
      if (m.phase === 'matchEnd') { if (++W.endT > 90) break; } else W.endT = 0;
    }
  } catch (err) { return { ok: false, log, violation: dumpViolation(G, W, err, `flow ${cfg.chars.join(' vs ')} L${cfg.levels.join('/')}`) }; }
  const m = g.match;
  return { ok: !!m && m.phase === 'matchEnd', log, frames: W.frame, wins: m ? m.wins.slice() : null, result: m && m.result, violation: null };
}

// ── tournament runner + reporting ─────────────────────────────────────────────────
function pct(n, d) { return d ? (100 * n / d).toFixed(0).padStart(3) + '%' : '  - '; }
function pad(s, n) { s = String(s); return s.length >= n ? s : s + ' '.repeat(n - s.length); }
function padL(s, n) { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; }

// Runs `matches` games per ordered (charA, charB) pairing for one level pair. Seats are
// swapped every other game so neither side/level owns P1. Returns an aggregate.
function runSeries(G, cfg) {
  const { chars, levels, matches, seed0, maxFrames, onMatch, mirror } = cfg;
  const agg = newAgg(chars);
  let n = 0;
  // Same level on both sides: every unordered pairing once. Different levels: every ORDERED
  // pairing, so each character plays each matchup at both levels (otherwise the lower level
  // would always be handed the earlier-roster character and the comparison would be skewed).
  const ordered = levels[0] !== levels[1];
  for (let i = 0; i < chars.length; i++) {
    for (let j = ordered ? 0 : i; j < chars.length; j++) {
      if (mirror === false && i === j) continue;
      for (let k = 0; k < matches; k++) {
        const swap = k % 2 === 1;
        // seat A = (chars[i], levels[0]); seat B = (chars[j], levels[1]); swapped seats alternate
        const cA = chars[i], cB = chars[j];
        const p = swap ? { chars: [cB, cA], levels: [levels[1], levels[0]] } : { chars: [cA, cB], levels: [levels[0], levels[1]] };
        const seed = (seed0 + n * 7919 + 13) >>> 0;
        n++;
        const r = runMatch(G, { chars: p.chars, levels: p.levels, seed, maxFrames });
        if (r.violation) { agg.violations.push(r.violation); if (cfg.failFast !== false) return agg; continue; }
        // map back to seat A / seat B
        const wSeat = r.winner < 0 ? -1 : (swap ? 1 - r.winner : r.winner);
        recordMatch(agg, cA, cB, levels, wSeat, r, swap);
        if (onMatch) onMatch(r, p, n);
      }
    }
  }
  return agg;
}

function newAgg(chars) {
  const per = {};
  for (const c of chars) per[c] = { games: 0, wins: 0, draws: 0, usage: newUsage(), vs: {} };
  return { chars, per, games: 0, timeouts: 0, draws: 0, frames: [], seatWins: [0, 0], levelWins: [0, 0], p1Wins: 0, violations: [], hpLeft: 0 };
}

function recordMatch(agg, cA, cB, levels, wSeat, r, swap) {
  agg.games++;
  agg.frames.push(r.frames);
  if (r.timeout) agg.timeouts++;
  if (wSeat < 0) agg.draws++;
  else { agg.levelWins[wSeat]++; agg.hpLeft += r.hpFrac[swap ? 1 - wSeat : wSeat]; }
  if (r.winner === 0) agg.p1Wins++;
  const a = agg.per[cA], b = agg.per[cB];
  const uA = r.usage[swap ? 1 : 0], uB = r.usage[swap ? 0 : 1];
  mergeUsage(a.usage, uA); mergeUsage(b.usage, uB);
  if (cA !== cB) {
    a.games++; b.games++;
    if (wSeat === 0) a.wins++; else if (wSeat === 1) b.wins++; else { a.draws++; b.draws++; }
    const va = a.vs[cB] || (a.vs[cB] = { g: 0, w: 0 }), vb = b.vs[cA] || (b.vs[cA] = { g: 0, w: 0 });
    va.g++; vb.g++;
    if (wSeat === 0) va.w++; else if (wSeat === 1) vb.w++;
  } else {
    // mirror: no character win-rate information, but track usage + count the games
    a.mirror = (a.mirror || 0) + 1;
  }
}

function frameStats(fr) {
  if (!fr.length) return { avg: 0, min: 0, max: 0 };
  let s = 0, mn = Infinity, mx = 0;
  for (const f of fr) { s += f; if (f < mn) mn = f; if (f > mx) mx = f; }
  return { avg: s / fr.length, min: mn, max: mx };
}
const secs = (f) => (f / FPS).toFixed(1) + 's';

function printWarnings(G) {
  const keys = Object.keys(G.warnings || {});
  if (!keys.length) return;
  console.log('\n── known engine issues tolerated (see checkInvariants; --strict makes them fatal) ──');
  for (const k of keys) { const w = G.warnings[k]; console.log(`   ${k}: ${w.events} times, ${w.frames} frames, up to ${w.max.toFixed(1)}px past the wall`); }
}

function printSeries(agg, levels, label) {
  const st = frameStats(agg.frames);
  console.log(`\n── ${label || `Level ${levels[0]} vs Level ${levels[1]}`} ── ${agg.games} matches`);
  console.log(`   length: avg ${st.avg.toFixed(0)}f (${secs(st.avg)})  min ${st.min}f (${secs(st.min)})  max ${st.max}f (${secs(st.max)})   timeouts ${agg.timeouts}   draws ${agg.draws}   P1-side wins ${pct(agg.p1Wins, agg.games - agg.draws)}`);
  if (levels[0] !== levels[1]) console.log(`   level ${levels[0]} won ${agg.levelWins[0]}  ·  level ${levels[1]} won ${agg.levelWins[1]}   → L${levels[1]} win rate ${pct(agg.levelWins[1], agg.levelWins[0] + agg.levelWins[1])}`);
  const chars = agg.chars;
  if (chars.length > 1) {
    console.log('\n   win rate (row vs column, non-mirror games)');
    console.log('   ' + pad('', 11) + chars.map((c) => padL(c.slice(0, 8), 9)).join('') + padL('TOTAL', 9));
    for (const c of chars) {
      const p = agg.per[c];
      let row = '   ' + pad(c, 11);
      for (const o of chars) { const v = p.vs[o]; row += padL(c === o ? '·' : (v ? pct(v.w, v.g) : '-'), 9); }
      row += padL(pct(p.wins, p.games), 9) + `  (${p.wins}/${p.games})`;
      console.log(row);
    }
  }
}

function printUsage(agg, top) {
  console.log('\n── move usage per character (times started · hit% · blocked% · parried%) ──');
  for (const c of agg.chars) {
    const u = agg.per[c].usage;
    const rows = Object.keys(u.moves).map((k) => ({ k, ...u.moves[k] })).sort((a, b) => b.n - a.n);
    const total = rows.reduce((s, r) => s + r.n, 0);
    console.log(`\n   ${c.toUpperCase()}  — ${rows.length} distinct moves, ${total} thrown`);
    const shown = top ? rows.slice(0, top) : rows;
    let line = '';
    for (const r of shown) {
      const cell = `${pad(r.k, 13)}${padL(r.n, 5)} ${pct(r.hit, r.n)}h ${pct(r.block, r.n)}b ${pct(r.parry, r.n)}p`;
      line += '     ' + cell;
      if (line.length > 100) { console.log(line); line = ''; }
    }
    if (line) console.log(line);
    if (top && rows.length > top) console.log(`     … +${rows.length - top} more: ` + rows.slice(top).map((r) => `${r.k}×${r.n}`).join(' '));
    const pr = Object.keys(u.proj).map((k) => ({ k, ...u.proj[k] })).sort((a, b) => b.n - a.n);
    if (pr.length) console.log('     projectiles/AoE connects: ' + pr.map((r) => `${r.k}×${r.n} (${pct(r.hit, r.n).trim()} hit)`).join(' · '));
    const ev = Object.keys(u.events).sort((a, b) => u.events[b] - u.events[a]);
    if (ev.length) console.log('     events: ' + ev.map((k) => `${k}×${u.events[k]}`).join(' · '));
    const stt = Object.keys(u.states).sort((a, b) => u.states[b] - u.states[a]);
    if (stt.length) console.log('     states: ' + stt.map((k) => `${k}×${u.states[k]}`).join(' · '));
    // unused kit: which mapped moves never came out
    const kit = kitMoves(agg.G, c);
    const unused = kit.filter((m) => !u.moves[m]);
    if (unused.length) console.log(`     never used (${unused.length}/${kit.length} of the kit): ` + unused.join(' '));
  }
}

// Every move a character can actually bring out: raw inputs (ground / air / run), rekka steps,
// signature chains, jump-converts, the OTG kick, clinch strikes — plus cancel targets, but only
// those an input can resolve to (a name that merely sits in a `cancels` list with no input
// mapping, like Xamora's tremor, is unreachable and is not counted against the AI).
function kitMoves(G, id) {
  const ch = G.CHARACTERS[id]; if (!ch) return [];
  const set = new Set(), raw = new Set();
  const addMap = (m) => { if (m) for (const b in m) { const v = m[b]; if (typeof v === 'string') { set.add(v); raw.add(v); } else for (const d in v) { set.add(v[d]); raw.add(v[d]); } } };
  addMap(ch.neutralMap); addMap(ch.airMap); addMap(ch.dashMap);
  if (ch.otgKickForward) set.add(ch.otgKickForward);
  set.add('slidetackle');
  if (ch.rekka) for (const s of ch.rekka.steps) set.add(s);
  const chains = ch.comboChains || (ch.comboChain ? [{ sequence: ch.comboChain }] : []);
  for (const c of chains) for (const s of c.sequence) set.add(s);
  // string specials the engine remaps inside Fighter.tryCancel (they have no raw input of their own)
  const REMAPS = ['hook', 'gazelle', 'machinegun', 'overhand', 'superman', 'tornado', 'livershot', 'calfkick', 'spinelbow', 'sidekick', 'goverhand', 'dempsey', 'haymaker', 'skipsmash'];
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of [...set]) {
      const mv = ch.moves[n]; if (!mv) continue;
      for (const c of (mv.cancels || []).concat(mv.rampageCancels || [])) {
        if (!ch.moves[c] || set.has(c)) continue;
        if (raw.has(c) || REMAPS.includes(c)) { set.add(c); grew = true; }
      }
      if (mv.flyConvert && !set.has(mv.flyConvert)) { set.add(mv.flyConvert); grew = true; }
    }
  }
  if (set.has('legkick')) set.add('calfkick');
  if (set.has('jab')) set.add('machinegun');
  if (!ch.chainsawGrab && ch.kit !== 'xamora') { set.add('clinchpunch'); set.add('clinchknee'); }
  return [...set].filter((n) => ch.moves[n]).sort();
}

// ── CLI ───────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const nx = argv[i + 1];
      if (nx === undefined || nx.startsWith('--')) o[k] = true; else { o[k] = nx; i++; }
    } else o._.push(a);
  }
  return o;
}

const HELP = `
Mindless Brawler II — headless simulator

  node tools/sim/sim.js --matches N [--levels a,b] [--chars x,y,…] [--seed S] [--max-seconds 90]
        Round-robin CPU-vs-CPU over every character pairing (mirrors included unless --no-mirror).
        N = matches per pairing (with two different levels every pairing is played both ways
        round, so each character meets each opponent at both levels). Seats alternate every game. Prints win rates per character,
        the level pairing result, match-length stats, timeouts and the move-usage histogram.
        --top K     only show each character's K most-used moves      --no-usage   skip the histogram
        --keep-going  don't stop at the first invariant violation      --quiet      no progress line
        --strict    treat the tolerated known engine issues as violations too

  node tools/sim/sim.js --ladder --matches N [--chars …] [--full]
        Level-vs-level strength table. Default: adjacent levels + 1v5 + 1v3 + 3v5; --full = all 10 pairs.

  node tools/sim/sim.js --script "P 8 fP 8 fP" --char brawler [--vs brawler] [--dist 90]
                        [--dummy idle|block|crouchblock|crouch|jump|walk|mash] [--meter 100] [--opp-hp 50]
        Play a fixed input sequence for P1 against a dummy and print which moves came out.
        Tokens: 12 (wait) · P K J S PK (taps) · fP bK uP dK dbK (dir+button, f=toward) · f*20 (hold)
                ff bb (dash / backdash) · +f … -f (sticky direction)

  node tools/sim/sim.js --routes [--chars x,y] [--fails]
        Verify every route in the AI's plan tables: the CPU's own route runner plays each one into
        a staged dummy and the engine must produce every expected move, in order.

  node tools/sim/sim.js --gauntlet [--levels 1,3,5] [--chars …] [--dummies idle,block,…] [--matches N]
        The CPU against dummies that never attack / never stop blocking / jump / walk in / mash.
        Proves it can open up a turtle and never stalls (a timeout here is a red flag).

  node tools/sim/sim.js --flow [--matches N] [--levels a,b] [--rounds 2] [--timer 99] [--verbose]
        Whole matches through the engine's own flow (vs-CPU mode, engine-built CPUs, round timer,
        intros, round resets) until the results screen.

  node tools/sim/sim.js --trace --chars a,b --levels 3,5 [--seed S] [--from F] [--to F] [--only 1|2]
        One match with the AI's reasoning printed whenever it changes (debugging aid).

  node tools/sim/sim.js --kit brawler        list the moves reachable from a character's maps

Exit code is non-zero if any invariant was violated or a match crashed.
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) { console.log(HELP); return 0; }
  const seed = args.seed != null ? (+args.seed >>> 0) : 12345;
  const G = loadGame({ seed });
  G.strict = !!args.strict;

  if (args.kit) {
    const ids = args.kit === true ? G.CHAR_ROSTER : String(args.kit).split(',');
    for (const id of ids) console.log(`${id}: ${kitMoves(G, id).join(' ')}`);
    return 0;
  }

  if (args.routes) {
    const ids = args.chars ? String(args.chars).split(',') : G.CHAR_ROSTER.slice();
    const rows = verifyRoutes(G, ids, { vs: args.vs });
    const bad = printRoutes(args.fails ? rows.filter((r) => !r.ok) : rows);
    return bad ? 1 : 0;
  }

  if (args.gauntlet) {
    const chars = args.chars ? String(args.chars).split(',') : G.CHAR_ROSTER.slice();
    const levels = args.levels ? String(args.levels).split(',').map(Number) : [1, 3, 5];
    const dummies = args.dummies ? String(args.dummies).split(',') : ['idle', 'block', 'crouchblock', 'crouch', 'jump', 'walk', 'mash'];
    const rows = runGauntlet(G, { chars, levels, dummies, vs: args.vs || 'brawler', matches: Math.max(1, +(args.matches || 2) | 0), seed, maxFrames: Math.round((args['max-seconds'] != null ? +args['max-seconds'] : 90) * FPS) });
    const bad = printGauntlet(rows, dummies);
    printWarnings(G);
    const total = rows.reduce((a, r) => a + r.n, 0), kos = rows.reduce((a, r) => a + r.wins, 0), tos = rows.reduce((a, r) => a + r.timeouts, 0);
    console.log(`\n${total} matches · ${kos} KOs by the CPU · ${tos} timeouts · invariant violations: ${bad}`);
    return bad ? 1 : 0;
  }

  if (args.flow) {
    if (!G.beginMatch || !G.startRound) { console.error('sim: this engine build has no beginMatch/startRound'); return 2; }
    const chars = args.chars ? String(args.chars).split(',') : G.CHAR_ROSTER.slice();
    const levels = args.levels ? String(args.levels).split(',').map(Number) : [3, 4];
    if (levels.length === 1) levels.push(levels[0]);
    const n = Math.max(1, +(args.matches || 5) | 0);
    let bad = 0;
    for (let k = 0; k < n; k++) {
      const a = chars[k % chars.length], b = chars[(k * 2 + 1) % chars.length];
      const r = runFlow(G, { chars: [a, b], levels, rounds: args.rounds ? +args.rounds : 2, timer: args.timer != null ? +args.timer : 99, seed: seed + k * 101 });
      console.log(`\n── flow ${k + 1}: ${a} (CPU L${levels[0]}) vs ${b} (CPU L${levels[1]}) — ${r.ok ? `reached the results screen, rounds ${r.wins.join('-')}, ${secs(r.frames)}` : 'DID NOT FINISH'}`);
      if (args.verbose || !r.ok) for (const l of r.log) console.log('   ' + l);
      if (r.violation) { console.log(r.violation); bad++; } else if (!r.ok) bad++;
    }
    printWarnings(G);
    console.log(`\n${n} full matches through the engine's own flow · failures: ${bad}`);
    return bad ? 1 : 0;
  }

  if (args.trace) {
    const chars = args.chars ? String(args.chars).split(',') : ['brawler', 'brawler'];
    if (chars.length === 1) chars.push(chars[0]);
    const levels = args.levels ? String(args.levels).split(',').map(Number) : [3, 3];
    if (levels.length === 1) levels.push(levels[0]);
    return traceMatch(G, { chars, levels, seed, from: args.from != null ? +args.from : 0, to: args.to != null ? +args.to : undefined, only: args.only != null ? +args.only - 1 : undefined });
  }

  if (args.script) {
    const opts = {
      script: String(args.script), char: args.char || 'brawler', vs: args.vs || 'brawler', dummy: args.dummy || 'idle',
      dist: args.dist != null ? +args.dist : undefined, meter: args.meter != null ? +args.meter : undefined,
      stamina: args.stamina != null ? +args.stamina : undefined,
      oppHp: args['opp-hp'] != null ? +args['opp-hp'] : undefined, oppStamina: args['opp-stamina'] != null ? +args['opp-stamina'] : undefined,
      oppState: args['opp-state'] || undefined, seed,
      x: args.x != null ? +args.x : undefined, oppX: args['opp-x'] != null ? +args['opp-x'] : undefined,
    };
    const res = playScript(G, opts);
    printScript(res, opts);
    return res.violation ? 1 : 0;
  }

  if (!G.CPU) { console.error('sim: no CPU class found (js/ai.js did not define it)'); return 2; }
  const chars = args.chars ? String(args.chars).split(',').map((s) => s.trim()).filter(Boolean) : G.CHAR_ROSTER.slice();
  for (const c of chars) if (!G.CHARACTERS[c]) { console.error(`sim: unknown character "${c}" (have: ${Object.keys(G.CHARACTERS).join(', ')})`); return 2; }
  const matches = Math.max(1, +(args.matches || 4) | 0);
  const maxFrames = Math.round((args['max-seconds'] != null ? +args['max-seconds'] : 90) * FPS);
  const mirror = !args['no-mirror'];
  const t0 = Date.now();
  let played = 0;
  const progress = (label) => (r) => {
    played++;
    if (!args.quiet && process.stderr.isTTY) process.stderr.write(`\r${label}  match ${played}  (${((Date.now() - t0) / 1000).toFixed(0)}s)   `);
  };
  let violations = 0;
  const finish = (agg) => {
    if (agg.violations.length) { violations += agg.violations.length; for (const v of agg.violations) console.log(v); }
  };

  console.log(`sim: ${G.files.length} scripts loaded from index.html · seed ${seed} · cap ${maxFrames}f (${secs(maxFrames)}) per match`);

  if (args.ladder) {
    const pairs = args.full
      ? [[1, 2], [1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5], [3, 4], [3, 5], [4, 5]]
      : [[1, 2], [2, 3], [3, 4], [4, 5], [1, 3], [3, 5], [1, 5]];
    const rows = [];
    const total = newAgg(chars); total.G = G;
    for (const lv of pairs) {
      const agg = runSeries(G, { chars, levels: lv, matches, seed0: seed + lv[0] * 1000 + lv[1] * 100, maxFrames, mirror, onMatch: progress(`L${lv[0]} v L${lv[1]}`), failFast: !args['keep-going'] });
      finish(agg);
      const st = frameStats(agg.frames);
      rows.push({ lv, agg, st });
      for (const c of chars) mergeUsage(total.per[c].usage, agg.per[c].usage);
      if (agg.violations.length && !args['keep-going']) break;
    }
    if (!args.quiet && process.stderr.isTTY) process.stderr.write('\r' + ' '.repeat(60) + '\r');
    console.log('\n── level ladder (higher level = second column) ──');
    console.log('   pairing     games   lower wins  higher wins  draws   higher win%   avg len   timeouts');
    for (const { lv, agg, st } of rows) {
      console.log(`   L${lv[0]} vs L${lv[1]}  ${padL(agg.games, 6)}  ${padL(agg.levelWins[0], 10)}  ${padL(agg.levelWins[1], 11)}  ${padL(agg.draws, 5)}  ${padL(pct(agg.levelWins[1], agg.levelWins[0] + agg.levelWins[1]), 11)}   ${padL(secs(st.avg), 7)}  ${padL(agg.timeouts, 8)}`);
    }
    if (!args['no-usage'] && args.usage) printUsage(total, args.top ? +args.top : 0);
    printWarnings(G);
    console.log(`\n${played} matches in ${((Date.now() - t0) / 1000).toFixed(1)}s · invariant violations: ${violations}`);
    return violations ? 1 : 0;
  }

  const levels = args.levels ? String(args.levels).split(',').map((s) => +s) : [3, 3];
  if (levels.length === 1) levels.push(levels[0]);
  const agg = runSeries(G, { chars, levels, matches, seed0: seed, maxFrames, mirror, onMatch: progress(`L${levels[0]} v L${levels[1]}`), failFast: !args['keep-going'] });
  agg.G = G;
  if (!args.quiet && process.stderr.isTTY) process.stderr.write('\r' + ' '.repeat(60) + '\r');
  finish(agg);
  printSeries(agg, levels);
  if (!args['no-usage']) printUsage(agg, args.top ? +args.top : 0);
  printWarnings(G);
  console.log(`\n${played} matches in ${((Date.now() - t0) / 1000).toFixed(1)}s · invariant violations: ${violations}`);
  return violations ? 1 : 0;
}

module.exports = {
  ROOT, FPS, loadGame, scriptList, Match, runMatch, runSeries, playScript, printScript, printSeries, printUsage,
  compileScript, ScriptDriver, dummyDriver, verifyRoutes, printRoutes, traceMatch, runGauntlet, printGauntlet, runFlow, checkInvariants, makeWatch, kitMoves, newAgg, mergeUsage, frameStats, IDLE_DRIVER,
};

if (require.main === module) {
  let code = 0;
  try { code = main() || 0; } catch (e) { console.error(e && e.stack || e); code = 3; }
  process.exitCode = code;
}
