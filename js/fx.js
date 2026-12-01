// ─────────────────────────────────────────────────────────────
// fx.js — particles, blood, sparks, shockwaves, decals, float text.
// Everything here is chunky on purpose: FX snap to a coarse grid so they
// sit in the same pixel-art language as the sprites.
// ─────────────────────────────────────────────────────────────
const Particles = [];
const Slashes = [];      // dramatic slash crescents — bright streaks thrown during the knife auto-combo
const FloatTexts = [];
const Stains = [];       // persistent blood decals on floor/walls (cleared on rematch)
const Shockwaves = [];   // expanding impact rings (wall spike) — short-lived, drawn additively

// ── PIXEL-ART FX: chunky, grid-snapped blocks (Mortal Kombat / Metal Slug / Blasphemous look) ──
// Every particle / stain draws as a hard-edged square snapped to FX_PX, with stepped (not smooth)
// alpha — so blood + impacts read as deliberate pixel art, and stay consistent when the retro
// filter (js/retro.js) is on. FX_PX matches RETRO.scale so a chunk = 1 retro-pixel under the filter.
const FX_PX = (typeof CFG !== 'undefined' && CFG.RETRO && CFG.RETRO.scale) || 4;   // = RETRO.scale → a chunk is exactly 1 retro-pixel under the filter (no shimmer)
function fxStepA(t) { return t > 0.66 ? 1 : t > 0.33 ? 0.7 : 0.4; }   // quantized fade
// `gp` = the pixel grid for THIS chunk (defaults to FX_PX). Sparks pass a finer grid so they
// read crisp, while blood/debris stay chunky.
function fxBlock(ctx, x, y, size, color, alpha, outline, gp) {
  const q = gp || FX_PX;
  const s = Math.max(q, Math.round(size / q) * q);
  const px = Math.round(x / q) * q - (s >> 1);
  const py = Math.round(y / q) * q - (s >> 1);
  ctx.globalAlpha = alpha == null ? 1 : alpha;
  if (outline) { ctx.fillStyle = outline; ctx.fillRect(px - q, py - q, s + q * 2, s + q * 2); }
  ctx.fillStyle = color;
  ctx.fillRect(px, py, s, s);
}
// A velocity-aligned chunky STREAK: a few fx blocks smeared from the particle's trailing
// position to its head, tapered thin→fat. Reads as a fast spark / blood squirt while staying
// hard-edged pixel. `p.streak` = trail length in frames of velocity; `p.px` = optional finer grid.
function fxStreak(ctx, p, alpha, outline) {
  const steps = 4, len = p.streak;
  for (let i = 0; i < steps; i++) {
    const f = i / (steps - 1);                          // 0 = tail … 1 = head
    const sx = p.x - p.vx * len * (1 - f);
    const sy = p.y - p.vy * len * (1 - f);
    fxBlock(ctx, sx, sy, p.size * (0.45 + 0.55 * f), p.color, alpha, i === steps - 1 ? outline : null, p.px);
  }
}

// ── ejected shotgun shells: small brass casings that arc, bounce, settle, and self-clean. ──
const Shells = [];
function spawnShell(x, y, vx, vy) {
  Shells.push({ x, y, vx, vy, rot: (Math.random() - 0.5) * 2, vrot: (Math.random() - 0.5) * 0.9, life: 200 });
  if (Shells.length > 14) Shells.shift();   // bounded
}
function updateShells() {
  for (let i = Shells.length - 1; i >= 0; i--) {
    const s = Shells[i];
    s.vy += 0.55; s.x += s.vx; s.y += s.vy; s.rot += s.vrot;
    if (s.x < CFG.WALL_L + 8) { s.x = CFG.WALL_L + 8; s.vx = -s.vx * 0.4; }
    if (s.x > CFG.WALL_R - 8) { s.x = CFG.WALL_R - 8; s.vx = -s.vx * 0.4; }
    if (s.y >= CFG.FLOOR_Y - 2) {
      s.y = CFG.FLOOR_Y - 2;
      if (s.vy > 1.4) { s.vy = -s.vy * 0.38; s.vx *= 0.6; s.vrot *= 0.7; }   // tinny bounce
      else { s.vy = 0; s.vx *= 0.7; s.vrot *= 0.6; }
    }
    if (--s.life <= 0) Shells.splice(i, 1);   // self-cleanup
  }
}
function drawShells(ctx) {
  for (const s of Shells) {
    const a = s.life < 40 ? s.life / 40 : 1;   // fade out at the end
    ctx.save(); ctx.globalAlpha *= a; ctx.translate(s.x, s.y); ctx.rotate(s.rot);
    ctx.fillStyle = '#a83227'; ctx.fillRect(-5, -2.5, 10, 5);     // red plastic hull
    ctx.fillStyle = '#e0ac4c'; ctx.fillRect(-5, -2.5, 3.5, 5);    // brass base
    ctx.restore();
  }
}

