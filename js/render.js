// ─────────────────────────────────────────────────────────────
// render.js — draws the fight.
//
// Fighters are drawn from baked atlases (atlas.js) with the frame chosen by
// the animation controller (anim.js). Because every frame is pre-aligned to
// the fighter's feet at 1 atlas px = 1 world px, a body is ONE integer-snapped
// drawImage: no runtime scaling, no chroma key, no per-sheet offsets.
//
// On top of the raw frame this layer adds the impact language the original
// only ever gave its placeholder stick figures: the white contact flash,
// hit-stop vibration, invulnerability flicker, afterimage trails, KO
// silhouettes and status auras.
// ─────────────────────────────────────────────────────────────

// Render-interpolated body position (logic is 60Hz; smooths motion on faster displays).
function fighterPos(f, game) {
  let rx = f.x, ry = f.y;
  const ra = game.renderAlpha;
  if (ra != null && ra < 1 && f.prevX != null) {
    const dx = f.x - f.prevX, dy = f.y - f.prevY;
    if (Math.abs(dx) <= CFG.INTERP_SNAP && Math.abs(dy) <= CFG.INTERP_SNAP) { rx = f.prevX + dx * ra; ry = f.prevY + dy * ra; }
  }
  return [rx, ry];
}

// States that are invulnerable by SCRIPT (throws, cinematics, supers) — they don't flicker;
// the flicker is reserved for the readable "you can't hit me right now" of getups/rolls/dashes.
const NO_FLICKER = new Set(['throwanim', 'thrown', 'suplexthrow', 'suplexed', 'clinch', 'clinched', 'execute', 'executed',
  'gpmount', 'gpmounted', 'sawgrab', 'sawgrabbed', 'slipcounter', 'countered', 'superstart', 'crumpled', 'supercombo', 'swordfinish', 'magiccombo']);

