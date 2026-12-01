// ─────────────────────────────────────────────────────────────
// game.js — match state, round flow and the fixed 60Hz logic step.
//
//   game.scene        which screen owns the frame (title/menu/select/vs/fight/…)
//   game.match        the running match: mode, round, wins, timer, phase
//   match.phase       load → intro → fight → ko → roundEnd → (next round | matchEnd)
//
// Time gates on `game` (hitstop / superFreeze / koFreeze / slowmo / witchTime)
// pause or slow the simulation for impact and cinematics. Input is sampled every
// tick — even inside a freeze — so a press during hit-stop is never eaten.
// ─────────────────────────────────────────────────────────────
const pad1 = new Pad(P1_MAP, 0);
const pad2 = new Pad(P2_MAP, 1);

const SPAWN_X = [CFG.STAGE_W * 0.36, CFG.STAGE_W * 0.64];

const game = {
  fighters: [
    new Fighter(SPAWN_X[0], 1, pad1, 'PLAYER 1', '#4fc3f7', CHARACTERS.brawler),
    new Fighter(SPAWN_X[1], -1, pad2, 'PLAYER 2', '#ef5350', CHARACTERS.brawler),
  ],
  hitstop: 0,
  superFreeze: 0,
  superWho: null,
  shake: 0,
  shakeDir: 0,            // directional camera-kick bias (× shake); set by the wall spike
  slowmo: 0,
  witchTime: 0,           // Witch Time countdown (the slow-mo window)
  witchWho: null,         // the fighter who stays FULL speed during Witch Time
  frame: 0,
  matchState: 'fight',    // 'fight' | 'ko' — the engine-level flag (round flow lives in game.match)
  banner: { text: '', sub: '', timer: 0 },   // legacy; announcements go through HUD.announce
  dummyMode: 0,           // training: 0 human · 1 idle dummy · 2 auto-block dummy · 3 CPU
  debug: false,
  execution: null,        // { att, vic, f, startHp } while the finisher cinematic runs
  executionKill: false,
  counter: null,          // { att, vic, move, f } while the counter-hit cinematic runs
  flash: 0,               // white screen-flash countdown
  flashMax: 0,
  cine: null,             // ONE canned-cinematic slot: { kind, att, vic, f, data }
  flatlinerKill: false,
  comboKill: false,
  feed: [],               // strike feed (newest first)
  koFreeze: 0,            // KO freeze-frame: white silhouettes on black
  impactFade: 0,          // lights-down beat (meteor elbow)
  muted: false,
  scene: 'title',
  menu: { sel: 0, t: 0 },
  ai: [null, null],       // per-side CPU drivers (ai.js); null = human / training dummy
  match: null,
  cam: { zoom: 1, x: CFG.STAGE_W / 2, y: CFG.STAGE_H / 2, kick: 0 },
  camPan: 0,              // -1..1: where the action sits (stage parallax)
  fade: 0, fadeTo: 0,     // black screen fade (0..1)
  paused: false,
};

let cpu = new CPU();      // training-mode CPU dummy (dummyMode 3)

const MATCH = {
  INTRO_ROUND: 10,        // "ROUND N" card
  INTRO_FIGHT: 70,        // "FIGHT!" card
  INTRO_END: 88,          // control handed over
  KO_SETTLE: 170,         // frames from the KO blow until the round is called (covers the freeze + slow-mo)
  END_HOLD: 150,          // winner card
  TIME_HOLD: 80,          // "TIME OVER" beat before the winner card
  TRAIN_RESET: 120,       // training: auto-reset after a KO
};

// Home stage + arcade ladder order per character.
const HOME_STAGE = { brawler: 'foundry', vesper: 'rooftop', giiiooo: 'block', blackwill: 'scrapyard', xamora: 'cathedral', xamora2: 'cathedral' };

function playableRoster() { return CHAR_ROSTER.filter(id => !(typeof LOCKED_CHARS !== 'undefined' && LOCKED_CHARS[id])); }

function makeCPU(level) { return new CPU(Math.max(1, Math.min(5, level | 0))); }