// `power` (hits only): 0 light · 1 med · 2 heavy → scales the burst so heavies READ heavy.
// Callers that omit it default to med, so existing spark calls look ~unchanged.
function spawnSpark(x, y, kind, power) {
  const palettes = {
    hit:   ['#ffffff', '#ffe066', '#ffd23f', '#ffaa1d'],   // white-hot core → yellow → amber (heat ramp)
    block: ['#ffffff', '#82eaff', '#4dd0e1'],              // crisp blue guard-clang
    parry: ['#fff59d', '#ffe082', '#ffffff'],              // gold — unchanged (cinematics rely on it)
    blood: ['#c0392b', '#e74c3c', '#7b241c'],
  };
  const colors = palettes[kind] || palettes.hit;
  const p = (power == null) ? 1 : power;
  const energy = (kind === 'hit' || kind === 'block');   // additive, streaked, short-lived — the impact pops
  const n = kind === 'parry' ? 14 : kind === 'hit' ? (6 + p * 5) : 6;   // light 6 / med 11 / heavy 16
  const spMax = kind === 'block' ? 4 : kind === 'hit' ? (4 + p * 3) : 6;
  const szMax = kind === 'hit' ? (2 + p * 1.5) : 3;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 2 + Math.random() * spMax;
    Particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1,
      life: energy ? 9 + Math.random() * 7 : 14 + Math.random() * 10, maxLife: energy ? 16 : 24,
      color: colors[(Math.random() * colors.length) | 0],
      size: 2 + Math.random() * szMax, grav: 0.15,
      blood: kind === 'blood',
      streak: energy ? 1.4 : 0,    // velocity-aligned chunky trail
      additive: energy,            // drawn in the 'lighter' pass → overlapping sparks bloom
      px: energy ? 2 : undefined,  // finer pixel grid for sparks (crisper than the chunky FX_PX)
    });
  }
  if (energy) spawnImpactStar(x, y, p);   // the classic radial "pop" at the contact point
}

// A one-shot radial STAR burst at a contact point — bright white arms streaking outward for a
// few frames (the genre's signature impact pop). Drawn additively with the energy sparks.
function spawnImpactStar(x, y, power) {
  const arms = 4 + (power || 0) * 2;       // 4 (light) … 8 (heavy)
  const reach = 5 + (power || 0) * 2;
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + Math.random() * 0.3;
    Particles.push({
      x, y, vx: Math.cos(a) * reach, vy: Math.sin(a) * reach,
      life: 5 + Math.random() * 3, maxLife: 8,
      color: '#ffffff', size: 2.5, grav: 0,
      streak: 2.2, additive: true, px: 2,   // finer grid → crisp star
    });
  }
}

// A warm FIREBALL burst — gunpowder detonation (the rifle round exploding on impact).
function spawnBlast(x, y) {
  const cols = ['#fff3b0', '#ffd54f', '#ffb74d', '#ff7043', '#ffffff'];
  for (let i = 0; i < 24; i++) {
    const a = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 9;
    Particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1,
      life: 12 + Math.random() * 12, maxLife: 24,
      color: cols[(Math.random() * cols.length) | 0],
      size: 2.5 + Math.random() * 4, grav: 0.06,
    });
  }
}

