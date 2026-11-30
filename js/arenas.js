// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Code-Generated 16-Bit Pixel-Art Arenas
// 4 handcrafted procedural pixel-art stages cached onto crisp
// low-res buffers + live animated neon, rain, embers & lightning.
// ─────────────────────────────────────────────────────────────
'use strict';

const ArenaRenderer = {
  cache: {},
  currentId: 'alley',
  tick: 0,

  _makeBg(id) {
    if (this.cache[id]) return this.cache[id];
    if (typeof document === 'undefined') return null;
    const S = 4; // 320×180 authentic 16-bit backdrop resolution
    const W = CFG.STAGE_W / S;
    const H = CFG.STAGE_H / S;
    const floorY = Math.floor(CFG.FLOOR_Y / S);
    const wallL = Math.floor(CFG.WALL_L / S);
    const wallR = Math.floor(CFG.WALL_R / S);

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;

    const px = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), Math.floor(h)); };
    px(0, 0, W, H, '#080912');

    if (id === 'alley') {
      // Night urban sky gradient bands (dithered pixel style)
      const sky = ['#090a16', '#0e1022', '#141730', '#1b1d3a', '#232040'];
      for (let i = 0; i < sky.length; i++) px(0, i * 24, W, 26, sky[i]);
      // Distant skyline silhouettes
      const bldgs = [
        [8, 42, 34, 118], [46, 26, 40, 134], [92, 54, 28, 106], [126, 18, 46, 142],
        [178, 48, 36, 112], [220, 30, 44, 130], [270, 46, 42, 114],
      ];
      for (const [bx, by, bw, bh] of bldgs) {
        px(bx, by, bw, bh, '#0b0c18');
        px(bx + 1, by + 1, bw - 2, 2, '#1f2442');
        for (let wy = by + 6; wy < floorY - 22; wy += 7) {
          for (let wx = bx + 4; wx < bx + bw - 5; wx += 6) {
            if (((wx * 13 + wy * 7) % 11) < 3) {
              px(wx, wy, 3, 4, ((wx + wy) % 2 === 0) ? '#3b4a7a' : '#70443a');
            }
          }
        }
      }
      // Brick alley back-wall
      px(0, floorY - 58, W, 58, '#1a1522');
      for (let by = floorY - 56; by < floorY; by += 6) {
        const off = ((by / 6) % 2) * 5;
        for (let bx = -off; bx < W; bx += 10) {
          px(bx, by, 9, 5, ((bx * 3 + by) % 7 === 0) ? '#251d30' : '#1e1728');
        }
      }
      // Chain-link cage fence along upper alley
      px(wallL, floorY - 76, wallR - wallL, 2, '#42485c');
      for (let x = wallL; x < wallR; x += 6) {
        px(x, floorY - 74, 1, 20, 'rgba(90,104,132,0.45)');
      }
      // Iconic glowing RED PHONE BOOTH on the back-left!
      px(36, floorY - 64, 26, 64, '#5a121e');
      px(38, floorY - 62, 22, 60, '#a81e30');
      px(40, floorY - 58, 18, 8, '#ff4d5a');
      px(41, floorY - 47, 7, 14, '#56d9ff');
      px(50, floorY - 47, 7, 14, '#56d9ff');
      px(41, floorY - 31, 7, 14, '#2a8db5');
      px(50, floorY - 31, 7, 14, '#2a8db5');
      px(44, floorY - 41, 4, 9, '#101420'); // receiver silhouette
      // Neon arcade sign "MB-II" on right tenement
      px(222, floorY - 66, 52, 20, '#0c0c16');
      px(223, floorY - 65, 50, 18, '#19142b');
      px(223, floorY - 65, 50, 1, '#4fc3f7');
      px(223, floorY - 48, 50, 1, '#ff3b5c');
      // Wet asphalt floor + curb
      px(0, floorY, W, H - floorY, '#141521');
      px(0, floorY, W, 2, '#3a425e');
      px(0, floorY + 2, W, 2, '#222638');
      for (let x = 14; x < W - 14; x += 26) px(x, floorY + 8, 14, 2, '#2b3048');
      // Neon reflections on wet street
      px(36, floorY + 3, 28, 10, 'rgba(255,58,82,0.22)');
      px(222, floorY + 3, 52, 10, 'rgba(79,195,247,0.22)');
    } else if (id === 'rooftop') {
      // Cyberpunk magenta-indigo night sky
      const sky = ['#080614', '#120a24', '#1d1036', '#2b1442', '#3a1a4a'];
      for (let i = 0; i < sky.length; i++) px(0, i * 28, W, 32, sky[i]);
      // Mega-skyscrapers with neon trim
      const towers = [
        [10, 14, 38, 146, '#ff4070'], [58, 34, 42, 126, '#4fc3f7'],
        [114, 8, 52, 152, '#a660ff'], [176, 28, 40, 132, '#4fc3f7'],
        [226, 16, 48, 144, '#ff7744'], [280, 38, 34, 122, '#7ee08a'],
      ];
      for (const [tx, ty, tw, th, neon] of towers) {
        px(tx, ty, tw, th, '#0c0918');
        px(tx, ty, tw, 2, neon);
        px(tx + 2, ty + 4, tw - 4, 1, 'rgba(255,255,255,0.2)');
        for (let wy = ty + 8; wy < floorY - 12; wy += 6) {
          for (let wx = tx + 4; wx < tx + tw - 5; wx += 5) {
            if (((wx * 11 + wy * 5) % 9) < 3) px(wx, wy, 2, 3, neon);
          }
        }
      }
      // Overpass guardrail & hazard stripe deck
      px(0, floorY - 22, W, 22, '#171526');
      px(0, floorY - 22, W, 2, '#ef7a5a');
      for (let x = 0; x < W; x += 16) px(x, floorY - 20, 2, 20, '#2e2b44');
      px(0, floorY, W, H - floorY, '#181626');
      px(0, floorY, W, 2, '#6c688c');
      for (let x = 0; x < W; x += 12) px(x, floorY + 2, 6, 3, (x % 24 === 0) ? '#c9972c' : '#1b1929');
    } else if (id === 'foundry') {
      // Crystal Lake Ironworks — smoky furnace glow
      const sky = ['#11090c', '#1a0c0e', '#261010', '#381610', '#4f1e10'];
      for (let i = 0; i < sky.length; i++) px(0, i * 26, W, 28, sky[i]);
      // Heavy riveted iron lower back-wall down to floorY
      px(0, floorY - 58, W, 58, '#1e1416');
      px(0, floorY - 58, W, 2, '#4a302c');
      for (let bx = 0; bx < W; bx += 16) {
        px(bx, floorY - 56, 15, 56, ((bx / 16) % 2 === 0) ? '#211619' : '#1b1215');
        px(bx + 2, floorY - 52, 2, 2, '#3a2b2e');
        px(bx + 11, floorY - 52, 2, 2, '#3a2b2e');
      }
      // Industrial steel girders & molten vats
      for (let x = 18; x < W; x += 56) {
        px(x, 0, 8, floorY, '#141218');
        px(x + 1, 0, 2, floorY, '#2b2633');
      }
      // Molten furnace openings in back wall
      for (const fx of [48, 136, 224]) {
        px(fx, floorY - 54, 40, 44, '#0c090e');
        px(fx + 3, floorY - 50, 34, 38, '#a62812');
        px(fx + 6, floorY - 44, 28, 28, '#ff6820');
        px(fx + 10, floorY - 34, 20, 16, '#ffd24a');
        for (let bx = fx + 8; bx < fx + 36; bx += 7) px(bx, floorY - 52, 2, 42, '#16121a');
      }
      // Hanging chains
      for (const cx of [34, 108, 198, 278]) {
        for (let cy = 0; cy < floorY - 52; cy += 5) {
          px(cx, cy, 2, 3, '#3c3a48');
          px(cx + 1, cy + 2, 2, 2, '#5a566b');
        }
      }
      // Steel grating floor
      px(0, floorY, W, H - floorY, '#1b171d');
      px(0, floorY, W, 2, '#6e4e44');
      for (let x = 0; x < W; x += 8) px(x, floorY + 4, 4, 2, '#30272e');
    } else {
      // Fallen Sanctum — storm clouds & gothic cathedral arches
      const sky = ['#090b18', '#10152a', '#17203d', '#1e2a4d', '#243258'];
      for (let i = 0; i < sky.length; i++) px(0, i * 28, W, 32, sky[i]);
      // Gothic cathedral stone lower wall & carved arches
      px(0, floorY - 56, W, 56, '#15192b');
      px(0, floorY - 56, W, 2, '#3a466e');
      for (let ax = 18; ax < W - 20; ax += 36) {
        px(ax, floorY - 46, 22, 46, '#0d1020');
        px(ax + 3, floorY - 50, 16, 6, '#0d1020');
        px(ax + 2, floorY - 44, 18, 2, '#273152');
      }
      // Giant rose window + moonlight beam
      px(136, 22, 48, 48, '#141930');
      px(142, 28, 36, 36, '#3962a8');
      px(148, 34, 24, 24, '#79b8ff');
      px(154, 40, 12, 12, '#ffe89a');
      px(158, 22, 4, 48, '#141930');
      px(136, 44, 48, 4, '#141930');
      // Broken marble columns
      for (const cx of [28, 84, 218, 274]) {
        const top = (cx === 84 || cx === 218) ? 38 : 16;
        px(cx, top, 16, floorY - top, '#22263b');
        px(cx + 2, top, 4, floorY - top, '#384062');
        px(cx - 2, floorY - 6, 20, 6, '#343b59');
      }
      // Cracked marble floor
      px(0, floorY, W, H - floorY, '#1a1d2e');
      px(0, floorY, W, 2, '#6272a0');
      for (let x = 0; x < W; x += 20) px(x, floorY + 2, 1, H - floorY, '#2a304a');
    }

    // Hard arena side walls (visual corner boundaries at WALL_L / WALL_R)
    px(0, 0, wallL, H, '#0a0a12');
    px(wallL - 2, 0, 2, floorY, '#3a405a');
    px(wallR, 0, W - wallR, H, '#0a0a12');
    px(wallR, 0, 2, floorY, '#3a405a');

    // Hazard wall bumper ticks
    for (let y = floorY - 64; y < floorY; y += 8) {
      px(wallL - 3, y, 3, 4, '#2a2e44');
      px(wallR, y, 3, 4, '#2a2e44');
    }

    this.cache[id] = c;
    return c;
  },

  draw(ctx, id, tick) {
    this.tick = tick || 0;
    const arenaId = id || this.currentId || 'alley';
    const bg = this._makeBg(arenaId);
    if (bg) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bg, 0, 0, CFG.STAGE_W, CFG.STAGE_H);
      ctx.restore();
    } else {
      ctx.fillStyle = '#0e0e18';
      ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    }

    // Animated stage atmosphere (pixel-snapped)
    ctx.save();
    if (arenaId === 'alley') {
      // Flickering phone booth glow + neon sign pulse + slanted rain
      const pulse = 0.72 + Math.sin(tick * 0.08) * 0.18 + ((tick % 97 === 0) ? -0.4 : 0);
      ctx.fillStyle = `rgba(255, 58, 82, ${0.10 * pulse})`;
      ctx.fillRect(124, 360, 148, 280);
      ctx.fillStyle = `rgba(79, 195, 247, ${0.12 + Math.sin(tick * 0.05) * 0.04})`;
      ctx.fillRect(880, 368, 224, 92);
      // Rain streaks
      ctx.fillStyle = 'rgba(140, 195, 255, 0.22)';
      for (let i = 0; i < 36; i++) {
        const rx = ((i * 73 + tick * 4) % (CFG.STAGE_W - 80)) + 40;
        const ry = ((i * 59 + tick * 15) % (CFG.FLOOR_Y - 12));
        ctx.fillRect(Math.floor(rx / 3) * 3, Math.floor(ry / 3) * 3, 3, 15);
      }
    } else if (arenaId === 'rooftop') {
      // Sweeping spotlight + cyberpunk rain
      const sx = 640 + Math.sin(tick * 0.015) * 420;
      ctx.fillStyle = 'rgba(239, 122, 90, 0.06)';
      ctx.beginPath();
      ctx.moveTo(sx - 50, CFG.FLOOR_Y);
      ctx.lineTo(sx - 180, 0);
      ctx.lineTo(sx + 180, 0);
      ctx.lineTo(sx + 50, CFG.FLOOR_Y);
      ctx.fill();
      ctx.fillStyle = 'rgba(220, 140, 255, 0.2)';
      for (let i = 0; i < 32; i++) {
        const rx = ((i * 89 + tick * 6) % (CFG.STAGE_W - 80)) + 40;
        const ry = ((i * 47 + tick * 18) % (CFG.FLOOR_Y - 12));
        ctx.fillRect(Math.floor(rx / 3) * 3, Math.floor(ry / 3) * 3, 3, 18);
      }
    } else if (arenaId === 'foundry') {
      // Rising embers & molten heat flicker
      const glow = 0.09 + Math.sin(tick * 0.11) * 0.03;
      ctx.fillStyle = `rgba(255, 102, 24, ${glow})`;
      ctx.fillRect(40, CFG.FLOOR_Y - 260, CFG.STAGE_W - 80, 260);
      for (let i = 0; i < 28; i++) {
        const ex = ((i * 97 + Math.sin(tick * 0.03 + i) * 30) % (CFG.STAGE_W - 100)) + 50;
        const ey = CFG.FLOOR_Y - ((tick * 2 + i * 37) % 520);
        ctx.fillStyle = (i % 2 === 0) ? '#ffd24a' : '#ff5522';
        ctx.fillRect(Math.floor(ex / 3) * 3, Math.floor(ey / 3) * 3, 3, 3);
      }
    } else {
      // Fallen Sanctum — golden dust motes + occasional storm flash
      if (tick % 240 === 0 || tick % 240 === 3) {
        ctx.fillStyle = 'rgba(180, 220, 255, 0.18)';
        ctx.fillRect(40, 0, CFG.STAGE_W - 80, CFG.FLOOR_Y);
      }
      ctx.fillStyle = 'rgba(255, 226, 130, 0.45)';
      for (let i = 0; i < 24; i++) {
        const mx = 120 + ((i * 53 + Math.sin(tick * 0.02 + i) * 28) % 1040);
        const my = 120 + ((i * 41 + Math.cos(tick * 0.018 + i) * 24) % 480);
        ctx.fillRect(Math.floor(mx / 3) * 3, Math.floor(my / 3) * 3, 3, 3);
      }
    }
    ctx.restore();
  },
};