function clearArena(keepStains) {
  Projectiles.length = 0;
  Particles.length = 0;
  if (typeof WeaponFx !== 'undefined') WeaponFx.clear();
  Slashes.length = 0;
  FloatTexts.length = 0;
  Shells.length = 0;
  if (typeof Shockwaves !== 'undefined') Shockwaves.length = 0;
  if (!keepStains) clearStains();
  game.hitstop = 0; game.superFreeze = 0; game.superWho = null;
  game.shake = 0; game.shakeDir = 0; game.slowmo = 0;
  game.witchTime = 0; game.witchWho = null;
  game.execution = null; game.executionKill = false;
  game.counter = null; game.cine = null;
  game.flash = 0; game.flashMax = 0;
  game.flatlinerKill = false; game.comboKill = false;
  game.koFreeze = 0; game.impactFade = 0;
  game.feed = [];
  game.matchState = 'fight';
}

// ── match lifecycle ────────────────────────────────────────────
// cfg: { mode:'arcade'|'vscpu'|'versus'|'training'|'demo', chars:[a,b], cpu:[lvl|0, lvl|0],
//        stage, rounds, timer, ladder }
function beginMatch(cfg) {
  const m = {
    mode: cfg.mode, chars: cfg.chars.slice(), cpu: (cfg.cpu || [0, 0]).slice(), stage: cfg.stage || 'foundry',
    rounds: cfg.mode === 'training' ? 99 : (cfg.rounds || Options.get('rounds')),
    timerSecs: cfg.mode === 'training' ? 0 : (cfg.timer != null ? cfg.timer : Options.get('timer')),
    round: 0, wins: [0, 0], phase: 'load', t: 0, timer: 0, result: null, ladder: cfg.ladder || null,
    stats: { perfects: 0, time: 0 }, menuSel: 0, continueT: 0,
  };
  game.match = m;
  game.scene = 'fight';
  game.paused = false;
  const [f1, f2] = game.fighters;
  f1.setCharacter(m.chars[0]); f2.setCharacter(m.chars[1]);
  const human2 = m.mode === 'versus';
  f1.name = m.cpu[0] ? 'CPU' : 'P1';
  f2.name = m.cpu[1] ? 'CPU' : (human2 ? 'P2' : (m.mode === 'training' ? 'DUMMY' : 'P2'));
  f1.tag = m.cpu[0] ? 'CPU' : '1P'; f2.tag = m.cpu[1] ? 'CPU' : (m.mode === 'training' ? '' : '2P');
  game.ai = [m.cpu[0] ? makeCPU(m.cpu[0]) : null, m.cpu[1] ? makeCPU(m.cpu[1]) : null];
  game.dummyMode = m.mode === 'training' ? 1 : 0;
  cpu = new CPU();
  game.debug = false;
  if (typeof Stage !== 'undefined' && Stage.set) Stage.set(m.stage);
  clearArena(false);
  game.fade = 1; game.fadeTo = 1;
  Atlas.loadMany(m.chars).then(() => { if (game.match === m) startRound(1); });
}

function startRound(n) {
  const m = game.match;
  const [f1, f2] = game.fighters;
  f1.spawnX = SPAWN_X[0]; f2.spawnX = SPAWN_X[1];
  f1.reset(n > 1); f2.reset(n > 1);            // meter carries between rounds
  clearArena(n > 1);                            // …and so does the blood on the floor
  HUD.reset();
  m.round = n; m.t = 0;
  m.timer = m.timerSecs * 60;
  if (m.mode === 'training') { m.phase = 'fight'; }
  else { m.phase = 'intro'; }
  game.fadeTo = 0;
  game.cam.zoom = 1; game.cam.kick = 0;
}

// Legacy entry point (dev tools / the sim): an immediate match with whatever characters
// are currently set on the fighters, no intro.
function resetMatch() {
  const chars = [game.fighters[0].charType, game.fighters[1].charType];
  const keepAi = game.ai;
  beginMatch({ mode: 'training', chars, stage: (typeof Stage !== 'undefined' && Stage.current) || 'foundry' });
  game.ai = keepAi; game.dummyMode = game.dummyMode || 0;
  Atlas.loadMany(chars);
  startRound(1);
  game.fade = 0; game.fadeTo = 0;
}

