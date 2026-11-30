// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Pixel-Aligned VFX, Decals & Camera Engine
// Every spark, blood gout, slash crescent, shell, and bolt snaps to
// the pixel grid so combat FX harmonize seamlessly with pixel art.
// ─────────────────────────────────────────────────────────────
'use strict';

const VFX = {
  particles: [],
  slashes: [],
  rings: [],
  bolts: [],
  shells: [],
  gibs: [],
  decals: [],       // persistent floor blood/scorch & wall blood/crack decals
  callouts: [],     // floating combat popups ("COUNTER!", "PARRY!", "FLATLINER!")
  feed: [],         // recent strike log
  camera: {
    shake: 0,
    kickX: 0,
    kickY: 0,
    zoom: 1,
    zoomTarget: 1,
    focusX: CFG.STAGE_W / 2,
    focusY: CFG.FLOOR_Y - 120,
  },
  reset() {
    this.particles.length = 0;
    this.slashes.length = 0;
    this.rings.length = 0;
    this.bolts.length = 0;
    this.shells.length = 0;
    this.gibs.length = 0;
    this.decals.length = 0;
    this.callouts.length = 0;
    this.feed.length = 0;
    this.camera.shake = 0;
    this.camera.kickX = 0;
    this.camera.kickY = 0;
    this.camera.zoom = 1;
    this.camera.zoomTarget = 1;
  },
  clearRound() {
    this.particles.length = 0;
    this.slashes.length = 0;
    this.rings.length = 0;
    this.bolts.length = 0;
    this.shells.length = 0;
    this.gibs.length = 0;
    this.decals.length = 0;
    this.callouts.length = 0;
    this.camera.shake = 0;
    this.camera.kickX = 0;
    this.camera.kickY = 0;
    this.camera.zoom = 1;
    this.camera.zoomTarget = 1;
  },
};

const PX_GRID = 3;
function _snap(v) { return Math.round(v / PX_GRID) * PX_GRID; }

function shakeCamera(amount, kickX, kickY) {
  VFX.camera.shake = Math.max(VFX.camera.shake, amount || 0);
  if (kickX) VFX.camera.kickX += kickX;
  if (kickY) VFX.camera.kickY += kickY;
}

function pulseZoom(z, fx, fy) {
  VFX.camera.zoomTarget = Math.max(1, Math.min(1.18, z));
  if (fx != null) VFX.camera.focusX = fx;
  if (fy != null) VFX.camera.focusY = fy;
}

function addCallout(x, y, text, color, scale) {
  VFX.callouts.push({
    x, y, text, color: color || '#ffd24a', scale: scale || 1,
    life: 44, maxLife: 44, vy: -1.1,
  });
  if (VFX.callouts.length > 16) VFX.callouts.shift();
}

function pushFeed(side, label, color) {
  VFX.feed.unshift({ side, label, color: color || '#e0e6f8', life: 110 });
  if (VFX.feed.length > 5) VFX.feed.pop();
}

function spawnParticles(x, y, count, opts) {
  const o = opts || {};
  const color = o.color || '#ffd24a';
  const color2 = o.color2 || null;
  const spd = o.speed || 7;
  const grav = o.grav != null ? o.grav : 0.35;
  const size = o.size || 6;
  const life = o.life || 18;
  const spread = o.spread != null ? o.spread : Math.PI * 2;
  const dir = o.dir != null ? o.dir : 0;
  for (let i = 0; i < count; i++) {
    const a = dir + (Math.random() - 0.5) * spread;
    const s = spd * (0.35 + Math.random() * 0.85);
    VFX.particles.push({
      x: x + (Math.random() - 0.5) * (o.jitter || 8),
      y: y + (Math.random() - 0.5) * (o.jitter || 8),
      vx: Math.cos(a) * s + (o.biasVx || 0),
      vy: Math.sin(a) * s + (o.biasVy || 0),
      grav,
      size: Math.max(3, Math.round((size * (0.6 + Math.random() * 0.7)) / PX_GRID) * PX_GRID),
      color: (color2 && Math.random() < 0.45) ? color2 : color,
      life: Math.round(life * (0.7 + Math.random() * 0.6)),
      maxLife: life,
      blood: !!o.blood,
      glow: !!o.glow,
      drag: o.drag || 0.96,
    });
  }
  if (VFX.particles.length > 420) VFX.particles.splice(0, VFX.particles.length - 420);
}

