// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Code-Generated 16-Bit Pixel Art Engine
// Crisp integer-grid rasterizer + automatic 1px dark ink outline +
// 16-joint articulated rigs + weapon smears + pixel-art portraits.
// ─────────────────────────────────────────────────────────────
'use strict';

const PixelArt = (() => {
  const BUF_W = 136;
  const BUF_H = 120;
  const ANCHOR_X = 68;
  const ANCHOR_Y = 104;
  const SCALE = CFG.PIXEL_SCALE || 3;

  // Color packing helper (RGBA little-endian Uint32)
  const _colCache = {};
  function packColor(hex) {
    if (!hex) return 0;
    if (_colCache[hex] !== undefined) return _colCache[hex];
    let h = hex.startsWith('#') ? hex.slice(1) : hex;
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16) & 255;
    const g = parseInt(h.slice(2, 4), 16) & 255;
    const b = parseInt(h.slice(4, 6), 16) & 255;
    const a = h.length === 8 ? (parseInt(h.slice(6, 8), 16) & 255) : 255;
    const v = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
    _colCache[hex] = v;
    return v;
  }

  class PixelBuffer {
    constructor(w, h) {
      this.w = w;
      this.h = h;
      this.buf = new Uint32Array(w * h);
      this.canvas = null;
      this.ctx = null;
      this.img = null;
      if (typeof document !== 'undefined') {
        this.canvas = document.createElement('canvas');
        this.canvas.width = w;
        this.canvas.height = h;
        this.ctx = this.canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;
        this.img = this.ctx.createImageData(w, h);
      }
    }

    clear() {
      this.buf.fill(0);
    }

    px(x, y, c) {
      const ix = x | 0;
      const iy = y | 0;
      if (ix < 0 || ix >= this.w || iy < 0 || iy >= this.h) return;
      this.buf[iy * this.w + ix] = c;
    }

    rect(x, y, w, h, c) {
      const x0 = Math.max(0, Math.round(x));
      const y0 = Math.max(0, Math.round(y));
      const x1 = Math.min(this.w, Math.round(x + w));
      const y1 = Math.min(this.h, Math.round(y + h));
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * this.w;
        for (let xx = x0; xx < x1; xx++) this.buf[row + xx] = c;
      }
    }

    line(x0, y0, x1, y1, c, thickness) {
      let ix0 = Math.round(x0), iy0 = Math.round(y0);
      const ix1 = Math.round(x1), iy1 = Math.round(y1);
      const dx = Math.abs(ix1 - ix0), dy = Math.abs(iy1 - iy0);
      const sx = ix0 < ix1 ? 1 : -1, sy = iy0 < iy1 ? 1 : -1;
      let err = dx - dy;
      const t = thickness || 1;
      while (true) {
        if (t <= 1) this.px(ix0, iy0, c);
        else this.rect(ix0 - (t >> 1), iy0 - (t >> 1), t, t, c);
        if (ix0 === ix1 && iy0 === iy1) break;
        const e2 = err * 2;
        if (e2 > -dy) { err -= dy; ix0 += sx; }
        if (e2 < dx) { err += dx; iy0 += sy; }
      }
    }

    // Shaded pixel ellipse with crisp top-left highlight & bottom-right shadow
    ellipse(cx, cy, rx, ry, cMain, cHi, cSh) {
      const x0 = Math.max(0, Math.floor(cx - rx));
      const x1 = Math.min(this.w - 1, Math.ceil(cx + rx));
      const y0 = Math.max(0, Math.floor(cy - ry));
      const y1 = Math.min(this.h - 1, Math.ceil(cy + ry));
      const invRx2 = 1 / Math.max(0.5, rx * rx);
      const invRy2 = 1 / Math.max(0.5, ry * ry);
      for (let y = y0; y <= y1; y++) {
        const dy = y - cy;
        const row = y * this.w;
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx;
          const d = dx * dx * invRx2 + dy * dy * invRy2;
          if (d <= 1.0) {
            let c = cMain;
            if (cHi && (dx * -0.5 + dy * -0.85) > rx * 0.25) c = cHi;
            else if (cSh && (dx * 0.5 + dy * 0.85) > rx * 0.28) c = cSh;
            this.buf[row + x] = c;
          }
        }
      }
    }

    // Shaded pixel limb capsule (segment p0→p1 with radius r)
    capsule(x0, y0, x1, y1, r, cMain, cHi, cSh) {
      const minX = Math.max(0, Math.floor(Math.min(x0, x1) - r - 1));
      const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1) + r + 1));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1) - r - 1));
      const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1) + r + 1));
      const vx = x1 - x0, vy = y1 - y0;
      const len2 = vx * vx + vy * vy;
      const r2 = r * r;
      for (let y = minY; y <= maxY; y++) {
        const row = y * this.w;
        for (let x = minX; x <= maxX; x++) {
          let t = 0;
          if (len2 > 0.001) {
            t = ((x - x0) * vx + (y - y0) * vy) / len2;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
          }
          const px = x0 + vx * t;
          const py = y0 + vy * t;
          const dx = x - px, dy = y - py;
          if (dx * dx + dy * dy <= r2) {
            let c = cMain;
            if (cHi && (dx * -0.45 + dy * -0.85) > r * 0.32) c = cHi;
            else if (cSh && (dx * 0.45 + dy * 0.85) > r * 0.34) c = cSh;
            this.buf[row + x] = c;
          }
        }
      }
    }

    // 4-neighbor crisp 1px dark arcade outline pass
    applyOutline(outColor) {
      const w = this.w, h = this.h, b = this.buf;
      const copy = new Uint32Array(b);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          if (copy[row + x] !== 0) continue;
          if (copy[row + x - 1] || copy[row + x + 1] || copy[row - w + x] || copy[row + w + x]) {
            b[row + x] = outColor;
          }
        }
      }
    }

    // Whole-sprite tint modes (hit flash, KO silhouette, armor gold, electric, ghost)
    applyTint(mode) {
      const b = this.buf;
      if (mode === 'white' || mode === 'silhouette') {
        const c = packColor('#ffffff');
        for (let i = 0; i < b.length; i++) if (b[i]) b[i] = c;
      } else if (mode === 'gold') {
        const c = packColor('#ffd84d');
        for (let i = 0; i < b.length; i++) {
          if (b[i]) b[i] = ((i % 2) === 0) ? c : b[i];
        }
      } else if (mode === 'electric') {
        const c1 = packColor('#78faff'), c2 = packColor('#ffffff');
        for (let i = 0; i < b.length; i++) {
          if (b[i]) b[i] = ((i * 7) % 5 === 0) ? c2 : ((i % 2 === 0) ? c1 : b[i]);
        }
      } else if (mode === 'rampage') {
        const c = packColor('#ff3850');
        for (let i = 0; i < b.length; i++) {
          if (b[i] && (i % 5 === 0)) b[i] = c;
        }
      }
    }

    flush() {
      if (!this.ctx || !this.img) return null;
      const u32 = new Uint32Array(this.img.data.buffer);
      u32.set(this.buf);
      this.ctx.putImageData(this.img, 0, 0);
      return this.canvas;
    }
  }

  const mainBuf = new PixelBuffer(BUF_W, BUF_H);
  const portraitCache = {};

  // Character pixel-art palettes
  const PAL = {
    brawler: {
      skin: packColor('#d9a482'), skinHi: packColor('#f0c2a0'), skinSh: packColor('#a67054'),
      jacket: packColor('#1e202b'), jacketHi: packColor('#363b4f'), jacketSh: packColor('#11121a'),
      red: packColor('#d82436'), redHi: packColor('#ff4f5e'), redSh: packColor('#8c1220'),
      metal: packColor('#7c879c'), metalHi: packColor('#b8c4d9'), metalSh: packColor('#485063'),
      pants: packColor('#1a1c24'), pantsHi: packColor('#2f3342'), pantsSh: packColor('#0e1016'),
      hair: packColor('#1c171c'), hairHi: packColor('#362c36'),
      boot: packColor('#171820'), bootHi: packColor('#343646'),
      silver: packColor('#d2dbe8'), glow: packColor('#ff2c42'), cyan: packColor('#5ce1ff'),
      outline: packColor('#090810'),
    },
    vesper: {
      skin: packColor('#ebd1c3'), skinHi: packColor('#fae8dd'), skinSh: packColor('#bfa092'),
      coat: packColor('#1c1a24'), coatHi: packColor('#332e42'), coatSh: packColor('#0f0e16'),
      top: packColor('#251d2e'), topHi: packColor('#3f314e'),
      accent: packColor('#ef7a5a'), accentHi: packColor('#ffa588'),
      hair: packColor('#15131c'), hairHi: packColor('#312c42'),
      tights: packColor('#2b2638'), tightsSh: packColor('#1a1724'),
      boot: packColor('#16141d'), bootHi: packColor('#3b354a'),
      blade: packColor('#dce8f7'), bladeHi: packColor('#ffffff'), bladeSh: packColor('#7b90ab'),
      gun: packColor('#323745'), gunHi: packColor('#5c667d'),
      outline: packColor('#090810'),
    },
    xamora: {
      skin: packColor('#e4b89a'), skinHi: packColor('#f6d3ba'), skinSh: packColor('#b5856a'),
      armor: packColor('#e8edf8'), armorHi: packColor('#ffffff'), armorSh: packColor('#a9b6d4'),
      gold: packColor('#f5c43d'), goldHi: packColor('#fff199'), goldSh: packColor('#b07d1c'),
      blue: packColor('#2b6cd6'), blueHi: packColor('#59a6ff'), blueSh: packColor('#1a3d85'),
      hair: packColor('#f0c854'), hairHi: packColor('#fff0a6'), hairSh: packColor('#b88924'),
      wing: packColor('#f4f8ff'), wingHi: packColor('#ffffff'), wingSh: packColor('#b8cbe8'),
      cyan: packColor('#5ce6ff'), cyanHi: packColor('#d8fbff'),
      staff: packColor('#9db2cf'), staffHi: packColor('#eef6ff'),
      outline: packColor('#0c0c18'),
    },
    giiiooo: {
      skin: packColor('#c9926c'), skinHi: packColor('#e3b08a'), skinSh: packColor('#916142'),
      cap: packColor('#cfc2a5'), capHi: packColor('#ebe1c8'), capSh: packColor('#96886c'),
      wire: packColor('#5c6473'), wireHi: packColor('#98a3b8'),
      hair: packColor('#16141a'), hairHi: packColor('#2f2b38'),
      tee: packColor('#191a22'), teeHi: packColor('#303342'), teeSh: packColor('#0d0e14'),
      print: packColor('#d8dee8'),
      pants: packColor('#1c1e26'), pantsHi: packColor('#313646'), pantsSh: packColor('#0f1117'),
      shoe: packColor('#e8ecf2'), shoeSh: packColor('#99a4b8'),
      gold: packColor('#ffd24a'), tape: packColor('#eef2f8'), green: packColor('#7ee08a'),
      outline: packColor('#08080e'),
    },
    blackwill: {
      skin: packColor('#b87c5a'), skinHi: packColor('#d49a76'), skinSh: packColor('#7f4e34'),
      hoodie: packColor('#1a1b22'), hoodieHi: packColor('#2f3240'), hoodieSh: packColor('#0e0f15'),
      beanie: packColor('#15161c'), beanieHi: packColor('#2c2f3b'),
      shades: packColor('#eef4fc'), shadesSh: packColor('#9aa8be'),
      beard: packColor('#151318'), beardHi: packColor('#2d2933'),
      red: packColor('#d62828'), redHi: packColor('#ff5544'),
      silver: packColor('#cfd8e6'), silverSh: packColor('#7a8599'),
      pants: packColor('#1d2029'), pantsHi: packColor('#333847'), pantsSh: packColor('#101218'),
      blade: packColor('#bfc9d9'), bladeHi: packColor('#f0f6ff'), bladeSh: packColor('#6b778c'),
      saw: packColor('#e86820'), sawHi: packColor('#ff9d44'), sawSh: packColor('#9c380e'),
      strap: packColor('#3d322b'),
      outline: packColor('#08070d'),
    },
  };

  function lerp(a, b, t) { return a + (b - a) * t; }

  // ── Articulated Pose Solver ─────────────────────────────────
  // Returns joint positions in sprite-pixel space relative to anchor (0, 0) = ground between feet.
  // Facing right (+x forward, -y up). Standing head is around y = -52.
  function solvePose(f, tick) {
    const state = f.state || 'idle';
    const sf = f.stateFrame || 0;
    const move = f.move;
    const anim = move ? (move.anim || f.moveName) : state;
    const charId = f.char ? f.char.id : 'brawler';

    // Default fighter stance (coiled athletic guard)
    const p = {
      hipX: 0, hipY: -26,
      chestX: 1, chestY: -40,
      headX: 2, headY: -50,
      lFootX: -9, lFootY: -1,
      rFootX: 9, rFootY: -1,
      lKneeX: -7, lKneeY: -13,
      rKneeX: 8, rKneeY: -13,
      bShX: -4, bShY: -39,
      bElbX: 1, bElbY: -33,
      bHandX: 10, bHandY: -38,
      fShX: 5, fShY: -39,
      fElbX: 8, fElbY: -33,
      fHandX: 15, fHandY: -41,
      bodyRot: 0,
      weapon: null,
      weaponAngle: 0,
      weaponLen: 0,
      wingSpread: 0.25,
      smear: null,
      muzzle: null,
    };

    // Character idle flavor
    if (state === 'idle') {
      const bob = Math.sin(tick * (charId === 'giiiooo' ? 0.22 : 0.12));
      const sway = charId === 'giiiooo' ? Math.sin(tick * 0.16) * 2.5 : Math.sin(tick * 0.08) * 1;
      p.hipY += bob * 1.4;
      p.chestY += bob * 1.8;
      p.headY += bob * 1.8;
      p.chestX += sway;
      p.headX += sway * 1.1;
      p.fHandX += sway + Math.cos(tick * 0.14) * 1.5;
      p.fHandY += bob * 1.8;
      p.bHandY += bob * 1.5;
      if (charId === 'vesper') {
        p.weapon = 'knife'; p.weaponAngle = -0.35;
      } else if (charId === 'xamora') {
        p.weapon = 'staff'; p.weaponAngle = -1.25; p.wingSpread = 0.4 + bob * 0.1;
      } else if (charId === 'blackwill') {
        p.weapon = 'machete'; p.weaponAngle = 0.7;
        p.lFootX = -11; p.rFootX = 11;
      }
      return p;
    }

    if (state === 'walk' || state === 'run') {
      const fast = state === 'run';
      const ph = tick * (fast ? 0.42 : 0.24);
      const stride = fast ? 14 : 9;
      const lift = fast ? 6 : 3.5;
      const lean = fast ? 7 : 3;
      p.hipY = fast ? -23 + Math.abs(Math.sin(ph)) * 2 : -25 + Math.abs(Math.sin(ph)) * 1.5;
      p.chestX = lean; p.chestY = p.hipY - 13;
      p.headX = lean + 2; p.headY = p.chestY - 9;
      p.lFootX = Math.sin(ph) * stride;
      p.lFootY = -1 - Math.max(0, Math.cos(ph)) * lift;
      p.rFootX = -Math.sin(ph) * stride;
      p.rFootY = -1 - Math.max(0, -Math.cos(ph)) * lift;
      p.lKneeX = (p.hipX + p.lFootX) * 0.5 + 3; p.lKneeY = (p.hipY + p.lFootY) * 0.5;
      p.rKneeX = (p.hipX + p.rFootX) * 0.5 + 3; p.rKneeY = (p.hipY + p.rFootY) * 0.5;
      p.fHandX = lean + 10 + Math.cos(ph) * (fast ? 7 : 4);
      p.fHandY = p.chestY + 2 - Math.sin(ph) * 4;
      p.bHandX = lean - 3 - Math.cos(ph) * (fast ? 7 : 4);
      p.bHandY = p.chestY + 3 + Math.sin(ph) * 4;
      if (charId === 'vesper') { p.weapon = 'knife'; p.weaponAngle = fast ? 2.4 : -0.2; }
      if (charId === 'xamora') { p.weapon = 'staff'; p.weaponAngle = -0.9; p.wingSpread = fast ? 0.85 : 0.45; }
      if (charId === 'blackwill') { p.weapon = 'machete'; p.weaponAngle = 0.85; }
      return p;
    }

    if (state === 'crouch' || state === 'prejump' || state === 'land') {
      p.hipY = -16; p.chestX = 3; p.chestY = -28; p.headX = 5; p.headY = -37;
      p.lFootX = -10; p.rFootX = 11;
      p.lKneeX = -3; p.lKneeY = -9; p.rKneeX = 13; p.rKneeY = -9;
      p.fHandX = 14; p.fHandY = -28; p.bHandX = 8; p.bHandY = -26;
      if (charId === 'vesper') { p.weapon = 'knife'; p.weaponAngle = -0.1; }
      if (charId === 'xamora') { p.weapon = 'staff'; p.weaponAngle = -0.6; p.wingSpread = 0.6; }
      if (charId === 'blackwill') { p.weapon = 'machete'; p.weaponAngle = 0.4; }
      return p;
    }

    if (state === 'air') {
      const rising = (f.vy || 0) < 0;
      p.hipY = -28; p.chestX = rising ? 2 : 0; p.chestY = -42; p.headX = 3; p.headY = -52;
      p.lFootX = -9; p.lFootY = rising ? -11 : -6;
      p.rFootX = 10; p.rFootY = rising ? -15 : -8;
      p.lKneeX = -4; p.lKneeY = -18; p.rKneeX = 11; p.rKneeY = -20;
      p.fHandX = 13; p.fHandY = rising ? -46 : -39;
      p.bHandX = -8; p.bHandY = rising ? -44 : -46;
      p.wingSpread = f.gliding ? 1.25 : 0.95;
      if (charId === 'vesper') { p.weapon = 'knife'; p.weaponAngle = -0.5; }
      if (charId === 'xamora') { p.weapon = 'staff'; p.weaponAngle = -0.4; }
      if (charId === 'blackwill') { p.weapon = 'machete'; p.weaponAngle = 0.3; }
      return p;
    }

    if (state === 'backdash' || state === 'backroll' || state === 'wakeuproll' || state === 'kipup') {
      p.hipX = -4; p.hipY = state === 'backdash' ? -24 : -18;
      p.chestX = -9; p.chestY = p.hipY - 12; p.headX = -11; p.headY = p.chestY - 9;
      p.lFootX = -13; p.lFootY = -5; p.rFootX = 8; p.rFootY = -2;
      p.fHandX = 5; p.fHandY = p.chestY + 2; p.bHandX = -14; p.bHandY = p.chestY + 5;
      if (state === 'backroll' || state === 'wakeuproll') {
        p.bodyRot = -(sf * 0.45);
      }
      return p;
    }

    if (state === 'blockstun') {
      p.hipX = -3; p.hipY = f.crouching ? -17 : -25;
      p.chestX = -4; p.chestY = p.hipY - 13; p.headX = -3; p.headY = p.chestY - 9;
      p.fHandX = 9; p.fHandY = p.chestY - 4; p.fElbX = 7; p.fElbY = p.chestY + 4;
      p.bHandX = 6; p.bHandY = p.chestY - 6; p.bElbX = 4; p.bElbY = p.chestY + 3;
      return p;
    }

    if (state === 'hitstun' || state === 'parried' || state === 'countered' || state === 'electrified') {
      const j = state === 'electrified' ? ((tick & 1) ? 3 : -3) : 0;
      p.hipX = -4 + j; p.hipY = -25;
      p.chestX = -10 + j; p.chestY = -38;
      p.headX = -14 + j; p.headY = -48;
      p.fHandX = -2; p.fHandY = -30; p.bHandX = -15; p.bHandY = -34;
      p.lFootX = -11; p.rFootX = 8;
      return p;
    }

    if (state === 'gassed' || state === 'crumple') {
      const kneel = state === 'crumple' && f.crumpleKind === 'kneel';
      const pant = Math.sin(tick * 0.35) * 1.5;
      p.hipY = kneel ? -12 : -21;
      p.chestX = 7; p.chestY = p.hipY - 9 + pant;
      p.headX = 12; p.headY = p.chestY - 6 + pant;
      p.lFootX = -10; p.lFootY = -1;
      p.rFootX = 6; p.rFootY = -1;
      p.lKneeX = kneel ? -4 : -5; p.lKneeY = kneel ? -2 : -10;
      p.rKneeX = 9; p.rKneeY = kneel ? -8 : -11;
      p.fHandX = 10; p.fHandY = p.hipY + 4;
      p.bHandX = 5; p.bHandY = p.hipY + 5;
      return p;
    }

    if (state === 'launched' || state === 'fallheavy' || state === 'thrown' || state === 'suplexed') {
      p.hipY = -24; p.chestX = -12; p.chestY = -28; p.headX = -22; p.headY = -30;
      p.lFootX = 14; p.lFootY = -18; p.rFootX = 17; p.rFootY = -26;
      p.lKneeX = 7; p.lKneeY = -20; p.rKneeX = 9; p.rKneeY = -24;
      p.fHandX = -14; p.fHandY = -40; p.bHandX = -6; p.bHandY = -14;
      if (state === 'launched' && !f.sideSpikeFrames) p.bodyRot = Math.sin(sf * 0.25) * 0.45;
      return p;
    }

    if (state === 'wallsplat') {
      p.hipX = -6; p.hipY = -26; p.chestX = -8; p.chestY = -40; p.headX = -5; p.headY = -50;
      p.fHandX = -10; p.fHandY = -52; p.bHandX = -10; p.bHandY = -30;
      p.lFootX = -6; p.lFootY = -8; p.rFootX = -2; p.rFootY = -10;
      return p;
    }

    if (state === 'downed' || state === 'gppinned' || state === 'ko') {
      p.hipX = 0; p.hipY = -6;
      p.chestX = -14; p.chestY = -7;
      p.headX = -24; p.headY = -8;
      p.lKneeX = 10; p.lKneeY = -7; p.rKneeX = 12; p.rKneeY = -5;
      p.lFootX = 22; p.lFootY = -3; p.rFootX = 24; p.rFootY = -2;
      p.fHandX = -10; p.fHandY = -2; p.bHandX = -18; p.bHandY = -2;
      p.wingSpread = 0.1;
      return p;
    }

    if (state === 'getup') {
      const k = Math.min(1, sf / Math.max(1, CFG.GETUP_FRAMES));
      p.hipY = lerp(-8, -26, k);
      p.chestX = lerp(-10, 2, k); p.chestY = lerp(-12, -40, k);
      p.headX = lerp(-16, 3, k); p.headY = lerp(-16, -50, k);
      p.lFootX = -8; p.rFootX = 9;
      return p;
    }

    if (state === 'clinch' || state === 'clinched' || state === 'clinchgrab' || state === 'sawgrab' || state === 'sawgrabbed') {
      const isAtt = state === 'clinch' || state === 'clinchgrab' || state === 'sawgrab';
      p.chestX = isAtt ? 6 : -3; p.headX = isAtt ? 8 : -5;
      p.fHandX = isAtt ? 20 : 12; p.fHandY = -40;
      p.bHandX = isAtt ? 17 : 10; p.bHandY = -36;
      if (state === 'sawgrab') { p.weapon = 'saw'; p.weaponAngle = 0.05; }
      return p;
    }

    if (state === 'throw' || state === 'suplexthrow') {
      const k = Math.min(1, sf / 24);
      if (state === 'suplexthrow') {
        // Dramatic German Suplex backward bridge!
        const arch = Math.sin(k * Math.PI);
        p.hipY = -25 - arch * 8;
        p.chestX = -arch * 16; p.chestY = -36 + arch * 12;
        p.headX = -arch * 24; p.headY = -44 + arch * 24;
        p.fHandX = p.chestX - 6; p.fHandY = p.chestY - 6;
        p.bHandX = p.chestX - 4; p.bHandY = p.chestY - 4;
      } else {
        p.chestX = lerp(8, -10, k); p.headX = lerp(10, -12, k);
        p.fHandX = lerp(20, -16, k); p.fHandY = lerp(-36, -46, k);
      }
      return p;
    }

    if (state === 'gpmount') {
      const slam = (sf % 12) < 6;
      p.hipY = -14; p.chestX = 5; p.chestY = slam ? -26 : -31;
      p.headX = 7; p.headY = p.chestY - 9;
      p.lKneeX = -6; p.lKneeY = -3; p.rKneeX = 8; p.rKneeY = -3;
      p.fHandX = slam ? 12 : 4; p.fHandY = slam ? -8 : -44;
      p.bHandX = slam ? 4 : 12; p.bHandY = slam ? -40 : -10;
      return p;
    }

    if (state === 'superstart' || state === 'supercombo' || state === 'swordfinish') {
      p.hipY = -24; p.chestX = 5; p.chestY = -39; p.headX = 6; p.headY = -49;
      p.wingSpread = 1.4;
      if (f.superKind === 'cannon' || f.superKind === 'beam') {
        p.fHandX = 24; p.fHandY = -40; p.bHandX = 18; p.bHandY = -38;
        p.weapon = f.superKind === 'beam' ? 'beam' : 'cannon';
      } else if (f.superKind === 'scorched') {
        p.fHandX = 22; p.fHandY = -41; p.bHandX = 14; p.bHandY = -37;
        p.weapon = f.scorchedRocket ? 'rocket' : 'mgl';
      } else if (f.superKind === 'climax') {
        p.fHandX = 22; p.fHandY = -40 + Math.sin(tick * 0.8) * 6;
        p.bHandX = -18; p.bHandY = -40 - Math.sin(tick * 0.8) * 6;
        p.weapon = 'dualpistol';
      } else if (f.superKind === 'wrath') {
        p.fHandX = 6; p.fHandY = -58; p.bHandX = -4; p.bHandY = -54;
        p.weapon = 'staff'; p.weaponAngle = -Math.PI / 2;
      } else if (state === 'swordfinish') {
        const sw = Math.sin(sf * 0.45);
        p.fHandX = 18 + sw * 10; p.fHandY = -42 - sw * 10;
        p.weapon = 'sword'; p.weaponAngle = sw * 1.1;
        p.smear = { type: 'arc', color: '#6eeeff' };
      } else {
        p.fHandX = 24; p.fHandY = -42; p.bHandX = -6; p.bHandY = -36;
      }
      return p;
    }

    // ── ATTACK POSES (Startup → Active Extension → Recovery) ──
    const st = move ? (move.startup || 4) : 4;
    const act = move ? Math.min(24, move.active || 4) : 4;
    const rec = move ? (move.recovery || 10) : 10;
    let ext = 0;
    if (sf < st) {
      ext = -0.35 * (sf / Math.max(1, st)); // windup pull-back
    } else if (sf < st + act) {
      ext = 1.0; // crisp full impact extension
    } else {
      const rt = Math.min(1, (sf - st - act) / Math.max(1, rec));
      ext = 1.0 - rt;
    }

    // Determine weapon held during attack
    if (move && move.weapon) p.weapon = move.weapon;
    else if (charId === 'vesper') p.weapon = move && move.gun ? 'pistol' : 'knife';
    else if (charId === 'xamora') p.weapon = 'staff';
    else if (charId === 'blackwill' && move && move.kind === 'punch') p.weapon = 'machete';

    if (anim === 'upuzi' || anim === 'airuzi') p.weapon = 'uzi';
    if (anim === 'rifleaim') p.weapon = 'rifle';
    if (anim === 'shotgun') p.weapon = 'shotgun';
    if (anim === 'grenadetoss' || anim === 'airfrag') p.weapon = 'grenade';
    if (anim === 'molotovtoss') p.weapon = 'molotov';

    // Crouch attacks
    if (move && move.crouching) {
      p.hipY = -16; p.chestY = -28; p.headY = -37;
      p.lKneeX = -3; p.lKneeY = -8; p.rKneeX = 11; p.rKneeY = -9;
    }

    // Specific expressive strike families
    if (anim === 'uppercut' || anim === 'flyuppercut' || anim === 'risinghook' || anim === 'risingslash' || anim === 'ripperupper' || anim === 'slashup' || anim === 'staffrise') {
      p.chestX = 4 + ext * 5; p.headX = 5 + ext * 4;
      p.fHandX = 10 + ext * 10; p.fHandY = lerp(-30, -64, Math.max(0, ext));
      p.fElbX = 10 + ext * 6; p.fElbY = lerp(-28, -50, Math.max(0, ext));
      p.bHandX = -4; p.bHandY = -34;
      p.weaponAngle = -1.25;
      if (ext > 0.7) p.smear = { type: 'up', color: f.char.accent };
    } else if (anim === 'axekick' || anim === 'staffslam' || anim === 'cleave' || anim === 'executioner' || anim === 'sawswing') {
      // Overhead windup high → smash down!
      const high = sf < st;
      if (anim === 'axekick') {
        p.rFootX = high ? 6 : 28 * Math.max(0, ext);
        p.rFootY = high ? -62 : lerp(-58, -8, Math.max(0, ext));
        p.rKneeX = high ? 8 : 16; p.rKneeY = high ? -44 : -22;
        p.chestX = high ? -6 : 8 * ext;
      } else {
        p.chestX = high ? -5 : 10 * ext;
        p.fHandX = high ? -4 : 26 * ext;
        p.fHandY = high ? -62 : lerp(-56, -14, Math.max(0, ext));
        p.bHandX = p.fHandX - 4; p.bHandY = p.fHandY + 2;
        p.weaponAngle = high ? -2.2 : 0.75;
      }
      if (ext > 0.7) p.smear = { type: 'down', color: f.char.accent };
    } else if (anim === 'sweep' || anim === 'slidetackle' || anim === 'staffsweeplow' || anim === 'anklflick' || anim === 'dashslide') {
      p.hipY = -11; p.chestX = -6; p.chestY = -20; p.headX = -8; p.headY = -29;
      p.lFootX = -10; p.lFootY = -2;
      p.rFootX = 10 + ext * 26; p.rFootY = -3;
      p.rKneeX = 8 + ext * 12; p.rKneeY = -6;
      p.fHandX = 6 + ext * 16; p.fHandY = -12;
      p.weaponAngle = 0.25;
    } else if (anim === 'frontkick' || anim === 'legkick' || anim === 'calfkick' || anim === 'sidekick' || anim === 'footjab' || anim === 'footjab2' || anim === 'shinrain' || anim === 'slidekick' || anim === 'boot' || anim === 'soccer' || anim === 'curbstomp' || anim === 'dashkick') {
      const rapid = anim === 'shinrain' ? Math.sin(sf * 1.4) * 5 : 0;
      const low = anim === 'legkick' || anim === 'calfkick' || anim === 'slidekick' || anim === 'soccer' || anim === 'curbstomp';
      p.chestX = -4 - ext * 3; p.headX = -4 - ext * 3;
      p.rFootX = 10 + ext * 24 + rapid;
      p.rFootY = low ? -12 - ext * 8 : -24 - ext * 14 + rapid * 0.5;
      p.rKneeX = 8 + ext * 12; p.rKneeY = (p.hipY + p.rFootY) * 0.5;
      p.fHandX = 6; p.fHandY = -36; p.bHandX = -8; p.bHandY = -34;
      if (ext > 0.7) p.smear = { type: 'stab', color: f.char.accent };
    } else if (anim === 'backkick' || anim === 'tornado' || anim === 'whipkick' || anim === 'snaplift' || anim === 'bicyclekick' || anim === 'scissorkick') {
      p.chestX = -7; p.headX = -6;
      p.rFootX = 12 + ext * 26;
      p.rFootY = (anim === 'snaplift' || anim === 'bicyclekick' || anim === 'scissorkick') ? -46 - ext * 12 : -36 - ext * 8;
      p.rKneeX = 8 + ext * 12; p.rKneeY = p.rFootY + 6;
      if (anim === 'scissorkick') p.bodyRot = -0.7;
      if (ext > 0.7) p.smear = { type: 'arc', color: f.char.accent };
    } else if (anim === 'flyknee' || anim === 'divekick' || anim === 'elbowdrop' || anim === 'sawplunge' || anim === 'dropkick' || anim === 'stompdive' || anim === 'jetkick' || anim === 'superman') {
      p.hipY = -26; p.chestX = 8; p.chestY = -38; p.headX = 11; p.headY = -47;
      if (anim === 'superman' || anim === 'elbowdrop') {
        p.fHandX = 28; p.fHandY = anim === 'elbowdrop' ? -20 : -36;
        p.rFootX = -14; p.rFootY = -18; p.lFootX = -8; p.lFootY = -12;
      } else if (anim === 'flyknee') {
        p.rKneeX = 20; p.rKneeY = -28; p.rFootX = 10; p.rFootY = -14;
        p.lFootX = -14; p.lFootY = -12;
      } else {
        p.rFootX = 22; p.rFootY = -10; p.rKneeX = 12; p.rKneeY = -18;
        p.lFootX = -10; p.lFootY = -18;
      }
      if (anim === 'sawplunge') { p.weapon = 'saw'; p.weaponAngle = 1.45; p.fHandX = 10; p.fHandY = -18; }
      p.smear = { type: 'stab', color: f.char.accent };
    } else if (anim === 'pistolaim' || anim === 'shotgun' || anim === 'rifleaim' || anim === 'upuzi' || anim === 'airuzi') {
      p.chestX = -2; p.headX = 0;
      const up = anim === 'upuzi';
      p.fHandX = up ? 10 : 22; p.fHandY = up ? -56 : (move && move.crouching ? -28 : -40);
      p.bHandX = up ? 6 : 14; p.bHandY = p.fHandY + 2;
      p.weaponAngle = up ? -1.45 : 0;
      if (sf >= st && sf < st + act + 2) p.muzzle = { x: p.fHandX + (up ? 2 : 12), y: p.fHandY + (up ? -10 : -1) };
    } else if (anim === 'staffvert') {
      p.fHandX = 12; p.fHandY = -44; p.bHandX = 12; p.bHandY = -28;
      p.weapon = 'staff'; p.weaponAngle = -Math.PI / 2; p.weaponLen = 84;
      p.wingSpread = 1.25;
    } else if (anim === 'staffthrust' || anim === 'staffswing' || anim === 'staffspin') {
      p.chestX = 5 + ext * 5; p.fHandX = 16 + ext * 12; p.fHandY = -39;
      p.bHandX = 6 + ext * 6; p.bHandY = -36;
      p.weapon = 'staff';
      p.weaponAngle = anim === 'staffspin' ? sf * 0.65 : (anim === 'staffswing' ? -0.3 + ext * 0.5 : 0);
      p.weaponLen = anim === 'staffthrust' ? (36 + ext * 44) : 44;
      if (ext > 0.7) p.smear = { type: anim === 'staffspin' ? 'wide' : 'stab', color: '#ffd24a' };
    } else if (anim === 'machinegun' || anim === 'dempsey') {
      const alt = Math.sin(sf * 1.6);
      const bob = anim === 'dempsey' ? Math.cos(sf * 0.9) * 5 : 0;
      p.chestX = 7 + bob * 0.5; p.headX = 9 + bob * 0.7; p.headY = -48 + Math.abs(bob) * 0.5;
      p.fHandX = 16 + alt * 12; p.fHandY = -40 + alt * 3;
      p.bHandX = 16 - alt * 12; p.bHandY = -38 - alt * 3;
      p.smear = { type: 'stab', color: f.char.accent };
    } else {
      // Standard punches, hooks, overhands, backfists, knife slashes, machete chops, saw sweep
      const heavy = anim === 'overhand' || anim === 'hook' || anim === 'haymaker' || anim === 'goverhand' || anim === 'backfist' || anim === 'spinelbow' || anim === 'sawsweep';
      p.chestX = 3 + ext * (heavy ? 10 : 6);
      p.headX = 4 + ext * (heavy ? 7 : 4);
      p.fHandX = 10 + ext * (heavy ? 24 : 20);
      p.fHandY = (move && move.crouching) ? -27 : (heavy ? -43 : -41);
      p.fElbX = (p.fShX + p.fHandX) * 0.5;
      p.fElbY = p.fHandY + (heavy ? -2 : 2);
      p.bHandX = 2 - ext * 6; p.bHandY = p.chestY + 3;
      p.weaponAngle = ext > 0 ? 0.15 : -1.1;
      if (ext > 0.7) p.smear = { type: heavy ? 'arc' : 'stab', color: f.char.accent };
    }

    return p;
  }

  // ── Draw Character Into PixelBuffer ─────────────────────────
  function drawCharacterToBuffer(pb, f, tick, tintMode) {
    pb.clear();
    const charId = f.char ? f.char.id : 'brawler';
    const pal = PAL[charId] || PAL.brawler;
    const p = solvePose(f, tick);
    const ox = ANCHOR_X;
    const oy = ANCHOR_Y;

    // Optional rotation around hip for tumbling / rolls / scissor kick
    const rot = p.bodyRot || 0;
    const cosR = rot ? Math.cos(rot) : 1;
    const sinR = rot ? Math.sin(rot) : 0;
    const tx = (x, y) => {
      if (!rot) return ox + x;
      const dx = x - p.hipX, dy = y - p.hipY;
      return ox + p.hipX + dx * cosR - dy * sinR;
    };
    const ty = (x, y) => {
      if (!rot) return oy + y;
      const dx = x - p.hipX, dy = y - p.hipY;
      return oy + p.hipY + dx * sinR + dy * cosR;
    };

    // Scale limb thickness by character archetype
    const bulk = charId === 'blackwill' ? 1.24 : charId === 'xamora' ? 1.04 : charId === 'vesper' ? 0.88 : charId === 'giiiooo' ? 0.94 : 1.05;

    // 1. Xamora's Back Angelic Wing (drawn behind body)
    if (charId === 'xamora') {
      const sp = p.wingSpread;
      const wx = tx(p.chestX - 5, p.chestY);
      const wy = ty(p.chestX - 5, p.chestY);
      for (let i = 0; i < 4; i++) {
        const ang = -2.35 - i * 0.24 - sp * 0.35;
        const len = (18 + sp * 14) - i * 2.8;
        const fx = wx + Math.cos(ang) * len;
        const fy = wy + Math.sin(ang) * len;
        pb.capsule(wx, wy + i * 2, fx, fy, 2.6 - i * 0.3, pal.wing, pal.wingHi, pal.wingSh);
      }
      // Secondary wing silhouette
      for (let i = 0; i < 3; i++) {
        const ang = -1.75 - i * 0.22 + sp * 0.25;
        const len = (14 + sp * 10) - i * 2;
        pb.capsule(wx + 2, wy - 1 + i * 2, wx + Math.cos(ang) * len, wy + Math.sin(ang) * len, 2.2, pal.wingSh, pal.wing, pal.blue);
      }
    }

    // 2. Andromeda's Flowing Trenchcoat Back Tail
    if (charId === 'vesper') {
      const sway = Math.sin(tick * 0.16) * 2.2 - (f.vx || 0) * 0.4;
      pb.capsule(tx(p.hipX - 4, p.hipY), ty(p.hipX - 4, p.hipY), tx(p.hipX - 11 + sway, p.hipY + 19), ty(p.hipX - 11 + sway, p.hipY + 19), 4.2, pal.coat, pal.coatHi, pal.coatSh);
      pb.capsule(tx(p.hipX - 1, p.hipY), ty(p.hipX - 1, p.hipY), tx(p.hipX - 5 + sway * 0.6, p.hipY + 18), ty(p.hipX - 5 + sway * 0.6, p.hipY + 18), 3.4, pal.coatSh, pal.coat, pal.coatSh);
    }

    // 3. Back Arm (for MEKA this is his iconic GUNMETAL CYBORG ARM!)
    const bArmMain = charId === 'brawler' ? pal.metal : (charId === 'vesper' ? pal.coat : charId === 'xamora' ? pal.skin : charId === 'blackwill' ? pal.hoodie : pal.skin);
    const bArmHi = charId === 'brawler' ? pal.metalHi : (charId === 'vesper' ? pal.coatHi : charId === 'xamora' ? pal.skinHi : charId === 'blackwill' ? pal.hoodieHi : pal.skinHi);
    const bArmSh = charId === 'brawler' ? pal.metalSh : (charId === 'vesper' ? pal.coatSh : charId === 'xamora' ? pal.skinSh : charId === 'blackwill' ? pal.hoodieSh : pal.skinSh);
    pb.capsule(tx(p.bShX, p.bShY), ty(p.bShX, p.bShY), tx(p.bElbX, p.bElbY), ty(p.bElbX, p.bElbY), 3.0 * bulk, bArmMain, bArmHi, bArmSh);
    pb.capsule(tx(p.bElbX, p.bElbY), ty(p.bElbX, p.bElbY), tx(p.bHandX, p.bHandY), ty(p.bHandX, p.bHandY), 2.8 * bulk, bArmMain, bArmHi, bArmSh);
    // MEKA cyborg glowing red elbow/hand node
    if (charId === 'brawler') {
      pb.rect(tx(p.bElbX, p.bElbY) - 1, ty(p.bElbX, p.bElbY) - 1, 2, 2, pal.glow);
      pb.ellipse(tx(p.bHandX, p.bHandY), ty(p.bHandX, p.bHandY), 3, 2.8, pal.metal, pal.metalHi, pal.metalSh);
      pb.px(tx(p.bHandX, p.bHandY), ty(p.bHandX, p.bHandY), pal.glow);
    } else {
      pb.ellipse(tx(p.bHandX, p.bHandY), ty(p.bHandX, p.bHandY), 2.6 * bulk, 2.4 * bulk, charId === 'giiiooo' ? pal.tape : pal.skin, pal.skinHi, pal.skinSh);
    }

    // 4. Back Leg
    const legMain = charId === 'vesper' ? pal.tights : charId === 'xamora' ? pal.armor : pal.pants;
    const legHi = charId === 'vesper' ? pal.tights : charId === 'xamora' ? pal.armorHi : (pal.pantsHi || pal.pants);
    const legSh = charId === 'vesper' ? pal.tightsSh : charId === 'xamora' ? pal.armorSh : (pal.pantsSh || pal.pants);
    const bootMain = charId === 'giiiooo' ? pal.shoe : charId === 'xamora' ? pal.gold : (pal.boot || pal.pantsSh);
    const bootHi = charId === 'giiiooo' ? pal.tape : charId === 'xamora' ? pal.goldHi : (pal.bootHi || pal.pantsHi);

    pb.capsule(tx(p.hipX - 2, p.hipY), ty(p.hipX - 2, p.hipY), tx(p.lKneeX, p.lKneeY), ty(p.lKneeX, p.lKneeY), 3.8 * bulk, legMain, legHi, legSh);
    pb.capsule(tx(p.lKneeX, p.lKneeY), ty(p.lKneeX, p.lKneeY), tx(p.lFootX, p.lFootY - 2), ty(p.lFootX, p.lFootY - 2), 3.3 * bulk, legMain, legHi, legSh);
    pb.ellipse(tx(p.lFootX + 2, p.lFootY - 1), ty(p.lFootX + 2, p.lFootY - 1), 4.6 * bulk, 2.6, bootMain, bootHi, pal.outline);

    // 5. Front Leg
    pb.capsule(tx(p.hipX + 2, p.hipY), ty(p.hipX + 2, p.hipY), tx(p.rKneeX, p.rKneeY), ty(p.rKneeX, p.rKneeY), 4.0 * bulk, legMain, legHi, legSh);
    pb.capsule(tx(p.rKneeX, p.rKneeY), ty(p.rKneeX, p.rKneeY), tx(p.rFootX, p.rFootY - 2), ty(p.rFootX, p.rFootY - 2), 3.4 * bulk, legMain, legHi, legSh);
    pb.ellipse(tx(p.rFootX + 2, p.rFootY - 1), ty(p.rFootX + 2, p.rFootY - 1), 4.8 * bulk, 2.7, bootMain, bootHi, pal.outline);
    // MEKA red boot sole / wallet chain / red tag strap
    if (charId === 'brawler') {
      pb.rect(tx(p.rFootX - 1, p.rFootY), ty(p.rFootX - 1, p.rFootY), 7, 1, pal.red);
      pb.line(tx(p.hipX - 3, p.hipY + 1), ty(p.hipX - 3, p.hipY + 1), tx(p.hipX - 1, p.hipY + 10), ty(p.hipX - 1, p.hipY + 10), pal.red, 1);
      pb.line(tx(p.hipX + 2, p.hipY + 1), ty(p.hipX + 2, p.hipY + 1), tx(p.rKneeX, p.rKneeY - 2), ty(p.rKneeX, p.rKneeY - 2), pal.silver, 1);
    }

    // 6. Torso & Character-Specific Outfit
    const torsoMain = charId === 'brawler' ? pal.jacket : charId === 'vesper' ? pal.coat : charId === 'xamora' ? pal.armor : charId === 'giiiooo' ? pal.tee : pal.hoodie;
    const torsoHi = charId === 'brawler' ? pal.jacketHi : charId === 'vesper' ? pal.coatHi : charId === 'xamora' ? pal.armorHi : charId === 'giiiooo' ? pal.teeHi : pal.hoodieHi;
    const torsoSh = charId === 'brawler' ? pal.jacketSh : charId === 'vesper' ? pal.coatSh : charId === 'xamora' ? pal.armorSh : charId === 'giiiooo' ? pal.teeSh : pal.hoodieSh;
    pb.capsule(tx(p.hipX, p.hipY + 1), ty(p.hipX, p.hipY + 1), tx(p.chestX, p.chestY), ty(p.chestX, p.chestY), 6.2 * bulk, torsoMain, torsoHi, torsoSh);

    const cx = tx(p.chestX, p.chestY), cy = ty(p.chestX, p.chestY);
    if (charId === 'brawler') {
      // Red biker collar lapels + silver cross + red flame chest accents
      pb.rect(cx - 2, cy - 3, 2, 7, pal.red);
      pb.rect(cx + 3, cy - 3, 2, 7, pal.red);
      pb.rect(cx + 1, cy + 1, 1, 5, pal.silver);
      pb.rect(cx, cy + 3, 3, 1, pal.silver);
      pb.rect(cx - 5, cy + 4, 2, 4, pal.redHi);
    } else if (charId === 'vesper') {
      // Spiderweb goth top center + coral trim
      pb.rect(cx - 1, cy - 1, 4, 7, pal.topHi);
      pb.px(cx + 1, cy + 2, pal.accent);
      pb.px(cx, cy + 4, pal.accent);
    } else if (charId === 'xamora') {
      // Gold breastplate trim + royal blue waist sash
      pb.rect(cx - 4, cy - 2, 9, 2, pal.gold);
      pb.rect(cx - 2, cy + 1, 5, 3, pal.blue);
      pb.px(cx, cy + 2, pal.cyanHi);
      const hx = tx(p.hipX, p.hipY), hy = ty(p.hipX, p.hipY);
      pb.capsule(hx - 2, hy, hx - 7, hy + 13, 2.2, pal.blue, pal.blueHi, pal.blueSh);
      pb.capsule(hx + 2, hy, hx + 6, hy + 11, 2.0, pal.blue, pal.blueHi, pal.blueSh);
    } else if (charId === 'giiiooo') {
      // Baggy graphic streetwear print + gold cross chain
      pb.rect(cx - 3, cy + 2, 6, 4, pal.print);
      pb.rect(cx - 1, cy + 3, 2, 2, pal.tee);
      pb.rect(cx + 1, cy - 2, 1, 5, pal.gold);
      pb.rect(cx, cy, 3, 1, pal.gold);
    } else if (charId === 'blackwill') {
      // Bandolier strap + Crystal Lake red chest lettering + thick Cuban link chain & padlock
      pb.line(cx - 6, cy - 4, cx + 6, cy + 10, pal.strap, 2);
      pb.rect(cx - 3, cy + 2, 7, 2, pal.red);
      pb.line(cx - 4, cy - 3, cx + 4, cy - 3, pal.silver, 2);
      pb.rect(cx - 1, cy - 1, 3, 4, pal.silver); // padlock
    }

    // 7. Head + Signature Hair / Hat / Face Details
    const hx = tx(p.headX, p.headY), hy = ty(p.headX, p.headY);
    if (!f.headless) {
      pb.ellipse(hx, hy, 5.2 * (charId === 'blackwill' ? 1.12 : 1), 5.6, pal.skin, pal.skinHi, pal.skinSh);

      if (charId === 'brawler') {
        // Curly mullet back hair
        pb.ellipse(hx - 5, hy + 2, 3.2, 4.5, pal.hair, pal.hairHi, pal.outline);
        // Black baseball cap + red MEKA patch + visor
        pb.ellipse(hx - 1, hy - 4, 5.8, 3.2, pal.jacket, pal.jacketHi, pal.jacketSh);
        pb.rect(hx + 2, hy - 3, 6, 2, pal.jacketHi);
        pb.rect(hx, hy - 5, 4, 2, pal.redHi);
        // Cybernetic silver cheek + glowing RED CYBORG EYE + thick mustache!
        pb.rect(hx + 1, hy - 1, 3, 3, pal.metalHi);
        pb.rect(hx + 2, hy - 1, 2, 2, pal.glow);
        pb.rect(hx + 1, hy + 2, 5, 2, pal.hair);
      } else if (charId === 'vesper') {
        // Long wavy black hair flowing back
        const hw = Math.sin(tick * 0.14) * 1.5;
        pb.capsule(hx - 4, hy - 1, hx - 9 + hw, hy + 12, 3.6, pal.hair, pal.hairHi, pal.outline);
        pb.rect(hx - 3, hy - 4, 7, 3, pal.hair);
        // Bear-ear fuzzy beanie!
        pb.ellipse(hx - 4, hy - 7, 2.3, 2.3, pal.coatHi, pal.coat, pal.outline);
        pb.ellipse(hx + 2, hy - 7, 2.3, 2.3, pal.coatHi, pal.coat, pal.outline);
        pb.ellipse(hx - 1, hy - 5, 5.5, 2.5, pal.coat, pal.coatHi, pal.coatSh);
        // Big round black glasses
        pb.rect(hx + 1, hy - 1, 4, 3, pal.outline);
        pb.px(hx + 2, hy, pal.accentHi);
      } else if (charId === 'xamora') {
        // Long flowing golden-blonde hair
        pb.capsule(hx - 4, hy - 2, hx - 8, hy + 13, 3.6, pal.hair, pal.hairHi, pal.hairSh);
        pb.ellipse(hx - 1, hy - 4, 5.6, 3.0, pal.hair, pal.hairHi, pal.hairSh);
        // Glowing cyan angelic eye
        pb.rect(hx + 2, hy - 1, 2, 2, pal.cyanHi);
        // Floating golden HALO!
        const haloBob = Math.sin(tick * 0.15) * 1.4;
        pb.ellipse(hx - 1, hy - 11 + haloBob, 6.2, 1.8, pal.goldHi, pal.gold, pal.goldSh);
        pb.ellipse(hx - 1, hy - 11 + haloBob, 3.6, 0.8, 0);
      } else if (charId === 'giiiooo') {
        // Big curly black hair out back/sides
        pb.ellipse(hx - 5, hy + 1, 4.2, 4.8, pal.hair, pal.hairHi, pal.outline);
        pb.ellipse(hx - 3, hy + 4, 3.2, 2.8, pal.hair, pal.hairHi, pal.outline);
        // Distressed tan cap pulled low + BARBED WIRE band!
        pb.ellipse(hx - 1, hy - 4, 5.8, 3.3, pal.cap, pal.capHi, pal.capSh);
        pb.rect(hx + 2, hy - 2, 6, 2, pal.capHi);
        pb.line(hx - 6, hy - 3, hx + 4, hy - 3, pal.wire, 1);
        pb.px(hx - 3, hy - 4, pal.wireHi);
        pb.px(hx + 1, hy - 4, pal.wireHi);
      } else if (charId === 'blackwill') {
        // Heavy black knit beanie
        pb.ellipse(hx - 1, hy - 5, 6.2, 3.6, pal.beanie, pal.beanieHi, pal.outline);
        // Iconic WHITE wrap-around speed shades!
        pb.rect(hx, hy - 2, 6, 3, pal.shades);
        pb.rect(hx + 1, hy - 1, 4, 1, pal.shadesSh);
        // Thick full black beard + silver septum ring!
        pb.ellipse(hx + 1, hy + 4, 5.2, 3.6, pal.beard, pal.beardHi, pal.outline);
        pb.px(hx + 3, hy + 1, pal.silver);
      }
    }

    // 8. Front Arm
    const fArmMain = charId === 'brawler' ? pal.skin : charId === 'vesper' ? pal.coat : charId === 'xamora' ? pal.skin : charId === 'blackwill' ? pal.hoodie : pal.skin;
    const fArmHi = charId === 'brawler' ? pal.skinHi : charId === 'vesper' ? pal.coatHi : charId === 'xamora' ? pal.skinHi : charId === 'blackwill' ? pal.hoodieHi : pal.skinHi;
    const fArmSh = charId === 'brawler' ? pal.skinSh : charId === 'vesper' ? pal.coatSh : charId === 'xamora' ? pal.skinSh : charId === 'blackwill' ? pal.hoodieSh : pal.skinSh;
    pb.capsule(tx(p.fShX, p.fShY), ty(p.fShX, p.fShY), tx(p.fElbX, p.fElbY), ty(p.fElbX, p.fElbY), 3.2 * bulk, fArmMain, fArmHi, fArmSh);
    pb.capsule(tx(p.fElbX, p.fElbY), ty(p.fElbX, p.fElbY), tx(p.fHandX, p.fHandY), ty(p.fHandX, p.fHandY), 2.9 * bulk, fArmMain, fArmHi, fArmSh);
    const gloveCol = charId === 'brawler' ? pal.jacket : charId === 'giiiooo' ? pal.tape : pal.skin;
    pb.ellipse(tx(p.fHandX, p.fHandY), ty(p.fHandX, p.fHandY), 3.0 * bulk, 2.7 * bulk, gloveCol, pal.skinHi, pal.skinSh);

    // 9. Weapons & Props (rasterized crisp inside the same pixel buffer → gets 1px outline too!)
    if (p.weapon) {
      const wx = tx(p.fHandX, p.fHandY);
      const wy = ty(p.fHandX, p.fHandY);
      const ang = p.weaponAngle || 0;
      const dx = Math.cos(ang), dy = Math.sin(ang);

      if (p.weapon === 'knife') {
        pb.line(wx, wy, wx + dx * 12, wy + dy * 12, pal.blade || packColor('#e4eefc'), 2);
        pb.line(wx + dx * 2, wy + dy * 2, wx + dx * 13, wy + dy * 13, packColor('#ffffff'), 1);
      } else if (p.weapon === 'pistol' || p.weapon === 'dualpistol') {
        pb.rect(wx - 1, wy - 2, 9, 3, packColor('#363c4d'));
        pb.rect(wx, wy - 2, 7, 1, packColor('#7a859e'));
        if (p.weapon === 'dualpistol') {
          const bx = tx(p.bHandX, p.bHandY), by = ty(p.bHandX, p.bHandY);
          pb.rect(bx - 7, by - 2, 9, 3, packColor('#363c4d'));
        }
      } else if (p.weapon === 'uzi') {
        pb.line(wx, wy, wx + dx * 10, wy + dy * 10, packColor('#2c303d'), 4);
        pb.line(wx + dx * 2, wy + dy * 2, wx + dx * 11, wy + dy * 11, packColor('#69738c'), 1);
      } else if (p.weapon === 'shotgun' || p.weapon === 'rifle') {
        const len = p.weapon === 'rifle' ? 22 : 19;
        pb.rect(wx - 6, wy - 2, len, 4, packColor('#2a2e38'));
        pb.rect(wx - 4, wy - 2, len - 2, 1, packColor('#727d94'));
        if (p.weapon === 'shotgun') pb.rect(wx + 2, wy, 6, 3, packColor('#8c4a26'));
      } else if (p.weapon === 'staff') {
        const len = p.weaponLen || 42;
        const backLen = 14;
        pb.line(wx - dx * backLen, wy - dy * backLen, wx + dx * len, wy + dy * len, pal.staff || packColor('#9db2cf'), 2);
        pb.ellipse(wx + dx * len, wy + dy * len, 3.2, 3.2, pal.gold || packColor('#ffd24a'), pal.cyanHi || packColor('#ffffff'), pal.goldSh);
      } else if (p.weapon === 'machete') {
        pb.line(wx, wy, wx + dx * 20, wy + dy * 20, pal.blade || packColor('#c8d4e4'), 3);
        pb.line(wx + dx * 2, wy + dy * 2, wx + dx * 21, wy + dy * 21, packColor('#ffffff'), 1);
      } else if (p.weapon === 'saw') {
        // Revving orange/steel Chainsaw with vibrating teeth!
        const vib = (tick & 1) ? 1 : 0;
        pb.rect(wx - 4, wy - 4 + vib, 10, 8, pal.saw || packColor('#e86820'));
        pb.line(wx + 4, wy + vib, wx + 4 + dx * 22, wy + dy * 22 + vib, packColor('#c5cfde'), 4);
        pb.line(wx + 5, wy - 1 + vib, wx + 5 + dx * 22, wy - 1 + dy * 22 + vib, packColor('#ffffff'), 1);
      } else if (p.weapon === 'grenade') {
        pb.ellipse(wx + 2, wy - 1, 3.2, 3.8, packColor('#4a6e38'), packColor('#78a65a'), packColor('#283d1e'));
        pb.px(wx + 2, wy - 5, packColor('#ffd24a'));
      } else if (p.weapon === 'molotov') {
        pb.rect(wx, wy - 4, 4, 7, packColor('#784c28'));
        pb.ellipse(wx + 2, wy - 6, 2.5, 2.5, packColor('#ff6a22'), packColor('#ffe46b'), packColor('#b82010'));
      } else if (p.weapon === 'mgl' || p.weapon === 'rocket' || p.weapon === 'cannon' || p.weapon === 'beam') {
        const len = p.weapon === 'rocket' ? 28 : 22;
        pb.rect(wx - 10, wy - 4, len, 7, packColor('#383f4d'));
        pb.rect(wx - 8, wy - 4, len - 2, 2, packColor('#8c98b0'));
        if (p.weapon === 'mgl') pb.ellipse(wx + 2, wy + 1, 4.5, 4.5, packColor('#222630'), packColor('#5a6378'), packColor('#0f1117'));
        if (p.weapon === 'beam' || p.weapon === 'cannon') {
          pb.ellipse(wx + len - 9, wy - 1, 4.5, 4.5, packColor('#5ce1ff'), packColor('#ffffff'), packColor('#1f88c9'));
        }
      } else if (p.weapon === 'sword') {
        pb.line(wx, wy, wx + dx * 28, wy + dy * 28, packColor('#70eeff'), 3);
        pb.line(wx + dx * 2, wy + dy * 2, wx + dx * 29, wy + dy * 29, packColor('#ffffff'), 1);
      }
    }

    // Muzzle flash
    if (p.muzzle) {
      const mx = tx(p.muzzle.x, p.muzzle.y), my = ty(p.muzzle.x, p.muzzle.y);
      pb.ellipse(mx, my, 5, 3.5, packColor('#ff9436'), packColor('#ffffff'), packColor('#d9381e'));
    }

    // Crisp 1px dark arcade outline pass!
    pb.applyOutline(pal.outline);

    // Optional tint overlay (hit flash, armor gold, electric, KO silhouette)
    if (tintMode) pb.applyTint(tintMode);
    return p;
  }

  // ── Public Fighter Draw Call ────────────────────────────────
  function drawFighter(ctx, f, tick, renderX, renderY, opts) {
    if (typeof SpriteBank !== 'undefined' && SpriteBank.drawFighter(ctx, f, tick, renderX, renderY, opts)) {
      return;
    }
    const o = opts || {};
    const charScale = (f.char && f.char.stats && f.char.stats.bodyScale) || 1.0;
    const s = SCALE * charScale;
    const x = renderX != null ? renderX : f.x;
    const y = renderY != null ? renderY : f.y;

    let tint = o.tint || null;
    if (!tint) {
      if (o.silhouette) tint = 'silhouette';
      else if (f.hitFlash > 0) tint = 'white';
      else if (f.armorFlash > 0) tint = 'gold';
      else if (f.electrocuteTimer > 0 && (tick & 2)) tint = 'electric';
      else if (f.rampageTimer > 0 && (tick % 6 === 0)) tint = 'rampage';
    }

    // Ground shadow (skip for ghosts or KO silhouette)
    if (!o.ghost && !o.silhouette) {
      const airH = Math.max(0, CFG.FLOOR_Y - y);
      const shScale = Math.max(0.35, 1 - airH / 420);
      const sw = Math.round(76 * charScale * shScale);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(Math.round(x - sw / 2), CFG.FLOOR_Y - 4, sw, 10);
    }

    // Draw afterimage ghosts first (when lunging/dashing/raging)
    if (!o.ghost && f.trail && f.trail.length > 0 && !o.silhouette) {
      for (let i = 0; i < f.trail.length; i++) {
        const g = f.trail[i];
        const alpha = ((i + 1) / (f.trail.length + 1)) * 0.35;
        ctx.save();
        ctx.globalAlpha = alpha;
        drawFighter(ctx, f, tick - (f.trail.length - i), g.x, g.y, { ghost: true, tint: f.rampageTimer > 0 ? 'rampage' : 'electric' });
        ctx.restore();
      }
    }

    // Rasterize sprite onto low-res pixel buffer
    const pose = drawCharacterToBuffer(mainBuf, f, tick, tint);
    const spriteCanvas = mainBuf.flush();
    if (!spriteCanvas) return;

    // Vibrate freshly-hit body during hitstop
    const vibX = (f.hitVib > 0) ? ((tick & 1) ? CFG.HIT_VIB : -CFG.HIT_VIB) : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (f.invuln > 0 && (tick & 2) && !o.ghost && !o.silhouette) ctx.globalAlpha = 0.58;
    if (o.alpha != null) ctx.globalAlpha = o.alpha;

    // Aura rings for Overclock / Rampage / Iron Will / Saw Rev / Grenade Cook
    if (!o.ghost && !o.silhouette) {
      if (f.rampageTimer > 0) {
        ctx.fillStyle = 'rgba(255, 56, 80, 0.16)';
        ctx.fillRect(Math.round(x - 42), Math.round(y - 174), 84, 174);
      } else if (f.isOverclocked && f.isOverclocked()) {
        ctx.fillStyle = 'rgba(79, 195, 247, 0.12)';
        ctx.fillRect(Math.round(x - 38), Math.round(y - 168), 76, 168);
      } else if (f.sawRev > 0) {
        ctx.fillStyle = `rgba(255, 130, 40, ${0.14 + (f.sawRev / CFG.SAW_REV_MAX) * 0.22})`;
        ctx.fillRect(Math.round(x - 44), Math.round(y - 178), 88, 178);
      }
    }

    const drawX = Math.round(x + vibX);
    const drawY = Math.round(y);
    ctx.translate(drawX, drawY);
    ctx.scale(f.facing || 1, 1);
    ctx.drawImage(spriteCanvas, -ANCHOR_X * s, -ANCHOR_Y * s, BUF_W * s, BUF_H * s);

    // Subtle crisp attack smear flash in stage space
    if (pose && pose.smear && !o.ghost && !o.silhouette) {
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = pose.smear.color || '#ffffff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      if (pose.smear.type === 'up') ctx.arc(18, -110, 56, -1.7, 0.3);
      else if (pose.smear.type === 'down') ctx.arc(22, -105, 62, -0.5, 1.3);
      else if (pose.smear.type === 'wide') ctx.arc(10, -115, 92, -0.8, 0.8);
      else {
        ctx.moveTo(22, -120);
        ctx.lineTo(82, -120);
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  // ── High-Res Portraits (with procedural 48×48 fallback) ─────
  function getPortrait(charId) {
    if (typeof SpriteBank !== 'undefined') {
      const hi = SpriteBank.getPortrait(charId);
      if (hi) return hi;
    }
    if (portraitCache[charId]) return portraitCache[charId];
    if (typeof document === 'undefined') return null;

    const pb = new PixelBuffer(48, 48);
    const pal = PAL[charId] || PAL.brawler;

    // Dramatic angled pixel backdrop
    const bg1 = packColor('#121322'), bg2 = packColor('#1c1e34');
    pb.rect(0, 0, 48, 48, bg1);
    for (let y = 0; y < 48; y += 2) pb.rect(0, y, 48, 1, bg2);
    const acc = packColor((CHARACTERS[charId] && CHARACTERS[charId].accent) || '#4fc3f7');
    pb.rect(0, 38, 48, 10, packColor('#0b0c15'));

    // Shoulders
    const shCol = charId === 'brawler' ? pal.jacket : charId === 'vesper' ? pal.coat : charId === 'xamora' ? pal.armor : charId === 'giiiooo' ? pal.tee : pal.hoodie;
    const shHi = charId === 'brawler' ? pal.jacketHi : charId === 'vesper' ? pal.coatHi : charId === 'xamora' ? pal.armorHi : charId === 'giiiooo' ? pal.teeHi : pal.hoodieHi;
    pb.ellipse(24, 46, 20, 12, shCol, shHi, pal.outline);

    // Neck + Head
    pb.rect(20, 31, 8, 8, pal.skinSh);
    pb.ellipse(24, 23, 10.5, 12, pal.skin, pal.skinHi, pal.skinSh);

    if (charId === 'brawler') {
      // Curly mullet + black cap + red MEKA patch + cyborg red eye + thick mustache + red collar
      pb.ellipse(12, 27, 5, 8, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(36, 27, 4, 7, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(24, 13, 12.5, 6.5, pal.jacket, pal.jacketHi, pal.jacketSh);
      pb.rect(14, 15, 22, 3, pal.jacketHi);
      pb.rect(20, 10, 8, 4, pal.redHi);
      // Normal eye (left) & glowing cyborg eye + silver cheek plate (right)
      pb.rect(18, 21, 3, 2, pal.outline);
      pb.rect(26, 20, 6, 6, pal.metalHi);
      pb.rect(28, 21, 3, 2, pal.glow);
      // Thick mustache
      pb.rect(18, 27, 12, 3, pal.hair);
      pb.rect(17, 29, 3, 2, pal.hair);
      pb.rect(28, 29, 3, 2, pal.hair);
      // Red jacket lapels + silver cross
      pb.rect(15, 36, 4, 10, pal.red);
      pb.rect(29, 36, 4, 10, pal.red);
      pb.rect(23, 39, 2, 6, pal.silver);
      pb.rect(21, 41, 6, 2, pal.silver);
    } else if (charId === 'vesper') {
      // Bear-ear beanie + wavy black hair + big round glasses + goth collar + knife glint
      pb.ellipse(12, 28, 6, 13, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(36, 28, 6, 13, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(14, 9, 4.5, 4.5, pal.coatHi, pal.coat, pal.outline);
      pb.ellipse(34, 9, 4.5, 4.5, pal.coatHi, pal.coat, pal.outline);
      pb.ellipse(24, 13, 12, 5.5, pal.coat, pal.coatHi, pal.coatSh);
      pb.rect(14, 15, 20, 4, pal.hair);
      // Big round glasses
      pb.ellipse(19, 22, 4.2, 4.2, pal.outline);
      pb.ellipse(29, 22, 4.2, 4.2, pal.outline);
      pb.ellipse(19, 22, 2.5, 2.5, pal.skinHi);
      pb.ellipse(29, 22, 2.5, 2.5, pal.skinHi);
      pb.px(19, 22, pal.outline); pb.px(29, 22, pal.outline);
      pb.rect(23, 22, 2, 1, pal.outline);
      pb.rect(22, 29, 4, 1, pal.accent);
    } else if (charId === 'xamora') {
      // Wings peeking behind + glowing halo + blonde hair + glowing cyan eyes + gold armor trim
      pb.ellipse(7, 34, 7, 12, pal.wing, pal.wingHi, pal.wingSh);
      pb.ellipse(41, 34, 7, 12, pal.wing, pal.wingHi, pal.wingSh);
      pb.ellipse(13, 28, 5, 13, pal.hair, pal.hairHi, pal.hairSh);
      pb.ellipse(35, 28, 5, 13, pal.hair, pal.hairHi, pal.hairSh);
      pb.ellipse(24, 13, 11.5, 6, pal.hair, pal.hairHi, pal.hairSh);
      // Floating Halo
      pb.ellipse(24, 5, 11, 2.4, pal.goldHi, pal.gold, pal.goldSh);
      pb.ellipse(24, 5, 7, 1.0, bg1);
      // Glowing cyan eyes
      pb.rect(18, 21, 3, 2, pal.cyanHi);
      pb.rect(27, 21, 3, 2, pal.cyanHi);
      pb.rect(16, 36, 16, 3, pal.gold);
      pb.rect(21, 39, 6, 6, pal.blue);
    } else if (charId === 'giiiooo') {
      // Curly hair + distressed tan cap with barbed wire + gold cross chain
      pb.ellipse(11, 26, 6, 9, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(37, 26, 6, 9, pal.hair, pal.hairHi, pal.outline);
      pb.ellipse(24, 13, 12.5, 7, pal.cap, pal.capHi, pal.capSh);
      pb.rect(12, 17, 24, 3, pal.capSh);
      pb.line(12, 15, 36, 15, pal.wire, 2);
      pb.px(16, 13, pal.wireHi); pb.px(24, 13, pal.wireHi); pb.px(31, 13, pal.wireHi);
      // Shadowed determined eyes under low brim
      pb.rect(18, 22, 3, 2, pal.outline);
      pb.rect(27, 22, 3, 2, pal.outline);
      pb.rect(21, 28, 6, 2, pal.skinSh);
      // Gold cross
      pb.rect(23, 38, 2, 7, pal.gold);
      pb.rect(21, 40, 6, 2, pal.gold);
    } else if (charId === 'blackwill') {
      // Knit beanie + white wraparound shades + septum ring + thick black beard + Cuban link padlock
      pb.ellipse(24, 12, 12.5, 7.5, pal.beanie, pal.beanieHi, pal.outline);
      for (let rx = 14; rx <= 34; rx += 3) pb.line(rx, 8, rx, 16, pal.outline, 1);
      // White speed shades
      pb.rect(14, 18, 20, 5, pal.shades);
      pb.rect(16, 19, 16, 2, pal.shadesSh);
      // Thick beard
      pb.ellipse(24, 30, 11.5, 8, pal.beard, pal.beardHi, pal.outline);
      // Silver septum nose ring
      pb.rect(23, 24, 2, 2, pal.silver);
      // Thick silver chain & padlock
      pb.rect(16, 38, 16, 3, pal.silver);
      pb.rect(22, 41, 4, 5, pal.silver);
      pb.rect(16, 44, 16, 2, pal.red);
    }

    pb.applyOutline(pal.outline);
    // Corner accent frame
    pb.rect(0, 0, 48, 2, acc);
    pb.rect(0, 46, 48, 2, acc);
    pb.rect(0, 0, 2, 48, acc);
    pb.rect(46, 0, 2, 48, acc);

    const out = pb.flush();
    portraitCache[charId] = out;
    return out;
  }

  return {
    drawFighter,
    getPortrait,
    solvePose,
    PAL,
  };
})();