function roundWinner() {
  const [f1, f2] = game.fighters;
  if (f1.hp <= 0 && f2.hp <= 0) return -1;
  if (f1.hp <= 0) return 1;
  if (f2.hp <= 0) return 0;
  const a = f1.hp / f1.stats.maxHp, b = f2.hp / f2.stats.maxHp;
  return a === b ? -1 : (a > b ? 0 : 1);
}

function endRound(w) {
  const m = game.match;
  m.phase = 'roundEnd'; m.t = 0; m.roundWinner = w;
  if (w === -1) { m.wins[0]++; m.wins[1]++; }
  else m.wins[w]++;
  const f = w >= 0 ? game.fighters[w] : null;
  const perfect = f && f.hp >= f.stats.maxHp;
  if (perfect) m.stats.perfects++;
  const over = m.wins[0] >= m.rounds || m.wins[1] >= m.rounds;
  if (w === -1) HUD.announce('DRAW', { life: MATCH.END_HOLD - 20, color: 'silver' });
  else {
    HUD.announce(f.char.name + ' WINS', { life: MATCH.END_HOLD - 20, sub: perfect ? 'PERFECT!' : '', color: w === 0 ? 'blue' : 'red', scale: 7 });
  }
  if (over && typeof Music !== 'undefined') Music.sting('victory');
}

function finishMatch() {
  const m = game.match;
  const w = m.wins[0] === m.wins[1] ? -1 : (m.wins[0] > m.wins[1] ? 0 : 1);
  m.phase = 'matchEnd'; m.t = 0; m.result = { winner: w };
  m.menuSel = 0; m.continueT = 9 * 60 + 59;
  if (typeof onMatchEnd === 'function') onMatchEnd(game, m);   // menu.js: results / arcade ladder
}

// Fighters can't act during the intro, once the round has been called, or on the results screen.
function inputLocked() {
  const m = game.match;
  if (!m) return false;
  return m.phase === 'intro' || m.phase === 'load' || m.phase === 'matchEnd' || m.phase === 'timeover' || (m.phase === 'roundEnd' && m.t > 24);
}

function handleSystemKeys() {
  const training = game.match && game.match.mode === 'training';
  while (KeyQueue.length) {
    const code = KeyQueue.shift();
    if (!training) continue;
    if (code === 'Digit0') game.debug = !game.debug;
    if (code === 'Digit1') game.dummyMode = 1;
    if (code === 'Digit2') game.dummyMode = 2;
    if (code === 'Digit3') { game.dummyMode = 3; cpu = makeCPU(Options.cpuLevel()); }
    if (code === 'Digit4') game.dummyMode = 0;                       // second player takes over
    if (code === 'Digit5') for (const f of game.fighters) f.meter = CFG.MAX_METER;
    if (code === 'KeyR') { startRound(1); }
  }
}

function dummyInputs() {
  const [f1, f2] = game.fighters;
  if (game.dummyMode === 1) return {};                                // stands there and takes it
  if (game.dummyMode === 3) return cpu.update(f2, f1, game);          // it fights back
  const away = Math.sign(f2.x - f1.x) || 1;                           // auto-block: hold away (stand-block — lows still land)
  return away === 1 ? { right: true } : { left: true };
}

const NO_INPUT = {};
const SUPER_NAMES = { cannon: 'MECH CANNON', beam: 'OVERDRIVE BEAM', combo: 'SUPER COMBO', climax: 'BULLET CLIMAX', tango: 'KILLER TANGO',
  witchtime: 'WITCH TIME', wrath: 'WRATH OF GOD', rampage: 'MINDLESS RAMPAGE', scorched: 'SCORCHED EARTH' };