function spawnHitSpark(x, y, tier, dir) {
  const cols = tier === 'block' ? ['#6ad8ff', '#ffffff']
    : tier === 'parry' ? ['#ffe066', '#ffffff']
    : tier === 'heavy' ? ['#ff5533', '#ffe477']
    : tier === 'armor' ? ['#ffd24a', '#ff9922']
    : ['#ffdd66', '#ffffff'];
  const n = tier === 'heavy' ? 18 : tier === 'parry' ? 22 : tier === 'block' ? 10 : 9;
  spawnParticles(x, y, n, {
    color: cols[0], color2: cols[1],
    speed: tier === 'heavy' ? 13 : 8.5,
    grav: 0.12, size: tier === 'heavy' ? 9 : 6,
    life: tier === 'heavy' ? 18 : 13,
    dir: dir != null ? dir : 0,
    spread: tier === 'parry' ? Math.PI * 2 : 1.7,
    glow: true,
  });
  spawnRing(x, y, tier === 'heavy' ? 68 : tier === 'parry' ? 84 : 38, cols[0], tier === 'heavy' ? 14 : 9);
}

function spawnBlood(x, y, count, dir, power) {
  const p = power || 1;
  spawnParticles(x, y, count, {
    color: '#c91224', color2: '#7a0714',
    speed: 6 + p * 3.8,
    grav: 0.48,
    size: 6 + p * 2,
    life: 26 + p * 8,
    dir: dir != null ? dir : -Math.PI / 2,
    spread: 1.45,
    blood: true,
    drag: 0.98,
  });
}

function spawnDust(x, y, count, dirX) {
  spawnParticles(x, y, count || 8, {
    color: '#9aa0b4', color2: '#646a7d',
    speed: 4.5, grav: -0.05, size: 9, life: 20,
    dir: -Math.PI / 2, spread: 2.2,
    biasVx: (dirX || 0) * 1.5, drag: 0.91,
  });
}

function spawnElectricBurst(x, y, count) {
  spawnParticles(x, y, count || 24, {
    color: '#6df6ff', color2: '#ffffff',
    speed: 11, grav: 0.05, size: 6, life: 16, glow: true,
  });
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.5;
    const r = 46 + Math.random() * 58;
    spawnBolt(x, y, x + Math.cos(a) * r, y + Math.sin(a) * r, '#7df8ff', 10);
  }
}

function spawnExplosion(x, y, radius, color) {
  const r = radius || 110;
  spawnRing(x, y, r * 1.2, color || '#ff8833', 18);
  spawnRing(x, y, r * 0.75, '#fff4b8', 12);
  spawnParticles(x, y, 28, {
    color: color || '#ff6622', color2: '#ffe47a',
    speed: 11 + r * 0.04, grav: 0.22, size: 12, life: 26, glow: true,
  });
  spawnParticles(x, y, 16, {
    color: '#3a3444', color2: '#1e1b26',
    speed: 6, grav: -0.08, size: 15, life: 34, drag: 0.93,
  });
  if (y > CFG.FLOOR_Y - 120) addDecal('scorch', x, CFG.FLOOR_Y, Math.min(110, r * 0.75));
}

function spawnSlash(x, y, facing, style, color) {
  VFX.slashes.push({
    x, y, facing, style: style || 'arc', color: color || '#eef8ff',
    life: 11, maxLife: 11,
  });
}

