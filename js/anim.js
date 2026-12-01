// ─────────────────────────────────────────────────────────────
// anim.js — the animation controller.
//
// The original picked a sprite frame as `stateFrame * sheetFps`, per sheet,
// with no knowledge of the move being thrown. Punches looped back out during
// their own recovery, the art's contact frame drifted away from the hitbox's
// active frames, and landing a hit (which shortens recovery) simply cut the
// animation off.
//
// Here every animation is resolved from GAME STATE:
//
//   • ATTACKS are phase-locked to their frame data. The bake measured, for
//     every move, which art frames fill the move's hitbox (`sync`); the
//     wind-up frames are spread across startup, the contact frames are held
//     across the active window (so hitstop freezes on the hit), and the
//     follow-through is spread across whatever recovery the move ACTUALLY has
//     — including the shortened recovery of a flow-cancel on hit.
//   • TIMED STATES (hitstun, blockstun, getup, rolls, dashes…) stretch their
//     art across the state's real duration, so a long stun reels longer
//     instead of looping.
//   • LOOPS (idle / walk / run) run on a monotonic clock, so re-entering idle
//     never restarts the breathing cycle, and walking backward plays reversed.
//   • JUMPS pick their air frame from vertical velocity (rise → apex → fall).
//   • TAILS: landing and standing up keep playing visually for a few frames
//     after the state machine has already handed control back, so nothing
//     snaps — but any new action cuts them instantly (responsiveness wins).
//   • MISSING ART never falls back to a stick figure: each key walks an alias
//     chain to the closest real animation the character has.
//
//   • THE CEL ANIMATOR: a character listed in animset.js additionally gets eased
//     cel timing, cel blending, state variants, bridge clips, sprite recoil,
//     dust and breathing held poses (see animset.js for what each one is).
//
// Purely a VIEW of the fighter: nothing here feeds back into game logic.
// ─────────────────────────────────────────────────────────────
const Anim = (() => {
  // key → ordered substitutes. A substitute may be 'key', 'key@last' (hold its final
  // frame), 'key@first', or 'key@rev' (play backwards); '~deg' tips the frame over by
  // that many degrees about the feet (a standing frame laid on its back for a
  // character with no knockdown art).
  const FALLBACK = {
    // reactions
    blockstun: ['crouch@first', 'idle'], hitstun: ['parried', 'countered', 'idle'], parried: ['hitstun'],
    crumple: ['gassed', 'hitstun'], crumpled: ['crumple@last', 'fallheavy'], countered: ['hitstun'],
    electrified: ['hitstun'], gassed: ['crumple', 'hitstun'], wallsplat: ['hitstun', 'launched'],
    launched: ['thrown', 'hitstun'], fallheavy: ['launched', 'downed'], downed: ['fallheavy@last', 'gpmounted'],
    getup: ['kipup', 'crouch'], kipup: ['getup'], backroll: ['wakeuproll', 'backdash'], wakeuproll: ['backroll', 'backdash'],
    thrown: ['launched', 'hitstun'], suplexed: ['thrown', 'launched'], clinched: ['hitstun'],
    gpmounted: ['downed'], executed: ['clinched', 'crumple', 'hitstun'], sawgrabbed: ['clinched', 'hitstun'],
    // actions
    throwgrab: ['clinchgrab'], clinchgrab: ['throwgrab'], throwanim: ['suplexthrow', 'throwgrab'],
    suplexthrow: ['suplex', 'throwanim'], suplex: ['suplexthrow', 'throwanim'], clinch: ['clinchgrab@last', 'idle'],
    gpmount: ['clinch'], sawgrab: ['clinch', 'clinchgrab@last'], execute: ['clinchpunch', 'clinch'],
    slipcounter: ['cross', 'jab'], slip: ['crouch@last'], superstart: ['idle'], supercombo: ['superstart'],
    swordfinish: ['superstart'], magiccombo: ['machinegun', 'cross', 'jab'],
    // locomotion
    walk: ['idle'], run: ['walk'], backdash: ['walk'], crouch: ['idle'], prejump: ['crouch'], air: ['prejump@last', 'idle'],
    land: ['crouch', 'idle'],
    // shared moves a kit may not have drawn
    calfkick: ['legkick'], clinchknee: ['clinchpunch'], clinchpunch: ['clinchknee'], soccer: ['frontkick', 'legkick'],
    dashpunch: ['cross'], dashkick: ['frontkick'], slidetackle: ['sweep'], sweep: ['legkick'],
    airpunch: ['jumpkick'], jumpkick: ['airpunch'], divekick: ['jumpkick'], elbowdrop: ['airpunch'],
    overhand: ['cross'], cross: ['jab'], frontkick: ['legkick'], legkick: ['frontkick'],
  };
  // character-specific stand-ins (checked before the generic table)
  const CHAR_FALLBACK = {
    vesper: { clinchknee: ['frontkick'] },          // no knee art: a short kick reads better than her knife stab
    brawler: { magiccombo: ['supercombo'] },        // his auto-combo is the same teleport-strike as the super combo
    // XAMORA: her whole kit has its own art now (much of it generated, tools/gen). These are base
    // moves her kit never maps to a button; they borrow a staff animation in case one is ever reached.
    xamora: {
      jab: ['staffswing'], frontkick: ['staffthrust'], legkick: ['staffswing'], soccer: ['staffslam'],
      uppercut: ['staffrise'], crumpled: ['crumple@last'], wingbeat: ['airpunch'], glidepoke: ['airpunch'],
    },
    xamora2: {
      jab: ['staffswing'], frontkick: ['staffthrust'], legkick: ['staffswing'], soccer: ['staffslam'],
      uppercut: ['staffrise'], crumpled: ['crumple@last'], skytalon: ['airpunch'],
    },
  };

  const lookupCache = new Map();
  function lookup(A, key) {
    const ck = A.id + '|' + key;
    if (lookupCache.has(ck)) return lookupCache.get(ck);
    let res = null;
    const seen = new Set();
    const walk = (k, hold, rot) => {
      if (res || seen.has(k)) return;
      seen.add(k);
      if (A.anims[k]) { res = { a: A.anims[k], key: k, hold, rot: rot || 0 }; return; }
      const cf = (CHAR_FALLBACK[A.id] || {})[k] || [];
      for (const alt of cf.concat(FALLBACK[k] || [])) {
        const [spec, deg] = alt.split('~');
        const [ak, h] = spec.split('@');
        walk(ak, hold || h || null, rot || (deg ? +deg : 0));
        if (res) return;
      }
    };
    walk(key, null, 0);
    if (!res && A.anims.idle) res = { a: A.anims.idle, key: 'idle', hold: 'first' };
    if (res) res.direct = res.key === key;
    lookupCache.set(ck, res);
    return res;
  }

  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

  // ── ONE CADENCE ──────────────────────────────────────────────
  // The sheets were made at wildly different rates: some are 3 hand-picked poses, some are
  // 30 consecutive video frames. Played as-is, one move steps like a sprite and the next
  // glides like footage. Every animation is therefore shown "on threes": a new pose at most
  // every POSE_TICKS logic frames (20 poses/second), whatever the sheet contains. Dense
  // sheets get evenly sub-sampled; sparse ones are unaffected. The one exception is an
  // attack's CONTACT frame, which always lands exactly on its first active frame.
  const POSE_TICKS = (CFG.ANIM && CFG.ANIM.POSE_TICKS) || 3;
  const LOOP_FPS_MAX = (CFG.ANIM && CFG.ANIM.LOOP_FPS_MAX) || 12;   // idle-type loops never run faster than this
  const q = t => t - (t % POSE_TICKS);
  const loopFps = (a, dflt) => Math.min(a.fps || dflt, LOOP_FPS_MAX);

  // ── THE CEL ANIMATOR (characters listed in animset.js) ───────
  const SETS = (typeof ANIMSET !== 'undefined') ? ANIMSET : {};
  const setOf = f => SETS[f.charType] || null;
  const easeIn = (p, g) => Math.pow(clamp(p, 0, 1), g);            // lingers, then snaps
  const easeOut = (p, g) => 1 - Math.pow(1 - clamp(p, 0, 1), g);   // snaps, then settles
  // states a body is KNOCKED into: the cel changes on a hard cut (an impact never dissolves)
  const HARD_CUT = new Set(['hitstun', 'blockstun', 'parried', 'launched', 'fallheavy', 'wallsplat', 'crumple', 'crumpled', 'electrified',
    'thrown', 'suplexed', 'clinched', 'gpmounted', 'executed', 'sawgrabbed', 'countered', 'downed']);
  const REACT_EASE = new Set(['hitstun', 'blockstun', 'parried', 'wallsplat']);
  // named tests for animset `variants`
  const WHEN = {
    low: (f, v) => !!v.lowGuard,
    lowhit: (f, v) => !!v.lowHit,
    gliding: f => !!f.gliding,
    settled: f => f.f >= 8,
    won: (f, v, game) => {
      const m = game.match; if (!m || f.hp <= 0) return false;
      const w = m.phase === 'roundEnd' ? m.roundWinner : (m.phase === 'matchEnd' && m.result ? m.result.winner : -1);
      return w != null && w >= 0 && game.fighters[w] === f;
    },
  };
  // a held pose: once the clip has run out, drift back and forth over its last `k` cels
  function sustain(SET, v, key, n, idx) {
    const k = SET && SET.sustain && SET.sustain[key];
    if (!k || idx < n - 1 || n < k) { if (v.susKey === key) v.susKey = null; return idx; }
    if (v.susKey !== key) { v.susKey = key; v.susAt = v.clock || 0; }
    const span = k - 1, p = Math.floor(((v.clock || 0) - v.susAt) / CFG.ANIM.SUSTAIN_TICKS) % (2 * span);
    return n - 1 - (p <= span ? p : 2 * span - p);
  }
  function variantOf(SET, A, st, f, v, game) {
    const list = SET.variants && SET.variants[st];
    if (!list) return null;
    for (const d of list) {
      if (!A.anims[d.clip] || !WHEN[d.when](f, v, game)) continue;
      if (v.varKey !== d.clip) { v.varKey = d.clip; v.varAt = v.clock || 0; }
      return d;
    }
    v.varKey = null;
    return null;
  }

  // ── ATTACKS: phase-locked to frame data ──────────────────────
  function moveIndex(a, f, direct, SET) {
    const mv = f.move, n = a.f.length;
    if (n <= 1) return 0;
    const t = f.f;
    const sy = direct && a.sync ? a.sync[f.moveName] : null;
    let S = mv.startup, Act = mv.active;
    let c0, cm, c1;
    if (sy) {
      c0 = sy[0]; cm = sy[1]; c1 = sy[2];
      if (sy.length > 3) { S = sy[3]; Act = sy[4]; }          // phased hitbox: sync on its final segment
    } else {
      // no measured contact (borrowed art / projectile move): assume the hit sits where the frame data puts it
      const total = S + (Act >= 900 ? 8 : Act) + (mv.recovery || 0);
      c0 = cm = c1 = clamp(Math.round((n - 1) * (S + 1) / Math.max(1, total)), 0, n - 1);
    }
    const airHeld = Act >= 900;                                 // active until landing
    if (t <= S) {
      if (c0 === 0) return 0;
      // cel animator: the anticipation pose lingers and the last frames before the hit flash by
      if (SET) return Math.min(c0 - 1, Math.floor(easeIn(t / (S + 1), SET.ease.in) * c0));
      return Math.min(c0 - 1, Math.floor(q(t) * c0 / (S + 1)));
    }
    const k = t - S - 1;                                        // frames into the active window
    if (airHeld) {
      if (mv.multihit && c1 > c0) return c0 + (Math.floor(k * 18 / 60) % (c1 - c0 + 1));   // a grinding multi-hit dive keeps churning
      const span = cm - c0, fps = a.fps || 16;                  // ease into the peak pose, then HOLD it to the floor
      const up = span <= 0 ? cm : Math.min(cm, c0 + Math.floor(k * fps / 60));
      if (up < cm) return up;
      if (!mv.airSwing) {
        // a held DIVE pose keeps a little life: drift back and forth across the frames that are all
        // "the hit" (they fill the hitbox), instead of one frozen frame all the way down
        const w = c1 - cm;
        if (w <= 0 || !(mv.dive || mv.spike)) return cm;        // (a swing's later contact frames are its follow-through: never saw across them)
        const p = Math.floor((k - Math.ceil(Math.max(0, span) * 60 / fps)) / CFG.ANIM.AIR_SWING_STEP) % (2 * w);
        return cm + (p <= w ? p : 2 * w - p);
      }
      // a SWING (not a held dive pose) carries on through its follow-through after a beat on the
      // contact pose — a long fall would otherwise sit on one frame all the way down
      const kp = k - Math.ceil(Math.max(0, span) * 60 / fps) - CFG.ANIM.AIR_SWING_HOLD;
      return kp < 0 ? cm : Math.min(n - 1, cm + 1 + Math.floor(kp / CFG.ANIM.AIR_SWING_STEP));
    }
    if (k < Act) {
      const span = c1 - c0 + 1;
      if (span <= 1) return c0;
      if (mv.multihit && Act > 8) return c0 + (Math.floor(k * Math.max(a.fps || 18, 18) / 60) % span);   // flurries cycle their contact frames
      return c0 + Math.min(span - 1, Math.floor(k * span / Act));
    }
    // follow-through, across the recovery this move REALLY has (a clean hit flow-cancels it short)
    const total = mv.startup + mv.active;
    const flow = f.madeHit && !mv.noFlowCancel;
    // (an air move has no recovery of its own — it rides the fall — so its follow-through steps at a set pace)
    const R = Math.max(1, flow ? CFG.FLOW_CANCEL_RECOVERY : (mv.recovery || (mv.air ? Math.max(1, n - 1 - c1) * CFG.ANIM.AIR_SWING_STEP : 1)));
    const r = t - total - 1;
    const rem = n - 1 - c1;
    if (rem <= 0) {
      // the sheet ENDS on the hit (no follow-through art): hold it for a beat, then wind back out
      // the way it came in, instead of freezing on the last frame for the whole recovery
      const hold = Math.min(CFG.ANIM.RECOVER_HOLD_MAX, Math.max(mv.recovery ? 0 : 6, Math.floor(R * CFG.ANIM.RECOVER_HOLD)));
      if (c1 <= 0 || r < hold) return n - 1;
      const back = Math.max(R - hold, c1 * CFG.ANIM.POSE_TICKS);   // (an air move has no recovery of its own: rewind at the shared cadence)
      if (SET) return Math.max(0, c1 - 1 - Math.floor(easeOut((r - hold) / back, SET.ease.out) * c1));
      return Math.max(0, c1 - 1 - Math.floor(q(r - hold) * c1 / back));
    }
    // cel animator: pull out of the hit quickly, settle slowly. A LONG recovery with few cels left
    // first hangs on the impact pose (the follow-through beat of a heavy move) instead of parking
    // on its last cel for half a second.
    if (SET) {
      const hold = Math.min(Math.floor(R * CFG.ANIM.IMPACT_HOLD), Math.max(0, R - rem * CFG.ANIM.RECOVER_CEL_TICKS));
      if (r < hold) return c1;
      return c1 + 1 + Math.min(rem - 1, Math.floor(easeOut((r - hold) / Math.max(1, R - hold), SET.ease.out) * rem));
    }
    return c1 + 1 + Math.min(rem - 1, Math.max(0, Math.floor(q(r) * rem / R)));
  }

  // ── timed states: art stretched over the state's real length ──
  const FIT = {
    hitstun: f => f.stunFrames, blockstun: f => Math.max(f.stunFrames, 8), parried: f => f.stunFrames,
    fallheavy: () => CFG.FALL_FRAMES, getup: () => CFG.GETUP_FRAMES,
    backdash: f => f.stats.backdashFrames, backroll: () => CFG.BACKROLL_FRAMES, kipup: () => CFG.KIPUP_FRAMES,
    wakeuproll: () => CFG.WAKEUPROLL_FRAMES, throwgrab: () => 14, clinchgrab: () => 14,
    wallsplat: f => (f.wallSpiked ? CFG.WALLSPIKE_SLIDE_FRAMES : CFG.WALLSPLAT_FRAMES),   // impact → pinned → peeling off, once
    throwanim: () => CFG.THROW_FRAMES + 8, thrown: () => CFG.THROW_FRAMES,
  };

  function playMode(a, t, mode) {
    const n = a.f.length;
    if (n <= 1) return 0;
    const ft = Math.floor(q(t) * loopFps(a, 12) / 60);
    if (mode === 'once') return Math.min(ft, n - 1);
    if (mode === 'boomerang') { const per = 2 * (n - 1), p = ((ft % per) + per) % per; return p < n ? p : per - p; }
    return ((ft % n) + n) % n;
  }

  function view(f) {
    return f.view || (f.view = { last: null, tail: null, walk: 0, jumped: false, frame: -1 });
  }

  // Called once per logic tick per fighter (main loop): notices state changes and arms tails.
  function track(f, game, frozen) {
    const A = Atlas.get(f.charType);
    const v = view(f);
    const moved = f.x - (v.lastX == null ? f.x : v.lastX);
    v.lastX = f.x;
    if (f.state === 'walk' && !frozen) {
      // stride phase advances with the direction actually walked; backing up plays the cycle in reverse
      const held = f.pad.held.right ? 1 : f.pad.held.left ? -1 : 0;
      const dir = Math.sign(moved) || held;
      const a = A && lookup(A, 'walk');
      if (a && dir !== 0) v.walk += (dir === f.facing ? 1 : -1) * (a.a.fps || 12) / 60;
    }
    // contact flash: latch the tick a fresh hit/block flash was armed (render fades from it)
    if (f.hitFlash > 0 && !v.flashOn) { v.flashAt = game.frame; v.flashColor = f.state === 'blockstun' ? '#bfe6ff' : '#fff'; }
    v.flashOn = f.hitFlash > 0;
    if (v.last !== f.state) {
      const prev = v.last; v.last = f.state;
      v.from = prev;
      v.tail = null;
      if (A && f.state === 'idle') {
        if (prev === 'land') {
          const r = lookup(A, f.landAnim || 'land');
          if (r && v.landDur > f.landFrames) v.tail = { r, t0: game.frame - f.landFrames, dur: v.landDur, rev: false };
        } else if (prev === 'crouch') {
          const r = lookup(A, 'crouch');
          if (r && r.direct && r.a.f.length > 2) v.tail = { r, t0: game.frame, dur: 6, rev: true };
        }
      }
      if (f.state === 'prejump') v.jumped = true;
      else if (f.state !== 'air') v.jumped = false;
    }
  }

  function resolveIndex(A, f, game, out) {
    const v = view(f);
    const SET = setOf(f);
    let key, idx = 0, r;

    // 1) live attack
    if (f.move && MOVE_STATES.has(f.state)) {
      key = f.move.anim;
      r = lookup(A, key);
      if (!r) return null;
      out.r = r;
      if (r.hold && r.hold !== 'rev') return r.hold === 'last' ? r.a.f.length - 1 : 0;
      return moveIndex(r.a, f, r.direct, SET);
    }

    key = f.animKey ? f.animKey() : f.state;
    const st = f.state;

    // BRIDGES (cel animator): a transition clip laid over the state — the parry, a turn, braking
    // out of a run. Plays on the view clock (it holds through hit-stop) and is cut by any state
    // it does not span.
    if (SET && v.bridge) {
      const b = v.bridge, p = (v.clock - b.t0) / b.ticks;
      if (p >= 0 && p < 1 && b.over.has(st)) {
        out.r = b.r;
        const n = b.r.a.f.length;
        if (b.turn && b.full) {                                  // the art itself turns all the way round:
          out.flip = true;                                       // drawn in the OLD facing from first cel to last
          return Math.min(n - 1, Math.floor(p * n));
        }
        if (b.turn) {                                            // old facing → front → new facing
          const h = Math.min(n - 1, Math.floor((p < 0.5 ? p : 1 - p) * 2 * n));
          out.flip = p < 0.5;
          return h;
        }
        return Math.min(n - 1, b.start + Math.floor(easeOut(p, SET.ease.out) * (n - b.start)));
      }
      v.bridge = null;
    }

    // PROXIMITY GUARD: holding away while a strike is coming shows the guard BEFORE it lands, so
    // blocking is something you can see yourself doing (the engine only had a pose for blockSTUN).
    if ((st === 'idle' || st === 'walk') && f.backHeldFrames > 0 && f.opp && !f.pad.held.down) {
      const o = f.opp;
      if (o.move && MOVE_STATES.has(o.state) && Math.abs(o.x - f.x) < 300 && o.f <= o.move.startup + (o.move.active >= 900 ? 60 : o.move.active) + 2) {
        r = lookup(A, 'blockstun');
        if (r && r.key === 'blockstun') { out.r = r; return 0; }
      }
    }

    // 2) landing may carry its own art (the meteor elbow's crash landing)
    if (st === 'land') {
      r = lookup(A, f.landAnim && A.anims[f.landAnim] ? f.landAnim : 'land');
      if (!r) return null;
      out.r = r;
      const n = r.a.f.length;
      const natural = n * 60 / (r.a.fps || 30);
      const dur = Math.max(f.landFrames, Math.min(natural, f.landFrames > 8 ? f.landFrames : 13));
      v.landDur = dur;
      return Math.min(n - 1, Math.floor(q(f.f) * n / dur));
    }

    // 3) visual tails over idle (land settle / stand-up) — cut by any other state
    if (st === 'idle' && v.tail) {
      const tl = v.tail, n = tl.r.a.f.length;
      const p = (game.frame - tl.t0) / tl.dur;
      if (p >= 0 && p < 1) {
        out.r = tl.r;
        const i = Math.min(n - 1, Math.floor(p * n));
        return tl.rev ? n - 1 - i : i;
      }
      v.tail = null;
    }

    // VARIANTS (cel animator): one state, several clips — a low guard, a body blow, a glide, a win
    if (SET) {
      if (st === 'crouch' && f.backHeldFrames > 0 && f.opp && A.anims.crouchblock) {     // the low guard comes up before the hit, too
        const o = f.opp;
        if (o.move && MOVE_STATES.has(o.state) && Math.abs(o.x - f.x) < 300 && o.f <= o.move.startup + (o.move.active >= 900 ? 60 : o.move.active) + 2) {
          out.r = { a: A.anims.crouchblock, key: 'crouchblock' }; return 0;
        }
      }
      const d = variantOf(SET, A, st, f, v, game);
      if (d) {
        const a = A.anims[d.clip], n = a.f.length;
        out.r = { a, key: d.clip };
        if (d.mode === 'loop') return Math.floor((v.clock || 0) * (a.fps || 8) / 60) % n;
        if (d.mode === 'once') return Math.min(n - 1, Math.floor(((v.clock || 0) - v.varAt) * (a.fps || 10) / 60));
        const fit = FIT[st], dur = Math.max(1, fit ? fit(f) : 14);
        return Math.min(n - 1, Math.floor(easeOut(f.f / dur, SET.ease.react) * n));
      }
    }

    // 4) the jump: load → launch → air pose by vertical speed
    if (st === 'prejump') {
      r = lookup(A, 'prejump'); if (!r) return null;
      out.r = r;
      const n = r.a.f.length, dur = f.stats.prejumpFrames || CFG.PREJUMP_FRAMES;
      const cap = Math.max(1, Math.floor(n * 0.8));           // the last frames are the launch — saved for takeoff
      return r.hold ? (r.hold === 'last' ? n - 1 : 0) : Math.min(cap - 1, Math.floor(f.f * cap / dur));
    }
    if (st === 'air') {
      const pj = A.anims.prejump;
      if (v.jumped && pj && f.f < 4 && !f.usedDoubleJump) {     // spring off the floor with the launch frames
        const n = pj.f.length, cap = Math.max(1, Math.floor(n * 0.8));
        out.r = { a: pj, key: 'prejump' };
        return Math.min(n - 1, cap + Math.floor(f.f * (n - cap) / 4));
      }
      r = lookup(A, 'air'); if (!r) return null;
      out.r = r;
      if (r.hold) return r.hold === 'last' ? r.a.f.length - 1 : 0;
      const n = r.a.f.length, v0 = Math.abs(f.stats.jumpVel) || 16;
      const p = clamp((f.vy + v0) / (2 * v0), 0, 0.999);        // 0 at liftoff → 0.5 at the apex → 1 at landing speed
      return Math.floor(p * n);
    }

    r = lookup(A, key);
    if (!r && key !== st) r = lookup(A, st);
    if (!r) return null;
    out.r = r;
    const a = r.a, n = a.f.length;
    if (r.hold === 'rev') { const fit = FIT[st]; return n - 1 - Math.min(n - 1, Math.floor(q(f.f) * n / Math.max(1, fit ? fit(f) : 14))); }
    if (r.hold) return r.hold === 'last' ? n - 1 : 0;

    // 5) cinematics drive both bodies on the sequencer's clock
    const cine = game.cine;
    if (f.swordWind && a.windf != null) { out.direct = a.windf; return 0; }   // the sword finisher's held, raised-blade cell
    if (cine && (cine.att === f || cine.vic === f) && cine.data && cine.data.total) {
      return clamp(Math.floor(cine.f / cine.data.total * n), 0, n - 1);
    }

    switch (st) {
      case 'idle': return Math.floor(f.animClock * loopFps(a, 10) / 60) % n;
      case 'run': return Math.floor(f.animClock * (a.fps || 14) / 60) % n;
      case 'walk': return ((Math.floor(v.walk) % n) + n) % n;
      case 'crouch': return Math.min(n - 1, Math.floor(f.f * n / 7));          // snap down fast, then hold
      case 'crumple': {
        const dur = Math.max(1, f.stunFrames), down = Math.min(12, dur * 0.4);
        if (f.crumpleKind !== 'kneel' && f.f > dur - 8) return Math.max(0, Math.floor((dur - f.f) / 8 * (n - 1)));   // body shot: straighten back up
        return sustain(SET, v, 'crumple', n, Math.min(n - 1, Math.floor(f.f / down * (n - 1))));
      }
      case 'downed': return a.mode === 'loop' || a.mode === 'boomerang' ? playMode(a, f.f, a.mode) : Math.min(n - 1, playMode(a, f.f, 'once'));
      case 'superstart': {
        if (f.superKind === 'scorched' && n >= 8) {
          // SCORCHED EARTH: thump out the launcher rounds one recoil cycle each, swap, then shoulder the rocket
          const t0 = CFG.SUPER_STARTUP, per = CFG.SCORCHED_NADE_INTERVAL, end = t0 + CFG.SCORCHED_NADES * per, rocket = end + CFG.SCORCHED_ROCKET_DELAY;
          if (f.f < t0) return f.f < t0 / 2 ? 0 : 1;
          if (f.f < end) return 1 + Math.min(3, Math.floor(((f.f - t0) % per) * 4 / per));
          if (f.f < rocket) return 5;
          return f.f < rocket + 6 ? 6 : 7;
        }
        // The state clock is frozen during the super flash, so the pose winds up on the freeze's own
        // clock (first 40% of the art) and plays the rest once across the start-up.
        const pre = Math.max(1, Math.floor(n * 0.4));
        if (game.superFreeze > 0 && game.superWho === f) return Math.min(pre - 1, Math.floor((1 - game.superFreeze / CFG.SUPER_FREEZE) * pre * 1.6));
        return sustain(SET, v, 'superstart', n, Math.min(n - 1, pre - 1 + Math.floor(f.f * (n - pre + 1) / (CFG.SUPER_STARTUP + 6))));
      }
      case 'crumpled': {
        // THE FLATLINER's victim: bolt upright on the fist through the freeze, then the knees start to go
        const fz = CFG.FLATLINER_FREEZE, cap = Math.max(1, Math.floor(n * 0.6));
        return f.f <= fz ? 0 : Math.min(cap, Math.floor((f.f - fz) * cap / CFG.FLATLINER_CRUMPLE));
      }
      case 'fallheavy': {
        // a body that was already airborne/flat skips the buckle and lands on the back half of the fall
        const from = v.from, flat = from === 'launched' || from === 'thrown' || from === 'suplexed' || from === 'wallsplat';
        const start = flat ? Math.floor(n * 0.5) : 0;
        return Math.min(n - 1, start + Math.floor(f.f * (n - start) / CFG.FALL_FRAMES));
      }
    }
    const fit = FIT[st];
    if (fit && SET) {      // cel animator: a reaction snaps to its worst pose at once and recovers slowly; the rest run even
      const p = f.f / Math.max(1, fit(f));
      return Math.min(n - 1, Math.floor((REACT_EASE.has(st) ? easeOut(p, SET.ease.react) : p) * n));
    }
    if (fit) return Math.min(n - 1, Math.floor(q(f.f) * n / Math.max(1, fit(f))));
    return playMode(a, f.f, a.mode === 'syncMove' ? 'once' : (a.mode || 'loop'));
  }

  // ── cel animator bookkeeping ─────────────────────────────────
  // Runs once per logic frame per fighter, at the first draw AFTER the frame's update (so a hit
  // that lands this frame recoils, cuts and flashes this frame). View state only.
  // footwork dust (fx.js spawnPuff): at her feet, kicked the way `dir` points
  function puff(x, dir, n, big) { if (n && typeof spawnPuff === 'function') spawnPuff(x, CFG.FLOOR_Y, dir, n, big); }

  function armBridge(SET, A, f, v, on, game) {
    const def = (SET.bridges || []).find(b => b.on === on);
    if (!def || !A.anims[def.clip]) return false;
    v.bridge = { r: { a: A.anims[def.clip], key: def.clip }, t0: v.clock, ticks: def.ticks, over: new Set(def.over),
      turn: on === 'turn', full: !!def.full, start: def.start || 0, on };
    if (def.flash) { v.flashAt = game.frame; v.flashColor = def.flash; }
    if (def.dust) puff(f.x + f.facing * 22, f.facing, def.dust, true);
    return true;
  }

  function sync(SET, A, f, game) {
    const v = view(f);
    if (v.syncFrame === game.frame) return;
    const frozen = game.superFreeze > 0 || game.hitstop > 0 || game.koFreeze > 0;
    const dt = v.syncFrame == null ? 1 : clamp(game.frame - v.syncFrame, 0, 8);
    v.syncFrame = game.frame;
    if (v.clock == null) { v.clock = 0; v.ox = 0; v.oy = 0; }
    if (!frozen) v.clock += dt;
    const st = f.state, prev = v.sState;
    const live = !game.match || game.match.phase === 'fight' || game.match.phase === 'ko' || game.match.phase === 'timeover';

    // recoil springs home (and holds, stretched, through hit-stop)
    if (!frozen) for (let i = 0; i < dt; i++) { v.ox *= SET.recoil.decay; v.oy *= 0.55; }
    if (Math.abs(v.ox) < 0.5) v.ox = 0;
    if (Math.abs(v.oy) < 0.5) v.oy = 0;

    if (prev !== st) {
      const was = v.clock - (v.sStateAt || 0);                   // how long the previous state lasted
      v.sState = st; v.sStateAt = v.clock;
      const R = SET.recoil, D = SET.dust || {};
      if (st === 'hitstun' || st === 'crumple') {
        v.ox = -f.facing * clamp((f.stunFrames || 12) * R.perStun, R.min, R.max);
        v.lowHit = f.lastHitY != null && (f.y - f.lastHitY) < CFG.ANIM.LOW_HIT_H;
      } else if (st === 'blockstun') {
        v.ox = -f.facing * R.block;
        v.lowGuard = prev === 'crouch' || !!(f.pad && f.pad.held.down);
      } else if (st === 'land') {
        v.oy = CFG.ANIM.LAND_DIP;
        puff(f.x - 16, -1, D.land >> 1, true); puff(f.x + 16, 1, D.land >> 1, true);       // a landing blows out both ways
      } else if (st === 'air' && prev === 'prejump') puff(f.x, 0, D.prejump);
      else if (st === 'backdash') puff(f.x + f.facing * 14, f.facing, D.backdash, true);        // kicked off: dust left where she stood
      else if (st === 'run') puff(f.x - f.facing * 20, -f.facing, D.run, true);
      if (prev === 'backdash' && st !== 'backdash' && f.y >= CFG.FLOOR_Y - 1) puff(f.x - f.facing * 10, -f.facing, D.backdash);   // …and where she lands
      if (prev === 'run' && was >= CFG.ANIM.SKID_MIN_RUN && live) {
        if (st === 'idle') armBridge(SET, A, f, v, 'run>idle', game);
        else if (st === 'walk') armBridge(SET, A, f, v, 'run>walk', game);
      }
    }
    // the parry: combat stamps the tick; the defender snaps into the deflect
    if (f.parryAt != null && f.parryAt !== v.parrySeen) { v.parrySeen = f.parryAt; armBridge(SET, A, f, v, 'parry', game); }
    // turning around on the spot plays a turn instead of mirroring in one frame
    if (v.sFacing != null && f.facing !== v.sFacing && live && (st === 'idle' || st === 'walk') && prev === st && !v.bridge) armBridge(SET, A, f, v, 'turn', game);
    v.sFacing = f.facing;

    // dust that keeps coming while she scrapes along the floor: braking, rolling, sliding
    const D2 = SET.dust || {}, vx = f.x - (f.prevX == null ? f.x : f.prevX);
    if (!frozen && live && D2.scrape && v.clock % 3 === 0 && f.y >= CFG.FLOOR_Y - 1) {
      const br = v.bridge && v.bridge.on.startsWith('run>') && (v.clock - v.bridge.t0) < v.bridge.ticks * 0.6;
      const scraping = (D2.states && D2.states.includes(st) && Math.abs(vx) > 1.5) || (f.move && D2.moves && D2.moves.includes(f.moveName) && Math.abs(vx) > 2);
      if (br) puff(f.x + f.facing * 26, f.facing, D2.scrape);
      else if (scraping) puff(f.x - Math.sign(vx) * 18, -Math.sign(vx), D2.scrape);
    }

    // which cel is up, and what it replaces
    _out.r = null; _out.direct = null; _out.flip = false;
    const idx = resolveIndex(A, f, game, _out);
    if (idx == null || !_out.r) { v.cel = null; v.blend = null; return; }
    const ids = _out.r.a.f, fr = A.frames[_out.direct != null ? _out.direct : ids[clamp(idx | 0, 0, ids.length - 1)]];
    const face = (f.facing === -1 ? -1 : 1) * (_out.flip ? -1 : 1);
    const old = v.cel;
    if (!old || old.fr !== fr || old.face !== face) {
      const B = SET.blend, inMove = !!(f.move && MOVE_STATES.has(st));
      let ticks = 0, mode = 'over';
      if (old && fr && !game.cine && live) {
        const held = v.clock - old.clock;
        if (old.key !== _out.r.key) {
          if (HARD_CUT.has(st) || (v.bridge && v.bridge.on === 'parry')) ticks = 0;       // impacts land on a hard cut
          else if (inMove) { ticks = B.step; mode = 'under'; }                             // a new attack is fully there at once
          else ticks = B.settle;
        } else if (held >= B.minHold) {                          // a sparse stretch of the same clip
          if (inMove) {
            const t = f.f, S = f.move.startup;
            if (t > S && t <= S + f.move.active) { ticks = B.smear; mode = 'under'; }      // into the hit: the wind-up trails behind it
            else { ticks = B.step; mode = t <= S ? 'under' : 'over'; }
          } else if (!HARD_CUT.has(st)) ticks = B.step;
        }
      }
      v.blend = ticks ? { fr: old.fr, page: old.page, face: old.face, rot: old.rot, ticks, mode, at: game.frame } : null;
      // a footfall: the bake marks the frames of a cycle where a foot comes down, and where (steps)
      const steps = _out.r.a.steps, D = SET.dust || {};
      if (steps && !frozen && live && f.y >= CFG.FLOOR_Y - 1) {
        for (const s of steps) if (s[0] === (idx | 0)) puff(f.x + face * s[1], -Math.sign(f.x - f.prevX) || -face, _out.r.key === 'run' ? D.runStep : D.step);
      }
      v.cel = { fr, page: fr ? A.pages[fr[0]] : null, face, rot: _out.r.rot || 0, key: _out.r.key, clock: v.clock };
    }
  }

  // → { fr:[page,sx,sy,w,h,ax,ay], page:Image, key } for the fighter right now, or null while loading
  const _out = {};
  function resolve(f, game) {
    const A = Atlas.get(f.charType);
    if (!A) return null;
    const SET = setOf(f);
    if (SET) sync(SET, A, f, game);
    _out.r = null; _out.direct = null; _out.flip = false;
    const idx = resolveIndex(A, f, game, _out);
    if (idx == null || !_out.r) return null;
    const ids = _out.r.a.f;
    const fr = A.frames[_out.direct != null ? _out.direct : ids[clamp(idx | 0, 0, ids.length - 1)]];
    if (!fr) return null;
    const res = { fr, page: A.pages[fr[0]], key: _out.r.key, idx, rot: _out.r.rot || 0 };
    if (SET) {
      const v = view(f);
      res.flip = _out.flip; res.ox = v.ox || 0; res.oy = v.oy || 0;
      const b = v.blend;
      if (b && b.fr && b.page) {
        const age = game.frame - b.at;
        if (age >= 0 && age < b.ticks) res.blend = { fr: b.fr, page: b.page, face: b.face, rot: b.rot, mode: b.mode,
          alpha: (1 - (age + 1) / (b.ticks + 1)) * (b.mode === 'under' ? CFG.ANIM.SMEAR_ALPHA : CFG.ANIM.DISSOLVE_ALPHA) };
      }
    }
    return res;
  }

  // a specific frame of a named clip (cinematics / UI previews)
  function frameOf(charId, key, idx) {
    const A = Atlas.get(charId); if (!A) return null;
    const r = lookup(A, key); if (!r) return null;
    const ids = r.a.f, fr = A.frames[ids[clamp(idx | 0, 0, ids.length - 1)]];
    return fr ? { fr, page: A.pages[fr[0]], n: ids.length, fps: r.a.fps } : null;
  }

  function has(charId, key) { const A = Atlas.get(charId); return !!(A && A.anims[key]); }
  function length(charId, key) { const A = Atlas.get(charId); const r = A && lookup(A, key); return r ? r.a.f.length : 0; }

  return { resolve, track, frameOf, has, length, lookup };
})();