function updateCamera() {
  const [a, b] = game.fighters, cam = game.cam, m = game.match;
  const mid = (a.x + b.x) / 2;
  game.camPan += (((mid - CFG.STAGE_W / 2) / (CFG.STAGE_W / 2 - 80)) - game.camPan) * 0.06;
  // where the drama is
  let zoom = 1, fx = mid, fy = CFG.FLOOR_Y - 150;
  const loser = a.hp <= 0 ? a : b.hp <= 0 ? b : null;
  if (game.koFreeze > 0 && loser) { zoom = 1.16; fx = loser.x; }
  else if (m && m.phase === 'ko' && game.slowmo > 0 && loser) { zoom = 1.09; fx = loser.x; fy = Math.min(fy, loser.y - 110); }
  else if (game.superFreeze > 0 && game.superWho) { zoom = 1.1; fx = game.superWho.x; }
  else if (game.execution) { zoom = 1.1; fx = (game.execution.att.x + game.execution.vic.x) / 2; }
  else if (game.counter) { zoom = 1.08; fx = (game.counter.att.x + game.counter.vic.x) / 2; }
  else if (game.cine) { zoom = 1.05; fx = (game.cine.att.x + game.cine.vic.x) / 2; }
  cam.kick *= 0.82; if (cam.kick < 0.001) cam.kick = 0;
  const ease = zoom > cam.zoom ? 0.3 : 0.12;                          // punch in fast, breathe out slow
  cam.zoom += (zoom - cam.zoom) * ease;
  cam.x += (fx - cam.x) * 0.25;
  cam.y += (fy - cam.y) * 0.25;
}

// Training: health comes back once a fighter has been left alone for a moment, so a lab session
// never has to stop for a reset.
function trainingRegen() {
  for (const f of game.fighters) {
    const busy = f.inHitState() || ['fallheavy', 'downed', 'blockstun', 'wallsplat', 'electrified', 'thrown', 'clinched'].includes(f.state) || f.hp <= 0;
    f.calm = busy ? 0 : (f.calm || 0) + 1;
    if (f.calm > 75 && f.hp < f.stats.maxHp) f.hp = Math.min(f.stats.maxHp, f.hp + f.stats.maxHp / 45);
  }
}

function matchFlowTick() {
  const m = game.match;
  m.t++;
  if (m.mode === 'training' && m.phase === 'fight') trainingRegen();
  if (m.phase === 'intro') {
    if (m.t === MATCH.INTRO_ROUND) {
      const last = m.rounds > 1 && m.wins[0] === m.rounds - 1 && m.wins[1] === m.rounds - 1;
      HUD.announce(last ? 'FINAL ROUND' : 'ROUND ' + m.round, { life: MATCH.INTRO_FIGHT - MATCH.INTRO_ROUND - 4, color: 'gold' });
      playSfx('ui_confirm');
      if (typeof Music !== 'undefined') Music.sting('round');
    }
    if (m.t === MATCH.INTRO_FIGHT) { HUD.announce('FIGHT!', { life: 44, color: 'red', scale: 10, punch: true }); playSfx('fight_start'); }
    if (m.t >= MATCH.INTRO_END) { m.phase = 'fight'; m.t = 0; }
  } else if (m.phase === 'ko') {
    if (m.mode === 'training') { if (m.t >= MATCH.TRAIN_RESET) startRound(1); return; }
    if (m.t >= MATCH.KO_SETTLE && !game.execution && !game.cine && !game.counter) endRound(roundWinner());
  } else if (m.phase === 'timeover') {
    if (m.t >= MATCH.TIME_HOLD) endRound(m.timeWinner);
  } else if (m.phase === 'roundEnd') {
    const over = m.wins[0] >= m.rounds || m.wins[1] >= m.rounds;
    if (m.t === MATCH.END_HOLD - 26 && !over) game.fadeTo = 1;
    if (m.t >= MATCH.END_HOLD) { if (over) finishMatch(); else startRound(m.round + 1); }
  }
}