function spawnRing(x, y, maxR, color, life) {
  VFX.rings.push({
    x, y, maxR: maxR || 64, color: color || '#ffffff',
    life: life || 12, maxLife: life || 12,
  });
}

function spawnBolt(x0, y0, x1, y1, color, life) {
  const pts = [{ x: x0, y: y0 }];
  const segs = 5;
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    pts.push({
      x: x0 + (x1 - x0) * t + (Math.random() - 0.5) * 26,
      y: y0 + (y1 - y0) * t + (Math.random() - 0.5) * 26,
    });
  }
  pts.push({ x: x1, y: y1 });
  VFX.bolts.push({ pts, color: color || '#7cf5ff', life: life || 8, maxLife: life || 8 });
}

function spawnShell(x, y, facing, kind) {
  VFX.shells.push({
    x, y,
    vx: -facing * (3 + Math.random() * 2.5),
    vy: -6.5 - Math.random() * 2.5,
    rot: Math.random() * 6,
    vrot: (Math.random() - 0.5) * 0.45,
    kind: kind || 'shotgun',
    life: 130,
  });
}

function spawnGibHead(x, y, vx, charId) {
  VFX.gibs.push({
    x, y, vx: vx || 8, vy: -12, rot: 0, vrot: 0.25 * Math.sign(vx || 1),
    charId: charId || 'brawler', life: 220,
  });
}

function addDecal(kind, x, y, size) {
  VFX.decals.push({ kind, x, y, size: size || 24, seed: Math.random() * 999 });
  if (VFX.decals.length > 64) VFX.decals.shift();
}

function updateVfx() {
  // Camera smoothing
  VFX.camera.shake *= 0.80;
  if (VFX.camera.shake < 0.25) VFX.camera.shake = 0;
  VFX.camera.kickX *= 0.78;
  VFX.camera.kickY *= 0.78;
  if (Math.abs(VFX.camera.kickX) < 0.2) VFX.camera.kickX = 0;
  if (Math.abs(VFX.camera.kickY) < 0.2) VFX.camera.kickY = 0;
  VFX.camera.zoom += (VFX.camera.zoomTarget - VFX.camera.zoom) * 0.16;
  VFX.camera.zoomTarget += (1 - VFX.camera.zoomTarget) * 0.08;

  // Particles
  for (let i = VFX.particles.length - 1; i >= 0; i--) {
    const p = VFX.particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vx *= p.drag;
    p.vy += p.grav;
    if (p.y >= CFG.FLOOR_Y) {
      p.y = CFG.FLOOR_Y;
      if (p.blood && Math.abs(p.vy) > 2.5 && Math.random() < 0.22) {
        addDecal('blood', p.x, CFG.FLOOR_Y, 12 + Math.random() * 18);
      }
      p.vx *= 0.4;
      p.vy *= -0.25;
    }
    if (p.blood && (p.x <= CFG.WALL_L + 4 || p.x >= CFG.WALL_R - 4) && Math.random() < 0.25) {
      addDecal('wallblood', p.x <= CFG.WALL_L + 4 ? CFG.WALL_L : CFG.WALL_R, p.y, 16 + Math.random() * 18);
    }
    p.life--;
    if (p.life <= 0) VFX.particles.splice(i, 1);
  }

  for (let i = VFX.slashes.length - 1; i >= 0; i--) {
    if (--VFX.slashes[i].life <= 0) VFX.slashes.splice(i, 1);
  }
  for (let i = VFX.rings.length - 1; i >= 0; i--) {
    if (--VFX.rings[i].life <= 0) VFX.rings.splice(i, 1);
  }
  for (let i = VFX.bolts.length - 1; i >= 0; i--) {
    if (--VFX.bolts[i].life <= 0) VFX.bolts.splice(i, 1);
  }
  for (let i = VFX.shells.length - 1; i >= 0; i--) {
    const s = VFX.shells[i];
    s.x += s.vx;
    s.y += s.vy;
    s.vy += 0.45;
    s.rot += s.vrot;
    if (s.y >= CFG.FLOOR_Y - 3) {
      s.y = CFG.FLOOR_Y - 3;
      s.vy = -s.vy * 0.45;
      s.vx *= 0.72;
      s.vrot *= 0.7;
    }
    if (--s.life <= 0) VFX.shells.splice(i, 1);
  }
  for (let i = VFX.gibs.length - 1; i >= 0; i--) {
    const g = VFX.gibs[i];
    g.x += g.vx;
    g.y += g.vy;
    g.vy += 0.55;
    g.rot += g.vrot;
    if (g.x < CFG.WALL_L + 12 || g.x > CFG.WALL_R - 12) {
      g.vx = -g.vx * 0.6;
      addDecal('wallblood', g.x < 100 ? CFG.WALL_L : CFG.WALL_R, g.y, 22);
    }
    if (g.y >= CFG.FLOOR_Y - 12) {
      g.y = CFG.FLOOR_Y - 12;
      if (Math.abs(g.vy) > 3) {
        addDecal('blood', g.x, CFG.FLOOR_Y, 22);
        spawnBlood(g.x, g.y, 5, -Math.PI / 2, 0.8);
      }
      g.vy = -g.vy * 0.48;
      g.vx *= 0.78;
      g.vrot *= 0.75;
    }
    if (--g.life <= 0) VFX.gibs.splice(i, 1);
  }
  for (let i = VFX.callouts.length - 1; i >= 0; i--) {
    const c = VFX.callouts[i];
    c.y += c.vy;
    c.vy *= 0.94;
    if (--c.life <= 0) VFX.callouts.splice(i, 1);
  }
  for (let i = VFX.feed.length - 1; i >= 0; i--) {
    if (--VFX.feed[i].life <= 0) VFX.feed.splice(i, 1);
  }
}

