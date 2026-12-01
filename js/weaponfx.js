// ─────────────────────────────────────────────────────────────
// weaponfx.js — effects hung on a weapon and on a cast. VIEW ONLY: nothing here feeds game logic.
//
// The bake can store where a character's weapon is in every frame (tools/bake/staff.py →
// frame[7..10] = far end x,y, near end x,y, relative to the feet, facing right). With that:
//
//   • SWING TRAIL     When the far end travels between two cels, the gap is filled with a swept
//                     ribbon that fades over a few ticks. Fighting games draw this smear by hand
//                     for exactly this reason: a swing drawn in six cels reads as one motion.
//   • ELEMENT AURA    A move with `element` charges the weapon while it winds up and swings:
//                     lightning crawling along the shaft, embers off the tip, motes of light…
//   • CAST            A move with `cast` grows a glyph where the spell leaves (the weapon's far
//                     end, the ground in front of her, or a fixed point), pulls motes into it
//                     through the wind-up, and bursts on the first active frame.
//   • ELEMENT HIT     combat.js calls WeaponFx.hit() where an elemental move lands.
//
// A character opts in through ANIMSET[char].weapon. Everything is drawn as hard-edged chunks on
// the FX pixel grid, like the rest of fx.js. Tuning lives in CFG.WFX.
// ─────────────────────────────────────────────────────────────
const ELEMENTS = {
  //        hottest      body         edge         how its particles move
  steel:  { core: '#ffffff', mid: '#e9eef6', dark: '#9fb0c8', grav: 0,     rise: 0,    spread: 1.0 },
  light:  { core: '#fffbe0', mid: '#ffd866', dark: '#e8982c', grav: -0.04, rise: -0.6, spread: 1.0 },
  shock:  { core: '#ffffff', mid: '#9fe8ff', dark: '#3a9cff', grav: 0,     rise: 0,    spread: 2.2 },
  fire:   { core: '#fff2a8', mid: '#ff9a3c', dark: '#d8431c', grav: -0.10, rise: -1.2, spread: 0.9 },
  earth:  { core: '#f4e6b8', mid: '#c79a5a', dark: '#7a5a34', grav: 0.45,  rise: -1.5, spread: 1.3 },
  arcane: { core: '#eafff8', mid: '#5fe8c8', dark: '#1f9a9a', grav: 0,     rise: 0,    spread: 0.7 },
  wind:   { core: '#ffffff', mid: '#d4f2ea', dark: '#8fc8c0', grav: 0,     rise: 0,    spread: 1.8 },
};