// A standalone SLASH CRESCENT — a bright streak thrown for drama (knife auto-combo).
// Lives a few frames, growing + fading; angle in radians, len = full length in px.
function spawnSlashFx(x, y, ang, len, color) {
  Slashes.push({ x, y, ang, len: len || 120, life: 9, maxLife: 9, color: color || 'rgba(200,242,255,0.9)' });
  if (Slashes.length > 28) Slashes.shift();
}
function drawSlashes(ctx) {
  ctx.lineCap = 'round';
  for (const s of Slashes) {
    const t = s.life / s.maxLife;                  // 1 → 0
    const half = s.len * 0.5 * (1.2 - t * 0.2);    // the streak grows slightly as it fades out
    const dx = Math.cos(s.ang) * half, dy = Math.sin(s.ang) * half;
    ctx.globalAlpha = t * 0.55;                     // outer glow (per-combo colour)
    ctx.strokeStyle = s.color || 'rgba(200,242,255,0.9)'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(s.x - dx, s.y - dy); ctx.lineTo(s.x + dx, s.y + dy); ctx.stroke();
    ctx.globalAlpha = t;                            // bright white core
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(s.x - dx, s.y - dy); ctx.lineTo(s.x + dx, s.y + dy); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// Blood gout — a directional spray (mostly along `dir`) that arcs and falls fast.
// The Flatliner's money shot; also a light spurt on the connecting blow.
// `power` (0 light · 1 med · 2 heavy) scales the COUNT, not the size: every tier is built from
// the same tiny droplets + tracer lines, heavies just throw far more of them (plus a few gibs).
const BLOOD_C = '#a93226';                              // THE blood color — every droplet, drop, and tracer
const BLOOD_DARKS = ['#7b241c', '#641e16', '#5e1a13'];  // reserved for the BIG gibs (chunks of meat)
function spawnBlood(x, y, dir, n, power) {
  if (typeof Options !== 'undefined' && Options.get('blood') === false) return;   // gore toggle (options)
  const p = power == null ? 1 : power;
  // TRACER LINES — thin whips on the finer 2px grid that arc and leave a trace (the spark look,
  // in crimson). Deliberately the MINORITY of the spray, and born TIGHT at the impact point —
  // the droplet dots below are the body of it.
  for (let i = 0, wn = 1 + (n >> 2) + p * 2; i < wn; i++) {
    const sp = 10 + Math.random() * 10;
    Particles.push({
      x: x + (Math.random() - 0.5) * 6, y: y + (Math.random() - 0.5) * 10,
      vx: dir * sp * (0.7 + Math.random() * 0.5) + (Math.random() - 0.5) * 4,
      vy: -(2 + Math.random() * 8),                    // flung upward → the trail arcs over and whips down
      life: 26 + Math.random() * 18, maxLife: 44,
      color: BLOOD_C,
      size: 1.8 + Math.random() * 1.4, grav: 0.5,
      blood: true,
      streak: 3.2 + Math.random() * 1.6,               // long trail — reads as a traced dash in flight
      px: 2,                                           // finer grid → a thin line, not a chunk train
    });
  }
  // DROPLET DOTS — the body of the spray at every tier: tiny, numerous, wide fan. Heavies get
  // their weight from sheer count, not bigger squares.
  for (let i = 0, dn = n + p * 4; i < dn; i++) {
    const sp = 3 + Math.random() * 10;
    Particles.push({
      x, y: y + (Math.random() - 0.5) * 36,
      vx: dir * sp * (0.5 + Math.random()) + (Math.random() - 0.5) * 4,
      vy: -Math.random() * 7 - 0.5,                    // sprays up/out, then falls
      life: 40 + Math.random() * 34, maxLife: 74,      // lives long enough to REACH the floor → stains the ground
      color: BLOOD_C,
      size: (1.8 + Math.random() * 1.8) + p * 0.7, grav: 0.42,   // happy-medium drops (a whisper of power scaling, not the old squares)
      blood: true, px: 2,                              // stains where it lands; 2px grid keeps edges fine
    });
  }
  // a portion flung DOWNWARD so the floor right under the hit catches blood (environmental gore)
  for (let i = 0, rn = Math.max(2, n >> 1); i < rn; i++) {
    Particles.push({
      x: x + (Math.random() - 0.5) * 26, y: y + Math.random() * 22,
      vx: (Math.random() - 0.5) * 4, vy: 2 + Math.random() * 5,
      life: 50 + Math.random() * 34, maxLife: 84,
      color: BLOOD_C, size: (1.6 + Math.random() * 1.6) + p * 0.5, grav: 0.5, blood: true, px: 2,
    });
  }
  // GIBS — HEAVIEST tier only: a few DARK, irregular chunks of meat. Each is a polyomino
  // cluster of grid blocks rolled ONCE at spawn (re-rolling per frame would make the chunk boil).
  if (p >= 2) for (let i = 0; i < 3; i++) {
    const sp = 2 + Math.random() * 6, cs = 3.5 + Math.random() * 2.5;
    const lobes = [{ dx: 0, dy: 0, s: cs }];
    for (let k = 0, kn = 1 + ((Math.random() * 3) | 0); k < kn; k++)
      lobes.push({ dx: (Math.random() - 0.5) * cs * 1.7, dy: (Math.random() - 0.5) * cs * 1.7, s: cs * (0.5 + Math.random() * 0.45) });
    Particles.push({
      x, y: y + (Math.random() - 0.5) * 24,
      vx: dir * sp + (Math.random() - 0.5) * 3, vy: -Math.random() * 6 - 1,
      life: 44 + Math.random() * 24, maxLife: 70,
      color: BLOOD_DARKS[(Math.random() * BLOOD_DARKS.length) | 0],
      size: cs, grav: 0.5, blood: true, gib: true, lobes,
    });
  }
}
// Draw a gib: the lobe cluster over a dark rim — one ragged mass, not a square.
function fxGib(ctx, p, alpha) {
  for (const l of p.lobes) fxBlock(ctx, p.x + l.dx, p.y + l.dy, l.s + FX_PX, '#2e0a08', alpha);   // rim pass
  for (const l of p.lobes) fxBlock(ctx, p.x + l.dx, p.y + l.dy, l.s, p.color, alpha);             // meat pass
}

// A persistent blood decal where a drop hit the floor (pool) or a wall (drip).
// Each landing leaves a TINY droplet — soaking the arena is a long, earned process. Once the
// live list crosses STAIN_BAKE_AT it's all folded into a persistent offscreen decal canvas, so
// gore accumulates ALL MATCH with no cleanup and a per-frame cost that never grows.
const STAIN_CAP = 600;       // hard safety for the live list (bake normally fires long before)
const STAIN_BAKE_AT = 400;   // live stains past this → fold everything into the bake decal
let stainWrite = 0;          // ring-buffer cursor — overwrite oldest in O(1) (was Array.shift, O(n) per drop)
let stainBake = null, stainBakeCtx = null;   // the arena's permanent blood state (drawImage'd under the live stains)
function spawnStain(x, y, vertical, color, r) {
  if (typeof Options !== 'undefined' && Options.get('blood') === false) return;
  const s = {
    x, y, r: r != null ? r : 2 + Math.random() * 3.5, vertical: !!vertical,
    // FULLY OPAQUE — translucent decals read as washed-out maroon over the floor (the darker
    // the color, the worse). Color rides in from the particle that landed (gibs stain dark).
    color: color || BLOOD_C,
    a: 1,
  };
  if (Stains.length < STAIN_CAP) Stains.push(s);
  else { Stains[stainWrite % STAIN_CAP] = s; stainWrite++; }   // recycle the oldest slot, no shift/reindex
  if (Stains.length >= STAIN_BAKE_AT) bakeStains();
}

// Fold every live stain into the permanent decal, then clear the live list. A few hundred
// rects, once — imperceptible. The canvas is never cleared mid-match, so bakes pile on bakes.
function bakeStains() {
  if (!stainBake) {
    stainBake = document.createElement('canvas');
    stainBake.width = CFG.STAGE_W; stainBake.height = CFG.STAGE_H;
    stainBakeCtx = stainBake.getContext('2d');
  }
  drawStainRects(stainBakeCtx);
  Stains.length = 0; stainWrite = 0;
}

// rematch: drop the live decals, reset the ring cursor, AND wipe the baked arena state.
// resetMatch() calls this instead of Stains.length = 0.
function clearStains() {
  Stains.length = 0; stainWrite = 0;
  if (stainBakeCtx) stainBakeCtx.clearRect(0, 0, stainBake.width, stainBake.height);
}

function drawStainRects(ctx) {
  for (const s of Stains) {
    ctx.globalAlpha = s.a;
    ctx.fillStyle = s.color;
    const q = s.r < 3 ? 2 : FX_PX;   // tiny droplets sit on the finer 2px grid; big splats stay chunky
    const sx = Math.round(s.x / q) * q, sy = Math.round(s.y / q) * q;
    if (s.vertical) {                                  // wall drip — narrow vertical streak
      const w = Math.max(q, Math.round(s.r * 0.7 / q) * q), h = Math.max(q, Math.round(s.r * 1.6 / q) * q);
      ctx.fillRect(sx - (w >> 1), sy, w, h);
    } else {                                           // floor droplet/pool — wide flat splat (many overlap into an organic pool)
      const w = Math.max(q, Math.round(s.r * 1.8 / q) * q), h = Math.max(q, Math.round(s.r * 0.7 / q) * q);
      ctx.fillRect(sx - (w >> 1), sy - (h >> 1), w, h);
      if (s.r > 5) ctx.fillRect(sx - (w >> 2), sy - (h >> 1) - q, (w >> 1), q);   // a small raised lump → irregular pixel edge
    }
  }
  ctx.globalAlpha = 1;
}

function drawStains(ctx) {
  if (stainBake) ctx.drawImage(stainBake, 0, 0);   // the soaked-in arena — one blit, however bloody it gets
  drawStainRects(ctx);                             // recent landings still live on top
}

function spawnDust(x, y, n) {
  for (let i = 0; i < n; i++) {
    Particles.push({
      x: x + (Math.random() - 0.5) * 50, y: y - Math.random() * 8,
      vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 2.5,
      life: 18 + Math.random() * 14, maxLife: 32,
      color: '#6b6b78', size: 3 + Math.random() * 4, grav: 0.02,
    });
  }
}

// A DUST PUFF kicked up by a foot: a tight cluster of chunky two-tone blobs that pop open, drift
// the way they were kicked and thin out. Drawn over the fighters on purpose — it sits ON the
// feet, planting the body in the stage (and hiding the last pixel of foot placement).
// dir: -1 | 0 | 1 = which way it is kicked;  n: how many blobs (2 = a footstep, 8 = a landing)
const PUFF_TONES = [['#c9c7d2', '#8b8996'], ['#b2b0bd', '#77758a'], ['#dedce6', '#9d9baa']];
function spawnPuff(x, y, dir, n, big) {
  for (let i = 0; i < n; i++) {
    const tone = PUFF_TONES[(Math.random() * PUFF_TONES.length) | 0], life = 11 + Math.random() * 9;
    Particles.push({
      x: x + (Math.random() - 0.5) * (big ? 26 : 12) + dir * i * 2, y: y - 2 - Math.random() * 6,
      vx: dir * (0.5 + Math.random() * 1.6) + (Math.random() - 0.5) * 0.8, vy: -(0.25 + Math.random() * 0.9),
      life, maxLife: life, color: tone[0], shade: tone[1], size: (big ? 8 : 6) + Math.random() * (big ? 8 : 5), grav: -0.012, puff: true,
    });
  }
}
function fxPuff(ctx, p, t) {                        // t: 1 (born) → 0
  const open = t > 0.7 ? 0.55 + (1 - t) / 0.3 * 0.45 : 1;         // pops open over its first third…
  const s = p.size * open * (t < 0.4 ? 0.45 + t / 0.4 * 0.55 : 1);   // …and shrinks away at the end
  const a = t > 0.35 ? 0.92 : 0.6;
  fxBlock(ctx, p.x + FX_PX, p.y + FX_PX, s, p.shade, a);    // shaded underside
  fxBlock(ctx, p.x, p.y - FX_PX, s, p.color, a);
}
function spawnFloatText(x, y, text, color) {
  FloatTexts.push({ x, y, text, color, life: 50 });
}

// Downward ENERGY SPIKE — a lance of bright energy driving a body into the floor,
// then splashing outward along the ground. (elbow drop / axe kick spikes.)
function spawnSpike(x, dir) {
  const cols = ['#ffffff', '#b3e5fc', '#80deea', '#ffd54f'];
  for (let i = 0; i < 18; i++) {           // streaks raining DOWN from chest height into the floor
    Particles.push({
      x: x + (Math.random() - 0.5) * 46, y: CFG.FLOOR_Y - 150 + Math.random() * 60,
      vx: (Math.random() - 0.5) * 3 + (dir || 0) * 1.5, vy: 9 + Math.random() * 12,
      life: 9 + Math.random() * 7, maxLife: 16,
      color: cols[(Math.random() * cols.length) | 0], size: 2 + Math.random() * 3.5, grav: 0.4,
    });
  }
  for (let i = 0; i < 14; i++) {           // ground-impact burst splashing out along the floor
    const sp = 3 + Math.random() * 8;
    Particles.push({
      x, y: CFG.FLOOR_Y - 4,
      vx: (Math.random() - 0.5) * 2 * sp, vy: -Math.random() * 4,
      life: 10 + Math.random() * 8, maxLife: 18,
      color: cols[(Math.random() * cols.length) | 0], size: 2 + Math.random() * 3, grav: 0.25,
    });
  }
}

// RUMBLE — chunky debris blasted off the wall (into the stage, dir) by a wall-spike impact.
function spawnRumble(x, y, dir) {
  const cols = ['#6b6b78', '#52525e', '#7a7a86', '#42424c', '#8a8a96', '#5a5a66'];
  for (let i = 0; i < 24; i++) {
    const sp = 4 + Math.random() * 12;
    Particles.push({
      x: x + (Math.random() - 0.5) * 26, y: y - 90 + Math.random() * 170,
      vx: dir * sp * (0.4 + Math.random()) + (Math.random() - 0.5) * 4, vy: -2 - Math.random() * 10,
      life: 16 + Math.random() * 18, maxLife: 34,
      color: cols[(Math.random() * cols.length) | 0], size: 5 + Math.random() * 9, grav: 0.42,   // bigger chunks → reads as heavy rubble
      outline: '#1f1f26',                                                                          // dark edge → chunky rock definition
    });
  }
}

// An expanding SHOCKWAVE ring — a vertical half-ellipse of chunky energy blocks bursting from an
// impact point INTO the stage (`dir` = +1/-1 into-stage). Taller than wide → vertical emphasis.
// Drawn additively. A double pulse (a second, delayed ring) reads as a real shock, not a bubble.
const SHOCKWAVE_MAXR = 150;
function spawnShockwave(x, y, dir, color) {
  Shockwaves.push({ x, y, dir, life: 16, maxLife: 16, delay: 0, color: color || '#ffd54f' });
  Shockwaves.push({ x, y, dir, life: 13, maxLife: 13, delay: 4, color: '#ffffff' });
  if (Shockwaves.length > 16) Shockwaves.splice(0, Shockwaves.length - 16);
}

// GROUND shockwave — the FLOOR-explosion variant (meteor elbow / crescent slam). The wall
// ring stands upright (parallel to the wall); this one lies FLAT: a perspective-squashed
// full ring hugging the floor, expanding radially — the shock propagates ALONG the ground.
function spawnGroundShockwave(x, y, color) {
  Shockwaves.push({ x, y, ground: true, life: 16, maxLife: 16, delay: 0, color: color || '#ffd54f' });
  Shockwaves.push({ x, y, ground: true, life: 13, maxLife: 13, delay: 4, color: '#ffffff' });
  if (Shockwaves.length > 16) Shockwaves.splice(0, Shockwaves.length - 16);
}
function drawShockwaves(ctx) {
  ctx.globalCompositeOperation = 'lighter';
  for (const s of Shockwaves) {
    if (s.delay > 0) continue;                  // not started yet (updateFx ticks the delay down)
    const t = 1 - s.life / s.maxLife;            // 0 → 1 over its life
    const e = 1 - (1 - t) * (1 - t);             // ease-out: bursts fast, then slows
    const a = (1 - t) * 0.9;                      // fades as it grows
    if (s.ground) {
      // FLOOR ring: flat squashed FULL ellipse expanding outward along the ground plane
      const r = 16 + e * SHOCKWAVE_MAXR * 1.15;   // wide radial reach along the floor
      const ry = 5 + e * 20;                      // shallow — it lies on the ground, not standing up
      const steps = 26;
      for (let i = 0; i < steps; i++) {
        const ang = Math.PI * 2 * (i / steps);
        fxBlock(ctx, s.x + Math.cos(ang) * r, s.y + Math.sin(ang) * ry, 3 + (1 - t) * 3, s.color, a);
      }
      continue;
    }
    const rx = 14 + e * SHOCKWAVE_MAXR * 0.6;    // horizontal reach into the stage
    const ry = 18 + e * SHOCKWAVE_MAXR;          // taller → the vertical shock (the WALL ring)
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const ang = -Math.PI / 2 + Math.PI * (i / steps);   // top → bottom, +x side
      fxBlock(ctx, s.x + s.dir * Math.cos(ang) * rx, s.y + Math.sin(ang) * ry, 3 + (1 - t) * 3, s.color, a);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

// ORDNANCE BOOM (Blackwill's SCORCHED EARTH): a proper military explosion — an additive
// FIREBALL ring bursting outward, a column of rolling SMOKE, and debris. `big` = the rocket.
function spawnOrdnanceBoom(x, y, big) {
  const cols = ['#fff3c8', '#ffce78', '#ff9a36', '#ff5f2e'];
  const n = big ? 28 : 13;
  for (let i = 0; i < n; i++) {   // the fireball
    const a = Math.random() * Math.PI * 2, sp = (big ? 7.5 : 4.5) * (0.4 + Math.random() * 0.8);
    Particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.75, life: 10 + Math.random() * (big ? 14 : 8), maxLife: big ? 24 : 16, color: cols[(Math.random() * cols.length) | 0], size: (big ? 6 : 4) + Math.random() * (big ? 7 : 4), grav: -0.04, additive: true });
  }
  for (let i = 0; i < (big ? 11 : 5); i++) {   // the smoke column, rolling upward
    Particles.push({ x: x + (Math.random() - 0.5) * (big ? 64 : 32), y: y - Math.random() * 12, vx: (Math.random() - 0.5) * 1.2, vy: -1.4 - Math.random() * 1.8, life: 18 + Math.random() * (big ? 24 : 12), maxLife: big ? 42 : 28, color: ['#5a5a60', '#6e6a66', '#48443f'][(Math.random() * 3) | 0], size: (big ? 7 : 5) + Math.random() * 5, grav: -0.035 });
  }
  spawnRumble(x, y, 1);   // debris
  if (big) spawnRumble(x, y, -1);
}

// Horizontal SIDE-SPIKE burst — energy streaking in the launch direction (its own distinct look).
function spawnSideSpike(x, y, dir) {
  const cols = ['#ffffff', '#ffd54f', '#ffb74d', '#fff59d'];
  for (let i = 0; i < (CFG.SIDESPIKE_BURST || 22); i++) {
    Particles.push({
      x: x - dir * 8, y: y + (Math.random() - 0.5) * 50,
      vx: dir * (6 + Math.random() * 14), vy: (Math.random() - 0.5) * 5,   // mostly HORIZONTAL, along the blast
      life: 8 + Math.random() * 9, maxLife: 17,
      color: cols[(Math.random() * cols.length) | 0], size: 2 + Math.random() * 3.5, grav: 0.08,
    });
  }
}

// A small particle TRAIL streaming off a side-spiked body in flight (called each flight frame).
function spawnSideTrail(x, y) {
  const cols = ['#ffffff', '#ffd54f', '#ffe082', '#fff59d'];
  for (let i = 0; i < 2; i++) {
    Particles.push({
      x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 40,
      vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2,
      life: 8 + Math.random() * 7, maxLife: 15,
      color: cols[(Math.random() * cols.length) | 0], size: 2 + Math.random() * 2.5, grav: 0,
    });
  }
}

// Blue ELECTRIC burst — fast, gravity-less crackle sparks. (charged overhand explosion + the seize.)
function spawnElectric(x, y, n) {
  const cols = ['#4fc3f7', '#81d4fa', '#b3e5fc', '#ffffff', '#e1f5fe'];
  for (let i = 0; i < (n || 16); i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 3 + Math.random() * 7;
    Particles.push({
      x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 24,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 5 + Math.random() * 8, maxLife: 13,
      color: cols[(Math.random() * cols.length) | 0], size: 1.5 + Math.random() * 2.5, grav: 0,
    });
  }
}

// Jagged lightning arcs radiating from (x,y) — drawn (not particles), flickers every frame.
function drawElectricArcs(ctx, x, y, r, count) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.9;
  for (let a = 0; a < (count || 3); a++) {
    ctx.strokeStyle = ['#4fc3f7', '#81d4fa', '#ffffff'][(Math.random() * 3) | 0];
    ctx.lineWidth = 1.4 + Math.random() * 1.6;
    const ang = Math.random() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 3 + ((Math.random() * 2) | 0);
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      ctx.lineTo(x + Math.cos(ang) * r * t + (Math.random() - 0.5) * r * 0.55,
                 y + Math.sin(ang) * r * t + (Math.random() - 0.5) * r * 0.55);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Horizontal SPEED / action lines streaking off a fast-moving fist. (machine-gun blows.)
function drawActionLines(ctx, x, y, dir) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const oy = y + (Math.random() - 0.5) * 44;
    const len = 26 + Math.random() * 40;
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath();
    ctx.moveTo(x - dir * 6, oy);
    ctx.lineTo(x - dir * (6 + len), oy);
    ctx.stroke();
  }
  ctx.restore();
}

// The SWORD (super-combo finisher): a long bright blade from the lead hand, sweeping
// through a slash arc. `f` = frames into the current swipe (poseF0 resets it per slash).
function drawSword(ctx, hx, hy, f, winding) {
  let ang, slashing;
  if (winding) {                              // windup: blade held RAISED & back, faint quiver — no slash
    ang = -1.75 + Math.sin(f * 0.3) * 0.12;
    slashing = false;
  } else {                                    // a swipe: arc from up-and-back down across the front
    ang = -1.5 + Math.min(1, f / CFG.SWORD_SWIPE_FRAMES) * 2.7;
    slashing = f < CFG.SWORD_SWIPE_FRAMES;
  }
  const len = 100;
  const tx = hx + Math.cos(ang) * len, ty = hy + Math.sin(ang) * len;
  ctx.save();
  ctx.lineCap = 'round';
  if (slashing) {                             // bright slash trail behind the tip
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(210,242,255,0.65)'; ctx.lineWidth = 12;
    ctx.beginPath(); ctx.arc(hx, hy, len, ang - 1.0, ang, false); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.strokeStyle = OUTLINE; ctx.lineWidth = 9;                 // blade outline
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.strokeStyle = '#cfe9ff'; ctx.lineWidth = 5;              // steel
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;             // hot edge
  ctx.beginPath(); ctx.moveTo(hx + Math.cos(ang) * 14, hy + Math.sin(ang) * 14); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.restore();
}

// FX run even during hitstop — the freeze is for bodies, not sparks.
function updateFx() {
  updateShells();
  for (let i = Particles.length - 1; i >= 0; i--) {
    const p = Particles[i];
    p.x += p.vx; p.y += p.vy; p.vy += p.grav; p.life--;
    // blood that reaches a surface leaves a permanent stain, then pools out
    if (p.blood) {
      // the stain inherits the drop: gibs leave big dark splats, droplets leave tiny dots
      const sr = p.gib ? 5 + Math.random() * 3 : 1 + p.size * (0.45 + Math.random() * 0.45);
      if (p.y >= CFG.FLOOR_Y) { spawnStain(p.x, CFG.FLOOR_Y + 1, false, p.color, sr); Particles.splice(i, 1); continue; }
      if (p.x <= CFG.WALL_L + 2 || p.x >= CFG.WALL_R - 2) {
        spawnStain(Math.max(CFG.WALL_L + 2, Math.min(CFG.WALL_R - 2, p.x)), p.y, true, p.color, sr); Particles.splice(i, 1); continue;
      }
    }
    if (p.life <= 0) Particles.splice(i, 1);
  }
  if (Particles.length > 1400) Particles.splice(0, Particles.length - 1400);   // safety cap (bloodier hits → more particles); drop oldest
  for (let i = Slashes.length - 1; i >= 0; i--) { if (--Slashes[i].life <= 0) Slashes.splice(i, 1); }
  for (let i = Shockwaves.length - 1; i >= 0; i--) { const s = Shockwaves[i]; if (s.delay > 0) { s.delay--; } else if (--s.life <= 0) Shockwaves.splice(i, 1); }
  for (let i = FloatTexts.length - 1; i >= 0; i--) {
    const t = FloatTexts[i];
    t.y -= 0.8; t.life--;
    if (t.life <= 0) FloatTexts.splice(i, 1);
  }
  for (let i = game.feed.length - 1; i >= 0; i--) {
    if (--game.feed[i].life <= 0) game.feed.splice(i, 1);
  }
}

// ── drawing primitives ───────────────────────────────────────
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((n >> 16) & 255) * amt) | 0;
  const g = Math.min(255, ((n >> 8) & 255) * amt) | 0;
  const b = Math.min(255, (n & 255) * amt) | 0;
  return `rgb(${r},${g},${b})`;
}

const OUTLINE = 'rgba(10,10,16,0.85)';

function capsule(ctx, x1, y1, x2, y2, w, fill) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = w + 4.5;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.strokeStyle = fill;
  ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function ball(ctx, x, y, r, fill) {
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.arc(x, y, r + 2.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fill;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}