function drawVfxDecals(ctx) {
  for (const d of VFX.decals) {
    if (d.kind === 'blood') {
      ctx.fillStyle = 'rgba(130, 8, 20, 0.78)';
      const w = _snap(d.size * 1.4);
      ctx.fillRect(_snap(d.x - w / 2), CFG.FLOOR_Y - 3, w, 6);
      ctx.fillStyle = 'rgba(84, 4, 12, 0.85)';
      ctx.fillRect(_snap(d.x - w / 3), CFG.FLOOR_Y, _snap(w * 0.66), 6);
    } else if (d.kind === 'scorch') {
      ctx.fillStyle = 'rgba(12, 10, 16, 0.72)';
      const w = _snap(d.size * 1.8);
      ctx.fillRect(_snap(d.x - w / 2), CFG.FLOOR_Y - 3, w, 9);
      ctx.fillStyle = 'rgba(255, 110, 40, 0.25)';
      ctx.fillRect(_snap(d.x - w / 4), CFG.FLOOR_Y - 3, _snap(w * 0.5), 3);
    } else if (d.kind === 'wallblood') {
      const wx = d.x < CFG.STAGE_W / 2 ? CFG.WALL_L : CFG.WALL_R - 9;
      ctx.fillStyle = 'rgba(145, 10, 22, 0.78)';
      ctx.fillRect(wx, _snap(d.y - d.size * 0.5), 9, _snap(d.size * 1.6));
    } else if (d.kind === 'wallcrack') {
      const left = d.x < CFG.STAGE_W / 2;
      const wx = left ? CFG.WALL_L : CFG.WALL_R;
      ctx.strokeStyle = 'rgba(14, 12, 22, 0.9)';
      ctx.lineWidth = 3;
      const dir = left ? 1 : -1;
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(wx, _snap(d.y));
        ctx.lineTo(wx + dir * (14 + Math.abs(k) * 8), _snap(d.y + k * 14));
        ctx.stroke();
      }
    }
  }
}