function drawShadow(ctx, f, rx, ry) {
  const airH = Math.max(0, CFG.FLOOR_Y - ry);
  const lying = f.state === 'downed' || f.state === 'fallheavy' || f.state === 'gpmounted';
  const bs = (f.stats && f.stats.bodyScale) || 1;
  const w = Math.max(16, (lying ? 78 : 46) * bs - airH * 0.09);
  ctx.fillStyle = `rgba(0,0,0,${Math.max(0.12, 0.38 - airH * 0.0012).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(Math.round(rx), CFG.FLOOR_Y + 3, w, lying ? 7 : 8, 0, 0, Math.PI * 2);
  ctx.fill();
}

// opt: { x, y }  draw at an explicit position (afterimages)
//      alpha     multiply opacity
//      tint      flood colour (silhouette) — e.g. afterimage ghosts
//      noShadow  skip the ground shadow
function drawFighter(ctx, f, game, opt) {
  const res = Anim.resolve(f, game);
  if (!res || !res.page || !res.page.naturalWidth) return;   // atlas page missing/still decoding → skip, never throw
  opt = opt || {};
  let rx, ry;
  if (opt.x != null) { rx = opt.x; ry = opt.y; } else { [rx, ry] = fighterPos(f, game); }
  if (res.ox) rx += res.ox;            // cel animator: recoil / landing dip (the sprite, never the body)
  if (res.oy) ry += res.oy;
  const v = f.view || {};
  const ko = game.koFreeze > 0;
  const flashAge = v.flashAt != null ? game.frame - v.flashAt : 99;
  // hit-stop: the struck body rattles in place (a freeze with no jitter reads as a dropped frame)
  if (!opt.tint && game.hitstop > 0 && flashAge < 40 && f.hitFlash > 0) rx += ((game.frame & 1) ? 1 : -1) * CFG.HIT_VIB * Math.min(1, game.hitstop / 6);

  if (!opt.noShadow && !opt.tint && !ko) drawShadow(ctx, f, rx, ry);

  const fr = res.fr;
  ctx.save();
  ctx.translate(Math.round(rx), Math.round(ry));
  const face = (f.facing === -1 ? -1 : 1) * (res.flip ? -1 : 1);
  ctx.scale(face, 1);
  // cel animator: the cel this one replaced, carried for a few ticks — UNDER it as a smear behind
  // a snap, or dissolving OVER it while a pose settles
  const bl = (!opt.tint && !ko && res.blend && res.blend.page.naturalWidth && !res.rot && !res.blend.rot && !(f.invuln > 0)) ? res.blend : null;   // (not on top of the i-frame flicker)
  const drawBlend = () => {
    const b = bl.fr;
    ctx.save();
    if (bl.face !== face) ctx.scale(-1, 1);
    ctx.globalAlpha = (opt.alpha != null ? opt.alpha : 1) * bl.alpha;
    ctx.drawImage(bl.page, b[1], b[2], b[3], b[4], b[5], b[6], b[3], b[4]);
    ctx.restore();
  };
  ctx.imageSmoothingEnabled = false;
  if (bl && bl.mode === 'under') drawBlend();
  if (res.rot) {                       // stand-in pose tipped over (see anim.js CHAR_FALLBACK): spin about the sprite's
    const th = res.rot * Math.PI / 180;  // own centre, then rest the rotated body on the fighter's feet line
    const hh = Math.abs(fr[3] * Math.sin(th)) + Math.abs(fr[4] * Math.cos(th));
    ctx.translate(0, -Math.round(hh / 2));
    ctx.rotate(th);
    ctx.translate(-Math.round(fr[5] + fr[3] / 2), -Math.round(fr[6] + fr[4] / 2));
  }
  ctx.imageSmoothingEnabled = false;
  let alpha = opt.alpha != null ? opt.alpha : 1;
  if (!opt.tint && !ko && (f.invuln > 0 || f.state === 'fallheavy') && !NO_FLICKER.has(f.state) && f.hp > 0) alpha *= (game.frame % 6 < 3) ? 0.42 : 0.82;
  ctx.globalAlpha = alpha;
  if (opt.tint) {
    ctx.drawImage(tintedFrame(res.page, fr, opt.tint), 0, 0, fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
  } else if (ko) {
    ctx.drawImage(tintedFrame(res.page, fr, '#fff'), 0, 0, fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
  } else {
    ctx.drawImage(res.page, fr[1], fr[2], fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
    if (bl && bl.mode === 'over') { drawBlend(); ctx.globalAlpha = alpha; }
    // contact flash: 2 frames solid white, then a quick fade — frame-locked to the hit
    if (flashAge < 5) {
      ctx.globalAlpha = alpha * (flashAge < 2 ? 1 : flashAge < 3 ? 0.6 : 0.3);
      ctx.drawImage(tintedFrame(res.page, fr, v.flashColor || '#fff'), 0, 0, fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
    } else if (f.rampage > 0) {
      // MINDLESS RAMPAGE: the body burns — a pulsing hot overlay
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * (0.22 + 0.14 * Math.sin(game.frame * 0.45));
      ctx.drawImage(tintedFrame(res.page, fr, '#ff5a1f'), 0, 0, fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
    } else if (f.state === 'electrified') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * ((game.frame % 4 < 2) ? 0.55 : 0.1);
      ctx.drawImage(tintedFrame(res.page, fr, '#7fd8ff'), 0, 0, fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
    }
  }
  ctx.restore();
  if (!opt.tint && !ko && f.state === 'electrified') drawElectricArcs(ctx, rx, ry - CFG.BODY_H * 0.5, 64, 3);
}

// AFTERIMAGE TRAIL — fast committed movement (dash attacks, tele-slash, slide, the rampage)
// leaves tinted ghosts along the recent path so a lunge reads as a dash, not a teleport.
function drawFighterTrail(ctx, f, game) {
  const hist = f.trailHist;
  const total = Math.hypot(f.x - f.prevX, f.y - f.prevY);
  const set = typeof ANIMSET !== 'undefined' && ANIMSET[f.charType];
  const stateTrail = !!(set && set.trail && set.trail.includes(f.state));     // cel animator: a state that leaves ghosts (a back-hop)
  const active = !!hist && hist.length >= 4 && (!!(f.move && f.move.dashTrail) || f.rampage > 0 || stateTrail) && total >= (stateTrail ? CFG.ANIM.STATE_TRAIL_SPEED : (CFG.TRAIL_MIN_SPEED || 5));
  if (active && !f._trailing && !stateTrail) playSfx('swipe');           // rising edge → one swipe per dash burst
  f._trailing = active;
  if (!active) return;
  const n = hist.length, ghosts = CFG.TRAIL_GHOSTS || 5;
  const tint = f.rampage > 0 ? '#ff7a3c' : (f.color || '#8fd3ff');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = ghosts; i >= 1; i--) {
    const g = hist[n - 1 - i * 2];                         // every other logged frame back → spaced ghosts
    if (!g) continue;
    drawFighter(ctx, f, game, { x: g.x, y: g.y, alpha: 0.42 * (1 - (i - 1) / (ghosts + 1)), tint, noShadow: true });
  }
  ctx.restore();
}

// The Mech Cannon's mech: its own animation in Meka's atlas, parked behind him.
function drawMech(ctx, f, alpha) {
  const d = f.facing, bx = f.x - d * 110, by = CFG.FLOOR_Y;
  const len = Anim.length(f.charType, 'mechcannon');
  if (!len || !Anim.has(f.charType, 'mechcannon')) return;
  const probe = Anim.frameOf(f.charType, 'mechcannon', 0);
  const m = Anim.frameOf(f.charType, 'mechcannon', Math.min(len - 1, Math.floor(f.f * (probe.fps || 10) / 60)));
  if (!m || !m.page || !m.page.naturalWidth) return;
  const fr = m.fr;
  ctx.save();
  ctx.globalAlpha = alpha !== undefined ? alpha : Math.min(1, f.f / 8);
  ctx.translate(Math.round(bx), by);
  ctx.scale(d === -1 ? -1 : 1, 1);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(m.page, fr[1], fr[2], fr[3], fr[4], fr[5], fr[6], fr[3], fr[4]);
  ctx.restore();
}

function drawProjectile(ctx, p) {
  const d = Math.sign(p.vx);
  // ── BLACKWILL's arsenal ──
  if (p.kind === 'molotov') {   // tumbling bottle with a lit rag
    const a = p.age * 0.35;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(a);
    ctx.fillStyle = '#7a5a2e'; ctx.fillRect(-5, -10, 10, 20);            // the bottle
    ctx.fillStyle = '#3d2c14'; ctx.fillRect(-3, -14, 6, 5);              // the neck
    ctx.restore();
    fxBlock(ctx, p.x + Math.cos(a) * 10, p.y - 14 + Math.sin(a) * 4, 4, '#ff9a36', 0.95);   // the flame
    fxBlock(ctx, p.x + Math.cos(a) * 12, p.y - 18, 3, '#fff3c8', 0.8);
    return;
  }
  if (p.kind === 'grenade') {   // dark ball, red blink accelerating as the fuse runs out
    ctx.fillStyle = '#2c2f2a';
    ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a4f45'; ctx.fillRect(p.x - 2, p.y - 12, 4, 5);
    const blink = p.fuse < 24 ? (p.fuse % 6 < 3) : (p.age % 16 < 4);
    if (blink) fxBlock(ctx, p.x + 3, p.y - 3, 3, '#ff5252', 1);
    return;
  }
  if (p.kind === 'impactnade' || p.kind === 'rocket') {   // SCORCHED EARTH ordnance — mini mech-cannon shells
    const big = p.kind === 'rocket';
    const dd = Math.sign(p.vx) || 1;
    const ang = Math.atan2(p.vy || 0, p.vx || 1);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
    ctx.fillStyle = big ? '#3a3f45' : '#4a4f45';
    ctx.beginPath(); ctx.ellipse(0, 0, big ? 21 : 10, big ? 8 : 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffce78';
    ctx.beginPath(); ctx.ellipse(big ? 13 : 6, 0, big ? 7 : 3.5, big ? 5 : 3, 0, 0, Math.PI * 2); ctx.fill();   // hot tip
    if (big) { ctx.fillStyle = '#8a2f24'; ctx.fillRect(-21, -7, 8, 14); }   // rocket tail band
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';   // exhaust streaming behind
    for (let k = 1; k <= (big ? 5 : 3); k++) fxBlock(ctx, p.x - dd * k * (big ? 11 : 7), p.y + Math.sin(p.age * 0.9 + k) * 2.5, (big ? 5.5 : 3.5) - k * 0.5, k < 2 ? '#fff3c8' : '#ff9a36', 0.85 - k * 0.14);
    ctx.globalCompositeOperation = 'source-over';
    return;
  }
  if (p.kind === 'firepool') {   // flickering flame wall along the burning patch
    const life = 1 - p.age / CFG.FIREPOOL_FRAMES;
    ctx.globalCompositeOperation = 'lighter';
    const n = 9;
    for (let i = 0; i < n; i++) {
      const fx = p.x - p.w / 2 + (i + 0.5) * (p.w / n);
      const flick = Math.sin(p.age * 0.5 + i * 1.7) * 0.5 + 0.5;
      const h = (14 + flick * 22) * (0.5 + life * 0.5);
      fxBlock(ctx, fx, CFG.FLOOR_Y - 4 - h, 4 + flick * 3, i % 2 ? '#ff9a36' : '#ff5f2e', 0.55 + flick * 0.35);
      fxBlock(ctx, fx + 2, CFG.FLOOR_Y - 4 - h * 0.55, 4, '#fff3c8', 0.4 + flick * 0.3);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.5 * life + 0.2;
    ctx.fillStyle = '#3a1c0c';   // scorched ground
    ctx.beginPath(); ctx.ellipse(p.x, CFG.FLOOR_Y - 2, p.w * 0.55, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    return;
  }
  if (p.kind === 'magic' && p.fx && WeaponFx.projectile(ctx, p)) return;   // her spells: pixel art in their element (weaponfx.js)
  if (p.kind === 'magic' && p.hue === 'shockwave') {   // Rising Pole's SHOCK FRONT — energy arcs rolling forward off the ground
    const d2 = d || 1, cx = p.x, cy = p.y + p.h * 0.55, ca = d2 === 1 ? 0 : Math.PI;
    ctx.save(); ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {   // a hot leading edge with orange ripples trailing the front
      ctx.globalAlpha = 0.9 - k * 0.26;
      ctx.strokeStyle = k === 0 ? '#fff3c8' : '#ff9a36';
      ctx.lineWidth = 7 - k * 1.6;
      ctx.beginPath(); ctx.arc(cx - d2 * k * 16, cy, p.h * (0.78 - k * 0.16), ca - Math.PI * 0.6, ca + Math.PI * 0.6); ctx.stroke();
    }
    ctx.globalAlpha = 0.85; ctx.fillStyle = '#ffce78';   // scorched ground at the base
    ctx.beginPath(); ctx.ellipse(cx, p.y + p.h, p.w * 0.5, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.restore();
    return;
  }
  if (p.kind === 'magic') {   // a glowing magic orb (Xamora's wisp / tremor)
    const cx = p.x, cy = p.y + p.h / 2, r = Math.max(8, p.w * 0.5);
    const wisp = p.hue !== 'tremor';
    const core = wisp ? '#e2e8ff' : '#ffe2a6', glow = wisp ? 'rgba(150,170,255,1)' : 'rgba(255,150,70,1)';
    ctx.fillStyle = glow;
    for (let k = 3; k >= 1; k--) { ctx.globalAlpha = 0.22 * (4 - k); ctx.beginPath(); ctx.arc(cx, cy, r * (0.6 + k * 0.42), 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1; ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.fill();
    return;
  }
  if (p.kind === 'bullet') {   // a bright round + a streak trailing it (size scales with the round)
    const r = Math.max(3.5, p.h * 0.5), tlen = Math.max(24, p.w * 1.5);
    const cy = p.y + p.h / 2, ang = Math.atan2(p.vy || 0, p.vx || (d || 1));
    ctx.strokeStyle = 'rgba(255,238,170,0.7)'; ctx.lineWidth = r * 0.8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(p.x, cy); ctx.lineTo(p.x - Math.cos(ang) * tlen, cy - Math.sin(ang) * tlen); ctx.stroke();   // tracer behind it
    ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(p.x, cy, r, 0, Math.PI * 2); ctx.fill();   // round
    return;
  }
  for (let i = 3; i >= 1; i--) {
    ctx.globalAlpha = 0.12 * (4 - i);
    ctx.fillStyle = '#ffb74d';
    rr(ctx, p.x - p.w / 2 - d * i * 26, p.y + 6, p.w, p.h - 12, p.h / 2);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffd54f';
  rr(ctx, p.x - p.w / 2, p.y, p.w, p.h, p.h / 2);
  ctx.fillStyle = '#ffffff';
  rr(ctx, p.x - p.w / 2 + (d === 1 ? p.w * 0.45 : p.w * 0.1), p.y + 12, p.w * 0.45, p.h - 24, (p.h - 24) / 2);
}

// ── OVERDRIVE BEAM visuals ──
function radialGlow(ctx, x, y, r, color) {
  if (r <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}
function beamRect(ctx, x0, x1, cy, h, color) {
  if (h <= 0) return;
  ctx.fillStyle = color;
  const x = Math.min(x0, x1), w = Math.abs(x1 - x0);
  rr(ctx, x, cy - h / 2, w, h, h / 2);
}

// The charging ball (during BEAM_CHARGE) and the giant pouring beam (during BEAM_ACTIVE).
// Drawn additively for glow, on top of everything. `ff` lets the freeze pass animate it.
function drawBeam(ctx, f, ff) {
  const t = (ff == null) ? f.f : ff;
  const dir = f.facing;
  const cy = CFG.FLOOR_Y - 130;
  const ox = f.x + dir * 56;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (t < CFG.BEAM_CHARGE) {
    // the forming ball — grows + crackles as it charges
    const g = Math.min(1, t / Math.max(1, CFG.BEAM_CHARGE));
    const r = 8 + g * 46 + Math.sin(t * 0.8) * 3;
    radialGlow(ctx, ox, cy, r * 3, 'rgba(110,215,255,0.45)');
    ball(ctx, ox, cy, r, '#bdefff');
    ball(ctx, ox, cy, r * 0.55, '#ffffff');
    for (let i = 0; i < 6; i++) {                  // sparks spiralling INTO the ball
      const a = t * 0.3 + i * (Math.PI * 2 / 6);
      const rr2 = r * 2.4;
      ctx.globalAlpha = 0.5;
      ball(ctx, ox + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 * 0.7, 2.5, '#e8fbff');
    }
    ctx.globalAlpha = 1;
  } else {
    const k = t - CFG.BEAM_CHARGE;
    const grow = Math.min(1, k / 6);               // snaps out over ~6 frames
    const fade = Math.min(1, (CFG.BEAM_ACTIVE - k) / 8);
    const env = Math.max(0, Math.min(grow, fade));
    if (env <= 0) { ctx.restore(); return; }
    const len = CFG.BEAM_LEN;
    const h = CFG.BEAM_H * env;
    const x0 = ox, x1 = ox + dir * len;
    const wob = Math.sin(k * 0.9) * 6 + Math.sin(k * 2.3) * 3;
    // layered beam: wide soft glow → cyan body → bright inner → white core
    beamRect(ctx, x0, x1, cy, h * 1.55 + wob, 'rgba(70,190,255,0.22)');
    beamRect(ctx, x0, x1, cy, h * 1.0, 'rgba(120,225,255,0.55)');
    beamRect(ctx, x0, x1, cy, h * 0.52, 'rgba(220,250,255,0.85)');
    beamRect(ctx, x0, x1, cy, h * 0.2 + Math.sin(k * 1.6) * 2, '#ffffff');   // pulsing white core
    // muzzle burst at the origin
    radialGlow(ctx, x0, cy, h * 1.6, 'rgba(190,242,255,0.8)');
    ball(ctx, x0, cy, h * 0.5, '#ffffff');
    // energy streaking down the length
    ctx.globalAlpha = 0.8;
    for (let i = 0; i < 10; i++) {
      const px = x0 + dir * ((k * 26 + i * len / 10) % len);
      ball(ctx, px, cy + Math.sin(i * 1.7 + k * 0.5) * h * 0.3, 3 + Math.random() * 3, '#eafcff');
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
function drawDebugBoxes(ctx, fighters) {
  for (const f of fighters) {
    const pb = f.pushbox();
    if (pb) { ctx.strokeStyle = 'rgba(120,255,120,0.5)'; ctx.lineWidth = 1; ctx.strokeRect(pb.x, pb.y, pb.w, pb.h); }
    const hb = f.hurtbox();
    ctx.strokeStyle = 'rgba(100,180,255,0.8)';
    ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
    const atk = f.activeHitbox();
    if (atk) { ctx.fillStyle = 'rgba(255,60,60,0.35)'; ctx.fillRect(atk.x, atk.y, atk.w, atk.h); ctx.strokeStyle = '#ff3c3c'; ctx.strokeRect(atk.x, atk.y, atk.w, atk.h); }
  }
  for (const p of Projectiles) {
    ctx.strokeStyle = '#ff3c3c';
    ctx.strokeRect(p.x - p.w / 2, p.y, p.w, p.h);
  }
}

function render(ctx, game, alpha) {
  game.renderAlpha = (alpha == null) ? 1 : alpha;   // drawFighter reads this (avoids threading it through every call)
  ctx.save();
  // KO FREEZE-FRAME: the world drops to black, a white impact burst fans out, and the
  // two fighters render as stark white silhouettes — held a beat, then the launch resumes.
  if (game.koFreeze > 0) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    const loser = game.fighters.find(f => f.hp <= 0) || game.fighters[0];
    const bx = loser.x, by = CFG.FLOOR_Y - CFG.BODY_H * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 3;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + 0.15;
      const r1 = 55, r2 = 90 + 230 * (0.6 + 0.4 * Math.abs(Math.sin(i * 1.7)));
      ctx.beginPath();
      ctx.moveTo(bx + Math.cos(a) * r1, by + Math.sin(a) * r1);
      ctx.lineTo(bx + Math.cos(a) * r2, by + Math.sin(a) * r2);
      ctx.stroke();
    }
    for (const f of game.fighters) drawFighter(ctx, f, game);   // forced-white silhouettes (see drawFighter)
    ctx.restore();
    return;
  }

  if (typeof Stage !== 'undefined' && Stage.drawBack) Stage.drawBack(ctx, game); else drawStage(ctx);
  drawStains(ctx);   // blood decals on the floor/walls, under the fighters

  for (const f of game.fighters) if (f.state === 'superstart' && f.superKind === 'cannon') drawMech(ctx, f);   // mech ONLY for the cannon (not beam/combo)
  for (const p of Projectiles) drawProjectile(ctx, p);

  // attacker draws on top
  const [a, b] = game.fighters;
  const order = a.move && !b.move ? [b, a] : [a, b];
  for (const f of order) drawFighterTrail(ctx, f, game);   // afterimage ghosts UNDER both bodies
  for (const f of order) drawFighter(ctx, f, game);
  for (const f of order) WeaponFx.draw(ctx, f, game);   // weapon aura + gathering cast glyph, on the body
  WeaponFx.drawWorld(ctx, game);                         // swing trails + released casts
  drawShells(ctx);  // ejected shotgun shells

  // IMPACT FADE — the meteor-elbow nuke's cinematic beat: lights down, both bodies stay
  // lit (execution-style), NOT the KO blackout. Drawn HERE — before the particle/spark/
  // slash/shockwave/float-text passes — so the explosion FX punch through the dim at
  // FULL brightness (the whole point of the beat is watching that eruption).
  if (game.impactFade > 0 && !game.execution && game.koFreeze <= 0) {
    const fa = Math.min(1, game.impactFade / 10) * 0.6;   // holds dark, eases back up as it expires
    ctx.fillStyle = `rgba(0,0,0,${fa.toFixed(3)})`;
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    for (const f of game.fighters) drawFighter(ctx, f, game);   // the two bodies stay lit over the dark
  }

  // OVERDRIVE BEAM pours out OVER the fighters for maximum drama (the freeze overlay owns the charge visual)
  for (const f of game.fighters) if (game.superFreeze <= 0 && f.state === 'superstart' && f.superKind === 'beam') drawBeam(ctx, f);

  // pass 1 — OPAQUE: blood chunks/squirts, dust, debris (normal source-over compositing)
  for (const p of Particles) {
    if (p.additive) continue;
    const t = Math.max(0, p.life / p.maxLife);
    if (p.blood) {
      const a = t > 0.22 ? 1 : 0.7;   // gore stays opaque until the last flicker
      if (p.gib) fxGib(ctx, p, a);    // dark ragged chunk cluster
      else if (p.streak) fxStreak(ctx, p, a, null);
      else fxBlock(ctx, p.x, p.y, p.size, p.color, a, null, p.px);   // droplet dot (2px grid)
    } else if (p.puff) {
      fxPuff(ctx, p, t);                // footwork dust: two-tone blobs
    } else {
      fxBlock(ctx, p.x, p.y, p.size, p.color, fxStepA(t), p.outline);   // dust / debris → stepped fade (rubble carries a dark outline)
    }
  }
  // pass 2 — ADDITIVE: energy sparks + impact stars bloom (globalCompositeOperation 'lighter')
  ctx.globalCompositeOperation = 'lighter';
  for (const p of Particles) {
    if (!p.additive) continue;
    const t = Math.max(0, p.life / p.maxLife);
    if (p.streak) fxStreak(ctx, p, fxStepA(t)); else fxBlock(ctx, p.x, p.y, p.size, p.color, fxStepA(t));
  }
  ctx.globalCompositeOperation = 'source-over';   // reset — else every later draw this frame composites additively
  ctx.globalAlpha = 1;
  drawSlashes(ctx);   // slash crescents ride on top of the sparks/blood
  drawShockwaves(ctx);   // expanding impact rings (wall spike) bloom over everything

  // stage foreground (rain / cables / embers) rides over the bodies and FX
  if (typeof Stage !== 'undefined' && Stage.drawFront) Stage.drawFront(ctx, game);

  // execution cinematic: lights down, just the two of them
  if (game.execution) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    drawFighter(ctx, game.execution.vic, game);
    drawFighter(ctx, game.execution.att, game);
    const t = game.execution.f;
    if (t > EXEC_GRAB + EXEC_FLURRY) {
      Pix.text(ctx, 'FINISH', CFG.STAGE_W / 2, 180, { scale: 8, grad: ['#ffe1d6', '#ff3b1f', '#ff8a70'], outline: '#260000', italic: true, align: 'center', alpha: 0.55 + 0.35 * Math.sin(t * 0.4) });
    }
  }

  // cinematic darkening during the super flash
  if (game.superFreeze > 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    const who = game.superWho;
    const prog = Math.min(1, (CFG.SUPER_FREEZE - game.superFreeze) / 8);
    const beam = who && who.superKind === 'beam';
    const combo = who && who.superKind === 'combo';
    if (who && who.superKind === 'cannon') drawMech(ctx, who, prog);   // mech ONLY for the brawler's cannon super
    if (who) drawFighter(ctx, who, game);
    if (who && who.charType === 'vesper') {   // her supers charge with a violet muzzle aura, no mech
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      radialGlow(ctx, who.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, 70 + prog * 150, 'rgba(170,90,230,0.45)');
      ball(ctx, who.x + who.facing * 40, CFG.FLOOR_Y - 130, 6 + prog * 16, '#f0e0ff');
      ctx.restore();
    }
    if (who && beam) {                              // a swelling charge aura during the freeze
      const cy = CFG.FLOOR_Y - 130, ox = who.x + who.facing * 56;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      radialGlow(ctx, ox, cy, 60 + prog * 220, 'rgba(110,215,255,0.5)');
      ball(ctx, ox, cy, 12 + prog * 40, '#dffaff');
      ball(ctx, ox, cy, 6 + prog * 18, '#ffffff');
      ctx.restore();
    }
    if (who && combo) {                             // a red battle aura behind the coiled pose
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      radialGlow(ctx, who.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, 80 + prog * 130, 'rgba(255,82,82,0.4)');
      ctx.restore();
    }
  }

  // counter-hit cinematic: dim the room, the two of them on top of the slip
  if (game.counter) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    drawFighter(ctx, game.counter.vic, game);
    drawFighter(ctx, game.counter.att, game);
  }

  // canned cinematic (suplex / ground&pound / flatliner): ONE overlay, dim by kind.
  // Victim first, attacker on top — the sequencer owns both bodies' poses.
  if (game.cine) {
    const dim = game.cine.kind === 'groundpound' ? 0.35 : 0.5;
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    drawFighter(ctx, game.cine.vic, game);
    drawFighter(ctx, game.cine.att, game);
  }

  // WITCH TIME: the whole world goes violet + crawls while she stays full speed.
  if (game.witchTime > 0) {
    const a = 0.17 + 0.06 * Math.sin(game.frame * 0.3);
    ctx.fillStyle = `rgba(120,40,180,${a})`;
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    const g = ctx.createRadialGradient(CFG.STAGE_W / 2, CFG.STAGE_H / 2, CFG.STAGE_H * 0.32, CFG.STAGE_W / 2, CFG.STAGE_H / 2, CFG.STAGE_H * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(80,15,130,0.42)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
  }

  // white flash — counter-hit read OR any KO. Divides by whichever seed fired
  // (game.flashMax), so the longer KO flash fades correctly, not by COUNTER_FLASH.
  if (game.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(1, 0.85 * game.flash / (game.flashMax || CFG.COUNTER_FLASH))})`;
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
  }

  if (game.debug) drawDebugBoxes(ctx, game.fighters);
  ctx.restore();
}