function logicStep() {
  Input.poll();
  // global: M toggles mute, V the CRT filter — in ANY scene (pulled before a scene drains the queue)
  for (let i = KeyQueue.length - 1; i >= 0; i--) {
    if (KeyQueue[i] === 'KeyM') { KeyQueue.splice(i, 1); game.muted = toggleMute(); }
    else if (KeyQueue[i] === 'KeyV') { KeyQueue.splice(i, 1); Options.set('crt', !Options.get('crt')); }
  }
  game.fade += Math.sign(game.fadeTo - game.fade) * Math.min(0.07, Math.abs(game.fadeTo - game.fade));
  // RENDER INTERP: body positions at the START of this tick (render lerps prev→current)
  for (const f of game.fighters) { f.prevX = f.x; f.prevY = f.y; }

  if (game.scene !== 'fight') { menuStep(game); return; }
  const m = game.match;
  if (!m || m.phase === 'load') { KeyQueue.length = 0; return; }
  if (m.phase === 'matchEnd') { game.frame++; resultsStep(game); stepWorldIdle(); return; }
  if (m.mode === 'demo') { if (anyKeyPressed()) { leaveDemo(game); return; } }
  else if (consumePauseKey()) { openPause(game); return; }

  game.frame++;
  handleSystemKeys();
  // animation bookkeeping (visual only): state-change tails, walk phase, contact-flash latch
  const frozen = game.superFreeze > 0 || game.hitstop > 0 || game.koFreeze > 0;
  for (const f of game.fighters) Anim.track(f, game, frozen);

  // Pads sample EVERY logic frame — including DURING freezes — so taps register their edges
  // and fill the buffers instead of being eaten. Either side can be CPU-driven (game.ai[i]).
  const locked = inputLocked(), ai = game.ai || [];
  const [f1, f2] = game.fighters;
  pad1.update(locked ? NO_INPUT : (ai[0] ? ai[0].update(f1, f2, game) : undefined), frozen);
  pad2.update(locked ? NO_INPUT : (ai[1] ? ai[1].update(f2, f1, game) : (game.dummyMode !== 0 ? dummyInputs() : undefined)), frozen);

  matchFlowTick();
  if (game.match !== m || m.phase === 'matchEnd') return;       // the flow tick moved us on
  HUD.tick();
  updateCamera();

  // KO FREEZE-FRAME: the world holds on black with white silhouettes for a beat, then releases.
  if (game.koFreeze > 0) { game.koFreeze--; return; }
  game.shake = Math.max(0, game.shake - 0.6);
  if (game.shake === 0) game.shakeDir = 0;
  if (game.flash > 0) game.flash--;
  if (game.impactFade > 0) game.impactFade--;
  updateFx();

  if (game.superFreeze > 0) {                                    // cinematic super flash: world holds its breath
    game.superFreeze--;
    if (game.superFreeze === 0) game.superWho = null;
    return;
  }
  if (game.hitstop > 0) {                                        // the time-freeze beat on contact
    game.hitstop = Math.min(game.hitstop, CFG.SUPER_FREEZE);
    game.hitstop--;
    return;
  }
  if (game.slowmo > 0) {                                         // KO slow-mo: logic every other frame
    game.slowmo--;
    if (game.frame % 2 === 0) return;
  }

  if (game.execution) { runExecution(game); return; }
  if (game.counter) { runCounter(game); return; }
  if (game.cine) { runCine(game); return; }

  // WITCH TIME: the world crawls — the slow fighter updates every other frame while the witch stays full speed.
  if (game.witchTime > 0) { game.witchTime--; if (game.witchTime === 0) game.witchWho = null; }
  const wtFast = game.witchTime > 0 ? game.witchWho : null;
  const wtSkip = wtFast && (game.frame % 2 === 0);
  const hsBefore = game.hitstop;
  if (!(wtSkip && f1 !== wtFast)) f1.update(f2, game);
  if (!(wtSkip && f2 !== wtFast)) f2.update(f1, game);
  combatUpdate(f1, f2, game);
  if (game.hitstop >= CFG.HITSTOP_ENDER && game.hitstop > hsBefore) game.cam.kick = Math.max(game.cam.kick, 0.035);   // heavy contact → camera punch

  // afterimage trail history (real logic frames only)
  for (const f of game.fighters) { (f.trailHist || (f.trailHist = [])).push({ x: f.x, y: f.y }); if (f.trailHist.length > 14) f.trailHist.shift(); }

  // super flash trigger — only if the activator is still winding up
  for (const f of game.fighters) {
    if (f.superFlash) {
      f.superFlash = false;
      if (f.state === 'superstart') {
        game.superFreeze = CFG.SUPER_FREEZE;
        game.superWho = f;
        playSfx(f.superKind === 'beam' ? 'beam_activate' : 'super_freeze');
        HUD.announce(SUPER_NAMES[f.superKind] || 'SUPER', { life: CFG.SUPER_FREEZE + 6, color: f === game.fighters[0] ? 'blue' : 'red', scale: 6 });
        if (typeof Music !== 'undefined') Music.duck(0.7, CFG.SUPER_FREEZE * 17);
      }
    }
  }

  // round timer
  if (m.phase === 'fight' && m.timerSecs > 0 && game.matchState === 'fight') {
    m.timer--;
    m.stats.time++;
    if (m.timer <= 0 && f1.hp > 0 && f2.hp > 0) {
      m.timer = 0; m.phase = 'timeover'; m.t = 0;
      m.timeWinner = roundWinner();                     // decided on the buzzer — nothing after it counts
      HUD.announce('TIME OVER', { life: MATCH.TIME_HOLD - 6, color: 'silver' });
      playSfx('ko');
    }
  }

  // K.O.
  if (game.matchState === 'fight' && (f1.hp <= 0 || f2.hp <= 0) && m.phase !== 'roundEnd') {
    game.matchState = 'ko';
    m.phase = 'ko'; m.t = 0;
    // the bespoke finishers (execution / flatliner / sword) already carry their own freeze
    if (!game.executionKill && !game.flatlinerKill && !game.comboKill) { game.koFreeze = CFG.KO_FREEZE; playSfx('ko_freeze'); }
    game.slowmo = CFG.KO_SLOWMO_FRAMES;
    game.flash = CFG.KO_FLASH; game.flashMax = CFG.KO_FLASH;
    for (const f of [f1, f2]) if (f.hp <= 0) {                   // blood on EVERY kill, in the launch direction
      const dir = Math.sign(f.vx) || f.facing;
      spawnBlood(f.x, CFG.FLOOR_Y - 110, dir, 42);
      spawnSpark(f.x, CFG.FLOOR_Y - 110, 'blood');
      if (f.gibArmed > 0 && !f.decapitated) {                    // shotgun KO: an extra-violent burst
        f.decapitated = true;
        const hy = f.y - CFG.BODY_H + 14;
        spawnBlood(f.x, hy + 14, dir, 52); spawnBlood(f.x, hy + 14, -dir, 28);
        spawnSpark(f.x, hy, 'parry');
      }
    }
    const both = f1.hp <= 0 && f2.hp <= 0;
    const text = both ? 'DOUBLE K.O.' : game.comboKill ? 'FINISHED!!' : game.flatlinerKill ? 'FLATLINED.' : game.executionKill ? 'EXECUTED.' : 'K.O.';
    HUD.announce(text, { life: 120, color: 'ko', scale: text.length > 6 ? 8 : 12, delay: game.koFreeze, punch: true });
    playSfx('ko');
    if (typeof Music !== 'undefined') { Music.duck(0.85, 2600); Music.sting('ko'); }
  }
}

// The results screen keeps the stage alive (particles settle, the loser stays down).
function stepWorldIdle() {
  for (const f of game.fighters) Anim.track(f, game, false);
  pad1.update(NO_INPUT, false); pad2.update(NO_INPUT, false);
  game.shake = Math.max(0, game.shake - 0.6);
  if (game.flash > 0) game.flash--;
  updateFx();
  updateCamera();
  const [f1, f2] = game.fighters;
  f1.update(f2, game); f2.update(f1, game);
}