function drawVfxFront(ctx) {
  // Rings
  for (const r of VFX.rings) {
    const t = 1 - r.life / r.maxLife;
    const rad = Math.max(4, r.maxR * (0.2 + t * 0.85));
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(3, _snap((1 - t) * 9));
    ctx.beginPath();
    ctx.arc(_snap(r.x), _snap(r.y), _snap(rad), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Slash crescents
  for (const s of VFX.slashes) {
    const t = 1 - s.life / s.maxLife;
    ctx.save();
    ctx.translate(_snap(s.x), _snap(s.y));
    ctx.scale(s.facing, 1);
    ctx.globalAlpha = Math.max(0, 1 - t * 0.95);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = Math.max(3, _snap((1 - t) * 12));
    ctx.beginPath();
    if (s.style === 'up') {
      ctx.arc(0, 10, 62 + t * 20, -Math.PI * 0.85, Math.PI * 0.15);
    } else if (s.style === 'down') {
      ctx.arc(0, -10, 68 + t * 18, -Math.PI * 0.3, Math.PI * 0.65);
    } else if (s.style === 'wide') {
      ctx.arc(-10, 0, 115 + t * 24, -Math.PI * 0.35, Math.PI * 0.35);
    } else if (s.style === 'stab') {
      ctx.moveTo(-24, 0);
      ctx.lineTo(86 + t * 24, 0);
    } else {
      ctx.arc(-12, 0, 68 + t * 22, -Math.PI * 0.45, Math.PI * 0.45);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Electric bolts
  for (const b of VFX.bolts) {
    ctx.save();
    ctx.globalAlpha = b.life / b.maxLife;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < b.pts.length; i++) {
      const p = b.pts[i];
      if (i === 0) ctx.moveTo(_snap(p.x), _snap(p.y));
      else ctx.lineTo(_snap(p.x), _snap(p.y));
    }
    ctx.stroke();
    ctx.restore();
  }

  // Particles
  for (const p of VFX.particles) {
    const alpha = Math.min(1, p.life / Math.max(4, p.maxLife * 0.4));
    ctx.fillStyle = p.color;
    ctx.globalAlpha = alpha;
    const x = _snap(p.x - p.size / 2);
    const y = _snap(p.y - p.size / 2);
    ctx.fillRect(x, y, p.size, p.size);
    if (p.glow) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y, Math.max(3, p.size - 3), Math.max(3, p.size - 3));
    }
  }
  ctx.globalAlpha = 1;

  // Shells
  for (const s of VFX.shells) {
    ctx.save();
    ctx.translate(_snap(s.x), _snap(s.y));
    ctx.rotate(s.rot);
    ctx.fillStyle = s.kind === 'shotgun' ? '#d92828' : '#e6c04c';
    ctx.fillRect(-5, -2, 10, 4);
    ctx.fillStyle = '#f2d974';
    ctx.fillRect(-5, -2, 3, 4);
    ctx.restore();
  }

  // Severed heads (shotgun/sword KO gibs)
  for (const g of VFX.gibs) {
    ctx.save();
    ctx.translate(_snap(g.x), _snap(g.y));
    ctx.rotate(g.rot);
    ctx.fillStyle = '#120e18';
    ctx.fillRect(-15, -15, 30, 30);
    ctx.fillStyle = '#d4a37f';
    ctx.fillRect(-12, -12, 24, 24);
    ctx.fillStyle = '#b91020';
    ctx.fillRect(-9, 9, 18, 6);
    ctx.fillStyle = '#1b1b24';
    ctx.fillRect(-12, -12, 24, 9);
    ctx.restore();
  }

  // Callouts
  for (const c of VFX.callouts) {
    const alpha = Math.min(1, c.life / 14);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${Math.round(20 * c.scale)}px "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#08080e';
    ctx.fillText(c.text, _snap(c.x) + 3, _snap(c.y) + 3);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, _snap(c.x), _snap(c.y));
    ctx.restore();
  }
}