const WeaponFx = (() => {
  const ribbons = [];      // swept trail pieces: { a0,a1 (old near/far), b0,b1 (new near/far), born, el }
  const glyphs = [];       // released casts still ringing out: { x, y, r, born, el, flat }

  const W = () => CFG.WFX;
  const set = f => (typeof ANIMSET !== 'undefined' && ANIMSET[f.charType] && ANIMSET[f.charType].weapon) || null;
  const el = name => ELEMENTS[name] || ELEMENTS.steel;
  const view = f => f.wfx || (f.wfx = { frame: -1, sock: null, key: null, cast: null, lastF: null });
  const rnd = (a, b) => a + Math.random() * (b - a);

  function mote(x, y, vx, vy, E, life, size) {
    Particles.push({ x, y, vx, vy, life, maxLife: life, color: Math.random() < 0.35 ? E.core : (Math.random() < 0.6 ? E.mid : E.dark), size: size || 3, grav: E.grav });
  }

  // world position of this frame's weapon ends (null if the frame has no socket)
  function socket(f, res, rx, ry) {
    const fr = res.fr;
    if (!fr || fr.length < 11) return null;
    const face = (f.facing === -1 ? -1 : 1) * (res.flip ? -1 : 1);
    const ox = rx + (res.ox || 0), oy = ry + (res.oy || 0);
    return { fx: ox + face * fr[7], fy: oy + fr[8], nx: ox + face * fr[9], ny: oy + fr[10] };
  }

  function castPoint(f, c, s) {
    if (Array.isArray(c.at)) return { x: f.x + f.facing * c.at[0], y: f.y + c.at[1] };
    if (c.at === 'ground') return { x: f.x + f.facing * (c.reach || 60), y: CFG.FLOOR_Y };
    if (s) return { x: s.fx, y: s.fy };
    return { x: f.x + f.facing * 60, y: f.y - 150 };
  }

  // once per logic frame per fighter: lay down trail, feed the aura, run the cast
  function sync(f, game, res, rx, ry) {
    const v = view(f);
    if (v.frame === game.frame) return v.sock;
    const S = set(f);
    const prev = v.sock, prevKey = v.key;
    const s = S ? socket(f, res, rx, ry) : null;
    const mv = (f.state === 'attack' || f.state === 'airattack' || f.state === 'flyattack') ? f.move : null;
    const key = mv ? f.moveName : null;
    const fresh = v.lastF == null || f.f < v.lastF;      // the state clock went back: a new move, even if it has the same name
    v.frame = game.frame; v.sock = s; v.key = key; v.lastF = f.f;
    if (!S) return s;

    const E = el(mv && mv.element ? mv.element : S.element);
    const swinging = mv && f.f <= mv.startup + Math.min(mv.active, 40) + W().TRAIL_AFTER;

    // ── swing trail: fill the gap the far end jumped across
    if (s && prev && key && key === prevKey && !fresh && swinging) {
      // Which end is "far" is decided per frame (the end further from the body), so it can swap
      // between two cels. Follow the SAME physical end: take whichever pairing moved less.
      let p = prev;
      if (Math.hypot(s.fx - prev.nx, s.fy - prev.ny) + Math.hypot(s.nx - prev.fx, s.ny - prev.fy) <
          Math.hypot(s.fx - prev.fx, s.fy - prev.fy) + Math.hypot(s.nx - prev.nx, s.ny - prev.ny)) p = { fx: prev.nx, fy: prev.ny, nx: prev.fx, ny: prev.fy };
      const d = Math.hypot(s.fx - p.fx, s.fy - p.fy);
      let turn = Math.atan2(s.fy - s.ny, s.fx - s.nx) - Math.atan2(p.fy - p.ny, p.fx - p.nx);
      while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
      // a SWING turns the weapon; a thrust only slides it along itself and gets no fan
      if (d >= W().TRAIL_MIN && d <= W().TRAIL_MAX && Math.abs(turn) >= W().TRAIL_TURN) {
        ribbons.push({ a0x: p.nx, a0y: p.ny, a1x: p.fx, a1y: p.fy, b0x: s.nx, b0y: s.ny, b1x: s.fx, b1y: s.fy, born: game.frame, el: E, strong: !!(mv && mv.element) });
      }
    }

    if (game.hitstop > 0 || game.superFreeze > 0) return s;     // frozen: nothing new gathers, but the swing above still lands its trail

    // ── element aura: the weapon is charged while the move winds up and swings
    if (s && mv && mv.element && swinging) {
      const n = mv.element === 'shock' ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const t = mv.element === 'fire' || mv.element === 'light' ? rnd(0.75, 1) : rnd(0.25, 1);   // along the shaft, biased to the far end
        const x = s.nx + (s.fx - s.nx) * t, y = s.ny + (s.fy - s.ny) * t;
        mote(x + rnd(-4, 4), y + rnd(-4, 4), rnd(-1, 1) * E.spread, E.rise + rnd(-1, 1) * E.spread, E, rnd(8, 16), mv.element === 'earth' ? 4 : 3);
      }
    }

    // ── cast: gather through the wind-up, burst on release
    const c = mv && mv.cast;
    if (c) {
      const p = castPoint(f, c, s), CE = el(c.element || mv.element);
      if (f.f <= mv.startup) {
        v.cast = { x: p.x, y: p.y, t: f.f / Math.max(1, mv.startup), r: c.r || 34, el: CE, flat: c.at === 'ground', key };
        if (f.f % 2 === 0) {                                  // motes drawn IN toward the cast point
          const a = rnd(0, Math.PI * 2), R = (c.r || 34) * rnd(1.4, 2.2), k = 1 / 9;
          const sy = c.at === 'ground' ? -Math.abs(Math.sin(a)) : Math.sin(a);
          Particles.push({ x: p.x + Math.cos(a) * R, y: p.y + sy * R, vx: -Math.cos(a) * R * k, vy: -sy * R * k, life: 9, maxLife: 9, color: Math.random() < 0.5 ? CE.core : CE.mid, size: 3, grav: 0 });
        }
      } else if (v.cast && v.cast.key === key) {             // released
        glyphs.push({ x: p.x, y: p.y, r: c.r || 34, born: game.frame, el: CE, flat: c.at === 'ground' });
        for (let i = 0; i < W().CAST_BURST; i++) {
          const a = rnd(0, Math.PI * 2), sp = rnd(3, 8);
          mote(p.x, p.y, Math.cos(a) * sp, (c.at === 'ground' ? -Math.abs(Math.sin(a)) : Math.sin(a)) * sp, CE, rnd(8, 16), 4);
        }
        v.cast = null;
      }
    } else v.cast = null;
    return s;
  }

  // a ring in the game's own FX language (see drawShockwaves): a broken circle of chunky blocks
  // that shrink as it fades — never a thin continuous line. flat = squashed onto the floor.
  function ring(ctx, x, y, r, color, alpha, flat, size, turn, n) {
    n = n || Math.max(8, Math.min(26, Math.round(r / 3.2)));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (turn || 0);
      fxBlock(ctx, x + Math.cos(a) * r, y + Math.sin(a) * r * (flat ? 0.28 : 1), size, color, alpha);
    }
  }
  // a solid pixel disc on the q grid (rows of rects — no anti-aliased arcs anywhere in here)
  function disc(ctx, cx, cy, r, color, q) {
    q = q || FX_PX * 2;
    const x0 = Math.round(cx / q) * q, y0 = Math.round(cy / q) * q;
    ctx.fillStyle = color;
    for (let y = -r; y <= r; y += q) {
      const hw = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)) / q) * q;
      if (hw > 0) ctx.fillRect(x0 - hw, y0 + y, hw * 2, q);
    }
  }
  // a four-point pixel star (the twinkle on anything holy)
  function star(ctx, cx, cy, arm, color, q) {
    q = q || FX_PX * 2;
    const x0 = Math.round(cx / q) * q, y0 = Math.round(cy / q) * q;
    ctx.fillStyle = color;
    ctx.fillRect(x0 - arm, y0 - q / 2, arm * 2, q);
    ctx.fillRect(x0 - q / 2, y0 - arm, q, arm * 2);
  }

  function drawRibbon(ctx, R, age, under) {
    const life = W().TRAIL_LIFE, k = age / life;
    const alpha = fxStepA(1 - k) * (under ? 0.45 : (R.strong ? 0.8 : 0.5));
    const inner = Math.min(0.97, W().TRAIL_INNER + (1 - W().TRAIL_INNER) * k);       // thins toward the tip as it fades
    // rotate about the near end: interpolate the shaft's angle and length between the two cels
    const a0 = Math.atan2(R.a1y - R.a0y, R.a1x - R.a0x), a1 = Math.atan2(R.b1y - R.b0y, R.b1x - R.b0x);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const l0 = Math.hypot(R.a1x - R.a0x, R.a1y - R.a0y), l1 = Math.hypot(R.b1x - R.b0x, R.b1y - R.b0y);
    const q = FX_PX * 2;
    const arc = Math.max(Math.abs(da) * Math.max(l0, l1), Math.hypot(R.b1x - R.a1x, R.b1y - R.a1y));
    const steps = Math.max(2, Math.ceil(arc / q));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (t < k * 0.7) continue;                             // the oldest part of the sweep lets go first
      const ang = a0 + da * t, len = l0 + (l1 - l0) * t;
      const px = R.a0x + (R.b0x - R.a0x) * t, py = R.a0y + (R.b0y - R.a0y) * t;
      const c = Math.cos(ang), s = Math.sin(ang);
      const rs = Math.max(1, Math.ceil(len * (1 - inner) / q));
      for (let j = 0; j <= rs; j++) {
        const u = inner + (1 - inner) * (j / rs), d = len * u;
        fxBlock(ctx, px + c * d, py + s * d, q, under ? R.el.dark : (j >= rs - 1 ? R.el.core : (u > 0.8 ? R.el.mid : R.el.dark)), alpha * (0.45 + 0.55 * t), null, q);
      }
    }
  }

  // a jagged bolt between two points, redrawn every frame so it crawls
  function bolt(ctx, x0, y0, x1, y1, E, seed) {
    const n = Math.max(3, Math.round(Math.hypot(x1 - x0, y1 - y0) / 18));
    const nx = -(y1 - y0), ny = x1 - x0, nl = Math.hypot(nx, ny) || 1;
    let px = x0, py = y0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, j = i === n ? 0 : (((Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1) * 2) * 9;
      const x = x0 + (x1 - x0) * t + nx / nl * j, y = y0 + (y1 - y0) * t + ny / nl * j;
      const m = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / FX_PX));
      for (let k = 0; k <= m; k++) fxBlock(ctx, px + (x - px) * k / m, py + (y - py) * k / m, FX_PX, k % 3 ? E.mid : E.core, 0.9, null, FX_PX);
      px = x; py = y;
    }
  }

  // drawn over the fighters, under sparks and blood
  function draw(ctx, f, game) {
    const S = set(f);
    if (!S) return;
    const res = Anim.resolve(f, game);
    if (!res || !res.fr) return;
    const [rx, ry] = fighterPos(f, game);
    const s = sync(f, game, res, rx, ry);
    const v = view(f);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const mv = f.move;
    if (s && mv && mv.element === 'shock' && (f.state === 'attack' || f.state === 'airattack') && f.f <= mv.startup + Math.min(mv.active, 40) + W().TRAIL_AFTER) {
      bolt(ctx, s.nx, s.ny, s.fx, s.fy, ELEMENTS.shock, game.frame >> 1);
      if (game.frame % 3 === 0) bolt(ctx, s.fx, s.fy, s.fx + rnd(-26, 26), s.fy + rnd(-26, 26), ELEMENTS.shock, game.frame);
    }
    const c = v.cast;
    if (c) {                                                 // the gathering glyph: motes orbiting IN, a core that swells
      const r = c.r * (1.15 - 0.75 * c.t), turn = game.frame * 0.22;
      ring(ctx, c.x, c.y, r, c.el.mid, 0.9, c.flat, 4 + c.t * 3, turn, 8);
      ring(ctx, c.x, c.y, r * 0.55, c.el.core, 0.9, c.flat, 3 + c.t * 2, -turn * 1.4, 4);
      disc(ctx, c.x, c.y, FX_PX * (1 + Math.round(c.t * 3)), c.el.mid);
      star(ctx, c.x, c.y, FX_PX * (2 + Math.round(c.t * 6)), c.el.core);
    }
    ctx.restore();
  }

  // shared pieces (not per fighter): ribbons and released casts
  let lastFrame = -1;
  function drawWorld(ctx, game) {
    // A big hit freezes the game; the swing that caused it must hang in the air with it, not
    // fade out behind the freeze. So trails and rings do not age while the game is frozen.
    if (lastFrame >= 0 && game.frame > lastFrame && (game.hitstop > 0 || game.koFreeze > 0 || game.superFreeze > 0)) {
      const d = game.frame - lastFrame;
      for (const r of ribbons) r.born += d;
      for (const g of glyphs) g.born += d;
    }
    lastFrame = game.frame;
    ctx.save();
    for (const r of ribbons) {                               // a dark under-layer first: additive light vanishes on a white impact flash
      const age = game.frame - r.born;
      if (age >= 0 && age <= W().TRAIL_LIFE) drawRibbon(ctx, r, age, true);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = ribbons.length - 1; i >= 0; i--) {
      const age = game.frame - ribbons[i].born;
      if (age > W().TRAIL_LIFE || age < 0) { ribbons.splice(i, 1); continue; }
      drawRibbon(ctx, ribbons[i], age);
    }
    for (let i = glyphs.length - 1; i >= 0; i--) {
      const g = glyphs[i], age = game.frame - g.born, life = W().CAST_RING;
      if (age > life || age < 0) { glyphs.splice(i, 1); continue; }
      const k = age / life, e = 1 - (1 - k) * (1 - k);          // bursts fast, then slows
      ring(ctx, g.x, g.y, g.r * (0.5 + e * 1.6), g.el.mid, (1 - k) * 0.9, g.flat, 3 + (1 - k) * 4);
      if (k < 0.7) ring(ctx, g.x, g.y, g.r * (0.3 + e * 1.1), g.el.core, (1 - k) * 0.9, g.flat, 3 + (1 - k) * 3, 0.4);
      if (k < 0.35) star(ctx, g.x, g.y, FX_PX * Math.round(10 * (1 - k / 0.35)), g.el.core);
    }
    ctx.restore();
  }

  // an elemental move landed here
  function hit(x, y, element, heavy) {
    const E = el(element), n = heavy ? W().HIT_HEAVY : W().HIT_LIGHT;
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(2, heavy ? 10 : 7) * E.spread;
      mote(x + rnd(-6, 6), y + rnd(-6, 6), Math.cos(a) * sp, Math.sin(a) * sp + E.rise, E, rnd(7, 15), heavy ? 4 : 3);
    }
    if (element === 'shock' && typeof spawnElectric === 'function') spawnElectric(x, y, heavy ? 14 : 8);
    glyphs.push({ x, y, r: heavy ? 22 : 14, born: (typeof game !== 'undefined' && game.frame) || 0, el: E, flat: false });
  }

  // ── SPELL PROJECTILES ──────────────────────────────────────────────────────────────
  // Her spells, drawn as pixel art in their element (render.js used to draw every one as the same
  // soft vector orb). A projectile also EMERGES from where she cast it: logic spawns it in its
  // lane as before, and for its first SPELL_JOIN ticks the picture slides from the cast point
  // into that lane. View only — the hitbox never moves.
  const SPELL = { vacuum: 'arcane', wisp: 'light', lantern: 'light', tremor: 'earth', shockwave: 'fire', wrath: 'fire' };
  const wob = (a, i) => ((Math.sin(a * 0.9 + i * 12.9898) * 43758.5453) % 1 + 1) % 1;      // cheap repeatable 0..1

  function projectile(ctx, p) {
    const E = ELEMENTS[SPELL[p.fx]];
    if (!E) return false;
    const q = FX_PX, d = Math.sign(p.vx) || (p.owner ? p.owner.facing : 1), age = p.age || 0;
    let cx = p.x, cy = p.y + p.h / 2;
    if (p._vis === undefined) {                             // first sight: where did she cast it from?
      const o = p.owner, c = o && o.move && o.move.cast;
      const from = (c && age <= 2 && p.fx !== 'wrath') ? castPoint(o, c, o.wfx && o.wfx.sock) : null;
      p._vis = from ? { dx: from.x - cx, dy: from.y - cy } : null;
    }
    if (p._vis) { const k = Math.max(0, 1 - age / W().SPELL_JOIN), e = k * k; cx += p._vis.dx * e; cy += p._vis.dy * e; }
    const fresh = p._fxAge !== age; p._fxAge = age;
    const boil = (age >> 2) & 1;
    const glow = (r) => { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.28; disc(ctx, cx, cy, r, E.dark, q * 2); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; };
    const orb = (r) => {                                    // rim → body → hot core, the core sitting up-left like a lit sphere
      disc(ctx, cx, cy, r + boil * q, E.dark, q); disc(ctx, cx, cy, r - 2 * q, E.mid, q); disc(ctx, cx - q, cy - q, Math.max(q, r - 5 * q), E.core, q);
    };
    ctx.save();
    ctx.globalAlpha = 1;
    if (p.fx === 'vacuum') {                                 // a hungry orb: motes spiral INTO it
      glow(26); orb(16);
      for (let i = 0; i < 6; i++) {
        const a = age * 0.28 + i * Math.PI / 3, r = 34 - ((age * 1.6 + i * 5) % 24);
        fxBlock(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, r > 22 ? 2 : 4, r > 22 ? E.dark : E.mid, 1, null, q);
      }
      if (fresh && age % 2 === 0) mote(cx - d * 12, cy + rnd(-10, 10), -d * rnd(1, 3), rnd(-0.6, 0.6), E, 8, 3);
    } else if (p.fx === 'wisp') {                            // a falling star
      glow(20); orb(11);
      star(ctx, cx, cy, q * (7 + boil * 2), E.core, q);
      if (fresh) mote(cx + rnd(-5, 5), cy + rnd(-5, 5), -(p.vx || 0) * 0.25 + rnd(-0.6, 0.6), -(p.vy || 0) * 0.25 + rnd(-0.6, 0.6), E, 9, 3);
    } else if (p.fx === 'lantern') {                         // a planted light: hangs, breathes, and flares once it is armed
      const armed = age >= (p.armDelay || 0);
      cy += Math.round(Math.sin(age * 0.12) * 3);
      glow(armed ? 28 : 20); orb(armed ? 13 : 10);
      ctx.globalCompositeOperation = 'lighter';
      ring(ctx, cx, cy, 24, E.mid, armed ? 0.9 : 0.5, false, 4, age * 0.08, 6);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      if (armed) star(ctx, cx, cy, q * (8 + boil * 3), E.core, q);
      if (fresh && armed && age % 5 === 0) mote(cx + rnd(-14, 14), cy + 10, 0, -1, E, 14, 3);
    } else if (p.fx === 'tremor') {                          // the floor heaving forward: a jagged ridge of rock
      const base = p.y + p.h, H = [10, 20, 32, 44, 30, 16, 8], cw = 8;
      for (let i = 0; i < H.length; i++) {
        const x = Math.round((cx + (i - 3) * cw * d) / q) * q - cw / 2, h = Math.round((H[i] + wob(age >> 1, i) * 10) / q) * q;
        ctx.fillStyle = E.dark; ctx.fillRect(x, base - h, cw, h);
        ctx.fillStyle = E.mid; ctx.fillRect(x, base - h, cw, Math.min(h, 8));
        ctx.fillStyle = E.core; ctx.fillRect(x + (d > 0 ? cw - q : 0), base - h, q, Math.min(h, 12));
      }
      if (fresh) { mote(cx + d * 20 + rnd(-6, 6), base - rnd(2, 20), d * rnd(1, 3), rnd(-4, -1), E, 12, 4); if (age % 3 === 0 && typeof spawnDust === 'function') spawnDust(cx - d * 18, base, 1); }
    } else if (p.fx === 'shockwave') {                       // a rolling front of fire off the ground
      const base = p.y + p.h, mid = base - p.h * 0.5, ca = d === 1 ? 0 : Math.PI;
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 2; k >= 0; k--) {
        const r = p.h * (0.8 - k * 0.17), n = 11 - k * 2;
        for (let i = 0; i <= n; i++) {
          const a = ca - Math.PI * 0.55 + Math.PI * 1.1 * (i / n);
          fxBlock(ctx, cx - d * k * 14 + Math.cos(a) * r, mid + Math.sin(a) * r, 8 - k * 2, k === 0 ? E.core : k === 1 ? E.mid : E.dark, 1 - k * 0.2);
        }
      }
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      for (let i = 0; i < 6; i++) {                          // flames licking along the floor behind it
        const h = Math.round((6 + wob(age >> 1, i) * 18) / q) * q, x = Math.round((cx - d * (i * 9 - 6)) / q) * q;
        ctx.fillStyle = i < 2 ? E.core : i < 4 ? E.mid : E.dark; ctx.fillRect(x - 4, base - h, 8, h);
      }
      if (fresh) mote(cx - d * rnd(0, 30), base - rnd(4, 30), -d * rnd(0, 1.5), rnd(-2.5, -0.5), E, 12, 3);
    } else {                                                 // wrath: a meteor with a burning tail
      const sp = Math.hypot(p.vx || 0, p.vy || 1) || 1, ux = (p.vx || 0) / sp, uy = (p.vy || 1) / sp;
      for (let i = 4; i >= 1; i--) disc(ctx, cx - ux * i * 11, cy - uy * i * 11, 15 - i * 3, i > 2 ? E.dark : E.mid, q);
      glow(26); orb(15);
      if (fresh) mote(cx + rnd(-10, 10), cy + rnd(-10, 10), -ux * 2 + rnd(-1, 1), -uy * 2 + rnd(-1, 1), E, 10, 4);
    }
    ctx.restore();
    return true;
  }


  function clear() { ribbons.length = 0; glyphs.length = 0; lastFrame = -1; }

  return { draw, drawWorld, hit, clear, projectile };
})();
