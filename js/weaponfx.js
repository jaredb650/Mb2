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
    if (!S || game.hitstop > 0 || game.superFreeze > 0) return s;

    const E = el(mv && mv.element ? mv.element : S.element);
    const swinging = mv && f.f <= mv.startup + Math.min(mv.active, 40) + W().TRAIL_AFTER;

    // ── swing trail: fill the gap the far end jumped across
    if (s && prev && key && key === prevKey && !fresh && swinging) {
      const d = Math.hypot(s.fx - prev.fx, s.fy - prev.fy);
      if (d >= W().TRAIL_MIN && d <= W().TRAIL_MAX) {
        ribbons.push({ a0x: prev.nx, a0y: prev.ny, a1x: prev.fx, a1y: prev.fy, b0x: s.nx, b0y: s.ny, b1x: s.fx, b1y: s.fy, born: game.frame, el: E, strong: !!(mv && mv.element) });
      }
    }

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

  // a chunky ring: blocks stepped round a circle (flat = squashed onto the floor)
  function ring(ctx, x, y, r, color, alpha, flat, gapEvery, spin) {
    const q = FX_PX * 2, n = Math.max(8, Math.round(2 * Math.PI * r / q));
    for (let i = 0; i < n; i++) {
      if (gapEvery && ((i + spin) % gapEvery) === 0) continue;
      const a = i / n * Math.PI * 2;
      fxBlock(ctx, x + Math.cos(a) * r, y + Math.sin(a) * r * (flat ? 0.28 : 1), q, color, alpha, null, q);
    }
  }

  function drawRibbon(ctx, R, age) {
    const life = W().TRAIL_LIFE, k = age / life;
    const alpha = fxStepA(1 - k) * (R.strong ? 0.8 : 0.5);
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
        fxBlock(ctx, px + c * d, py + s * d, q, j >= rs - 1 ? R.el.core : (u > 0.8 ? R.el.mid : R.el.dark), alpha * (0.45 + 0.55 * t), null, q);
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
    if (c) {                                                 // the gathering glyph: two counter-turning broken rings
      const r = c.r * (0.35 + 0.65 * c.t), spin = game.frame >> 1;
      ring(ctx, c.x, c.y, r, c.el.mid, 0.9, c.flat, 4, spin);
      ring(ctx, c.x, c.y, r * 0.6, c.el.core, 0.9, c.flat, 3, -spin + 1000);
      fxBlock(ctx, c.x, c.y, FX_PX * (2 + Math.round(c.t * 3)), c.el.core, 0.9, null, FX_PX);
    }
    ctx.restore();
  }

  // shared pieces (not per fighter): ribbons and released casts
  function drawWorld(ctx, game) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = ribbons.length - 1; i >= 0; i--) {
      const age = game.frame - ribbons[i].born;
      if (age > W().TRAIL_LIFE || age < 0) { ribbons.splice(i, 1); continue; }
      drawRibbon(ctx, ribbons[i], age);
    }
    for (let i = glyphs.length - 1; i >= 0; i--) {
      const g = glyphs[i], age = game.frame - g.born, life = W().CAST_RING;
      if (age > life || age < 0) { glyphs.splice(i, 1); continue; }
      const k = age / life;
      ring(ctx, g.x, g.y, g.r * (1 + k * 1.6), g.el.core, fxStepA(1 - k), g.flat, 0, 0);
      if (k < 0.6) ring(ctx, g.x, g.y, g.r * (0.6 + k * 1.2), g.el.mid, fxStepA(1 - k) * 0.8, g.flat, 0, 0);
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

  function clear() { ribbons.length = 0; glyphs.length = 0; }

  return { draw, drawWorld, hit, clear };
})();
