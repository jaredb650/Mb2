// ─────────────────────────────────────────────────────────────
// stage.js — procedural PIXEL-ART arenas. No image assets: every stage is
// rasterised in code, once, into a handful of offscreen layers (one per
// parallax depth) and then blitted; per frame only the small animated bits
// (flames, rain, crowd, neon…) are drawn.
//
//   Stage.list                [{ id, name, sub, floorTint, ambient, music }]
//   Stage.set(id) / Stage.current / Stage.random()
//   Stage.drawBack(ctx, game)    everything behind the fighters (incl. floor + walls)
//   Stage.drawFront(ctx, game)   subtle foreground over the fighters (rain, embers, vignette)
//   Stage.thumb(id)              cached 320×180 preview canvas
//
// HOW THE ART IS MADE
//   Pix          a tiny software rasteriser on a Uint32 pixel buffer: hard-edged rects /
//                lines / polygons / ellipses on integer coordinates, ordered-dither fills,
//                a 5×7 bitmap font. Nothing is ever anti-aliased.
//   lighting     light pools, haze and glows are painted in true colour (Pix.mix / glow)…
//   quant()      …then the whole layer is snapped back to the stage's limited palette with a
//                2×2 / 4×4 Bayer dither between the two nearest palette colours. That is what
//                turns a smooth falloff into deliberate pixel-art banding.
//
// LAYOUT RULES every stage follows
//   · floor plane: FLOOR_Y-56 … 720, drawn in a mild oblique perspective (PX()).
//   · side walls: the wall plane through x = WALL_L / WALL_R at the fighters' depth, seen
//     obliquely (it recedes to the far corners at x = 68 / 1212) with a post on the contact line.
//   · the band behind the fighters (y ≈ 400…640) and the floor stay mid-value and quiet;
//     darkness and eye-candy live up high and at the edges.
// ─────────────────────────────────────────────────────────────
const Stage = (() => {
  'use strict';

  const _C = (typeof CFG !== 'undefined') ? CFG : {};
  const W = _C.STAGE_W || 1280, H = _C.STAGE_H || 720;
  const FLOOR = _C.FLOOR_Y || 640, WL = _C.WALL_L != null ? _C.WALL_L : 40, WR = _C.WALL_R != null ? _C.WALL_R : 1240;
  const BACK = FLOOR - 56;          // far edge of the floor plane (where the back barrier stands)
  const CX = W / 2;
  const PK = (CX / (CX - WL) - 1) / (H - FLOOR);   // oblique convergence: the wall line hits x=0 at the bottom of the screen
  // screen x of world-x `xw` (measured on the fighters' line) at floor row y
  const PX = (xw, y) => CX + (xw - CX) * (1 + (y - FLOOR) * PK);
  const FARX = Math.round(PX(WL, BACK));           // 68: x of the far-left corner of the floor

  // ── deterministic randomness ────────────────────────────────
  function rng(seed) {
    let a = seed >>> 0;
    const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.r = (lo, hi) => lo + f() * (hi - lo);
    f.i = (lo, hi) => Math.floor(lo + f() * (hi - lo + 1));
    f.pick = arr => arr[Math.floor(f() * arr.length)];
    f.chance = p => f() < p;
    return f;
  }
  // stateless hash → 0..1 (per-frame animation: particles are a pure function of time)
  function hash(n) {
    n = Math.imul((n | 0) ^ 0x9E3779B9, 0x85EBCA6B); n ^= n >>> 13; n = Math.imul(n, 0xC2B2AE35); n ^= n >>> 16;
    return (n >>> 0) / 4294967296;
  }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  // ── colour ──────────────────────────────────────────────────
  // packed little-endian ABGR (what a Uint32 view of ImageData wants), always opaque
  const C = hex => (0xff000000 | ((hex & 0xff) << 16) | (hex & 0xff00) | ((hex >> 16) & 0xff)) >>> 0;
  const css = p => '#' + ((1 << 24) | ((p & 0xff) << 16) | (p & 0xff00) | ((p >> 16) & 0xff)).toString(16).slice(1);
  // PAL({ name: 0xRRGGBB, … }) → { name: packed, …, $: [packed…] }
  function PAL(def) {
    const o = {}, list = [];
    for (const k in def) { o[k] = C(def[k]); list.push(o[k]); }
    Object.defineProperty(o, '$', { value: list, enumerable: false });
    return o;
  }
  const mixC = (a, b, t) => {
    const r = (a & 255) + ((b & 255) - (a & 255)) * t, g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t, bl = ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * t;
    return (0xff000000 | (bl << 16) | ((g | 0) << 8) | (r | 0)) >>> 0;
  };

  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];   // 4×4 Bayer
  const B2 = [0, 2, 3, 1];                                             // 2×2 Bayer

  // ── 5×7 bitmap font (signage, tags, plates) ─────────────────
  const FONT = {
    A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
    D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
    G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
    J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
    M: '10001110111010110101100011000110001', N: '10001110011010110011100011000110001', O: '01110100011000110001100011000101110',
    P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
    S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
    V: '10001100011000110001100010101000100', W: '10001100011000110101101011101110001', X: '10001100010101000100010101000110001',
    Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
    0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
    3: '11110000010000101110000010000111110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
    6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
    9: '01110100011000101111000010001001100',
    '-': '00000000000000011111000000000000000', '.': '00000000000000000000000000110001100', '!': '00100001000010000100001000000000100',
    '/': '00001000010001000100010001000010000', ':': '00000011000110000000011000110000000', "'": '00100001000100000000000000000000000',
    '+': '00000001000010011111001000010000000', '*': '00000101010111011111011101010100000', '>': '10000010000010000010001000100010000',
    '<': '00001000100010001000001000001000001', '#': '01010010101111101010111110101001010', '$': '00100011111010001110001011111000100',
    '?': '01110100010000100010001000000000100', '%': '11001110010001000100010001001110011', '=': '00000000001111100000111110000000000',
  };

  // ───────────────────────────────────────────────────────────
  // Pix — the rasteriser. All coordinates are screen pixels; (ox, oy) shifts
  // them into the buffer so a layer can carry a parallax bleed margin.
  //   .m    mask:    0 paint anywhere · 1 only over existing pixels · 2 only into empty pixels
  //   .pat  pattern: 16 = solid, 1..15 = ordered-dither coverage (out of 16)
  //   .cell dither cell size in px (1 or 2)
  // ───────────────────────────────────────────────────────────
  function Pix(w, h, ox, oy) {
    this.w = w | 0; this.h = h | 0; this.ox = ox | 0; this.oy = oy | 0;
    this.d = new Uint32Array(this.w * this.h);
    this.m = 0; this.pat = 16; this.sh = 0; this.lsh = 0;
  }
  const PP = Pix.prototype;
  PP.mask = function (m) { this.m = m | 0; return this; };
  PP.dither = function (lev, cell) { this.pat = lev == null ? 16 : clamp(Math.round(lev * 16), 0, 16); this.sh = cell === 2 ? 1 : 0; return this; };
  PP.solid = function () { this.pat = 16; this.sh = 0; this.m = 0; return this; };
  // one horizontal run, already in buffer coordinates
  PP._span = function (x0, x1, y, c) {
    if (y < 0 || y >= this.h) return;
    if (x0 < 0) x0 = 0; if (x1 > this.w) x1 = this.w;
    if (x1 <= x0) return;
    const d = this.d, r = y * this.w, m = this.m, pat = this.pat;
    if (!m && pat === 16) { d.fill(c, r + x0, r + x1); return; }
    const sh = this.sh, by = ((y >> sh) & 3) << 2;
    for (let x = x0; x < x1; x++) {
      if (pat !== 16 && B4[by | ((x >> sh) & 3)] >= pat) continue;
      if (m && ((d[r + x] !== 0) !== (m === 1))) continue;
      d[r + x] = c;
    }
  };
  PP.rect = function (x, y, w, h, c) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    const x0 = x + this.ox, y0 = Math.max(0, y + this.oy), y1 = Math.min(this.h, y + this.oy + h);
    for (let yy = y0; yy < y1; yy++) this._span(x0, x0 + w, yy, c);
    return this;
  };
  PP.px = function (x, y, c) { return this.rect(x, y, 1, 1, c); };
  PP.hl = function (x, y, w, c) { return this.rect(x, y, w, 1, c); };
  PP.vl = function (x, y, h, c) { return this.rect(x, y, 1, h, c); };
  // Bresenham line, `t` px thick (square brush)
  PP.line = function (x0, y0, x1, y1, c, t) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1); t = t || 1;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    const o = (t - 1) >> 1;
    for (;;) {
      this.rect(x0 - o, y0 - o, t, t, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = err * 2;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    return this;
  };
  // scanline polygon fill (even-odd), sampled at pixel centres — hard edges
  PP.poly = function (pts, c) {
    let ymin = 1e9, ymax = -1e9;
    for (const p of pts) { if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; }
    ymin = Math.max(-this.oy, Math.floor(ymin)); ymax = Math.min(this.h - this.oy, Math.ceil(ymax));
    const n = pts.length, xs = [];
    for (let y = ymin; y < ymax; y++) {
      const sy = y + 0.5; xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const ay = pts[i][1], by = pts[j][1];
        if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) xs.push(pts[i][0] + (sy - ay) / (by - ay) * (pts[j][0] - pts[i][0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) this._span(Math.round(xs[k]) + this.ox, Math.round(xs[k + 1]) + this.ox, y + this.oy, c);
    }
    return this;
  };
  PP.ell = function (cx, cy, rx, ry, c) {
    cx = Math.round(cx); cy = Math.round(cy);
    for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
      const k = 1 - (dy * dy) / ((ry + 0.5) * (ry + 0.5)); if (k < 0) continue;
      const hw = Math.round((rx + 0.5) * Math.sqrt(k) - 0.25);
      if (hw >= 0) this._span(cx - hw + this.ox, cx + hw + 1 + this.ox, cy + dy + this.oy, c);
    }
    return this;
  };
  // elliptical ring `t` px thick
  PP.ring = function (cx, cy, rx, ry, t, c) {
    cx = Math.round(cx); cy = Math.round(cy);
    const irx = rx - t, iry = ry - t;
    for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
      const k = 1 - (dy * dy) / ((ry + 0.5) * (ry + 0.5)); if (k < 0) continue;
      const hw = Math.round((rx + 0.5) * Math.sqrt(k) - 0.25);
      let ih = -1;
      if (irx > 0 && iry > 0) { const ki = 1 - (dy * dy) / ((iry + 0.5) * (iry + 0.5)); if (ki > 0) ih = Math.round((irx + 0.5) * Math.sqrt(ki) - 0.25); }
      const yy = cy + dy + this.oy;
      if (ih < 0) this._span(cx - hw + this.ox, cx + hw + 1 + this.ox, yy, c);
      else { this._span(cx - hw + this.ox, cx - ih + this.ox, yy, c); this._span(cx + ih + 1 + this.ox, cx + hw + 1 + this.ox, yy, c); }
    }
    return this;
  };
  // banded, dithered gradient straight in palette colours. fn(x,y) → 0..1 along `cols`
  // (default: top→bottom). cell = dither cell size.
  PP.grad = function (x, y, w, h, cols, cell, fn) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    const sh = cell === 2 ? 1 : 0, n = cols.length - 1, d = this.d, m = this.m;
    const x0 = Math.max(0, x + this.ox), x1 = Math.min(this.w, x + this.ox + w), y0 = Math.max(0, y + this.oy), y1 = Math.min(this.h, y + this.oy + h);
    for (let yy = y0; yy < y1; yy++) {
      const r = yy * this.w, by = ((yy >> sh) & 3) << 2, fy = (yy - this.oy - y) / Math.max(1, h - 1);
      for (let xx = x0; xx < x1; xx++) {
        if (m && ((d[r + xx] !== 0) !== (m === 1))) continue;
        let p = (fn ? fn(xx - this.ox, yy - this.oy) : fy) * n;
        if (p < 0) p = 0; else if (p > n) p = n;
        let i = p | 0; if (i >= n) i = n - 1;
        d[r + xx] = (p - i) * 16 > B4[by | ((xx >> sh) & 3)] + 0.5 ? cols[i + 1] : cols[i];
      }
    }
    return this;
  };
  // dithered coverage from a function: paint c where fn(x,y) (0..1) beats the Bayer threshold
  PP.dfn = function (x, y, w, h, c, fn, cell) {
    x = Math.round(x); y = Math.round(y);
    const sh = cell === 2 ? 1 : 0, d = this.d, m = this.m;
    const x0 = Math.max(0, x + this.ox), x1 = Math.min(this.w, x + this.ox + Math.round(w)), y0 = Math.max(0, y + this.oy), y1 = Math.min(this.h, y + this.oy + Math.round(h));
    for (let yy = y0; yy < y1; yy++) {
      const r = yy * this.w, by = ((yy >> sh) & 3) << 2;
      for (let xx = x0; xx < x1; xx++) {
        if (m && ((d[r + xx] !== 0) !== (m === 1))) continue;
        if (fn(xx - this.ox, yy - this.oy) * 16 > B4[by | ((xx >> sh) & 3)] + 0.5) d[r + xx] = c;
      }
    }
    return this;
  };
  // TRUE-COLOUR: pull existing pixels toward colour c by a (number or fn(x,y) → 0..1). quant() later.
  //   st: quantise the amount to `st` flat levels; only the seam between two levels dithers
  //       (so a light pool becomes clean bands, each a flat shift of the colours under it).
  PP.mix = function (x, y, w, h, c, a, st) {
    x = Math.round(x); y = Math.round(y);
    const d = this.d, isF = typeof a === 'function', cr = c & 255, cg = (c >> 8) & 255, cb = (c >> 16) & 255, lsh = this.lsh | 0;
    const x0 = Math.max(0, x + this.ox), x1 = Math.min(this.w, x + this.ox + Math.round(w)), y0 = Math.max(0, y + this.oy), y1 = Math.min(this.h, y + this.oy + Math.round(h));
    for (let yy = y0; yy < y1; yy++) {
      const r = yy * this.w;
      for (let xx = x0; xx < x1; xx++) {
        const p = d[r + xx]; if (!p) continue;
        let t = isF ? a(xx - this.ox, yy - this.oy) : a;
        if (!(t > 0)) continue; if (t > 1) t = 1;
        if (st) {
          const v = t * st, fl = Math.floor(v);
          t = (fl + (((v - fl - 0.5) * 3 + 0.5) * 16 > B4[(((yy >> lsh) & 3) << 2) | ((xx >> lsh) & 3)] + 0.5 ? 1 : 0)) / st;
          if (!(t > 0)) continue;
        }
        const pr = p & 255, pg = (p >> 8) & 255, pb = (p >> 16) & 255;
        d[r + xx] = (0xff000000 | ((pb + (cb - pb) * t) << 16) | (((pg + (cg - pg) * t) | 0) << 8) | ((pr + (cr - pr) * t) | 0)) >>> 0;
      }
    }
    return this;
  };
  // radial (elliptical) light / shadow pool: mix toward c, strongest in the middle
  PP.glow = function (cx, cy, rx, ry, c, amt, pow, st) {
    pow = pow || 1;
    return this.mix(cx - rx, cy - ry, rx * 2 + 1, ry * 2 + 1, c, (x, y) => {
      const dx = (x - cx) / rx, dy = (y - cy) / ry, q = dx * dx + dy * dy;
      return q >= 1 ? 0 : amt * Math.pow(1 - Math.sqrt(q), pow);
    }, st);
  };
  // rim light: recolour pixels whose neighbour at (dx,dy) is empty (silhouette edges)
  PP.edge = function (c, dx, dy, x, y, w, h) {
    const d = this.d, Wd = this.w, Hd = this.h;
    const x0 = x == null ? 0 : Math.max(0, Math.round(x) + this.ox), x1 = x == null ? Wd : Math.min(Wd, Math.round(x) + this.ox + w);
    const y0 = y == null ? 0 : Math.max(0, Math.round(y) + this.oy), y1 = y == null ? Hd : Math.min(Hd, Math.round(y) + this.oy + h);
    const hits = [];
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      if (!d[yy * Wd + xx]) continue;
      const nx = xx + dx, ny = yy + dy;
      if (nx < 0 || ny < 0 || nx >= Wd || ny >= Hd || !d[ny * Wd + nx]) hits.push(yy * Wd + xx);
    }
    for (const i of hits) d[i] = c;
    return this;
  };
  PP.blit = function (src, dx, dy, flip) {
    dx = Math.round(dx) + this.ox; dy = Math.round(dy) + this.oy;
    for (let y = 0; y < src.h; y++) {
      const ty = dy + y; if (ty < 0 || ty >= this.h) continue;
      for (let x = 0; x < src.w; x++) {
        const p = src.d[y * src.w + (flip ? src.w - 1 - x : x)]; if (!p) continue;
        const tx = dx + x; if (tx < 0 || tx >= this.w) continue;
        this.d[ty * this.w + tx] = p;
      }
    }
    return this;
  };
  PP.clear = function (x, y, w, h) {
    x = Math.round(x) + this.ox; y = Math.round(y) + this.oy;
    for (let yy = Math.max(0, y); yy < Math.min(this.h, y + h); yy++) this.d.fill(0, yy * this.w + Math.max(0, x), yy * this.w + Math.min(this.w, x + w));
    return this;
  };
  PP.text = function (str, x, y, c, s, gap) {
    s = s || 1; gap = gap == null ? 1 : gap; x = Math.round(x); y = Math.round(y);
    for (const ch of String(str)) {
      const g = FONT[ch];
      if (g) for (let i = 0; i < 35; i++) if (g.charCodeAt(i) === 49) this.rect(x + (i % 5) * s, y + ((i / 5) | 0) * s, s, s, c);
      x += (5 + gap) * s;
    }
    return this;
  };
  const textW = (str, s, gap) => String(str).length * (5 + (gap == null ? 1 : gap)) * (s || 1) - (gap == null ? 1 : gap) * (s || 1);

  // Snap every pixel to the palette. Each colour resolves to its nearest palette entry plus
  // the best partner to dither with; `bayer` 2 → the classic 25/50/75% patterns, 4 → 16 steps.
  function Quant(list) {
    const n = list.length, R = new Float32Array(n), G = new Float32Array(n), Bc = new Float32Array(n);
    for (let i = 0; i < n; i++) { R[i] = list[i] & 255; G[i] = (list[i] >> 8) & 255; Bc[i] = (list[i] >> 16) & 255; }
    const lut = new Int32Array(1 << 18).fill(-1);
    this.list = list;
    this.look = (r, g, b) => {
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let v = lut[key];
      if (v >= 0) return v;
      let i1 = 0, d1 = 1e12;
      for (let i = 0; i < n; i++) { const dr = r - R[i], dg = g - G[i], db = b - Bc[i], dd = 3 * dr * dr + 4 * dg * dg + 2 * db * db; if (dd < d1) { d1 = dd; i1 = i; } }
      let i2 = i1, bt = 0, be = d1;
      if (d1 > 12) {
        const ar = r - R[i1], ag = g - G[i1], ab = b - Bc[i1];
        for (let j = 0; j < n; j++) {
          if (j === i1) continue;
          const vr = R[j] - R[i1], vg = G[j] - G[i1], vb = Bc[j] - Bc[i1], vv = 3 * vr * vr + 4 * vg * vg + 2 * vb * vb;
          let t = (3 * ar * vr + 4 * ag * vg + 2 * ab * vb) / vv;
          if (t <= 0.04) continue; if (t > 0.5) t = 0.5;
          const er = ar - t * vr, eg = ag - t * vg, eb = ab - t * vb, e = 3 * er * er + 4 * eg * eg + 2 * eb * eb + vv * 0.035;
          if (e < be) { be = e; i2 = j; bt = t; }
        }
      }
      v = i1 | (i2 << 8) | (Math.round(bt * 64) << 16);
      lut[key] = v;
      return v;
    };
  }
  PP.quant = function (q, bayer, cell, x, y, w, h) {
    const d = this.d, list = q.list, sh = cell === 2 ? 1 : 0, b2 = bayer !== 4;
    const x0 = x == null ? 0 : Math.max(0, Math.round(x) + this.ox), x1 = x == null ? this.w : Math.min(this.w, Math.round(x) + this.ox + w);
    const y0 = y == null ? 0 : Math.max(0, Math.round(y) + this.oy), y1 = y == null ? this.h : Math.min(this.h, Math.round(y) + this.oy + h);
    for (let yy = y0; yy < y1; yy++) {
      const r = yy * this.w;
      let last = 0, lastV = 0;
      for (let xx = x0; xx < x1; xx++) {
        const p = d[r + xx]; if (!p) continue;
        let v;
        if (p === last) v = lastV; else { v = q.look(p & 255, (p >> 8) & 255, (p >> 16) & 255); last = p; lastV = v; }
        const t = v >> 16;
        if (!t || !bayer) { d[r + xx] = list[v & 255]; continue; }
        const thr = b2 ? (B2[(((yy >> sh) & 1) << 1) | ((xx >> sh) & 1)] + 0.5) * 16 : (B4[(((yy >> sh) & 3) << 2) | ((xx >> sh) & 3)] + 0.5) * 4;
        d[r + xx] = t > thr ? list[(v >> 8) & 255] : list[v & 255];
      }
    }
    return this;
  };
  function mkCanvas(w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  // → { c: canvas, x, y } cropped to the painted rows/cols (x,y in SCREEN space at zero parallax)
  PP.canvas = function (noCrop) {
    const d = this.d, Wd = this.w, Hd = this.h;
    let x0 = 0, y0 = 0, x1 = Wd, y1 = Hd;
    if (!noCrop) {
      x0 = Wd; y0 = Hd; x1 = 0; y1 = 0;
      for (let y = 0; y < Hd; y++) {
        const r = y * Wd; let a = -1, b = -1;
        for (let x = 0; x < Wd; x++) if (d[r + x]) { a = x; break; }
        if (a < 0) continue;
        for (let x = Wd - 1; x >= a; x--) if (d[r + x]) { b = x; break; }
        if (a < x0) x0 = a; if (b + 1 > x1) x1 = b + 1;
        if (y < y0) y0 = y; y1 = y + 1;
      }
      if (x1 <= x0) { x0 = 0; y0 = 0; x1 = 1; y1 = 1; }
    }
    const w = x1 - x0, h = y1 - y0, c = mkCanvas(w, h), g = c.getContext('2d');
    const img = g.createImageData(w, h), out = new Uint32Array(img.data.buffer);
    for (let y = 0; y < h; y++) out.set(d.subarray((y0 + y) * Wd + x0, (y0 + y) * Wd + x1), y * w);
    g.putImageData(img, 0, 0);
    return { c, x: x0 - this.ox, y: y0 - this.oy, w, h };
  };

  // ───────────────────────────────────────────────────────────
  // Shared prop builders
  // ───────────────────────────────────────────────────────────
  // speckle: n random 1px/2px flecks from `cols` inside a rect (respects the buffer mask)
  function speck(b, r, x, y, w, h, cols, n, big) {
    for (let i = 0; i < n; i++) {
      const s = big && r.chance(big) ? 2 : 1;
      b.rect(x + r.i(0, w - 1), y + r.i(0, h - 1), s, s, r.pick(cols));
    }
  }
  // vertical grime / rust runs: 1px streaks that fade out at the bottom
  function streaks(b, r, x, y, w, h, c, n, lo, hi) {
    for (let i = 0; i < n; i++) {
      const sx = x + r.i(0, w - 1), sy = y + r.i(0, Math.max(0, h - hi)), len = r.i(lo, hi), ww = r.chance(0.25) ? 2 : 1;
      b.rect(sx, sy, ww, Math.round(len * 0.6), c);
      b.dither(0.5); b.rect(sx, sy + Math.round(len * 0.6), ww, Math.round(len * 0.4), c); b.dither();
    }
  }
  // a jagged crack walking from (x,y) roughly along angle `a`
  function crack(b, r, x, y, len, a, c, branch) {
    let px = x, py = y;
    for (let i = 0; i < len;) {
      const seg = r.i(3, 9), na = a + r.r(-0.7, 0.7), nx = px + Math.cos(na) * seg, ny = py + Math.sin(na) * seg;
      b.line(px, py, nx, ny, c, 1);
      if (branch && r.chance(0.3)) crack(b, r, nx, ny, len * 0.35, a + r.pick([-1, 1]) * r.r(0.5, 1.1), c, false);
      px = nx; py = ny; i += seg;
    }
  }
  // brick courses. cols = [base, alt, alt…], mort = mortar colour, hi/lo = optional top-left / bottom-right bevel
  function bricks(b, r, x, y, w, h, bw, bh, cols, mort, hi, lo) {
    b.rect(x, y, w, h, mort);
    let row = 0;
    for (let yy = y; yy < y + h; yy += bh, row++) {
      for (let xx = x - ((row & 1) ? bw >> 1 : 0); xx < x + w; xx += bw) {
        const cx0 = Math.max(x, xx), cx1 = Math.min(x + w, xx + bw - 1), ch = Math.min(bh - 1, y + h - yy);
        if (cx1 <= cx0) continue;
        b.rect(cx0, yy, cx1 - cx0, ch, r.chance(0.72) ? cols[0] : r.pick(cols));
        if (hi) b.rect(cx0, yy, cx1 - cx0, 1, hi);
        if (lo && ch > 2) b.rect(cx0, yy + ch - 1, cx1 - cx0, 1, lo);
      }
    }
  }
  // diamond chain-link mesh
  function chainlink(b, x, y, w, h, c, step) {
    for (let k = -h; k < w + h; k += step) {
      for (let i = 0; i < h; i++) {
        const xa = x + k + i, xb = x + k + h - i;
        if (xa >= x && xa < x + w) b.px(xa, y + i, c);
        if (xb >= x && xb < x + w) b.px(xb, y + i, c);
      }
    }
  }
  // row of rivets
  function rivetsH(b, x, y, w, step, c, sh) { for (let xx = x; xx < x + w; xx += step) { b.rect(xx, y, 2, 2, c); if (sh) b.rect(xx, y + 2, 2, 1, sh); } }
  function rivetsV(b, x, y, h, step, c, sh) { for (let yy = y; yy < y + h; yy += step) { b.rect(x, yy, 2, 2, c); if (sh) b.rect(x, yy + 2, 2, 1, sh); } }
  // diagonal hazard stripes inside a rect
  function hazard(b, x, y, w, h, c1, c2, sw) {
    b.rect(x, y, w, h, c1);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if ((((xx + yy) % (sw * 2)) + sw * 2) % (sw * 2) < sw) b.px(x + xx, y + yy, c2);
  }
  // A standing human silhouette: x = centre, y = feet, h = height. o.arm: 'down' | 'up' | 'both' | 'hip'
  function person(b, x, y, h, c, o) {
    o = o || {};
    const u = h / 7.6, hw = Math.max(2, Math.round(u * 0.5)), hh = Math.max(2, Math.round(u * 0.6));
    const sh = Math.max(3, Math.round(u * (o.wide ? 1.3 : 1.05))), hy = Math.round(y - h + hh), ty = hy + hh + Math.round(u * 0.35);
    const aw = Math.max(2, Math.round(u * 0.42)), hip = Math.round(ty + u * 2.9);
    b.ell(x, hy, hw, hh, c);
    if (o.hat === 1) { b.rect(x - hw - 1, hy - hh - 1, hw * 2 + 3, Math.max(2, Math.round(u * 0.3)), c); b.rect(x - hw - 3, hy - hh + Math.round(u * 0.25), hw * 2 + 7, Math.max(1, Math.round(u * 0.16)), c); }   // hard hat
    if (o.hat === 2) { b.rect(x - hw, hy - hh - 1, hw * 2 + 1, Math.max(2, Math.round(u * 0.35)), c); b.rect(x - hw + (o.face || 1) * hw, hy - hh + 1, hw + 2, Math.max(1, Math.round(u * 0.18)), c); }   // cap
    if (o.hat === 3) b.ell(x, hy + 1, hw + 2, hh + 2, c);                                   // hood / afro
    b.rect(x - Math.max(1, hw >> 1), hy + hh - 1, Math.max(2, hw), Math.round(u * 0.5) + 1, c);          // neck
    b.poly([[x - sh, ty + u * 0.35], [x - sh + u * 0.35, ty], [x + sh - u * 0.35, ty], [x + sh, ty + u * 0.35], [x + sh * 0.82, hip], [x - sh * 0.82, hip]], c);
    const lw = Math.max(2, Math.round(sh * 0.74));
    b.rect(x - Math.round(sh * 0.82), hip, lw, y - hip, c); b.rect(x + Math.round(sh * 0.82) - lw, hip, lw, y - hip, c);   // legs
    const arm = o.arm || 'down';
    if (arm === 'down' || arm === 'up') b.rect(x - sh - (aw >> 1), ty + Math.round(u * 0.3), aw, Math.round(u * 2.7), c);
    if (arm === 'down') b.rect(x + sh - (aw >> 1), ty + Math.round(u * 0.3), aw, Math.round(u * 2.7), c);
    if (arm === 'up' || arm === 'both') {     // fist in the air
      const d = o.face || 1, ex = x + d * (sh + Math.round(u * 0.55)), ey = Math.round(ty - u * 1.5);
      b.line(x + d * sh, ty + Math.round(u * 0.4), ex, ey, c, aw + 1); b.rect(ex - aw, ey - aw - 1, aw * 2, aw * 2, c);
    }
    if (arm === 'both') { const ex = x - (o.face || 1) * (sh + Math.round(u * 0.5)), ey = Math.round(ty - u * 1.4); b.line(x - (o.face || 1) * sh, ty + Math.round(u * 0.4), ex, ey, c, aw + 1); b.rect(ex - aw, ey - aw - 1, aw * 2, aw * 2, c); }
    if (arm === 'hip') { b.poly([[x - sh, ty + u * 0.4], [x - sh - u * 0.9, ty + u * 1.6], [x - sh * 0.8, hip - u * 0.3], [x - sh * 0.8, hip - u * 0.9], [x - sh - u * 0.3, ty + u * 1.6]], c); b.rect(x + sh - (aw >> 1), ty + Math.round(u * 0.3), aw, Math.round(u * 2.7), c); }
  }

  // The floor: fill the trapezoid between the two wall lines, plus receding seams.
  // cols = dithered ramp far→near; returns nothing. Seams are drawn by the stage.
  function floorBase(b, cols, cell) {
    b.grad(0, BACK, W, H - BACK, cols, cell);
  }
  // a line on the floor that recedes toward the far wall, at world-x `xw`
  function floorRay(b, xw, c, y0, y1, t) { b.line(PX(xw, y0 == null ? BACK : y0), y0 == null ? BACK : y0, PX(xw, y1 == null ? H : y1), y1 == null ? H - 1 : y1, c, t || 1); }
  // an ellipse painted ON the floor (ring markings, pools): centre in world-x / floor row
  // The left/right wall face is the parallelogram under these: screen-x → base row of the wall
  const wallBaseL = x => H - (x / FARX) * (H - BACK);                 // left wall: floor contact row at column x (0…FARX)
  const wallBaseR = x => H - ((W - 1 - x) / FARX) * (H - BACK);
  // paint a side wall face column by column: fn(b, x, yTop, yBase, u) with u = 0 (near, screen edge) … 1 (far corner)
  function wallCols(b, side, height, fn) {
    for (let i = 0; i <= FARX; i++) {
      const x = side < 0 ? i : W - 1 - i, yb = Math.round(H - (i / FARX) * (H - BACK));
      fn(x, height == null ? 0 : yb - height, yb, i / FARX, i);
    }
  }

  // ───────────────────────────────────────────────────────────
  // Runtime helpers
  // ───────────────────────────────────────────────────────────
  // layer → { c, x, y, par }.  Blit at its integer parallax offset.
  function drawLayer(ctx, L, pan) { ctx.drawImage(L.c, L.x - Math.round(pan * L.par), L.y); }
  const off = (L, pan) => -Math.round(pan * L.par);
  function mkLayer(pix, par) { const o = pix.canvas(); o.par = par; return o; }
  // sprite from a Pix (cropped): draw with spr(ctx, s, x, y) where (x,y) is the Pix origin
  function spr(ctx, s, x, y) { ctx.drawImage(s.c, Math.round(x) + s.x, Math.round(y) + s.y); }

  const DEFS = {};
  const ORDER = ['foundry', 'rooftop', 'block', 'scrapyard', 'cathedral'];

  // ═══════════════════════════════════════════════════════════
  // 1 · THE FOUNDRY — steel-mill fight pit
  // ═══════════════════════════════════════════════════════════
  DEFS.foundry = {
    name: 'THE FOUNDRY', sub: 'STEEL DISTRICT · NIGHT SHIFT',
    floorTint: '#6b7386', ambient: '#ffb060', music: 'fight_foundry', edge: '#0d0f16',
    build() {
      const P = PAL({
        ink: 0x0b0d14, s0: 0x141824, s1: 0x1c2231, s2: 0x262e41, s3: 0x323c52, s4: 0x414c65, s5: 0x525f79, s6: 0x66748d, s7: 0x8591a6, s8: 0xaab4c4,
        w0: 0x2e1a18, w1: 0x55261a, w2: 0x8a3a1a, w3: 0xc2591c, w4: 0xee8a26, w5: 0xffc552, w6: 0xfff0b8,
        r0: 0x4a3530, r1: 0x6a4a3c,                      // rust
        l0: 0x33272e, l1: 0x4a3536, l2: 0x5f4648, l3: 0x7a4a37, l4: 0x9a5a36,   // steel in furnace light
        hz: 0xc79a2a, hd: 0x8a7030,                      // hazard yellow, worn
        f0: 0x3a4152, f1: 0x464e60, f2: 0x545c6f, f3: 0x636b7e, f4: 0x747c8e,   // floor steel
      });
      const Q = new Quant(P.$), r = rng(0xF0D1);
      const S = { P };

      // ── L0: the hall's far wall + blast furnace ──
      const m0 = 8, L0 = new Pix(W + m0 * 2, BACK, m0, 0);
      L0.grad(-m0, 0, W + m0 * 2, BACK, [P.ink, P.s0, P.s1, P.s2, P.s3, P.s3, P.s4], 1, (x, y) => Math.pow(y / BACK, 0.9));
      // roof trusses
      for (let x = -40; x < W + 40; x += 160) { L0.line(x, 118, x + 80, 60, P.ink, 3); L0.line(x + 80, 60, x + 160, 118, P.ink, 3); L0.rect(x + 78, 0, 4, 60, P.ink); }
      L0.rect(-m0, 114, W + m0 * 2, 8, P.ink); L0.rect(-m0, 122, W + m0 * 2, 2, P.s1);
      // wall bays: pilasters + tall mill windows
      for (let i = 0, x = -30; x < W + 60; x += 196, i++) {
        L0.rect(x, 124, 16, BACK - 124, P.s1); L0.rect(x, 124, 2, BACK - 124, P.s2); L0.rect(x + 14, 124, 2, BACK - 124, P.s0);
        rivetsV(L0, x + 7, 136, BACK - 140, 34, P.s2, P.s0);
        const wx = x + 40, ww = 132, wy = 150, wh = 190;
        if (i === 4) continue;                        // the furnace hides this bay
        L0.rect(wx - 4, wy - 4, ww + 8, wh + 8, P.s0);
        for (let py = 0; py < 5; py++) for (let px = 0; px < 6; px++) {
          const lit = r(), c = lit < 0.08 ? P.s0 : lit < 0.3 ? P.s2 : lit < 0.9 ? P.s3 : P.s4;
          L0.rect(wx + px * 22, wy + py * 38, 20, 36, c);
          if (lit > 0.5) { L0.rect(wx + px * 22, wy + py * 38, 20, 1, P.s4); L0.dither(0.5); L0.rect(wx + px * 22, wy + py * 38 + 18, 20, 18, P.s2); L0.dither(); }
          if (lit < 0.08) L0.line(wx + px * 22 + 3, wy + py * 38 + 30, wx + px * 22 + 15, wy + py * 38 + 6, P.s2, 1);   // broken pane
        }
      }
      L0.rect(-m0, 352, W + m0 * 2, 6, P.s1); L0.rect(-m0, 352, W + m0 * 2, 1, P.s3);   // string course under the windows
      // pipe runs along the far wall
      for (const [py, ph] of [[372, 10], [388, 6]]) { L0.rect(-m0, py, W + m0 * 2, ph, P.s2); L0.rect(-m0, py, W + m0 * 2, 2, P.s4); L0.rect(-m0, py + ph - 2, W + m0 * 2, 2, P.s1); for (let x = 40; x < W; x += 150) L0.rect(x, py - 1, 6, ph + 2, P.s1); }
      // quiet machinery shapes low on the wall (lost in the haze — stays behind the fighters)
      for (const [x, w, h] of [[110, 120, 96], [286, 70, 60], [520, 150, 78], [1090, 130, 104], [700, 60, 50]]) {
        L0.rect(x, BACK - h, w, h, P.s3); L0.rect(x, BACK - h, w, 2, P.s5); L0.rect(x, BACK - h, 2, h, P.s4); L0.rect(x + w - 3, BACK - h, 3, h, P.s2);
        for (let k = 1; k < 3; k++) L0.rect(x + 2, BACK - h + k * Math.round(h / 3), w - 5, 1, P.s2);
      }
      // THE BLAST FURNACE
      const fx = 820, fw = 250, fcx = fx + fw / 2;
      L0.poly([[fx + 40, 60], [fx + fw - 40, 60], [fx + fw - 12, 190], [fx + fw, 250], [fx + fw, BACK], [fx, BACK], [fx, 250], [fx + 12, 190]], P.s1);
      L0.poly([[fx + 40, 60], [fx + 78, 60], [fx + 60, 190], [fx + 50, 250], [fx + 50, BACK], [fx, BACK], [fx, 250], [fx + 12, 190]], P.s0);                 // shadow side
      L0.poly([[fx + fw - 90, 60], [fx + fw - 62, 60], [fx + fw - 44, 190], [fx + fw - 36, 250], [fx + fw - 36, BACK], [fx + fw - 64, BACK], [fx + fw - 64, 250], [fx + fw - 72, 190]], P.s2);   // lit plate
      for (let y = 96; y < BACK; y += 44) { L0.rect(fx + (y < 190 ? 34 - (y - 60) * 0.2 : y < 250 ? 8 - (y - 190) * 0.13 : 0), y, fw - 2 * (y < 190 ? 34 - (y - 60) * 0.2 : y < 250 ? 8 - (y - 190) * 0.13 : 0), 5, P.ink); L0.rect(fx + 50, y, fw - 100, 1, P.s3); }
      // bustle pipe (the hot-blast ring) + tuyeres with peep-hole glow
      L0.rect(fx - 22, 300, fw + 44, 26, P.s0); L0.rect(fx - 22, 300, fw + 44, 3, P.s3); L0.rect(fx - 22, 323, fw + 44, 3, P.ink);
      for (let k = 0; k < 6; k++) { const tx = fx + 14 + k * 44; L0.rect(tx, 326, 8, 26, P.s0); L0.rect(tx, 326, 2, 26, P.s2); L0.rect(tx + 1, 352, 6, 5, P.w4); L0.rect(tx + 2, 353, 4, 3, P.w6); }
      // charging mouth up top: the glow that lights the hall
      L0.rect(fcx - 46, 150, 92, 40, P.w2); L0.rect(fcx - 40, 156, 80, 30, P.w4); L0.rect(fcx - 30, 162, 60, 20, P.w5); L0.rect(fcx - 16, 167, 32, 10, P.w6);
      for (let k = -2; k <= 2; k++) L0.rect(fcx + k * 18 - 2, 150, 4, 40, P.s0);      // grate bars
      L0.rect(fcx - 52, 144, 104, 6, P.ink); L0.rect(fcx - 52, 190, 104, 6, P.ink);
      // tap-hole spill at the foot (dim, behind the pit wall)
      L0.rect(fcx - 20, BACK - 34, 40, 34, P.w1); L0.rect(fcx - 12, BACK - 26, 24, 26, P.w2);
      // light: the furnace mouth warms the wall around it; the haze low down stays cool
      L0.lsh = 1;
      L0.mix(-m0, 360, W + m0 * 2, BACK - 360, P.s6, (x, y) => Math.pow((y - 360) / (BACK - 360), 0.8) * 0.62, 4);   // smoke bank: the hall pales toward the pit
      L0.glow(fcx, 172, 300, 210, P.w3, 0.62, 1.15, 4);
      L0.glow(410, 300, 150, 130, P.w3, 0.3, 1, 2);      // spill light from the pour (drawn on L1)
      L0.quant(Q, 0);
      // re-stamp the hottest pixels so the dither never dulls them
      L0.rect(fcx - 16, 167, 32, 10, P.w6);
      S.L0 = mkLayer(L0, m0);

      // ── L1: catwalk, crane rail + ladle (the pour) ──
      const m1 = 14, L1 = new Pix(W + m1 * 2, BACK, m1, 0);
      // crane rail across the top
      L1.rect(-m1, 126, W + m1 * 2, 10, P.ink); L1.rect(-m1, 136, W + m1 * 2, 2, P.s2);
      for (let x = 10; x < W; x += 64) L1.rect(x, 138, 3, 5, P.ink);
      // trolley + ladle hanging from it
      const lx = 360;
      L1.rect(lx - 40, 136, 80, 16, P.s0); L1.rect(lx - 40, 136, 80, 2, P.s3); L1.rect(lx - 30, 152, 8, 6, P.ink); L1.rect(lx + 22, 152, 8, 6, P.ink);
      L1.rect(lx - 27, 158, 2, 42, P.s3); L1.rect(lx + 25, 158, 2, 42, P.s3);
      L1.poly([[lx - 44, 200], [lx + 44, 200], [lx + 34, 262], [lx - 34, 262]], P.s1);
      L1.poly([[lx - 44, 200], [lx - 26, 200], [lx - 20, 262], [lx - 34, 262]], P.s0);
      L1.rect(lx - 46, 198, 92, 6, P.s0); L1.rect(lx - 46, 198, 92, 2, P.w4);                    // rim, lit from inside
      L1.rect(lx - 40, 226, 80, 4, P.ink); L1.rect(lx + 6, 206, 22, 2, P.s3);
      L1.rect(lx + 40, 204, 14, 6, P.s0); L1.rect(lx + 44, 206, 12, 3, P.w5);                    // pouring lip
      // the mould car it pours into
      L1.rect(lx + 22, 388, 76, 30, P.s2); L1.rect(lx + 22, 388, 76, 3, P.w3); L1.rect(lx + 28, 391, 64, 3, P.w5); L1.rect(lx + 22, 414, 76, 4, P.s1);
      // catwalk: deck, kick plate, railing
      const cy = 326;
      const span = (x0, x1) => {
        L1.rect(x0, cy, x1 - x0, 7, P.s0); L1.rect(x0, cy, x1 - x0, 2, P.s4); L1.rect(x0, cy + 7, x1 - x0, 2, P.ink);
        for (let x = x0; x < x1; x += 22) L1.rect(x, cy + 9, 2, 5, P.ink);
        L1.rect(x0, cy - 30, x1 - x0, 2, P.s2); L1.rect(x0, cy - 16, x1 - x0, 1, P.s1);
        for (let x = x0; x <= x1 - 2; x += 44) L1.rect(x, cy - 30, 2, 30, P.s1);
        for (let x = x0 + 12; x < x1 - 30; x += 88) L1.line(x, cy + 9, x + 40, cy + 34, P.s1, 2);
      };
      span(-m1, 250); span(500, 800); span(1090, W + m1);
      // catwalk hangers + support columns (they fade into the haze before they reach the fighters)
      for (const x of [20, 236, 512, 786, 1100, 1250]) L1.rect(x, 138, 3, cy - 138, P.s0);
      for (const x of [226, 506, 790, 1096]) {
        L1.rect(x, cy + 9, 14, BACK - cy - 9, P.s2); L1.rect(x, cy + 9, 2, BACK - cy - 9, P.s4); L1.rect(x + 12, cy + 9, 2, BACK - cy - 9, P.s1);
        for (let y = cy + 30; y < BACK; y += 40) L1.rect(x + 2, y, 10, 1, P.s1);
      }
      L1.lsh = 1;
      L1.mix(-m1, cy + 9, W + m1 * 2, BACK - cy - 9, P.s6, (x, y) => smooth((y - cy - 9) / 170) * 0.74, 4);
      // the crew, watching from the rail (static ones; a few animated ones are drawn live)
      const crew = [];
      for (const [x0, x1] of [[10, 240], [512, 790], [1104, 1270]]) for (let x = x0 + 14; x < x1 - 10; x += r.i(20, 38)) crew.push(x);
      S.crew = [];
      crew.forEach((x, i) => {
        const h = r.i(42, 50), o = { hat: r.chance(0.6) ? 1 : 0, arm: r.pick(['down', 'down', 'hip']), wide: r.chance(0.3) };
        if (i % 4 === 1) { S.crew.push({ x, h, hat: o.hat, ph: r.i(0, 99) }); return; }
        person(L1, x, cy, h, P.ink, o);
      });
      L1.glow(lx + 46, 300, 130, 140, P.w3, 0.5, 1, 3);         // the pour lights the ladle and car
      L1.quant(Q, 0);
      S.L1 = mkLayer(L1, m1);
      S.pour = { x: lx + 50, y0: 209, y1: 390 };

      // ── L2: hanging lamps, near chains ──
      const m2 = 24, L2 = new Pix(W + m2 * 2, 300, m2, 0);
      S.lamps = [250, 640, 1030];
      for (const x of S.lamps) {
        L2.rect(x - 1, 0, 2, 150, P.ink);
        L2.poly([[x - 8, 150], [x + 8, 150], [x + 26, 172], [x - 26, 172]], P.s0);
        L2.rect(x - 26, 170, 52, 3, P.ink); L2.rect(x - 6, 150, 12, 2, P.s3); L2.line(x - 9, 152, x - 24, 169, P.s2, 1);
        L2.rect(x - 14, 173, 28, 3, P.w5); L2.rect(x - 8, 173, 16, 3, P.w6);
      }
      for (const [x, len] of [[118, 210], [136, 150], [1150, 230], [1174, 120], [470, 96], [842, 110]]) {       // chains
        for (let y = 0; y < len; y += 6) { L2.rect(x, y, 2, 4, P.s0); L2.rect(x - 1, y + 3, 4, 3, P.ink); }
        L2.rect(x - 3, len, 8, 6, P.ink); L2.rect(x - 1, len + 6, 2, 8, P.ink); L2.rect(x - 1, len + 12, 7, 2, P.ink); L2.rect(x + 5, len + 8, 2, 6, P.ink);
      }
      S.L2 = mkLayer(L2, m2);

      // lamp light cones: additive stipple (one sprite, all three lamps), drawn over L0-L2
      const cone = new Pix(W + m2 * 2, BACK - 170, m2, -170);
      for (const x of S.lamps) {
        cone.dfn(x - 190, 176, 380, BACK - 176, P.w4, (px, py) => {
          const t = (py - 176) / (BACK - 176), half = 14 + t * 170, dx = Math.abs(px - x) / half;
          return dx >= 1 ? 0 : (dx < 0.82 ? 0.5 : 0.25) - t * 0.16;
        });
      }
      S.cone = mkLayer(cone, m2);

      // ── world layer: pit wall, side walls, floor ──
      const LW = new Pix(W, H, 0, 0);
      floorBase(LW, [P.f1, P.f2, P.f2, P.f3], 1);
      // plate seams
      for (let xw = -80; xw <= W + 80; xw += 120) { floorRay(LW, xw, P.f0); floorRay(LW, xw + 1, P.f4); }
      for (const y of [BACK + 14, BACK + 38, BACK + 74, BACK + 116]) { LW.rect(0, y, W, 1, P.f0); LW.rect(0, y + 1, W, 1, P.f4); }
      for (let i = 0; i < 46; i++) { const xw = r.i(60, W - 60), y = r.pick([BACK + 14, BACK + 38, BACK + 74, BACK + 116]); LW.rect(PX(Math.round(xw / 120) * 120 + r.pick([6, -8]), y + 4), y + 4, 2, 2, P.f0); }
      // wear: scuffed lighter patches and dark scrapes
      for (let i = 0; i < 60; i++) { const x = r.i(80, W - 80), y = r.i(BACK + 4, H - 6), w = r.i(8, 46); LW.dither(r.pick([0.25, 0.5])); LW.rect(x, y, w, 1 + r.i(0, 1), r.chance(0.6) ? P.f4 : P.f0); }
      LW.dither();
      // painted ring + start marks (worn)
      LW.dither(0.75); LW.ring(CX, FLOOR + 10, 470, 58, 5, P.hd); LW.dither(0.5); LW.ring(CX, FLOOR + 10, 462, 54, 2, P.hz);
      LW.dither(0.75); LW.rect(CX - 150, FLOOR + 6, 44, 4, P.f4); LW.rect(CX + 106, FLOOR + 6, 44, 4, P.f4); LW.dither();
      for (let i = 0; i < 50; i++) LW.rect(r.i(160, W - 160), r.i(BACK + 6, H - 4), r.i(6, 20), r.i(2, 5), P.f2);                // paint flaked off
      // drain grate, scorch marks where slag has been dumped
      { const gx = PX(1010, BACK + 20), gy = BACK + 16; LW.rect(gx, gy, 54, 10, P.f0); for (let k = 0; k < 9; k++) LW.rect(gx + 2 + k * 6, gy + 2, 3, 6, P.s1); LW.rect(gx, gy + 10, 54, 1, P.f4); }
      for (const [x, y, rx] of [[250, BACK + 30, 46], [940, H - 30, 60], [520, H - 18, 40]]) { LW.dither(0.5); LW.ell(x, y, rx, rx * 0.18, P.f0); LW.dither(0.75); LW.ell(x - 6, y, rx * 0.5, rx * 0.09, P.f0); LW.dither(); }
      // pools of lamp light on the steel
      for (const x of S.lamps) LW.glow(x, FLOOR + 6, 260, 70, P.f4, 0.4, 1.2);
      LW.mix(0, BACK, W, H - BACK, P.f0, (x, y) => Math.max(0, (y - FLOOR - 30) / 50) * 0.5 + Math.pow(Math.abs(x - CX) / CX, 3) * 0.5);
      LW.quant(new Quant([P.f0, P.f1, P.f2, P.f3, P.f4, P.hz, P.hd, P.s2]), 2, 1, 0, BACK, W, H - BACK);

      // pit wall along the back edge: steel kerb + pipe rail
      const kh = 40;
      LW.rect(FARX, BACK - kh, W - FARX * 2, kh, P.s4);
      LW.rect(FARX, BACK - kh, W - FARX * 2, 3, P.s7); LW.rect(FARX, BACK - kh + 3, W - FARX * 2, 1, P.s5);
      LW.rect(FARX, BACK - 6, W - FARX * 2, 6, P.s3); LW.rect(FARX, BACK - 1, W - FARX * 2, 1, P.s2);
      for (let x = FARX + 30; x < W - FARX; x += 96) { LW.rect(x, BACK - kh + 4, 2, kh - 10, P.s3); LW.rect(x + 2, BACK - kh + 4, 1, kh - 10, P.s5); rivetsV(LW, x + 8, BACK - kh + 9, kh - 18, 11, P.s6, P.s3); }
      LW.dither(0.5); LW.rect(FARX, BACK - kh + 4, W - FARX * 2, 5, P.hd); LW.dither();
      streaks(LW, r, FARX, BACK - kh + 6, W - FARX * 2, kh - 8, P.s3, 60, 6, 22);
      // rail
      LW.rect(FARX, BACK - kh - 30, W - FARX * 2, 3, P.s5); LW.rect(FARX, BACK - kh - 30, W - FARX * 2, 1, P.s7); LW.rect(FARX, BACK - kh - 15, W - FARX * 2, 2, P.s4);
      for (let x = FARX + 14; x < W - FARX; x += 64) { LW.rect(x, BACK - kh - 30, 3, 30, P.s4); LW.rect(x, BACK - kh - 30, 1, 30, P.s6); }

      // side walls: riveted plate + the I-beam on the contact line
      for (const side of [-1, 1]) {
        wallCols(LW, side, null, (x, yt, yb, u) => {
          LW.rect(x, 0, 1, yb, u < 0.4 ? P.s2 : P.s4);
          LW.rect(x, yb, 1, 3, P.s0);
        });
        const X = i => side < 0 ? i : W - 1 - i;                    // column i counted from the screen edge
        const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
        // plate seams follow the wall's slope
        for (let k = 0; k < 9; k++) {
          const y0 = 60 + k * 78;
          for (let i = 0; i <= FARX; i++) { const yy = Math.round(y0 - i * 2 * 0.25); if (yy < wallBaseL(i) - 4) { R(i, yy, 1, 1, i > 27 ? P.s2 : P.s0); R(i, yy + 1, 1, 1, i > 27 ? P.s6 : P.s3); if (i % 9 === 4) R(i, yy + 5, 2, 2, i > 27 ? P.s6 : P.s4); } }
        }
        streaks(LW, r, side < 0 ? 2 : W - FARX, 60, FARX - 4, 420, P.r0, 14, 20, 70);
        // hazard band up high + at the top of the pit
        for (let i = 0; i <= FARX; i++) {
          const y0 = Math.round(300 - i * 0.5);
          for (let yy = 0; yy < 22; yy++) R(i, y0 + yy, 1, 1, ((i + yy) % 16) < 8 ? P.hz : P.s0);
          R(i, y0 - 2, 1, 2, P.s0); R(i, y0 + 22, 1, 2, P.s0);
        }
        // I-beam pillar standing on the contact line (x = WALL ± a few px)
        const bx = 28;
        R(bx, 0, 22, FLOOR + 4, P.s3); R(bx, 0, 3, FLOOR + 4, P.s1); R(bx + 3, 0, 2, FLOOR + 4, P.s5);
        R(bx + 17, 0, 5, FLOOR + 4, P.s6); R(bx + 21, 0, 1, FLOOR + 4, P.s8); R(bx + 16, 0, 1, FLOOR + 4, P.s1);
        for (let y = 130; y < FLOOR - 20; y += 26) { R(bx + 8, y, 2, 2, P.s6); R(bx + 8, y + 2, 2, 1, P.s1); R(bx + 12, y + 13, 2, 2, P.s6); R(bx + 12, y + 15, 2, 1, P.s1); }
        for (let yy = 0; yy < 44; yy++) for (let i = 0; i < 22; i++) R(bx + i, 356 + yy, 1, 1, ((i + yy) % 14) < 7 ? P.hz : P.s0);
        R(bx, 354, 22, 2, P.s0); R(bx, 400, 22, 2, P.s0);
        R(bx - 4, FLOOR - 10, 30, 14, P.s1); R(bx - 4, FLOOR - 10, 30, 2, P.s5); R(bx - 4, FLOOR + 4, 30, 3, P.s0);   // base plate
        R(bx - 1, FLOOR - 6, 2, 2, P.s6); R(bx + 21, FLOOR - 6, 2, 2, P.s6);
      }
      // darkness gathers at the top of the walls
      LW.lsh = 1;
      LW.mix(0, 0, FARX + 2, 420, P.ink, (x, y) => Math.pow(1 - y / 420, 1.2) * 0.9, 4);
      LW.mix(W - FARX - 2, 0, FARX + 2, 420, P.ink, (x, y) => Math.pow(1 - y / 420, 1.2) * 0.9, 4);
      LW.quant(Q, 0, 1, 0, 0, FARX + 2, 424); LW.quant(Q, 0, 1, W - FARX - 2, 0, FARX + 2, 424);
      S.LW = LW.canvas(true);

      // ── front: top vignette + a few foreground chains at the very edges ──
      const F = new Pix(W, 230, 0, 0);
      F.dfn(0, 0, W, 150, P.ink, (x, y) => Math.max(0, 1 - y / 110) * 0.9 + Math.max(0, 1 - Math.min(x, W - x) / 90) * Math.max(0, 1 - y / 150) * 0.5, 2);
      for (const [x, len] of [[10, 196], [1266, 164]]) {      // two chains hanging just inside the lens, at the very edges
        for (let y = 0; y < len; y += 9) { F.rect(x, y, 3, 6, P.ink); F.rect(x - 2, y + 5, 7, 4, P.ink); F.rect(x, y + 6, 3, 2, 0); }
        F.rect(x - 4, len, 11, 8, P.ink); F.rect(x, len + 8, 3, 10, P.ink); F.rect(x, len + 16, 9, 3, P.ink); F.rect(x + 7, len + 10, 3, 8, P.ink);
      }
      S.F = F.canvas(true);

      // ── animated sprites ──
      // furnace-mouth bloom (additive)
      const g = new Pix(360, 280, 180, 140);
      g.dfn(-180, -140, 360, 280, P.w3, (x, y) => { const d = Math.hypot(x / 180, y / 140); return d >= 1 ? 0 : Math.pow(1 - d, 1.5) * 0.9; }, 2);
      S.bloom = g.canvas(); S.fcx = fcx;
      // animated crew member, two poses
      S.crewSpr = [0, 1].map(h => ['down', 'up', 'both'].map(arm => { const p = new Pix(40, 70, 20, 68); person(p, 0, 0, 46, P.ink, { hat: h, arm }); return p.canvas(); }));
      S.cy = cy;
      // crane hook block (hangs off the rail on a swaying chain)
      { const b = new Pix(40, 60, 20, 0);
        b.rect(-9, 0, 18, 16, P.s0); b.rect(-9, 0, 18, 2, P.s3); b.rect(-11, 4, 22, 3, P.ink); b.rect(-3, 6, 6, 6, P.hz);
        b.rect(-2, 16, 4, 12, P.ink); b.ring(0, 36, 10, 10, 4, P.ink); b.clear(-11, 24, 9, 10); b.rect(-10, 33, 4, 4, P.ink); b.rect(-1, 16, 1, 10, P.s3);
        S.hook = b.canvas(); }
      S.hookAt = { x: 744, y: 138, len: 112 };
      return S;
    },
    back(ctx, S, t, pan) {
      const P = S.P;
      drawLayer(ctx, S.L0, pan);
      // furnace breathing
      const o0 = off(S.L0, pan), pulse = 0.5 + 0.5 * Math.sin(t * 0.045) * Math.sin(t * 0.013 + 1);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.22 + 0.22 * Math.round(pulse * 5) / 5;
      spr(ctx, S.bloom, S.fcx + o0, 172);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      // sparks boiling out of the furnace mouth
      for (let i = 0; i < 16; i++) {
        const life = 70 + hash(i * 7) * 60, a = (t + hash(i * 13) * life) % life, k = a / life;
        const x = S.fcx + o0 + (hash(i * 31 + Math.floor((t + hash(i * 13) * life) / life)) - 0.5) * 80 + Math.sin(a * 0.1 + i) * 6;
        const y = 160 - a * (0.5 + hash(i * 5) * 0.6);
        ctx.fillStyle = k < 0.4 ? css(P.w6) : k < 0.75 ? css(P.w4) : css(P.w2);
        ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
      }
      drawLayer(ctx, S.L1, pan);
      const o1 = off(S.L1, pan);
      // the pour: a falling ribbon of molten steel
      const px = S.pour.x + o1, py0 = S.pour.y0, py1 = S.pour.y1;
      ctx.fillStyle = css(P.w3); ctx.fillRect(px - 3, py0, 8, py1 - py0);
      ctx.fillStyle = css(P.w5); ctx.fillRect(px - 2, py0, 6, py1 - py0);
      ctx.fillStyle = css(P.w6);
      for (let y = py0; y < py1; y += 6) { const w = 2 + ((hash(Math.floor((y - t * 5) / 6)) * 3) | 0); ctx.fillRect(px - 1 + ((hash(Math.floor((y - t * 5) / 6) + 9) * 2) | 0), y, w, 6); }
      ctx.fillStyle = css(P.w6); ctx.fillRect(px - 6, py1 - 2, 14, 3);
      for (let i = 0; i < 22; i++) {           // splash
        const life = 26 + hash(i * 3) * 30, a = (t + hash(i * 17) * life) % life, n = Math.floor((t + hash(i * 17) * life) / life);
        const vx = (hash(i * 11 + n) - 0.5) * 5, vy = -2 - hash(i * 23 + n) * 3.4;
        const x = px + vx * a, y = py1 + vy * a + 0.12 * a * a;
        if (y > py1 + 30) continue;
        ctx.fillStyle = a < life * 0.5 ? css(P.w6) : css(P.w4);
        ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
      }
      // crew on the catwalk — the animated few
      for (const c of S.crew) {
        const ph = (t + c.ph * 7) % 240, pose = ph < 30 ? 1 : (ph > 120 && ph < 140) ? 2 : 0;
        spr(ctx, S.crewSpr[c.hat][pose], c.x + o1, S.cy - (pose ? ((t >> 2) & 1) : 0));
      }
      // the idle crane hook, swaying
      { const h = S.hookAt, th = Math.sin(t * 0.022) * 0.085 + Math.sin(t * 0.009) * 0.03, hx = h.x + o1;
        ctx.fillStyle = css(P.ink);
        for (let i = 0; i < h.len; i += 6) { const x = Math.round(hx + Math.sin(th) * i); ctx.fillRect(x, h.y + i, 2, 4); ctx.fillRect(x - 1, h.y + i + 3, 4, 3); }
        spr(ctx, S.hook, hx + Math.sin(th) * h.len, h.y + h.len); }
      drawLayer(ctx, S.L2, pan);
      // lamp cones
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.2;
      drawLayer(ctx, S.cone, pan);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(S.LW.c, 0, 0);
    },
    front(ctx, S, t, pan) {
      const P = S.P;
      // drifting sparks in front of the action
      for (let i = 0; i < 14; i++) {
        const life = 240 + hash(i * 9) * 200, a = (t + hash(i * 21) * life) % life, n = Math.floor((t + hash(i * 21) * life) / life);
        const x = hash(i * 41 + n) * W + Math.sin(a * 0.03 + i) * 30 - pan * 30, y = H - 20 - a * (0.8 + hash(i) * 0.9);
        if (y < 60) continue;
        ctx.fillStyle = (a + i * 3) % 14 < 9 ? css(P.w5) : css(P.w3);
        ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
      }
      ctx.drawImage(S.F.c, S.F.x, S.F.y);
    },
  };

  // ═══════════════════════════════════════════════════════════
  // 2 · ROOFTOP 23 — rain-slick city rooftop at night
  // ═══════════════════════════════════════════════════════════
  // neon tube letters: polylines on a 4×6 grid
  const TUBE = {
    L: [[[0, 0], [0, 6], [4, 6]]], U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
    C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]], K: [[[0, 0], [0, 6]], [[4, 0], [0, 3], [4, 6]]],
    Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]], 2: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [0, 6], [4, 6]]],
    3: [[[0, 0], [4, 0], [2, 2.6], [3, 2.6], [4, 3.6], [4, 5], [3, 6], [1, 6], [0, 5]]],
    B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
    A: [[[0, 6], [0, 2], [2, 0], [4, 2], [4, 6]], [[0, 4], [4, 4]]], R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[2, 3], [4, 6]]],
    O: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]]], T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
    E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]], H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
    N: [[[0, 6], [0, 0], [4, 6], [4, 0]]], S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
    I: [[[2, 0], [2, 6]]], D: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 1], [3, 0], [0, 0]]], P: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
    G: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3], [2, 3]]], M: [[[0, 6], [0, 0], [2, 3], [4, 0], [4, 6]]],
  };
  // draw `str` as tubes: each pass = [thickness, colour]
  function tubes(b, str, x, y, u, adv, passes) {
    for (const [t, c] of passes) {
      let cx = x;
      for (const ch of str) {
        const g = TUBE[ch];
        if (g) for (const pl of g) for (let i = 0; i + 1 < pl.length; i++) b.line(cx + pl[i][0] * u, y + pl[i][1] * u, cx + pl[i + 1][0] * u, y + pl[i + 1][1] * u, c, t);
        cx += adv;
      }
    }
  }
  // a tower block: wall, lit edge, shadow side, window grid. Returns the lit windows.
  function tower(b, r, x, w, top, bot, o) {
    b.rect(x, top, w, bot - top, o.wall);
    b.rect(x, top, 2, bot - top, o.hi);
    const sw = Math.max(4, Math.round(w * 0.2));
    b.rect(x + w - sw, top, sw, bot - top, o.side);
    b.rect(x - 2, top - 4, w + 4, 4, o.side); b.rect(x - 2, top - 4, w + 4, 1, o.hi);
    const lit = [];
    for (let yy = top + o.my; yy + o.ch < bot - 4; yy += o.ch + o.gy) for (let xx = x + o.mx; xx + o.cw <= x + w - o.mx; xx += o.cw + o.gx) {
      const on = r.chance(o.pLit), dark = xx > x + w - sw - o.cw;
      const c = on ? r.pick(o.lit) : (dark ? o.winD || o.win : o.win);
      b.rect(xx, yy, o.cw, o.ch, c);
      if (on) { lit.push([xx, yy, c]); if (o.cw > 5 && o.sill) b.rect(xx, yy + o.ch - 2, o.cw, 2, o.sill); }
    }
    return lit;
  }
  // chain-link fence as a side wall: mesh sheared onto the receding wall plane, three posts,
  // barbed wire. Leaves the mesh see-through (the stage's parallax layers show behind it).
  function fenceWall(LW, side, o) {
    const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
    const hgt = o.h;
    for (let c0 = -260; c0 < hgt + 200; c0 += o.step) {
      for (let i = 0; i <= FARX; i++) {
        const yb = H - i * 2;
        const v1 = c0 + i * 3, v2 = c0 + 204 - i * 3;      // two diagonal families in wall space
        if (v1 > 2 && v1 < hgt) R(i, yb - v1 - 4, 1, 5, o.mesh);
        if (v2 > 2 && v2 < hgt) R(i, yb - v2, 1, 1, o.mesh);
      }
    }
    for (let i = 0; i <= FARX; i++) {                       // top + bottom rails, tension wire
      const yb = H - i * 2;
      R(i, yb - hgt - 2, 1, 4, o.rail); R(i, yb - hgt - 2, 1, 1, o.hi);
      R(i, yb - o.kh, 1, o.kh, i > 46 ? o.kerbL : o.kerb); R(i, yb - o.kh, 1, 2, o.kerbHi); R(i, yb - o.kh + 2, 1, 1, o.kerbD); R(i, yb - 2, 1, 2, o.kerbD); R(i, yb, 1, 3, o.shadow);
      if (i % 23 === 11) R(i, yb - o.kh + 3, 1, o.kh - 5, o.kerbD);
      R(i, yb - Math.round(hgt * 0.5), 1, 2, o.rail);
    }
    // barbed wire on angled arms
    for (let i = 0; i <= FARX; i++) {
      const yb = H - i * 2 - hgt - 2;
      for (let k = 0; k < 3; k++) { const yy = yb - 8 - k * 8; R(i, yy + ((i + k) % 4 === 0 ? -1 : 0), 1, 1, o.rail); if ((i + k * 3) % 7 === 0) { R(i, yy - 2, 1, 5, o.mesh); } }
    }
    const post = (i, w, face) => {
      const yb = H - i * 2, top = yb - hgt - 30;
      R(i, top, w, yb - top + 2, o.post); R(i, top, 1, yb - top + 2, face ? o.postD : o.hi); R(i + w - 1, top, 1, yb - top + 2, face ? o.hi : o.postD);
      if (w > 6) R(i + w - 3, top, 2, yb - top + 2, o.hi2);
      R(i - 1, top - 3, w + 2, 3, o.postD); R(i - 1, top - 3, w + 2, 1, o.hi);
      R(i - 2, yb - 4, w + 4, 6, o.postD); R(i - 2, yb - 4, w + 4, 1, o.hi);
      for (let y = top + 20; y < yb - 10; y += 46) { R(i, y, w, 3, o.postD); R(i, y, w, 1, o.hi); }
    };
    post(FARX - 5, 6, false); post(34, 12, true); post(0, 7, false);
  }

  DEFS.rooftop = {
    name: 'ROOFTOP 23', sub: 'NEON WARD · 2:47 AM',
    floorTint: '#7f93ad', ambient: '#62d6d0', music: 'fight_rooftop', edge: '#070a14',
    build() {
      const P = PAL({
        ink: 0x070a14, n0: 0x0c1224, n1: 0x121a33, n2: 0x1a2546, n3: 0x24335c, n4: 0x314570, n5: 0x425a86, n6: 0x5a759c, n7: 0x7c95b4, n8: 0xa8bccf,
        v0: 0x2a2a5c, v1: 0x45386e, v2: 0x65487e, v3: 0x86598a,                 // city glow on the low sky
        t0: 0x1f4a5a, t1: 0x2d6b78, t2: 0x45929a, t3: 0x7cc4c0, t4: 0xc4f0e4,   // teal neon
        m0: 0x4a1f4f, m1: 0x7a2a6e, m2: 0xb83a8c, m3: 0xea5aa8, m4: 0xffa0d0, m5: 0xffe0f0,   // magenta neon
        y0: 0xb98a44, y1: 0xf0c468, y2: 0xfff0b0, rd: 0xff3b30, rk: 0x7a1820,
        g0: 0x2d3a52, g1: 0x394862, g2: 0x465671, g3: 0x55667f, g4: 0x687a92, g5: 0x8496aa,   // wet roof
        hz: 0xd2a628,
      });
      const Q = new Quant(P.$), r = rng(0x2323), S = { P };

      // ── L0: storm sky, city glow, the far skyline ──
      const m0 = 6, L0 = new Pix(W + m0 * 2, BACK, m0, 0);
      L0.grad(-m0, 0, W + m0 * 2, BACK, [P.ink, P.n0, P.n1, P.n2, P.v0, P.v1, P.v2, P.v3], 2, (x, y) => Math.pow(y / BACK, 1.15));
      // cloud decks: darker bellies, lit from under by the city
      for (let k = 0; k < 26; k++) {
        const cx = r.i(-40, W + 40), cy = r.i(110, 330), rw = r.i(90, 260), rh = r.i(8, 22), dark = cy < 220;
        L0.dither(0.5, 2); L0.ell(cx, cy, rw, rh, dark ? P.n0 : P.n1);
        L0.dither(); L0.ell(cx + r.i(-20, 20), cy - 3, rw * 0.7, rh * 0.6, dark ? P.n0 : P.n1);
        L0.dither(0.5, 2); L0.ell(cx + r.i(-30, 30), cy + rh * 0.7, rw * 0.6, 4, dark ? P.n2 : P.v0); L0.dither();
      }
      // far skyline — pale, almost lost in the glow
      for (let x = -m0; x < W + m0;) {
        const w = r.i(26, 64), top = r.i(350, 470);
        L0.rect(x, top, w, BACK - top, P.v1); L0.rect(x, top, 1, BACK - top, P.v2);
        if (r.chance(0.3)) L0.rect(x + (w >> 1), top - r.i(10, 30), 1, 30, P.v1);
        for (let yy = top + 6; yy < BACK - 6; yy += 7) for (let xx = x + 3; xx < x + w - 3; xx += 5) if (r.chance(0.16)) L0.rect(xx, yy, 2, 3, r.chance(0.7) ? P.v3 : P.y0);
        x += w + r.i(-6, 14);
      }
      S.L0 = mkLayer(L0, m0);
      // lightning bolts (shown for a couple of frames)
      S.bolts = [300, 720, 1060].map(bx => {
        const b = new Pix(160, 330, 80, 0); let x = 0, y = 96;
        while (y < 330) { const nx = x + r.i(-16, 16), ny = y + r.i(10, 26); b.line(x, y, nx, ny, P.t4, 2); if (r.chance(0.3)) b.line(x, y, x + r.i(-40, 40), y + r.i(20, 50), P.n8, 1); x = nx; y = ny; }
        const c = b.canvas(); c.bx = bx; return c;
      });

      // ── L1: the mid skyline ──
      const m1 = 12, L1 = new Pix(W + m1 * 2, BACK, m1, 0);
      const WIN1 = { wall: P.n2, hi: P.n4, side: P.n1, win: P.n1, winD: P.n0, lit: [P.y0, P.y1, P.t2, P.y0, P.m2], cw: 4, ch: 6, gx: 4, gy: 6, mx: 6, my: 10, pLit: 0.2 };
      S.beacons = []; S.flick = [];
      const mids = [[-20, 96, 330], [84, 72, 262], [166, 112, 360], [286, 62, 226], [356, 122, 304], [488, 84, 392], [578, 104, 250], [690, 74, 344], [770, 124, 286], [900, 74, 384], [980, 112, 236], [1098, 92, 324], [1196, 110, 280]];
      mids.forEach(([x, w, top], i) => {
        const lit = tower(L1, r, x, w, top, BACK, Object.assign({}, WIN1, i % 3 === 1 ? { cw: 6, ch: 4, gx: 5, gy: 7 } : i % 3 === 2 ? { cw: 3, ch: 8, gx: 3, gy: 5 } : null));
        for (const l of lit) if (l[1] < 400 && r.chance(0.06)) S.flick.push({ x: l[0], y: l[1], w: i % 3 === 1 ? 6 : i % 3 === 2 ? 3 : 4, h: i % 3 === 1 ? 4 : i % 3 === 2 ? 8 : 6, c: l[2], L: 1, p: r.i(40, 160), s: r.i(0, 999) });
        // roof furniture
        if (i % 2 === 0) { const ax = x + r.i(12, w - 12), ah = r.i(34, 70); L1.rect(ax, top - 4 - ah, 2, ah, P.n1); L1.rect(ax - 4, top - ah + 6, 10, 1, P.n1); L1.rect(ax - 2, top - ah + 14, 6, 1, P.n1); S.beacons.push({ x: ax, y: top - 4 - ah - 2, s: r.i(0, 90) }); }
        else { const bx = x + r.i(6, Math.max(7, w - 34)); L1.rect(bx, top - 16, 26, 12, P.n1); L1.rect(bx, top - 16, 26, 1, P.n3); L1.rect(bx + 3, top - 12, 8, 6, P.n0); }
      });
      // water tower on the tall block
      { const x = 630, y = 250 - 4;
        L1.rect(x - 22, y - 30, 2, 30, P.n1); L1.rect(x + 20, y - 30, 2, 30, P.n1); L1.line(x - 21, y - 2, x + 20, y - 28, P.n1, 1); L1.line(x + 20, y - 2, x - 21, y - 28, P.n1, 1);
        L1.rect(x - 28, y - 78, 56, 50, P.n1); L1.rect(x - 28, y - 78, 3, 50, P.n3); for (let k = 0; k < 4; k++) L1.rect(x - 28, y - 70 + k * 12, 56, 1, P.n0);
        L1.poly([[x - 31, y - 78], [x + 31, y - 78], [x, y - 98]], P.n1); L1.line(x - 30, y - 79, x, y - 98, P.n3, 1); }
      // lit sign boxes on the mid buildings
      const box = (x, y, str, sc, bg, fg, frame) => { const w = textW(str, sc) + 8 * sc; L1.rect(x - 2, y - 2, w + 4, 7 * sc + 4 * sc + 4, frame); L1.rect(x, y, w, 7 * sc + 4 * sc, bg); L1.text(str, x + 4 * sc, y + 2 * sc, fg, sc); };
      box(372, 330, 'NOODLE', 2, P.m0, P.m4, P.m2); box(784, 312, '24H', 3, P.t0, P.t4, P.t2); box(1104, 352, 'PAWN', 2, P.n0, P.y1, P.y0);
      // vertical HOTEL sign
      { const x = 296, y = 240; L1.rect(x - 3, y - 3, 22, 5 * 20 + 8, P.m2); L1.rect(x - 1, y - 1, 18, 5 * 20 + 4, P.n0); 'HOTEL'.split('').forEach((ch, i) => L1.text(ch, x + 3, y + 3 + i * 20, P.y2, 2)); }
      L1.lsh = 1;
      L1.mix(-m1, 270, W + m1 * 2, BACK - 270, P.v3, (x, y) => smooth((y - 270) / 230) * 0.74, 5);   // street glow rising off the avenues
      L1.quant(Q, 0);
      S.L1 = mkLayer(L1, m1);

      // ── L2: the two near blocks + the big sign ──
      const m2 = 22, L2 = new Pix(W + m2 * 2, BACK, m2, 0);
      const WIN2 = { wall: P.n1, hi: P.n3, side: P.n0, win: P.n0, winD: P.ink, lit: [P.y0, P.y1, P.t2, P.y1], cw: 12, ch: 16, gx: 10, gy: 14, mx: 14, my: 20, pLit: 0.16, sill: P.y0 };
      const litA = tower(L2, r, -60, 300, 262, BACK, WIN2), litB = tower(L2, r, 1000, 340, 316, BACK, WIN2);
      for (const l of litA.concat(litB)) { L2.rect(l[0] + 5, l[1], 2, 16, P.n1); if (l[1] < 400 && S.flick.length < 12 && r.chance(0.3)) S.flick.push({ x: l[0], y: l[1], w: 12, h: 16, c: l[2], L: 2, p: r.i(90, 260), s: r.i(0, 999) }); }
      // cornice + fire escape on the left block
      L2.rect(-60, 262, 300, 6, P.n0); L2.rect(-60, 262, 300, 1, P.n4);
      for (let k = 0; k < 4; k++) { const y = 300 + k * 60; L2.rect(150, y, 70, 3, P.ink); L2.rect(150, y - 16, 70, 1, P.n0); for (let x = 150; x < 220; x += 8) L2.rect(x, y - 16, 1, 16, P.n0); if (k < 3) L2.line(156, y + 3, 214, y + 44, P.ink, 2); }
      // AC stacks + vent pipes on the right block's roof
      for (const [x, w, h] of [[1016, 44, 26], [1196, 60, 34]]) { L2.rect(x, 312 - h, w, h, P.n1); L2.rect(x, 312 - h, w, 2, P.n4); L2.rect(x + 4, 312 - h + 6, w - 8, h - 12, P.n0); for (let xx = x + 6; xx < x + w - 6; xx += 4) L2.rect(xx, 312 - h + 8, 2, h - 16, P.n2); }
      // billboard scaffold
      const sx = 884, sy = 150, sw = 372, sh = 84;
      for (const x of [1040, 1130, 1220]) { L2.rect(x, sy + sh, 4, 316 - sy - sh, P.ink); L2.line(x + 2, sy + sh + 4, x + 46, 310, P.ink, 1); L2.line(x + 2, 310, x + 46, sy + sh + 4, P.ink, 1); }
      L2.rect(sx + 40, sy + sh + 30, 340, 3, P.ink);
      L2.rect(sx - 4, sy - 4, sw + 8, sh + 8, P.ink); L2.rect(sx, sy, sw, sh, P.n0);
      L2.rect(sx, sy, sw, 2, P.n2); L2.rect(sx, sy + sh - 2, sw, 2, P.ink);
      for (let x = sx + 6; x < sx + sw; x += 30) L2.rect(x, sy + 2, 1, sh - 4, P.ink);
      // sign tubes, unlit (the lit ones are sprites)
      const SIGN = 'LUCKY 23', su = 8, sadv = 44, stx = sx + 14, sty = sy + 18;
      tubes(L2, SIGN, stx, sty, su, sadv, [[3, P.m0]]);
      L2.rect(sx + 6, sy + 6, sw - 12, 2, P.t0); L2.rect(sx + 6, sy + sh - 8, sw - 12, 2, P.t0); L2.rect(sx + 6, sy + 6, 2, sh - 12, P.t0); L2.rect(sx + sw - 8, sy + 6, 2, sh - 12, P.t0);
      // small BAR neon on the left block
      L2.rect(56, 286, 96, 46, P.ink); L2.rect(58, 288, 92, 42, P.n0);
      tubes(L2, 'BAR', 68, 296, 4, 26, [[3, P.t1], [1, P.t4]]);
      L2.lsh = 1;
      L2.mix(-m2, 330, W + m2 * 2, BACK - 330, P.v2, (x, y) => smooth((y - 330) / 190) * 0.84, 5);
      L2.glow(sx + sw / 2, sy + sh / 2 + 60, 300, 150, P.m2, 0.34, 1.2, 3);       // the sign stains the wall under it
      L2.glow(104, 320, 110, 70, P.t2, 0.3, 1.2, 2);
      L2.quant(Q, 0);
      S.L2 = mkLayer(L2, m2);
      // lit sign: per-letter sprites + frame
      S.sign = [];
      SIGN.split('').forEach((ch, i) => {
        if (ch === ' ') return;
        const b = new Pix(48, 64, 6, 6);
        tubes(b, ch, 0, 0, su, sadv, [[5, P.m1], [3, P.m3], [1, P.m5]]);
        const c = b.canvas(); c.sx = stx + i * sadv; c.sy = sty; S.sign.push(c);
      });
      { const b = new Pix(sw, sh, 0, 0);
        b.rect(5, 5, sw - 10, 4, P.t1); b.rect(5, sh - 9, sw - 10, 4, P.t1); b.rect(5, 5, 4, sh - 10, P.t1); b.rect(sw - 9, 5, 4, sh - 10, P.t1);
        b.rect(6, 6, sw - 12, 2, P.t3); b.rect(6, sh - 8, sw - 12, 2, P.t3); b.rect(6, 6, 2, sh - 12, P.t3); b.rect(sw - 8, 6, 2, sh - 12, P.t3);
        S.frame = b.canvas(); S.frame.sx = sx; S.frame.sy = sy; }
      { const b = new Pix(sw + 160, sh + 140, 80, 70);
        b.dfn(-80, -70, sw + 160, sh + 140, P.m2, (x, y) => { const dx = Math.max(0, Math.abs(x - sw / 2) - sw / 2 + 30) / 110, dy = Math.max(0, Math.abs(y - sh / 2) - 12) / 98, d = Math.hypot(dx, dy); return d >= 1 ? 0 : (1 - d) * 0.8; }, 2);
        S.halo = b.canvas(); S.halo.sx = sx; S.halo.sy = sy; }

      // ── world layer: parapet, fence walls, the wet roof ──
      const LW = new Pix(W, H, 0, 0);
      floorBase(LW, [P.g1, P.g2, P.g2, P.g3], 1);
      // roofing-felt strips
      for (let xw = -120; xw <= W + 120; xw += 160) { floorRay(LW, xw, P.g0); LW.dither(0.5); floorRay(LW, xw + 2, P.g4); LW.dither(); }
      for (let i = 0; i < 260; i++) LW.px(r.i(0, W), r.i(BACK + 2, H - 1), r.chance(0.5) ? P.g0 : P.g4);                  // gravel
      for (let i = 0; i < 26; i++) { const x = r.i(80, W - 80), y = r.i(BACK + 6, H - 6); LW.dither(0.5); LW.rect(x, y, r.i(14, 60), 1, P.g0); LW.dither(); }
      // puddles: paler sheets with the city smeared in them
      S.puddles = [[330, 606, 130, 9], [770, 598, 96, 6], [1016, 611, 150, 10], [560, 692, 160, 12], [1010, 698, 120, 9], [176, 676, 84, 8]];
      for (const [x, y, rx, ry] of S.puddles) {
        LW.ell(x, y + 1, rx + 2, ry + 1, P.g0); LW.ell(x, y, rx, ry, P.g3);
        LW.dither(0.5); LW.ell(x - rx * 0.2, y - 1, rx * 0.6, ry * 0.5, P.g4); LW.dither();
        for (let k = 0; k < 3; k++) { const ex = x + r.i(-rx, rx), ew = r.i(10, 40); LW.rect(ex, y + r.i(-ry, ry), ew, 1, P.g5); }
      }
      // reflections: the sign (magenta) under the right block, teal under the bar, warm window smears
      // (only inside the puddles, plus a short wet sheen right under the parapet)
      const inPud = (x, y) => S.puddles.some(p => { const dx = (x - p[0]) / p[2], dy = (y - p[1]) / p[3]; return dx * dx + dy * dy < 0.86; });
      const refl = (x, w, c, lev) => {
        for (let k = 0; k < w; k += 4) {
          const sh = r.i(6, 20);
          LW.dither(0.25); LW.rect(x + k, BACK, 2, sh, c);
          for (let y = BACK; y < H; y += 2) if (inPud(x + k, y) && r.chance(lev)) LW.rect(x + k + r.i(-1, 1), y, r.i(2, 5), 1, c);
        }
        LW.dither();
      };
      refl(900, 340, P.m1, 0.55); refl(960, 220, P.m2, 0.3); refl(250, 160, P.t1, 0.35); refl(700, 150, P.t1, 0.3);
      LW.mix(0, BACK, W, H - BACK, P.g0, (x, y) => Math.max(0, (y - FLOOR - 28) / 52) * 0.5 + Math.pow(Math.abs(x - CX) / CX, 3) * 0.45);
      LW.quant(new Quant([P.g0, P.g1, P.g2, P.g3, P.g4, P.g5, P.m1, P.m2, P.t1, P.y0, P.n2]), 2, 1, 0, BACK, W, H - BACK);
      // parapet along the back edge
      const ph = 44;
      LW.rect(FARX, BACK - ph, W - FARX * 2, ph, P.n5);
      LW.rect(FARX, BACK - ph, W - FARX * 2, 6, P.n6); LW.rect(FARX, BACK - ph, W - FARX * 2, 2, P.n8); LW.rect(FARX, BACK - ph + 6, W - FARX * 2, 2, P.n3);
      LW.rect(FARX, BACK - 5, W - FARX * 2, 5, P.n4); LW.rect(FARX, BACK - 1, W - FARX * 2, 1, P.n2);
      for (let x = FARX + 60; x < W - FARX; x += 118) { LW.rect(x, BACK - ph + 8, 1, ph - 13, P.n4); LW.rect(x + 1, BACK - ph + 8, 1, ph - 13, P.n6); }
      streaks(LW, r, FARX, BACK - ph + 8, W - FARX * 2, ph - 12, P.n4, 90, 6, 26);
      streaks(LW, r, FARX, BACK - ph + 8, W - FARX * 2, ph - 12, P.n6, 30, 4, 12);
      // roof clutter in the back corners: AC unit, vent stack
      { const x = 96, y = BACK - 2;
        LW.rect(x, y - 70, 108, 70, P.n4); LW.rect(x, y - 70, 108, 3, P.n7); LW.rect(x, y - 70, 3, 70, P.n6); LW.rect(x + 100, y - 70, 8, 70, P.n3);
        LW.rect(x + 10, y - 58, 56, 44, P.n3); for (let k = 0; k < 7; k++) LW.rect(x + 12, y - 55 + k * 6, 52, 2, P.n5);
        LW.ring(x + 82, y - 36, 12, 12, 2, P.n3); LW.rect(x + 80, y - 38, 5, 5, P.n3); LW.rect(x + 4, y - 4, 100, 4, P.n3); }
      { const x = 1090, y = BACK - 2;
        LW.rect(x, y - 96, 26, 96, P.n4); LW.rect(x, y - 96, 3, 96, P.n6); LW.rect(x + 20, y - 96, 6, 96, P.n3); LW.rect(x - 6, y - 104, 38, 10, P.n3); LW.rect(x - 6, y - 104, 38, 2, P.n6);
        LW.rect(x + 40, y - 46, 74, 46, P.n4); LW.rect(x + 40, y - 46, 74, 3, P.n7); LW.rect(x + 48, y - 36, 58, 24, P.n3); for (let k = 0; k < 4; k++) LW.rect(x + 50, y - 33 + k * 6, 54, 2, P.n5); }
      S.vent = { x: 1103, y: BACK - 108 };
      // fence walls
      for (const side of [-1, 1]) {
        fenceWall(LW, side, { h: 330, step: 12, mesh: P.n6, rail: P.n5, hi: P.n8, hi2: P.n7, post: P.n5, postD: P.n3, kerb: P.n4, kerbL: P.n5, kerbD: P.n3, kerbHi: P.n7, kh: 34, shadow: P.g0 });
        const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
        // warning sign wired to the fence
        R(2, 356, 30, 34, P.n1); R(3, 357, 28, 32, P.hz); R(3, 357, 28, 9, P.n1);
        LW.text('KEEP', (side < 0 ? 5 : W - 29), 369, P.n0, 1); LW.text('OUT', (side < 0 ? 8 : W - 26), 379, P.n0, 1);
        LW.rect(side < 0 ? 12 : W - 22, 359, 10, 5, P.rd);
      }
      S.LW = LW.canvas(true);

      // ── front: vignette ──
      const F = new Pix(W, 150, 0, 0);
      F.dfn(0, 0, W, 150, P.ink, (x, y) => Math.max(0, 1 - y / 100) * 0.9 + Math.max(0, 1 - Math.min(x, W - x) / 80) * Math.max(0, 1 - y / 150) * 0.5, 2);
      S.F = F.canvas(true);
      // beacon glow
      { const b = new Pix(22, 22, 11, 11); b.dfn(-11, -11, 22, 22, P.rd, (x, y) => { const d = Math.hypot(x, y) / 7; return d >= 1 ? 0 : (1 - d) * 0.8; }); b.rect(-1, -1, 3, 3, P.rd); b.px(0, 0, P.m5); S.beacon = b.canvas(); }
      S.sx = sx; S.sy = sy; S.sw = sw;
      return S;
    },
    back(ctx, S, t, pan) {
      const P = S.P;
      drawLayer(ctx, S.L0, pan);
      // lightning: a double flash every ~11 s
      const lt = t % 660, ln = Math.floor(t / 660), flash = lt < 3 ? 0.5 : (lt >= 7 && lt < 10) ? 0.3 : (lt >= 10 && lt < 22) ? 0.3 * (1 - (lt - 10) / 12) : 0;
      if (flash > 0) {
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.round(flash * 8) / 8;
        ctx.fillStyle = '#8fa6d8'; ctx.fillRect(0, 0, W, BACK);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        if (lt < 3 || (lt >= 7 && lt < 9)) { const b = S.bolts[ln % S.bolts.length]; spr(ctx, b, b.bx + off(S.L0, pan), 0); }
      }
      // a far aircraft crawling across
      { const ax = W + 60 - ((t * 0.35) % (W + 400)), ay = 150 + Math.round(ax * 0.03);
        ctx.fillStyle = css(P.n6); ctx.fillRect(Math.round(ax), ay, 3, 1);
        if ((t >> 4) & 1) { ctx.fillStyle = css(P.rd); ctx.fillRect(Math.round(ax) - 1, ay, 1, 1); } else { ctx.fillStyle = css(P.y2); ctx.fillRect(Math.round(ax) + 3, ay, 1, 1); } }
      drawLayer(ctx, S.L1, pan);
      const o1 = off(S.L1, pan), o2 = off(S.L2, pan);
      for (const b of S.beacons) if (((t + b.s) % 90) < 42) spr(ctx, S.beacon, b.x + 1 + o1, b.y);
      drawLayer(ctx, S.L2, pan);
      // windows that switch off for a while
      for (const f of S.flick) {
        const ph = Math.floor((t + f.s) / f.p);
        if (hash(ph * 7 + f.s) < 0.4) { ctx.fillStyle = css(f.L === 1 ? P.n1 : P.n0); ctx.fillRect(f.x + (f.L === 1 ? o1 : o2), f.y, f.w, f.h); }
      }
      // THE SIGN — tubes buzz; the "2" has a bad transformer
      const buzz = hash(Math.floor(t / 3)) < 0.04, dead = (t % 420) > 380 && ((t >> 2) & 1);
      if (!buzz) {
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.2 + 0.04 * ((t >> 3) & 1);
        spr(ctx, S.halo, S.halo.sx + o2, S.halo.sy);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        spr(ctx, S.frame, S.frame.sx + o2, S.frame.sy);
        S.sign.forEach((c, i) => {
          if (i === 5 && (dead || hash(Math.floor(t / 2) + 77) < 0.12)) return;
          spr(ctx, c, c.sx + o2, c.sy);
        });
      }
      // rain behind the fence line
      ctx.fillStyle = css(P.n6); ctx.globalAlpha = 0.5;
      for (let i = 0; i < 80; i++) {
        const sp = 15 + hash(i * 3) * 6, y = ((t * sp + hash(i * 17) * 900) % 760) - 30, x = hash(i * 29) * (W + 200) - y * 0.22;
        ctx.fillRect(Math.round(x), Math.round(y), 1, 8); ctx.fillRect(Math.round(x) - 1, Math.round(y) + 8, 1, 7);
      }
      ctx.globalAlpha = 1;
      // steam off the vent stack
      for (let i = 0; i < 7; i++) {
        const life = 110, a = (t + i * 16) % life, k = a / life, x = S.vent.x - a * 0.35 + Math.sin(a * 0.07 + i) * 5, y = S.vent.y - a * 0.55, s = 4 + Math.round(k * 10);
        ctx.globalAlpha = (1 - k) * 0.35; ctx.fillStyle = css(P.n7);
        ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s - 2); ctx.fillRect(Math.round(x - s / 2) + 2, Math.round(y - s / 2) - 2, s - 4, s + 2);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(S.LW.c, 0, 0);
      // rain rings on the roof + a shiver in the puddles
      for (let i = 0; i < 22; i++) {
        const life = 22 + (hash(i * 5) * 14 | 0), a = (t + (hash(i * 13) * 400 | 0)) % (life + 20), n = Math.floor((t + (hash(i * 13) * 400 | 0)) / (life + 20));
        if (a >= life) continue;
        const y = BACK + 8 + hash(i * 37 + n * 3) * (H - BACK - 12), x = PX(60 + hash(i * 71 + n * 7) * (W - 120), y), rr = 1 + ((a / life) * 7 | 0);
        ctx.globalAlpha = a < life * 0.5 ? 0.7 : 0.35; ctx.fillStyle = css(P.g5);
        const X = Math.round(x), Y = Math.round(y);
        ctx.fillRect(X - rr + 1, Y - 1, rr * 2 - 1, 1); ctx.fillRect(X - rr + 1, Y + 1, rr * 2 - 1, 1); ctx.fillRect(X - rr, Y, 1, 1); ctx.fillRect(X + rr, Y, 1, 1);
      }
      ctx.globalAlpha = 1;
      if (!buzz) {
        ctx.fillStyle = css(P.m3); ctx.globalAlpha = 0.4;
        for (let i = 0; i < 10; i++) { const p = S.puddles[2 + (i & 1) * 2], x = p[0] + (hash(i * 9 + (t >> 3)) - 0.5) * p[2] * 1.5, y = p[1] + ((i % 5) - 2) * (p[3] / 3); ctx.fillRect(Math.round(x), Math.round(y), 6 + (i % 3) * 5, 1); }
        ctx.globalAlpha = 1;
      }
    },
    front(ctx, S, t, pan) {
      const P = S.P;
      ctx.fillStyle = css(P.n8); ctx.globalAlpha = 0.5;
      for (let i = 0; i < 46; i++) {
        const sp = 22 + hash(i * 7 + 1) * 8, y = ((t * sp + hash(i * 19 + 3) * 900) % 800) - 40, x = hash(i * 31 + 5) * (W + 240) - y * 0.24;
        const X = Math.round(x), Y = Math.round(y);
        ctx.fillRect(X, Y, 1, 9); ctx.fillRect(X - 1, Y + 9, 1, 9); ctx.fillRect(X - 2, Y + 18, 1, 7);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(S.F.c, S.F.x, S.F.y);
    },
  };

  // ═══════════════════════════════════════════════════════════
  // 3 · THE BLOCK — street-boxing spot under the overpass
  // ═══════════════════════════════════════════════════════════
  // stencil / throw-up lettering: outline, fill, a shine line, drips
  function throwup(b, r, str, x, y, sc, fill, out, hi) {
    for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, 2], [2, -2], [-2, 2], [3, 3]]) b.text(str, x + dx, y + dy, out, sc, 1);
    b.text(str, x, y, fill, sc, 1);
    if (hi) { b.m = 1; for (let i = 0; i < str.length; i++) b.rect(x + i * 6 * sc + sc, y + sc, sc * 2, Math.max(1, sc >> 1), hi); b.m = 0; }
    for (let i = 0; i < str.length * 2; i++) if (r.chance(0.45)) b.rect(x + r.i(0, str.length * 6 * sc - sc), y + 7 * sc, Math.max(1, sc >> 2), r.i(3, 5 * sc), fill);
  }
  // a quick marker tag: a looping scribble
  function tag(b, r, x, y, w, h, c) {
    let px = x, py = y + h / 2;
    for (let i = 0; i < 9; i++) { const nx = x + (i + 1) / 9 * w + r.i(-3, 3), ny = y + (i & 1 ? r.r(0, 0.4) : r.r(0.6, 1)) * h; b.line(px, py, nx, ny, c, 1); px = nx; py = ny; }
    b.line(x - 2, y + h + 2, x + w + 3, y + h - 1, c, 1);
  }
  DEFS.block = {
    name: 'THE BLOCK', sub: 'UNDER THE 9TH ST. OVERPASS',
    floorTint: '#8a8892', ambient: '#ffc46a', music: 'fight_street', edge: '#0f0d14',
    build() {
      const P = PAL({
        ink: 0x0f0d14, c0: 0x1b1a28, c1: 0x26263a, c2: 0x34364e, c3: 0x454962, c4: 0x5a5f78, c5: 0x73798f, c6: 0x9197a8, c7: 0xb9bcc8,
        b0: 0x3a2a30, b1: 0x54353a, b2: 0x6e4442, b3: 0x87564c, b4: 0xa06c58, b5: 0xb98868, b6: 0xcfa27a,
        a0: 0x7a5228, a1: 0xb07a2c, a2: 0xe0a43a, a3: 0xffd070, a4: 0xfff0c0,
        k0: 0x45424c, k1: 0x57545e, k2: 0x6b6871, k3: 0x817e84, k4: 0x9a9799, k5: 0xb5b2ae,
        q0: 0x5e5c78, q1: 0x6a6a86, q2: 0x787a94, q3: 0x8a8ca4,
        d0: 0x2a3050, d1: 0x4a4a70, d2: 0x7a6080, d3: 0xb07a78, d4: 0xe0a070, d5: 0xf2c88a,
        gA: 0x4f9a98, gB: 0xb85a70, gC: 0xcdb450, gD: 0x7862a6, gE: 0x5a8a54, rd: 0xa84444, bl: 0x4a6a9a,
        f0: 0x3e3d48, f1: 0x4b4a56, f2: 0x595864, f3: 0x686773, f4: 0x7a7984, f5: 0x8f8e96,
      });
      const Q = new Quant(P.$), r = rng(0xB10C), S = { P };

      // ── L0: dusk sky + what's down the alley ──
      const m0 = 6, L0 = new Pix(W + m0 * 2, BACK, m0, 0);
      L0.grad(-m0, 0, W + m0 * 2, BACK, [P.d0, P.d1, P.d2, P.d3, P.d4, P.d5, P.d4, P.d3], 2, (x, y) => y < 400 ? Math.pow(clamp((y - 60) / 340, 0, 1), 0.9) * 5 / 7 : (5 + clamp((y - 400) / 130, 0, 1) * 2) / 7);
      for (let k = 0; k < 9; k++) { const cx = r.i(380, 900), cy = r.i(150, 300), rw = r.i(60, 150); L0.dither(0.5, 2); L0.ell(cx, cy, rw, r.i(4, 9), P.d3); L0.dither(); L0.ell(cx + 10, cy - 2, rw * 0.6, 3, P.d4); }
      for (let x = 440; x < 840;) { const w = r.i(30, 70), top = r.i(300, 420); L0.rect(x, top, w, BACK - top, P.d2); L0.rect(x, top, 2, BACK - top, P.d3); for (let yy = top + 8; yy < BACK; yy += 9) for (let xx = x + 4; xx < x + w - 4; xx += 7) if (r.chance(0.2)) L0.rect(xx, yy, 3, 4, P.d5); x += w + r.i(-4, 10); }
      L0.rect(600, 250, 3, 60, P.d1); L0.rect(590, 262, 23, 2, P.d1); L0.rect(594, 274, 15, 2, P.d1);      // far aerial
      // the el: a riveted girder bridge crossing the gap
      L0.rect(430, 330, 420, 16, P.d0); L0.rect(430, 330, 420, 2, P.d1); L0.rect(430, 346, 420, 3, P.c0);
      for (let x = 434; x < 850; x += 26) { L0.rect(x, 349, 3, 22, P.d0); L0.line(x, 370, x + 26, 349, P.d0, 1); }
      L0.rect(430, 370, 420, 4, P.d0); for (const x of [520, 730]) { L0.rect(x, 374, 12, BACK - 374, P.d1); L0.rect(x, 374, 2, BACK - 374, P.d2); }
      L0.mix(430, 400, 420, BACK - 400, P.d3, (x, y) => clamp((y - 400) / 90, 0, 1) * 0.6, 3);
      L0.quant(Q, 0);
      S.L0 = mkLayer(L0, m0);

      // ── L1: the two tenements ──
      const m1 = 12, L1 = new Pix(W + m1 * 2, BACK, m1, 0);
      const facade = (x0, x1, top, br) => {
        bricks(L1, r, x0, top, x1 - x0, BACK - top, 18, 8, br, br[3]);
        L1.rect(x0 - 4, top - 10, x1 - x0 + 8, 12, P.k1); L1.rect(x0 - 4, top - 10, x1 - x0 + 8, 2, P.k4); L1.rect(x0 - 4, top + 2, x1 - x0 + 8, 2, P.b0);
        for (let x = x0; x < x1; x += 12) L1.rect(x, top - 6, 6, 4, P.k0);
      };
      const win = (x, y, w, h, lit) => {
        L1.rect(x - 3, y - 3, w + 6, h + 6, P.k2); L1.rect(x - 4, y + h + 2, w + 8, 4, P.k3); L1.rect(x - 4, y + h + 2, w + 8, 1, P.k5);
        L1.rect(x, y, w, h, lit ? P.a2 : P.c2);
        if (lit) { L1.rect(x, y, w, h >> 1, P.a3); L1.rect(x + 2, y + h - 12, w - 4, 12, P.a1); } else { L1.rect(x, y, w, 3, P.c1); L1.dither(0.5); L1.rect(x, y + (h >> 1), w, h >> 1, P.c3); L1.dither(); }
        L1.rect(x + (w >> 1) - 1, y, 2, h, P.k2); L1.rect(x, y + (h >> 1) - 1, w, 2, P.k2);
      };
      // left tenement
      facade(-m1, 500, 176, [P.b3, P.b2, P.b4, P.b2]);
      S.wins = [];
      for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
        const x = 26 + col * 96, y = 204 + row * 74, lit = r.chance(0.3);
        win(x, y, 40, 50, lit); if (lit && S.wins.length < 4) S.wins.push({ x, y, w: 40, h: 50 });
        if (r.chance(0.3)) { L1.rect(x - 2, y + 44, 44, 8, P.k1); L1.rect(x, y + 40, 8, 5, P.gE); L1.rect(x + 14, y + 38, 6, 7, P.gE); L1.rect(x + 30, y + 41, 7, 4, P.gE); }   // window box
      }
      // fire escape
      for (let k = 0; k < 3; k++) { const y = 264 + k * 74; L1.rect(196, y, 150, 4, P.c0); L1.rect(196, y - 22, 150, 2, P.c1); for (let x = 196; x <= 346; x += 10) L1.rect(x, y - 22, 1, 22, P.c1); if (k < 2) { L1.line(210, y + 4, 300, y + 72, P.c0, 2); L1.line(218, y + 4, 308, y + 72, P.c0, 1); } }
      // gym frontage
      L1.rect(-m1, 424, 512 + m1, BACK - 424, P.k2); L1.rect(-m1, 424, 512 + m1, 4, P.k4); L1.rect(-m1, 428, 512 + m1, 2, P.k0);
      L1.rect(60, 392, 290, 30, P.c1); L1.rect(62, 394, 286, 26, P.c0); L1.text('KNUCKLE GYM', 78, 399, P.a3, 3, 1);
      L1.rect(54, 440, 190, BACK - 440, P.k3); for (let y = 442; y < BACK; y += 5) { L1.rect(54, y, 190, 2, P.k4); L1.rect(54, y + 2, 190, 1, P.k2); }      // roll shutter
      L1.rect(48, 434, 202, 8, P.k1); L1.rect(48, 434, 202, 2, P.k4);
      L1.rect(280, 444, 64, BACK - 444, P.c3); L1.rect(284, 448, 56, 60, P.c4); L1.rect(284, 448, 56, 2, P.c5); L1.rect(332, 520, 4, 10, P.a1);                 // door
      L1.rect(380, 450, 96, 70, P.c3); L1.rect(384, 454, 88, 62, P.c4); L1.dither(0.5); L1.rect(384, 454, 88, 30, P.c5); L1.dither(); L1.text('BOXING', 392, 492, P.k5, 2, 0);
      throwup(L1, r, 'MB2', 76, 474, 6, P.gA, P.c2, P.c7);
      tag(L1, r, 190, 536, 44, 16, P.gB); tag(L1, r, 292, 536, 30, 12, P.c1);
      // right tenement
      facade(770, W + m1, 198, [P.b2, P.b3, P.b1, P.b1]);
      for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
        const x = 800 + col * 100, y = 226 + row * 68, lit = r.chance(0.28);
        if (row === 2 && col > 2) continue;
        win(x, y, 36, 44, lit); if (lit && S.wins.length < 7) S.wins.push({ x, y, w: 36, h: 44 });
      }
      // bodega
      L1.rect(770, 430, 540, BACK - 430, P.k2); L1.rect(770, 430, 540, 3, P.k4);
      L1.rect(1070, 356, 200, 60, P.rd); L1.rect(1074, 360, 192, 52, P.c7); L1.text('DELI', 1084, 366, P.rd, 4, 1); L1.text('24', 1190, 366, P.c1, 4, 1); L1.text('COLD BEER - LOTTO', 1082, 400, P.c2, 1, 1);
      for (let x = 1066; x < 1274; x += 16) { L1.poly([[x, 418], [x + 16, 418], [x + 16, 436], [x + 8, 442], [x, 436]], (x / 16) & 1 ? P.rd : P.c7); }   // awning
      L1.rect(1066, 416, 208, 3, P.c2);
      L1.rect(1080, 456, 110, 80, P.c3); L1.rect(1084, 460, 102, 72, P.a1); L1.rect(1084, 460, 102, 30, P.a2); for (let x = 1092; x < 1180; x += 22) L1.rect(x, 500, 14, 30, P.k1);     // lit shop window
      L1.rect(1206, 452, 56, BACK - 452, P.c2); L1.rect(1210, 456, 48, 70, P.c3);
      // mural wall
      L1.rect(790, 446, 250, BACK - 446, P.k3); L1.rect(790, 446, 250, 2, P.k5);
      L1.poly([[826, 500], [838, 470], [852, 492], [868, 464], [884, 492], [898, 470], [910, 500]], P.gC); L1.rect(826, 500, 85, 8, P.gC); L1.rect(830, 503, 77, 2, P.a0);     // crown
      throwup(L1, r, 'KINGS', 816, 516, 5, P.gB, P.c2, P.c7);
      throwup(L1, r, 'NO MERCY', 928, 462, 2, P.c7, P.c2);
      tag(L1, r, 962, 500, 60, 22, P.gD); tag(L1, r, 940, 548, 36, 12, P.gA);
      // posters
      for (const [x, y] of [[1046, 470], [1046, 510], [520 - 30, 470]]) { L1.rect(x, y, 22, 30, P.k5); L1.rect(x + 2, y + 2, 18, 12, r.pick([P.gB, P.gA, P.gC])); L1.rect(x + 3, y + 18, 14, 2, P.k1); L1.rect(x + 3, y + 23, 10, 2, P.k1); }
      streaks(L1, r, -m1, 190, 512, 230, P.b1, 40, 20, 80); streaks(L1, r, 770, 210, 520, 210, P.b0, 40, 20, 80);
      // laundry lines across the gap
      S.wash = [];
      for (const [y, sag] of [[236, 26], [292, 20]]) {
        for (let x = 500; x <= 770; x++) { const k = (x - 500) / 270; L1.px(x, y + Math.round(Math.sin(k * Math.PI) * sag), P.c1); }
        for (let x = 524; x < 750; x += r.i(26, 40)) { const k = (x - 500) / 270; S.wash.push({ x, y: y + Math.round(Math.sin(k * Math.PI) * sag) + 1, kind: r.i(0, 3), c: r.pick([P.c7, P.c7, P.rd, P.bl, P.gC, P.k5]), ph: r.i(0, 60) }); }
      }
      // light: sodium pools on the walls, dusk on the upper storeys
      L1.lsh = 1;
      L1.mix(-m1, 150, W + m1 * 2, 260, P.d1, (x, y) => (1 - (y - 150) / 260) * 0.42, 3);
      L1.glow(820, 420, 330, 260, P.a2, 0.4, 1.1, 3);
      L1.glow(150, 440, 300, 220, P.a2, 0.3, 1.1, 3);
      L1.mix(-m1, 430, W + m1 * 2, BACK - 430, P.k5, (x, y) => (y - 430) / (BACK - 430) * 0.3, 3);
      L1.quant(Q, 0);
      S.L1 = mkLayer(L1, m1);
      // laundry sprites (2 sway frames)
      S.washSpr = [0, 1, 2, 3].map(kind => [P.c7, P.rd, P.bl, P.gC, P.k5].map(c => [0, 1].map(fr => {
        const b = new Pix(30, 40, 4, 0), sh = fr ? 1 : 0, d = mixC(c, P.c2, 0.35);
        if (kind === 0) { b.rect(0, 0, 20, 8, c); b.rect(4 + sh, 8, 12, 18, c); b.rect(4 + sh, 22, 12, 4, d); b.rect(0, 6, 4, 2, d); }                       // shirt
        else if (kind === 1) { b.rect(2, 0, 16, 6, c); b.rect(2 + sh, 6, 7, 26, c); b.rect(11 + sh, 6, 7, 26, c); b.rect(2 + sh, 28, 7, 4, d); b.rect(11 + sh, 28, 7, 4, d); }   // trousers
        else if (kind === 2) { b.rect(0, 0, 22, 14, c); b.rect(sh, 14, 22, 14, c); b.rect(sh, 24, 22, 4, d); b.rect(6, 0, 1, 26, d); }                         // sheet
        else { b.rect(0, 0, 8, 14, c); b.rect(sh, 10, 12, 5, c); b.rect(sh, 13, 12, 2, d); }                                                                  // sock
        b.rect(1, -1, 2, 3, P.c1);
        return b.canvas();
      })));
      S.washCol = [P.c7, P.rd, P.bl, P.gC, P.k5];

      // ── L2: kerbside — lamp post, lowrider, the back row of the crowd ──
      const m2 = 20, L2 = new Pix(W + m2 * 2, BACK, m2, 0);
      // overpass deck across the top
      L2.rect(-m2, 0, W + m2 * 2, 104, P.c0); L2.rect(-m2, 104, W + m2 * 2, 10, P.ink); L2.rect(-m2, 114, W + m2 * 2, 3, P.c1);
      for (let x = -10; x < W + 20; x += 86) { L2.rect(x, 60, 14, 44, P.ink); L2.rect(x, 60, 2, 44, P.c1); }
      L2.rect(-m2, 56, W + m2 * 2, 4, P.c1); for (let x = 0; x < W; x += 40) L2.rect(x, 108, 3, 3, P.c2);
      for (const [x, y] of [[260, 117], [700, 117], [1000, 117]]) { L2.rect(x, y, 3, 30, P.ink); L2.rect(x - 14, y + 30, 31, 5, P.ink); }                 // hanging conduit brackets
      L2.rect(-m2, 150, W + m2 * 2, 2, P.ink); L2.rect(-m2, 156, W + m2 * 2, 1, P.c0);                                                                       // cables
      // street lamp
      const lampX = 846;
      L2.rect(lampX, 214, 6, BACK - 214, P.c2); L2.rect(lampX, 214, 2, BACK - 214, P.c4); L2.rect(lampX - 3, 520, 12, BACK - 520, P.c2); L2.rect(lampX - 3, 520, 2, BACK - 520, P.c4);
      L2.line(lampX + 3, 216, lampX - 44, 196, P.c2, 4); L2.rect(lampX - 70, 190, 34, 8, P.c1); L2.rect(lampX - 70, 190, 34, 2, P.c3);
      S.lamp = { x: lampX - 53, y: 198 };
      // back row of spectators (static, hazier)
      for (let x = 420; x < 1190; x += r.i(30, 44)) person(L2, x, BACK + 26, r.i(104, 118), r.pick([P.q2, P.q3, P.q2]), { hat: r.pick([0, 0, 2, 3]), arm: r.pick(['down', 'down', 'hip']), wide: r.chance(0.3), face: r.pick([-1, 1]) });
      for (let x = 86; x < 150; x += 30) person(L2, x, BACK + 26, r.i(104, 116), P.q2, { hat: r.pick([0, 2]), arm: 'down' });
      L2.m = 1; L2.edge(P.q3, 0, -1, -m2, 440, W + m2 * 2, 60); L2.m = 0;
      S.L2 = mkLayer(L2, m2);

      // the lowrider (a sprite, so it can hop)
      { const b = new Pix(250, 90, 0, 90), body = P.gD, bd = mixC(P.gD, P.c1, 0.45), bh = mixC(P.gD, P.c7, 0.4);
        b.poly([[4, -34], [20, -44], [86, -46], [104, -66], [168, -66], [190, -46], [240, -42], [246, -34], [246, -20], [4, -20]], body);
        b.poly([[108, -62], [164, -62], [180, -46], [96, -46]], P.c5); b.rect(134, -62, 3, 16, body); b.dither(0.5); b.poly([[112, -60], [130, -60], [124, -48], [100, -48]], P.c7); b.dither();
        b.rect(4, -30, 242, 3, bh); b.rect(4, -24, 242, 4, bd); b.rect(20, -43, 66, 2, bh); b.rect(190, -45, 50, 2, bh);
        b.rect(0, -30, 8, 8, P.k5); b.rect(242, -30, 8, 8, P.k5); b.rect(0, -22, 250, 3, P.k4);                    // chrome
        b.rect(238, -40, 6, 5, P.a3); b.rect(4, -40, 5, 5, P.rd);
        for (const wx of [52, 198]) { b.ell(wx, -14, 15, 15, P.c0); b.ring(wx, -14, 11, 11, 2, P.k5); b.ell(wx, -14, 6, 6, P.k4); b.ell(wx, -14, 2, 2, P.c1); b.ell(wx, -30, 18, 6, bd); }
        b.rect(92, -44, 1, 22, bd); b.rect(160, -44, 1, 22, bd); b.rect(124, -38, 8, 2, P.k5);
        S.car = b.canvas(); S.carX = 152; }
      // crowd, front row: sprite variants × poses
      const QC = [P.q0, P.q1, P.q0, P.q1, P.q2];
      S.crowdSpr = [];
      for (let v = 0; v < 9; v++) {
        const h = 118 + (v * 7) % 16, col = QC[v % QC.length], o = { hat: [0, 2, 3, 0, 2, 0, 3, 0, 1][v], wide: v % 3 === 0, face: v & 1 ? 1 : -1 };
        S.crowdSpr.push(['down', 'up', 'both'].map(arm => {
          const b = new Pix(110, 190, 55, 186);
          person(b, 0, 0, h, col, Object.assign({ arm: arm === 'down' ? (v % 4 === 1 ? 'hip' : 'down') : arm }, o));
          b.edge(mixC(col, P.a2, 0.42), 0, -1); b.edge(mixC(col, P.c1, 0.3), 1, 0);
          return b.canvas();
        }));
      }
      S.crowd = [];
      for (let x = 414; x < 1180; x += r.i(34, 48)) S.crowd.push({ x, v: r.i(0, 8), ph: r.i(0, 999), y: BACK + 34 + r.i(0, 8) });
      S.crowd.push({ x: 108, v: 3, ph: 77, y: BACK + 38 }, { x: 386, v: 6, ph: 300, y: BACK + 40 });
      // lamp cone (additive stipple) + lit lamp head
      { const b = new Pix(420, BACK - 190, 210, -200);
        b.dfn(-210, 204, 420, BACK - 204, P.a2, (x, y) => { const tt = (y - 204) / (BACK - 204), half = 16 + tt * 190, dx = Math.abs(x) / half; return dx >= 1 ? 0 : (dx < 0.8 ? 0.5 : 0.25) - tt * 0.14; });
        S.cone = b.canvas(); }
      { const b = new Pix(40, 16, 20, 4); b.rect(-15, 0, 30, 4, P.a3); b.rect(-10, 0, 20, 3, P.a4); b.dfn(-20, -4, 40, 16, P.a2, (x, y) => { const d = Math.hypot(x / 20, (y - 2) / 8); return d < 1 ? (1 - d) * 0.7 : 0; }); b.rect(-15, 0, 30, 4, P.a3); b.rect(-10, 0, 20, 3, P.a4); S.lampOn = b.canvas(); }

      // ── world layer: barricade, pillars, asphalt ──
      const LW = new Pix(W, H, 0, 0);
      floorBase(LW, [P.f1, P.f2, P.f2, P.f3], 1);
      for (let i = 0; i < 500; i++) LW.px(r.i(0, W), r.i(BACK + 1, H - 1), r.chance(0.5) ? P.f0 : P.f4);                       // aggregate
      for (let i = 0; i < 30; i++) { const x = r.i(80, W - 80), y = r.i(BACK + 6, H - 6); LW.dither(0.5); LW.ell(x, y, r.i(14, 50), r.i(2, 5), r.chance(0.6) ? P.f0 : P.f4); LW.dither(); }   // patches
      // the spray-painted box
      const boxL = 210, boxR = 1070, by0 = BACK + 14, by1 = H - 14;
      LW.dither(0.75);
      LW.rect(PX(boxL, by0), by0, PX(boxR, by0) - PX(boxL, by0), 3, P.f5); LW.rect(PX(boxL, by1), by1, PX(boxR, by1) - PX(boxL, by1), 4, P.f5);
      LW.line(PX(boxL, by0), by0, PX(boxL, by1), by1, P.f5, 3); LW.line(PX(boxR, by0), by0, PX(boxR, by1), by1, P.f5, 3);
      LW.dither(0.5); LW.ring(CX, FLOOR + 8, 70, 13, 3, P.f5); LW.dither();
      for (let i = 0; i < 40; i++) LW.rect(r.i(200, 1080), r.pick([by0, by1]) - 1, r.i(6, 26), 6, P.f2);                        // worn through
      for (let k = 0; k < 5; k++) crack(LW, r, r.i(120, W - 120), r.i(BACK + 8, H - 10), r.i(40, 120), r.r(-0.4, 0.4) + (r.chance(0.5) ? 0 : Math.PI), P.f0, true);
      // manhole + drain
      LW.ell(360, 676, 40, 9, P.f0); LW.ell(360, 675, 37, 8, P.f2); LW.ring(360, 675, 30, 6, 1, P.f0); for (let x = 336; x <= 384; x += 8) LW.rect(x, 673, 4, 4, P.f0);
      S.steam = { x: 360, y: 672 };
      LW.rect(PX(930, BACK + 8), BACK + 6, 60, 8, P.f0); for (let x = 0; x < 60; x += 6) LW.rect(PX(930, BACK + 8) + x + 1, BACK + 7, 3, 6, P.c0);
      // light: the lamp reaches under the bridge; the near edge falls into its shadow
      LW.glow(lampX - 60, FLOOR - 14, 380, 86, P.f5, 0.34, 1.2);
      LW.mix(0, BACK, W, H - BACK, P.c1, (x, y) => Math.max(0, (y - FLOOR - 24) / 56) * 0.5 + Math.pow(Math.abs(x - CX) / CX, 3) * 0.4);
      LW.quant(new Quant([P.f0, P.f1, P.f2, P.f3, P.f4, P.f5, P.c0]), 2, 1, 0, BACK, W, H - BACK);
      // police sawhorses
      for (let x = FARX + 6; x < W - FARX - 40; x += 168) {
        const w = Math.min(160, W - FARX - 6 - x);
        LW.rect(x, BACK - 40, w, 12, P.c6); LW.rect(x, BACK - 40, w, 2, P.c7); LW.rect(x, BACK - 30, w, 2, P.c4);
        for (let k = 8; k < w - 8; k += 28) LW.poly([[x + k, BACK - 38], [x + k + 12, BACK - 38], [x + k + 4, BACK - 30], [x + k - 8, BACK - 30]], P.bl);
        LW.rect(x + 10, BACK - 20, w - 20, 4, P.c5); LW.rect(x + 10, BACK - 20, w - 20, 1, P.c6);
        for (const lx of [x + 8, x + w - 14]) { LW.line(lx, BACK - 28, lx - 7, BACK, P.c4, 3); LW.line(lx + 4, BACK - 28, lx + 11, BACK, P.c5, 3); }
      }
      // oil drums + tyres + cone in the corners
      const drum = (x, c, hi, lo) => { LW.rect(x, BACK - 62, 42, 62, c); LW.rect(x, BACK - 62, 4, 62, hi); LW.rect(x + 34, BACK - 62, 8, 62, lo); LW.ell(x + 21, BACK - 62, 21, 5, hi); LW.ell(x + 21, BACK - 62, 17, 3, lo); for (const y of [BACK - 44, BACK - 22]) { LW.rect(x, y, 42, 3, lo); LW.rect(x, y, 42, 1, hi); } };
      drum(84, P.k2, P.k4, P.k0); drum(1148, P.b2, P.b4, P.b0);
      for (let k = 0; k < 3; k++) { LW.rect(1096, BACK - 16 - k * 15, 46, 14, P.c2); LW.rect(1096, BACK - 16 - k * 15, 46, 2, P.c4); LW.rect(1108, BACK - 12 - k * 15, 22, 6, P.c1); }
      LW.poly([[146, BACK], [154, BACK - 34], [160, BACK - 34], [168, BACK]], P.a1); LW.rect(151, BACK - 22, 12, 5, P.c7); LW.rect(142, BACK - 3, 30, 4, P.a0);
      // dumpsters tucked into the far corners
      // side walls: bridge piers — board-marked concrete, tagged
      for (const side of [-1, 1]) {
        const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
        wallCols(LW, side, null, (x, yt, yb, u, i) => { LW.rect(x, 0, 1, yb, i < 30 ? P.k1 : P.k2); LW.rect(x, yb, 1, 3, P.f0); });
        for (let k = 0; k < 14; k++) { const y0 = 100 + k * 46; for (let i = 0; i <= FARX; i++) { const yy = Math.round(y0 - i * 0.5); if (yy < H - i * 2 - 4) { R(i, yy, 1, 1, i < 30 ? P.k0 : P.k1); if (i >= 30) R(i, yy + 1, 1, 1, P.k3); } } }
        for (let i = 0; i < 26; i++) { const ii = r.i(2, FARX - 2), yy = r.i(130, 600); if (yy < H - ii * 2 - 6) R(ii, yy, 2, 2, ii < 30 ? P.k0 : P.k2); }       // tie holes
        streaks(LW, r, side < 0 ? 0 : W - FARX, 120, FARX, 420, P.k0, 12, 30, 90);
        // the pier's leading edge (contact line): chamfered, chipped, hazard-banded
        R(30, 0, 18, FLOOR + 2, P.k3); R(30, 0, 2, FLOOR + 2, P.k1); R(46, 0, 2, FLOOR + 2, P.k5); R(44, 0, 2, FLOOR + 2, P.k4);
        for (let yy = 150; yy < FLOOR - 30; yy += 92) { R(30, yy, 18, 1, P.k1); R(30, yy + 1, 18, 1, P.k4); }
        for (let k = 0; k < 16; k++) { const yy = r.i(140, FLOOR - 20); R(44 + r.i(0, 2), yy, 3, r.i(3, 9), P.k2); }
        for (let yy = 0; yy < 40; yy++) for (let i = 0; i < 18; i++) R(30 + i, 330 + yy, 1, 1, ((i + yy) % 12) < 6 ? P.a1 : P.c1);
        R(30, 328, 18, 2, P.k1); R(30, 370, 18, 2, P.k1);
        R(26, FLOOR - 12, 26, 14, P.k2); R(26, FLOOR - 12, 26, 2, P.k5); R(26, FLOOR + 2, 26, 3, P.f0);
        // tags + a poster on the pier face
        const tx = side < 0 ? 4 : W - 28;
        tag(LW, r, tx, 430, 22, 16, side < 0 ? P.gB : P.gA); tag(LW, r, tx + 2, 500, 18, 12, P.c1);
        R(52, 380, 14, 20, P.k5); R(54, 382, 10, 8, side < 0 ? P.gC : P.gB); R(54, 393, 8, 1, P.k1); R(54, 396, 6, 1, P.k1);
        throwup(LW, r, side < 0 ? 'K' : 'O', side < 0 ? 5 : W - 23, 270, 3, side < 0 ? P.gC : P.gB, P.c1);
        LW.dither(0.5); for (let k = 0; k < 5; k++) R(r.i(2, 24), r.i(180, 560), r.i(8, 22), r.i(20, 70), P.k0); LW.dither();
      }
      LW.lsh = 1;
      LW.mix(0, 0, FARX + 2, 400, P.c0, (x, y) => Math.pow(1 - y / 400, 1.1) * 0.9, 4);
      LW.mix(W - FARX - 2, 0, FARX + 2, 400, P.c0, (x, y) => Math.pow(1 - y / 400, 1.1) * 0.9, 4);
      LW.quant(Q, 0, 1, 0, 0, FARX + 2, 404); LW.quant(Q, 0, 1, W - FARX - 2, 0, FARX + 2, 404);
      S.LW = LW.canvas(true);

      // ── front: bridge shadow across the top, a sagging cable ──
      const F = new Pix(W, 150, 0, 0);
      F.dfn(0, 0, W, 150, P.ink, (x, y) => Math.max(0, 1 - y / 96) * 0.9 + Math.max(0, 1 - Math.min(x, W - x) / 80) * Math.max(0, 1 - y / 150) * 0.5, 2);
      for (let x = 0; x < W; x++) { const k = x / W; F.rect(x, 20 + Math.round(Math.sin(k * Math.PI) * 44), 1, 2, P.ink); }
      S.F = F.canvas(true);
      // steam puff + paper sprites
      S.puff = [6, 9, 13, 17].map(s => { const b = new Pix(s * 2 + 2, s * 2 + 2, s + 1, s + 1); b.dither(0.5); b.ell(0, 0, s, s * 0.8, P.k5); b.dither(0.75); b.ell(-1, -1, s * 0.6, s * 0.5, P.k5); return b.canvas(); });
      S.paper = [[8, 6], [9, 3], [7, 7], [9, 2]].map(([w, h]) => { const b = new Pix(12, 10, 6, 5); b.rect(-(w >> 1), -(h >> 1), w, h, P.k5); b.rect(-(w >> 1), -(h >> 1) + h - 1, w, 1, P.k3); return b.canvas(); });
      return S;
    },
    back(ctx, S, t, pan) {
      const P = S.P;
      drawLayer(ctx, S.L0, pan);
      const o0 = off(S.L0, pan), o1 = off(S.L1, pan), o2 = off(S.L2, pan);
      // the el rattles past every ~25 s
      { const tt = t % 1500;
        if (tt < 300) {
          const gx0 = 430 + o0, gx1 = 850 + o0, head = gx0 - 60 + tt * 4.4, sh = (tt >> 1) & 1;
          for (let k = 0; k < 6; k++) {
            const cx = Math.round(head - k * 112), a = Math.max(gx0, cx), b = Math.min(gx1, cx + 108);
            if (b <= a) continue;
            ctx.fillStyle = css(P.d0); ctx.fillRect(a, 304 + sh, b - a, 26);
            ctx.fillStyle = css(P.a3);
            for (let wx = cx + 8; wx < cx + 100; wx += 16) { const wa = Math.max(gx0, wx), wb = Math.min(gx1, wx + 10); if (wb > wa) ctx.fillRect(wa, 310 + sh, wb - wa, 8); }
          }
        } }
      drawLayer(ctx, S.L1, pan);
      // a window or two blinks out; the washing sways
      S.wins.forEach((w, i) => { if (hash(Math.floor((t + i * 131) / 190) * 3 + i) < 0.3) { ctx.fillStyle = css(P.c2); ctx.fillRect(w.x + o1, w.y, w.w, w.h); ctx.fillStyle = css(P.k2); ctx.fillRect(w.x + o1 + (w.w >> 1) - 1, w.y, 2, w.h); } });
      for (const w of S.wash) {
        const sw = Math.sin((t + w.ph) * 0.045) + 0.6 * Math.sin((t + w.ph) * 0.11), ci = S.washCol.indexOf(w.c);
        spr(ctx, S.washSpr[w.kind][ci < 0 ? 0 : ci][sw > 0.5 ? 1 : 0], w.x + o1 + (sw > 1.1 ? 1 : 0), w.y);
      }
      drawLayer(ctx, S.L2, pan);
      // sodium lamp: steady, with the odd stutter
      const st = t % 520, lampOn = !(st > 470 && hash(t >> 1) < 0.55);
      if (lampOn) {
        spr(ctx, S.lampOn, S.lamp.x + o2, S.lamp.y);
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.26;
        spr(ctx, S.cone, S.lamp.x + o2, 0);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      }
      // lowrider, hopping on its hydraulics now and then
      { const ct = t % 400, hop = ct < 60 ? [0, 3, 6, 8, 9, 8, 6, 3, 0, 2, 4, 5, 4, 2, 0][Math.min(14, ct >> 2)] : 0;
        spr(ctx, S.car, S.carX + o2, BACK - 2 - hop);
        // boombox on the roof
        const bx = S.carX + o2 + 118, by = BACK - 2 - hop - 66;
        ctx.fillStyle = css(P.c1); ctx.fillRect(bx, by - 16, 36, 16); ctx.fillStyle = css(P.c4); ctx.fillRect(bx, by - 16, 36, 2); ctx.fillRect(bx + 8, by - 20, 20, 2);
        ctx.fillStyle = css(P.c3); ctx.fillRect(bx + 3, by - 11, 9, 9); ctx.fillRect(bx + 24, by - 11, 9, 9);
        for (let k = 0; k < 4; k++) { const lv = 1 + ((hash((t >> 3) * 5 + k) * 4) | 0); ctx.fillStyle = css(k < 2 ? P.gA : P.gC); ctx.fillRect(bx + 14 + k * 2, by - 4 - lv * 2, 1, lv * 2); } }
      // the crowd
      const wave = (t % 700) < 110;
      for (const c of S.crowd) {
        const ph = t + c.ph, cyc = Math.floor(ph / 46), up = hash(cyc * 13 + c.ph) < (wave ? 0.6 : 0.14);
        const pose = up ? (hash(cyc * 7 + c.ph) < 0.3 ? 2 : 1) : 0;
        const bob = up ? ((ph >> 2) & 1) * 2 + ((ph >> 3) & 1) : (Math.sin(ph * 0.09) > 0.5 ? 1 : 0);
        spr(ctx, S.crowdSpr[c.v][pose], c.x + o2, c.y - bob);
      }
      ctx.drawImage(S.LW.c, 0, 0);
      // steam off the manhole
      for (let i = 0; i < 6; i++) {
        const life = 96, a = (t + i * 16) % life, k = a / life;
        ctx.globalAlpha = (1 - k) * 0.5;
        spr(ctx, S.puff[Math.min(3, (k * 4) | 0)], S.steam.x + Math.sin(a * 0.06 + i * 2) * 6 + k * 14, S.steam.y - a * 0.9);
      }
      ctx.globalAlpha = 1;
      // litter skating along the kerb
      for (let i = 0; i < 3; i++) {
        const sp = 1.3 + i * 0.5, x = ((t * sp + i * 470) % (W + 300)) - 100, hopk = Math.abs(Math.sin((t + i * 40) * 0.07));
        spr(ctx, S.paper[((t >> 3) + i) & 3], x, BACK + 8 + i * 5 - hopk * (6 + i * 3));
      }
    },
    front(ctx, S, t, pan) {
      // one sheet of newspaper tumbling past the camera
      const tt = t % 900;
      if (tt < 420) { const x = -40 + tt * 3.4, y = 690 - Math.abs(Math.sin(tt * 0.035)) * 60 - tt * 0.05; spr(ctx, S.paper[(t >> 2) & 3], x, y); spr(ctx, S.paper[((t >> 2) + 2) & 3], x + 5, y + 3); }
      ctx.drawImage(S.F.c, S.F.x, S.F.y);
    },
  };

  // ═══════════════════════════════════════════════════════════
  // 4 · DEAD END SCRAPYARD — junkyard at dusk
  // ═══════════════════════════════════════════════════════════
  // one crushed car: a flattened slab with a pinched window band, wheel wells and dents
  function carBlock(b, r, x, y, w, h, col, K, simple) {
    const dk = mixC(col, K.dk, 0.5), hi = mixC(col, K.hi, 0.4), flip = r.chance(0.5), up = r.chance(0.2);
    b.rect(x, y, w, h, col); b.rect(x, y, w, 1, hi); b.rect(x, y + h - 2, w, 2, dk);
    b.rect(x, y, 1, h, hi); b.rect(x + w - 2, y, 2, h, dk);
    const wx = x + Math.round(w * (flip ? 0.32 : 0.2)), ww = Math.round(w * 0.46), wy = up ? y + h - Math.round(h * 0.42) - 2 : y + 3, wh = Math.max(2, Math.round(h * 0.3));
    b.rect(wx, wy, ww, wh, K.glass); b.rect(wx + (ww >> 1) - 1, wy, 2, wh, col); b.rect(wx, wy, ww, 1, dk);
    const ry = up ? y : y + h, rr = Math.max(3, Math.round(h * 0.36));
    for (const fx of [0.2, 0.8]) {
      const cx = x + Math.round(w * fx);
      for (let dy = 0; dy < rr; dy++) { const hw = Math.round(Math.sqrt(rr * rr - dy * dy)); b.rect(cx - hw, up ? ry + dy : ry - dy - 1, hw * 2, 1, K.dk); }
      if (!simple && r.chance(0.5)) { b.ell(cx, up ? ry + 2 : ry - 3, rr - 2, rr - 2, K.tire); b.ell(cx, up ? ry + 2 : ry - 3, Math.max(1, rr - 5), Math.max(1, rr - 5), K.hub); }
    }
    b.rect(flip ? x : x + w - 3, y + (h >> 1), 3, Math.max(2, h >> 2), K.chrome);
    if (!simple) {
      for (let k = 0; k < 3; k++) { const dx = x + r.i(4, w - 12); b.line(dx, y + r.i(3, h - 4), dx + r.i(4, 10), y + r.i(3, h - 4), dk, 1); }
      b.dither(0.5); for (let k = 0; k < 2; k++) b.rect(x + r.i(2, w - 16), y + r.i(2, h - 6), r.i(6, 16), r.i(2, 5), K.rust); b.dither();
    }
  }
  // a heap of them under a height profile
  function junkPile(b, r, x0, x1, base, prof, cw, ch, cols, K, simple) {
    for (let k = 0; ; k++) {
      const y = base - (k + 1) * ch; let any = false;
      for (let x = x0 - ((k & 1) ? cw >> 1 : 0) + r.i(-6, 6); x < x1;) {
        const w = cw + r.i(-8, 10);
        if (base - prof(x + w / 2) <= y + ch * 0.5) { carBlock(b, r, x, y + r.i(-1, 1), w, ch - 1, r.pick(cols), K, simple); any = true; }
        x += w + r.i(1, 4);
      }
      if (!any || k > 30) break;
    }
  }
  DEFS.scrapyard = {
    name: 'DEAD END SCRAPYARD', sub: 'COUNTY LINE · LAST LIGHT',
    floorTint: '#b39f7c', ambient: '#ff9a4a', music: 'fight_scrapyard', edge: '#1e1430',
    build() {
      const P = PAL({
        ink: 0x140e1a, p0: 0x1e1430, p1: 0x34204a, p2: 0x55285a, p3: 0x7e3460, p4: 0xa8465a, p5: 0xcf6248, p6: 0xe98a3e, p7: 0xf7b552, p8: 0xfbe08a, sun: 0xfff2c0,
        h0: 0x4a3550, h1: 0x624560, h2: 0x7a586c, h3: 0x937078, h4: 0xab8a84, h5: 0xc4a490,
        r0: 0x2e1c1c, r1: 0x452724, r2: 0x5f352a, r3: 0x7c4a30, r4: 0x9a6238, r5: 0xb57f48,
        t0: 0x5e4e44, t1: 0x705e4e, t2: 0x84705a, t3: 0x988466, t4: 0xad9a76, t5: 0xc4b28c,
        cT: 0x4f7a76, cB: 0x4c5e88, cC: 0xb0a084, cG: 0x5c7052, cR: 0x8a3e36, cY: 0xb4943e,
        m0: 0x3a3440, m1: 0x524c58, m2: 0x6e6872, m3: 0x8e8890, m4: 0xb0aaae,
        f1: 0xc2421c, f2: 0xee7a26, f3: 0xffc552, f4: 0xfff0b8,
      });
      const Q = new Quant(P.$), r = rng(0xDEAD), S = { P };
      const SKY = [P.p0, P.p1, P.p2, P.p3, P.p4, P.p5, P.p6, P.p7, P.p8];
      const skyT = y => Math.pow(clamp((y - 40) / 400, 0, 1), 0.85);

      // ── L0: the sunset ──
      const m0 = 6, L0 = new Pix(W + m0 * 2, BACK, m0, 0);
      L0.grad(-m0, 0, W + m0 * 2, BACK, SKY, 2, (x, y) => skyT(y));
      // the sun, half sunk
      const sunX = 790, sunY = 446;
      L0.dither(0.5, 2); L0.ell(sunX, sunY, 110, 90, P.p8); L0.dither();
      L0.ell(sunX, sunY, 74, 74, P.p8); L0.ell(sunX, sunY, 64, 64, P.sun);
      // layered cloud decks: dark tops, burning undersides
      for (let k = 0; k < 34; k++) {
        const cy = r.i(96, 400), cx = r.i(-60, W + 60), rw = r.i(70, 280) * (cy < 220 ? 1.2 : 0.8), rh = r.i(4, 13);
        const i = Math.min(SKY.length - 1, Math.round(skyT(cy) * (SKY.length - 1)));
        const body = SKY[Math.max(0, i - 2)], lit = SKY[Math.min(SKY.length - 1, i + 1)];
        L0.dither(0.5, 2); L0.ell(cx, cy, rw, rh, body); L0.dither();
        L0.ell(cx + r.i(-20, 20), cy - 1, rw * 0.72, rh * 0.62, body);
        L0.rect(cx - rw * 0.6, cy + Math.round(rh * 0.62), rw * 1.2, 2, lit);
        L0.dither(0.5, 2); L0.rect(cx - rw * 0.8, cy + Math.round(rh * 0.62) + 2, rw * 1.6, 2, lit); L0.dither();
        for (let j = 0; j < 3; j++) L0.ell(cx + r.i(-rw, rw) * 0.7, cy - rh * 0.5, r.i(14, 40), r.i(3, 7), body);
      }
      // far ridge: stacks, pylons, the county's last factory
      const ridge = x => 440 + Math.sin(x * 0.011) * 14 + Math.sin(x * 0.037 + 2) * 9;
      for (let x = -m0; x < W + m0; x++) L0.rect(x, ridge(x), 1, BACK - ridge(x), P.h3);
      for (const [x, w, h] of [[120, 90, 40], [214, 40, 70], [520, 120, 34], [1040, 110, 48], [1160, 60, 30]]) { L0.rect(x, ridge(x) - h, w, h + 20, P.h3); L0.rect(x, ridge(x) - h, w, 2, P.h4); }
      for (const x of [226, 244, 1066]) { L0.rect(x, ridge(x) - 132, 9, 132, P.h3); L0.rect(x, ridge(x) - 132, 2, 132, P.h4); L0.rect(x - 1, ridge(x) - 134, 11, 3, P.h2); }
      for (const x of [400, 640, 940]) {        // pylons
        const y = ridge(x); L0.line(x - 12, y, x, y - 110, P.h2, 1); L0.line(x + 12, y, x, y - 110, P.h2, 1);
        for (const k of [30, 60, 86]) L0.rect(x - 12 + k * 0.1, y - k, 24 - k * 0.2, 1, P.h2);
        L0.rect(x - 18, y - 96, 37, 1, P.h2); L0.rect(x - 12, y - 108, 25, 1, P.h2);
      }
      for (let x = -m0; x < W + m0; x++) { const k = ((x - 400 + 2400) % 270) / 270; L0.px(x, 344 + Math.round(Math.sin(k * Math.PI) * 14) + (x > 400 && x < 940 ? 0 : 4), P.h2); }
      L0.rect(sunX - 80, ridge(sunX) - 2, 160, 2, P.h5);
      S.L0 = mkLayer(L0, m0);
      // smoke plumes from the far stacks (static stipple)
      S.stack = [[230, ridge(230) - 134], [1070, ridge(1070) - 134]];

      // ── L1: the far mountains of wrecks + the crane ──
      const K = { dk: P.r0, hi: P.p7, glass: P.h1, tire: P.ink, hub: P.m1, chrome: P.m3, rust: P.r3 };
      const m1 = 12, L1 = new Pix(W + m1 * 2, BACK, m1, 0);
      const prof1 = x => 60 + 110 * Math.exp(-Math.pow((x - 180) / 150, 2)) + 150 * Math.exp(-Math.pow((x - 560) / 190, 2)) + 96 * Math.exp(-Math.pow((x - 930) / 120, 2)) + 130 * Math.exp(-Math.pow((x - 1210) / 130, 2)) + Math.sin(x * 0.05) * 8;
      junkPile(L1, r, -m1, W + m1, BACK, prof1, 52, 17, [P.h2, mixC(P.h2, P.h1, 0.5), P.h2, mixC(P.cT, P.h2, 0.72), mixC(P.cR, P.h2, 0.7), mixC(P.cC, P.h2, 0.7), mixC(P.cB, P.h2, 0.72)], { dk: P.h1, hi: P.h3, glass: mixC(P.h1, P.h2, 0.35), tire: P.h0, hub: P.h1, chrome: P.h3, rust: P.h1 }, true);
      // odd bits jutting out of the heaps
      for (let k = 0; k < 14; k++) { const x = r.i(0, W), y = BACK - prof1(x) - 4; L1.line(x, y + 14, x + r.i(-14, 14), y - r.i(6, 22), P.h0, 2); }
      // crane: mast, cab, lattice boom
      const cx0 = 304, tipX = 596, tipY = 138, cabY = 318;
      L1.rect(cx0 - 12, cabY, 6, BACK - cabY, P.r0); L1.rect(cx0 + 8, cabY, 6, BACK - cabY, P.r0);
      for (let y = cabY + 10; y < BACK - 30; y += 26) { L1.line(cx0 - 9, y, cx0 + 11, y + 26, P.r0, 1); L1.line(cx0 + 11, y, cx0 - 9, y + 26, P.r0, 1); L1.rect(cx0 - 12, y, 26, 2, P.r0); }
      L1.rect(cx0 - 34, cabY - 44, 76, 46, P.r1); L1.rect(cx0 - 34, cabY - 44, 76, 3, P.cY); L1.rect(cx0 - 34, cabY - 2, 76, 4, P.r0);
      L1.rect(cx0 + 6, cabY - 36, 30, 22, P.p6); L1.rect(cx0 + 6, cabY - 36, 30, 2, P.p8); L1.rect(cx0 + 20, cabY - 36, 2, 22, P.r1); L1.rect(cx0 - 28, cabY - 34, 22, 26, P.r0);
      L1.rect(cx0 - 60, cabY - 30, 28, 24, P.r0); L1.rect(cx0 - 60, cabY - 30, 28, 2, P.r2);                       // counterweight
      const bx0 = cx0 + 20, by0 = cabY - 44;
      L1.line(bx0, by0, tipX, tipY, P.r0, 3); L1.line(bx0 - 22, by0, tipX - 4, tipY - 12, P.r0, 2);
      for (let k = 0; k < 13; k++) { const a = k / 13, b2 = (k + 0.5) / 13; L1.line(lerp(bx0, tipX, a), lerp(by0, tipY, a), lerp(bx0 - 22, tipX - 4, b2), lerp(by0, tipY - 12, b2), P.r0, 1); L1.line(lerp(bx0 - 22, tipX - 4, b2), lerp(by0, tipY - 12, b2), lerp(bx0, tipX, a + 1 / 13), lerp(by0, tipY, a + 1 / 13), P.r0, 1); }
      L1.rect(cx0, cabY - 110, 4, 68, P.r0); L1.line(cx0 + 2, cabY - 110, tipX - 2, tipY - 8, P.r0, 1); L1.line(cx0 + 2, cabY - 110, cx0 - 50, cabY - 28, P.r0, 1);
      L1.rect(tipX - 6, tipY - 8, 12, 12, P.r0);
      S.crane = { x: tipX, y: tipY + 4 };
      L1.edge(P.p6, 0, -1, -m1, 0, W + m1 * 2, 420);                    // the sunset catches every top edge
      L1.lsh = 1;
      L1.mix(-m1, 380, W + m1 * 2, BACK - 380, P.h4, (x, y) => smooth((y - 380) / 170) * 0.5, 4);       // dust hanging low
      L1.quant(Q, 0);
      S.L1 = mkLayer(L1, m1);

      // ── L2: near heaps at the sides, bulb wire, poles ──
      const m2 = 20, L2 = new Pix(W + m2 * 2, BACK, m2, 0);
      const prof2 = x => 20 + 250 * Math.exp(-Math.pow((x + 10) / 120, 2)) + 120 * Math.exp(-Math.pow((x - 210) / 90, 2)) + 270 * Math.exp(-Math.pow((x - 1290) / 130, 2)) + 110 * Math.exp(-Math.pow((x - 1070) / 80, 2));
      junkPile(L2, r, -m2, 330, BACK, prof2, 74, 24, [P.r3, P.cT, P.r2, P.cC, P.cB, P.r3, P.cG, P.cR, P.cY], K);
      junkPile(L2, r, 960, W + m2, BACK, prof2, 74, 24, [P.r3, P.cB, P.r2, P.cC, P.cT, P.r4, P.cR, P.cG], K);
      // tyre stacks + a fridge
      for (const [x, n] of [[318, 4], [352, 2], [944, 3]]) for (let k = 0; k < n; k++) { L2.rect(x, BACK - 14 - k * 13, 34, 12, P.m0); L2.rect(x, BACK - 14 - k * 13, 34, 2, P.m1); L2.rect(x + 9, BACK - 11 - k * 13, 16, 5, P.ink); }
      L2.rect(386, BACK - 62, 34, 62, P.cC); L2.rect(386, BACK - 62, 34, 2, P.t5); L2.rect(414, BACK - 62, 6, 62, P.t1); L2.rect(388, BACK - 40, 26, 1, P.t1); L2.rect(390, BACK - 54, 2, 10, P.m1);
      // utility poles + the wire the bulb hangs from
      for (const [x, top] of [[452, 150], [1000, 176]]) { L2.rect(x, top, 7, BACK - top, P.r1); L2.rect(x, top, 2, BACK - top, P.r3); L2.rect(x - 22, top + 14, 51, 4, P.r1); L2.rect(x - 20, top + 8, 3, 6, P.m2); L2.rect(x + 24, top + 8, 3, 6, P.m2); }
      for (let x = 455; x <= 1003; x++) { const k = (x - 455) / 548; L2.px(x, Math.round(lerp(166, 192, k) + Math.sin(k * Math.PI) * 30), P.r0); }
      S.bulb = { x: 742, y: Math.round(lerp(166, 192, 0.524) + 30) };
      // the DEAD END sign
      L2.rect(1104, 318, 4, BACK - 318, P.m1); L2.rect(1104, 318, 1, BACK - 318, P.m3);
      L2.poly([[1106, 262], [1150, 306], [1106, 350], [1062, 306]], P.ink); L2.poly([[1106, 266], [1146, 306], [1106, 346], [1066, 306]], P.cY);
      L2.text('DEAD', 1086, 295, P.ink, 2, 0); L2.text('END', 1091, 311, P.ink, 2, 0);
      L2.dither(0.5); L2.rect(1080, 318, 30, 20, P.r3); L2.dither();
      L2.edge(P.p6, 0, -1, -m2, 0, W + m2 * 2, 470);
      L2.lsh = 1;
      L2.mix(-m2, 400, W + m2 * 2, BACK - 400, P.h4, (x, y) => smooth((y - 400) / 150) * 0.42, 4);
      L2.quant(Q, 0);
      S.L2 = mkLayer(L2, m2);

      // ── world layer: wire fence, corrugated walls, dirt ──
      const LW = new Pix(W, H, 0, 0);
      floorBase(LW, [P.t2, P.t3, P.t3, P.t4], 1);
      for (let i = 0; i < 700; i++) LW.px(r.i(0, W), r.i(BACK + 1, H - 1), r.chance(0.5) ? P.t1 : P.t5);                       // grit
      for (let i = 0; i < 70; i++) { const x = r.i(40, W - 40), y = r.i(BACK + 4, H - 4); LW.dither(0.5); LW.ell(x, y, r.i(10, 44), r.i(1, 4), r.chance(0.55) ? P.t1 : P.t5); LW.dither(); }
      // tyre tracks swinging through the yard
      for (const off0 of [0, 30]) for (let y = BACK + 2; y < H; y++) {
        const k = (y - BACK) / (H - BACK), x = PX(250 + off0 * (0.7 + k * 0.6) + k * k * 620, y);
        LW.dither(0.5); LW.rect(x, y, 12 + k * 8, 1, P.t1); LW.dither(); if ((y & 3) === 0) LW.rect(x + 2, y, 8 + k * 6, 1, P.t0);
      }
      for (let i = 0; i < 46; i++) { const x = r.i(70, W - 70), y = r.i(BACK + 4, H - 4); LW.rect(x, y, r.i(2, 5), 2, P.t0); LW.rect(x, y - 1, r.i(2, 4), 1, P.t5); }   // stones
      for (let i = 0; i < 9; i++) { const x = r.i(90, W - 90), y = r.pick([BACK + 6, BACK + 10, H - 12]); LW.rect(x, y, 7, 4, r.pick([P.m2, P.r3, P.cT])); LW.rect(x, y, 7, 1, P.m4); }   // cans
      LW.dither(0.5); LW.ell(880, FLOOR + 44, 60, 9, P.t0); LW.dither(0.75); LW.ell(880, FLOOR + 44, 34, 5, P.t0); LW.dither();     // old oil
      // the low sun throws every fence post's shadow toward the camera, fanning out from under it
      const fan = (x, w, lev) => { const k = (H - BACK) / (BACK - 486); LW.dither(lev); LW.poly([[x, BACK], [x + w, BACK], [x + w + (x + w - sunX) * k + w, H], [x + (x - sunX) * k - w, H]], P.t1); LW.dither(); };
      for (let x = FARX + 8; x < W - FARX; x += 132) fan(x, 8, 0.5);
      fan(182, 44, 0.5); fan(1054, 44, 0.5);
      LW.glow(sunX, BACK + 14, 380, 50, P.t5, 0.3, 1.2);
      LW.mix(0, BACK, W, H - BACK, P.t0, (x, y) => Math.max(0, (y - FLOOR - 26) / 54) * 0.5 + Math.pow(Math.abs(x - CX) / CX, 3) * 0.45);
      LW.quant(new Quant([P.t0, P.t1, P.t2, P.t3, P.t4, P.t5]), 2, 1, 0, BACK, W, H - BACK);
      // barbed-wire fence along the back
      const fh = 104;
      for (let x = FARX + 8; x < W - FARX; x += 132) {
        LW.rect(x, BACK - fh, 8, fh + 2, P.r2); LW.rect(x, BACK - fh, 2, fh + 2, P.r4); LW.rect(x + 6, BACK - fh, 2, fh + 2, P.r1); LW.rect(x - 1, BACK - fh - 3, 10, 3, P.r1);
        LW.rect(x + 2, BACK - fh + 20, 3, 1, P.r1); LW.rect(x + 3, BACK - fh + 50, 3, 1, P.r1);
      }
      for (let s2 = 0; s2 < 5; s2++) for (let x = FARX; x < W - FARX; x++) {
        const k = ((x - FARX - 12) % 132 + 132) % 132 / 132, y = BACK - fh + 10 + s2 * 20 + Math.round(Math.sin(k * Math.PI) * 3);
        LW.px(x, y, P.m1); if ((x + s2 * 5) % 13 === 0) { LW.px(x, y - 1, P.m2); LW.px(x + 1, y + 1, P.m2); LW.px(x - 1, y + 1, P.m1); }
      }
      // weeds + junk at the foot of the fence
      for (let x = FARX + 4; x < W - FARX; x += r.i(5, 22)) { const h = r.i(3, 12); LW.line(x, BACK + 1, x + r.i(-3, 3), BACK - h, r.chance(0.6) ? P.cG : P.t1, 1); }
      for (const [x, c] of [[262, P.cT], [668, P.r3], [950, P.cC]]) {     // sheets of tin leaning on the wire
        LW.poly([[x, BACK], [x + 8, BACK - 76], [x + 66, BACK - 70], [x + 60, BACK]], c);
        for (let k = 4; k < 60; k += 6) { LW.line(x + k, BACK - 1, x + 8 + k, BACK - 74, mixC(c, P.r0, 0.4), 1); LW.line(x + k + 2, BACK - 1, x + 10 + k, BACK - 73, mixC(c, P.t5, 0.35), 1); }
        LW.dither(0.5); LW.rect(x + 2, BACK - 18, 58, 18, P.r3); LW.dither();
      }
      // fire barrels in the two back corners
      S.barrels = [204, 1076];        // just clear of where a cornered body stands
      for (const x of S.barrels) {
        LW.rect(x - 22, BACK - 58, 44, 60, P.r2); LW.rect(x - 22, BACK - 58, 4, 60, P.r4); LW.rect(x + 14, BACK - 58, 8, 60, P.r0);
        for (const y of [BACK - 42, BACK - 20]) { LW.rect(x - 22, y, 44, 3, P.r0); LW.rect(x - 22, y, 44, 1, P.r4); }
        LW.ell(x, BACK - 58, 22, 5, P.r0); LW.ell(x, BACK - 58, 18, 3, P.f1);
        for (let k = 0; k < 5; k++) LW.rect(x - 16 + k * 8, BACK - 34 + (k & 1) * 6, 3, 3, P.f2);          // vent holes glowing
        LW.dither(0.5); LW.rect(x - 22, BACK - 58, 44, 10, P.f1); LW.dither();
      }
      // side walls: corrugated tin on pipe posts
      const TIN = [P.r3, P.cT, P.r4, P.cC, P.r2, P.cB, P.r3];
      for (const side of [-1, 1]) {
        const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
        const tops = [];
        for (let i = 0; i <= FARX; i++) {
          const pn = Math.floor(i / 17), yb = H - i * 2;
          if (tops[pn] == null) tops[pn] = 318 + r.i(-12, 14);
          const col = TIN[(pn + (side < 0 ? 0 : 3)) % TIN.length], top = yb - tops[pn], ph = i % 4;
          const c = ph === 0 ? mixC(col, P.t5, 0.3) : ph === 1 ? col : ph === 2 ? mixC(col, P.r0, 0.28) : col;
          R(i, top, 1, yb - top, c);
          R(i, top, 1, 2, mixC(col, P.t5, 0.5)); R(i, yb, 1, 3, P.t0);
          if (i % 17 === 0) R(i, top, 1, yb - top, mixC(col, P.r0, 0.55));
          if (i % 17 === 8) for (let y = top + 16; y < yb - 8; y += 44) R(i, y, 2, 2, P.m4);
          // rust creeping up from the dirt
          const rh = 20 + ((i * 7) % 26);
          LW.dither(0.5); R(i, yb - rh, 1, rh, P.r2); LW.dither(0.75); R(i, yb - (rh >> 1), 1, rh >> 1, P.r1); LW.dither();
        }
        streaks(LW, r, side < 0 ? 0 : W - FARX, 300, FARX, 280, P.r1, 18, 20, 80);
        for (let i = 0; i <= FARX; i++) {            // razor wire along the top
          const yb = H - i * 2 - 322;
          for (let k = 0; k < 2; k++) { R(i, yb - 14 - k * 10 + ((i + k * 2) % 6 < 3 ? 0 : 1), 1, 1, P.m2); if ((i + k * 4) % 8 === 0) R(i, yb - 16 - k * 10, 1, 5, P.m3); }
        }
        const pipe = (i, w) => { const yb = H - i * 2, top = yb - 356; R(i, top, w, yb - top + 2, P.m1); R(i, top, Math.max(1, w >> 2), yb - top + 2, P.m3); R(i + w - Math.max(1, w >> 2), top, Math.max(1, w >> 2), yb - top + 2, P.m0); R(i - 1, top - 3, w + 2, 3, P.m0); R(i - 2, yb - 5, w + 4, 7, P.m0); R(i - 2, yb - 5, w + 4, 1, P.m3); LW.dither(0.5); R(i, yb - 60, w, 60, P.r3); LW.dither(); };
        pipe(FARX - 5, 6); pipe(34, 13); pipe(0, 7);
        // a tyre hung on the wall + spray paint
        LW.text(side < 0 ? 'NO' : 'OUT', side < 0 ? 6 : W - 26, 470, P.t5, 1);
      }
      S.LW = LW.canvas(true);

      // ── front: dusk vignette ──
      const F = new Pix(W, 150, 0, 0);
      F.dfn(0, 0, W, 150, P.p0, (x, y) => Math.max(0, 1 - y / 96) * 0.9 + Math.max(0, 1 - Math.min(x, W - x) / 80) * Math.max(0, 1 - y / 150) * 0.5, 2);
      S.F = F.canvas(true);

      // ── sprites ──
      // flames: 8 frames of licking tongues
      S.flame = [];
      for (let f = 0; f < 8; f++) {
        const b = new Pix(56, 80, 28, 78), ph = f / 8 * Math.PI * 2;
        const tongue = (ox, w, h, c, p2) => { for (let y = 0; y < h; y++) { const k = y / h, hw = w * Math.pow(1 - k, 0.75) * (0.82 + 0.18 * Math.sin(y * 0.45 + ph * 2 + p2)), cx = ox + Math.sin(y * 0.16 + ph + p2) * 5 * k; b.rect(Math.round(cx - hw), -y, Math.max(1, Math.round(hw * 2)), 1, c); } };
        const hs = [0.9 + 0.1 * Math.sin(ph), 0.8 + 0.2 * Math.sin(ph + 2), 0.75 + 0.25 * Math.sin(ph + 4)];
        tongue(-8, 9, 52 * hs[1], P.f1, 1); tongue(7, 10, 62 * hs[0], P.f1, 3); tongue(0, 13, 70 * hs[2], P.f1, 0);
        tongue(-7, 6, 38 * hs[1], P.f2, 1); tongue(6, 7, 46 * hs[0], P.f2, 3); tongue(0, 9, 52 * hs[2], P.f2, 0);
        tongue(-4, 4, 22 * hs[1], P.f3, 1); tongue(3, 5, 30 * hs[0], P.f3, 3); tongue(0, 4, 16 * hs[2], P.f4, 0);
        for (let k = 0; k < 3; k++) b.rect(Math.round(Math.sin(ph * 2 + k * 2) * 10), -Math.round(58 + ((f * 7 + k * 23) % 20)), 2, 2, P.f2);
        S.flame.push(b.canvas());
      }
      { const b = new Pix(260, 220, 130, 150); b.dfn(-130, -150, 260, 220, P.f2, (x, y) => { const d = Math.hypot(x / 130, (y + 20) / 120); return d >= 1 ? 0 : Math.pow(1 - d, 1.3) * 0.85; }, 2); S.heat = b.canvas(); }
      { const b = new Pix(64, 64, 32, 32); b.dfn(-32, -32, 64, 64, P.p8, (x, y) => { const d = Math.hypot(x, y) / 32; return d >= 1 ? 0 : Math.pow(1 - d, 1.2) * 0.9; }); b.ell(0, 0, 5, 6, P.p8); b.ell(0, 0, 3, 4, P.sun); b.rect(-2, -9, 4, 4, P.m1); S.bulbSpr = b.canvas(); }
      S.bird = [0, 1, 2].map(f => { const b = new Pix(14, 8, 7, 4); if (f === 0) { b.rect(-6, -3, 2, 1, P.p0); b.rect(-4, -2, 2, 1, P.p0); b.rect(-2, -1, 2, 1, P.p0); b.rect(0, 0, 1, 1, P.p0); b.rect(1, -1, 2, 1, P.p0); b.rect(3, -2, 2, 1, P.p0); b.rect(5, -3, 2, 1, P.p0); } else if (f === 1) { b.rect(-6, -1, 3, 1, P.p0); b.rect(-3, 0, 7, 1, P.p0); b.rect(4, -1, 3, 1, P.p0); } else { b.rect(-5, 1, 2, 1, P.p0); b.rect(-3, 0, 7, 1, P.p0); b.rect(4, 1, 2, 1, P.p0); b.rect(-6, 2, 1, 1, P.p0); b.rect(6, 2, 1, 1, P.p0); } return b.canvas(); });
      // electromagnet + the wreck it is carrying
      { const b = new Pix(110, 80, 55, 0);
        b.rect(-22, 0, 44, 12, P.r0); b.rect(-22, 0, 44, 2, P.r3); b.rect(-28, 12, 56, 8, P.r1); b.rect(-28, 12, 56, 2, P.cY); b.rect(-28, 18, 56, 2, P.ink);
        const rr = rng(77); carBlock(b, rr, -44, 22, 88, 26, P.cB, K); b.rect(-44, 22, 88, 1, P.p6);
        b.line(30, 48, 44, 62, P.r0, 2); b.rect(-20, 48, 3, 14, P.r0);
        S.magnet = b.canvas(); }
      S.smoke = [5, 8, 12].map(s => { const b = new Pix(s * 2 + 2, s * 2 + 2, s + 1, s + 1); b.dither(0.5); b.ell(0, 0, s, s, P.h1); b.dither(0.75); b.ell(-1, 1, s * 0.6, s * 0.6, P.h0); return b.canvas(); });
      S.puff = [6, 10, 15].map(s => { const b = new Pix(s * 2 + 2, s * 2 + 2, s + 1, s + 1); b.dither(0.5); b.ell(0, 0, s, s * 0.7, P.h2); return b.canvas(); });
      return S;
    },
    back(ctx, S, t, pan) {
      const P = S.P;
      drawLayer(ctx, S.L0, pan);
      const o0 = off(S.L0, pan), o1 = off(S.L1, pan), o2 = off(S.L2, pan);
      // far smokestacks
      for (const [sx, sy] of S.stack) for (let i = 0; i < 7; i++) {
        const life = 420, a = (t + i * 60) % life, k = a / life;
        spr(ctx, S.puff[Math.min(2, (k * 3) | 0)], sx + o0 + 4 + a * 0.16 + Math.sin(a * 0.02 + i) * 4, sy - a * 0.2);
      }
      // birds wheeling over the heaps
      for (let i = 0; i < 8; i++) {
        const a = t * (0.006 + i * 0.0011) + i * 2.1, bx = 520 + (i % 3) * 190 + Math.cos(a) * (120 + i * 16) + o0, by = 190 + (i % 4) * 22 + Math.sin(a) * (30 + i * 4);
        spr(ctx, S.bird[[0, 1, 2, 1][((t + i * 9) >> 3) & 3]], bx, by);
      }
      drawLayer(ctx, S.L1, pan);
      // the crane's load, swaying on its cable
      { const sw = Math.sin(t * 0.018) * 10 + Math.sin(t * 0.007) * 4, mx = S.crane.x + o1, len = 150, ex = mx + sw, ey = S.crane.y + len;
        ctx.fillStyle = css(P.r0);
        for (let i = 0; i < len; i += 3) { const x = Math.round(mx + sw * (i / len)); ctx.fillRect(x - 3, S.crane.y + i, 1, 3); ctx.fillRect(x + 3, S.crane.y + i, 1, 3); }
        spr(ctx, S.magnet, ex, ey); }
      drawLayer(ctx, S.L2, pan);
      // the bulb on the wire
      { const th = Math.sin(t * 0.03) * 0.34 + Math.sin(t * 0.071) * 0.06, bx = S.bulb.x + o2, by = S.bulb.y, L = 58;
        ctx.fillStyle = css(P.r0);
        for (let i = 0; i < L; i += 2) ctx.fillRect(Math.round(bx + Math.sin(th) * i), Math.round(by + Math.cos(th) * i), 1, 2);
        const ex = bx + Math.sin(th) * L, ey = by + Math.cos(th) * L;
        if (hash(t >> 1) > 0.03) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.5; spr(ctx, S.bulbSpr, ex, ey + 4); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
        spr(ctx, S.bulbSpr, ex, ey + 4); }
      ctx.drawImage(S.LW.c, 0, 0);
      // the barrels burn
      for (let bI = 0; bI < S.barrels.length; bI++) {
        const x = S.barrels[bI], fl = ((t >> 2) + bI * 3) & 7;
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.14 + 0.06 * (((t >> 2) + bI) % 3);
        spr(ctx, S.heat, x, BACK - 60);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        for (let i = 0; i < 5; i++) { const life = 80, a = (t + i * 16 + bI * 7) % life, k = a / life; ctx.globalAlpha = (1 - k) * 0.6; spr(ctx, S.smoke[Math.min(2, (k * 3) | 0)], x + Math.sin(a * 0.05 + i) * 7 + k * 18, BACK - 124 - a * 1.1); }
        ctx.globalAlpha = 1;
        spr(ctx, S.flame[fl], x, BACK - 56);
        for (let i = 0; i < 9; i++) {
          const life = 60 + hash(i * 3 + bI) * 50, a = (t + hash(i * 17 + bI) * life) % life, n = Math.floor((t + hash(i * 17 + bI) * life) / life);
          const ex = x + (hash(i * 5 + n) - 0.5) * 30 + Math.sin(a * 0.11 + i) * 8 + a * 0.2, ey = BACK - 70 - a * (1 + hash(i * 9) * 0.8);
          ctx.fillStyle = a < life * 0.4 ? css(P.f4) : a < life * 0.7 ? css(P.f2) : css(P.f1);
          ctx.fillRect(Math.round(ex), Math.round(ey), 2, 2);
        }
      }
    },
    front(ctx, S, t, pan) {
      const P = S.P;
      // dust on the wind
      ctx.fillStyle = css(P.t5);
      for (let i = 0; i < 22; i++) {
        const sp = 1.2 + hash(i * 3) * 2.4, x = W + 40 - ((t * sp + hash(i * 7) * 1500) % (W + 80)), y = 560 + hash(i * 13) * 150 + Math.sin(t * 0.03 + i) * 6;
        ctx.globalAlpha = 0.3 + hash(i * 5) * 0.35;
        ctx.fillRect(Math.round(x), Math.round(y), i % 3 === 0 ? 3 : 2, 1);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(S.F.c, S.F.x, S.F.y);
    },
  };

  // ═══════════════════════════════════════════════════════════
  // 5 · FALLEN CATHEDRAL — moonlit ruined chapel
  // ═══════════════════════════════════════════════════════════
  // a pointed (gothic) arch shape: fills the opening x0..x1, springing at ys, apex at yt, down to yb
  function lancet(b, x0, x1, yt, ys, yb, c) {
    const w = x1 - x0, cx = (x0 + x1) / 2;
    for (let y = Math.round(yt); y < Math.round(yb); y++) {
      let hw = w / 2;
      if (y < ys) { const k = (ys - y) / (ys - yt); hw = (w / 2) * Math.sqrt(Math.max(0, 1 - k * k)) * (1 - k * 0.18); }
      b.rect(Math.round(cx - hw), y, Math.max(1, Math.round(hw * 2)), 1, c);
    }
  }
  // winged statue (front-on, hands clasped). x = centre, y = base. `broken`: head and one wing gone
  function angel(b, x, y, h, face, C, broken) {
    const u = h / 10;
    for (const d of [-1, 1]) {
      if (broken && d === face) { b.poly([[x + d * u * 0.9, y - u * 7.2], [x + d * u * 1.9, y - u * 8.3], [x + d * u * 2.2, y - u * 6.9], [x + d * u * 1.5, y - u * 6]], C.wing); continue; }
      b.poly([[x + d * u * 0.8, y - u * 7.2], [x + d * u * 2.2, y - u * 10.3], [x + d * u * 3.3, y - u * 9.2], [x + d * u * 3.6, y - u * 6.3], [x + d * u * 3.0, y - u * 3.4], [x + d * u * 1.7, y - u * 2.0], [x + d * u * 1.2, y - u * 5]], d < 0 ? C.body : C.wing);
      for (let k = 0; k < 4; k++) b.line(x + d * u * (1.5 + k * 0.5), y - u * (8.6 + k * 0.25), x + d * u * (1.5 + k * 0.45), y - u * (3 + k * 0.5), C.lo, 1);
      for (let k = 0; k < 5; k++) b.rect(x + d * u * (1.5 + k * 0.38) - 1, y - u * (2.4 + k * 0.62), 3, 2, C.lo);          // scalloped tips
      b.line(x + d * u * 0.8, y - u * 7.2, x + d * u * 2.2, y - u * 10.3, d < 0 ? C.hi : C.body, 1);
    }
    b.poly([[x - u * 1.25, y - u * 7.3], [x + u * 1.25, y - u * 7.3], [x + u * 1.5, y - u * 4.5], [x + u * 2.0, y - u * 0.6], [x - u * 2.0, y - u * 0.6], [x - u * 1.5, y - u * 4.5]], C.body);
    b.poly([[x - u * 1.25, y - u * 7.3], [x - u * 0.45, y - u * 7.3], [x - u * 0.9, y - u * 0.6], [x - u * 2.0, y - u * 0.6], [x - u * 1.5, y - u * 4.5]], C.hi);
    b.poly([[x + u * 0.6, y - u * 7.3], [x + u * 1.25, y - u * 7.3], [x + u * 1.5, y - u * 4.5], [x + u * 2.0, y - u * 0.6], [x + u * 1.1, y - u * 0.6]], C.wing);
    for (const k of [-0.9, -0.2, 0.5, 1.1]) b.line(x + k * u * 0.7, y - u * 4.6, x + k * u * 1.15, y - u * 0.7, C.lo, 1);
    b.rect(x - u * 1.4, y - u * 4.6, u * 2.8, 2, C.lo);                                                           // girdle
    // sleeves meeting at the clasped hands
    b.poly([[x - u * 1.25, y - u * 7], [x - u * 0.1, y - u * 5.9], [x - u * 0.1, y - u * 5.1], [x - u * 1.45, y - u * 5.6]], C.hi);
    b.poly([[x + u * 1.25, y - u * 7], [x + u * 0.1, y - u * 5.9], [x + u * 0.1, y - u * 5.1], [x + u * 1.45, y - u * 5.6]], C.body);
    b.line(x + u * 1.25, y - u * 7, x + u * 0.1, y - u * 5.9, C.lo, 1); b.line(x - u * 1.45, y - u * 5.6, x - u * 0.1, y - u * 5.1, C.lo, 1);
    b.rect(x - 2, y - u * 6.5, 5, u * 1.1, C.hi); b.rect(x + 1, y - u * 6.5, 2, u * 1.1, C.body);
    if (!broken) {
      b.rect(x - u * 0.35, y - u * 7.6, u * 0.7, u * 0.5, C.wing);                                                // neck
      b.ell(x, y - u * 8.4, u * 0.78, u * 0.92, C.body); b.ell(x - u * 0.2, y - u * 8.4, u * 0.5, u * 0.7, C.hi);
      b.poly([[x - u * 0.9, y - u * 8.3], [x - u * 0.7, y - u * 9.3], [x, y - u * 9.5], [x + u * 0.7, y - u * 9.3], [x + u * 0.9, y - u * 8.3], [x + u * 0.6, y - u * 8.9], [x - u * 0.6, y - u * 8.9]], C.lo);   // hair
      b.rect(x - u * 0.9, y - u * 8.4, 2, u * 1.2, C.lo); b.rect(x + u * 0.9 - 2, y - u * 8.4, 2, u * 1.2, C.lo);
    } else {
      b.poly([[x - u * 0.5, y - u * 7.3], [x - u * 0.2, y - u * 7.8], [x + u * 0.2, y - u * 7.5], [x + u * 0.5, y - u * 7.3]], C.lo);
    }
    b.rect(x - u * 2.4, y - u * 0.6, u * 4.8, u * 0.6, C.lo); b.rect(x - u * 2.4, y - u * 0.6, u * 4.8, 2, C.hi);
  }
  // ivy: a hanging trail of leaves
  function ivy(b, r, x, y, len, cols, spread) {
    let px = x;
    for (let i = 0; i < len; i += 3) {
      px += r.i(-1, 1);
      b.rect(px, y + i, 1, 3, cols[0]);
      if (r.chance(0.75)) { const d = r.pick([-1, 1]) * r.i(1, spread || 4), c = r.pick(cols); b.rect(px + d - 1, y + i, 3, 2, c); b.px(px + d, y + i + 2, c); }
    }
  }
  DEFS.cathedral = {
    name: 'FALLEN CATHEDRAL', sub: "ST. VESPER'S · WITCHING HOUR",
    floorTint: '#8a98b6', ambient: '#b9c8ff', music: 'fight_cathedral', edge: '#0a0c18',
    build() {
      const P = PAL({
        ink: 0x0a0c18, k0: 0x0c1026, k1: 0x131a3a, k2: 0x1c2850, k3: 0x283a68, k4: 0x3a5080, k5: 0x5670a0, moon: 0xe8f0ff, halo: 0x8aa0d0,
        s0: 0x161b2e, s1: 0x202842, s2: 0x2c3756, s3: 0x3b486c, s4: 0x4d5c82, s5: 0x627298, s6: 0x7b8bae, s7: 0x9aa8c4, s8: 0xbfcadc,
        g0: 0x7a5a20, g1: 0xb88a2c, g2: 0xe6b84a, g3: 0xffe08a,
        v0: 0x3a2460, v1: 0x5c3a90, v2: 0x8458c0, v3: 0xb48cf0,
        c0: 0x6a2444, c1: 0xa03a5a, c2: 0xd0607a, b1: 0x3a6ab0, b2: 0x66a0e0,
        i0: 0x1c3436, i1: 0x2a5046, i2: 0x3c6c56,
        fl0: 0xe6903a, fl1: 0xffd070, fl2: 0xfff4c8, wax: 0xcfc8b8,
        f0: 0x3e4a68, f1: 0x4c5a7a, f2: 0x5c6b8c, f3: 0x6e7e9e, f4: 0x8292b0, f5: 0x9aa8c2,
        fv: 0x8880b8, fg: 0xa39c8c,                       // marble under violet / gold glass light
      });
      const Q = new Quant(P.$), r = rng(0xCA7E), S = { P };

      // ── L0: the night outside ──
      const m0 = 6, L0 = new Pix(W + m0 * 2, 470, m0, 0);
      L0.grad(-m0, 0, W + m0 * 2, 470, [P.ink, P.k0, P.k1, P.k2, P.k3, P.k4], 2, (x, y) => Math.pow(y / 470, 1.1));
      S.stars = [];
      for (let i = 0; i < 150; i++) { const x = r.i(0, W), y = r.i(70, 400), c = r.chance(0.2) ? P.s8 : r.chance(0.5) ? P.s6 : P.k5; L0.px(x, y, c); if (r.chance(0.08)) { L0.rect(x - 1, y, 3, 1, c); L0.rect(x, y - 1, 1, 3, c); if (S.stars.length < 8) S.stars.push([x, y]); } }
      const moonX = 380, moonY = 210;
      L0.dither(0.5, 2); L0.ell(moonX, moonY, 96, 96, P.k3); L0.dither(); L0.dither(0.5, 2); L0.ell(moonX, moonY, 70, 70, P.k4); L0.dither();
      L0.ell(moonX, moonY, 46, 46, P.s8); L0.ell(moonX - 3, moonY - 3, 41, 41, P.moon);
      for (const [dx, dy, rr] of [[-14, -10, 9], [12, 6, 12], [-6, 18, 6], [18, -18, 5], [-24, 8, 4]]) { L0.dither(0.5); L0.ell(moonX + dx, moonY + dy, rr, rr * 0.9, P.s7); L0.dither(); }
      for (let k = 0; k < 12; k++) { const cx = r.i(-40, W + 40), cy = r.i(120, 380), rw = r.i(80, 240); L0.dither(0.5, 2); L0.ell(cx, cy, rw, r.i(5, 12), P.k1); L0.dither(); L0.ell(cx + 14, cy - 2, rw * 0.6, 4, P.k1); L0.dither(0.5, 2); L0.rect(cx - rw * 0.5, cy - 8, rw, 1, P.k4); L0.dither(); }
      S.L0 = mkLayer(L0, m0);

      // ── L1: the east wall and its rose ──
      const m1 = 10, L1 = new Pix(W + m1 * 2, BACK, m1, 0);
      // ragged, roofless top
      const topY = x => 104 + Math.round(Math.abs(Math.sin(x * 0.013)) * 22 + (Math.floor(x / 44) * 7919 % 5) * 6) + (x > 1010 && x < 1150 ? Math.round(120 * Math.sin((x - 1010) / 140 * Math.PI)) : 0) + (x < 150 ? Math.round((150 - x) * 0.5) : 0);
      for (let x = -m1; x < W + m1; x++) { const ty = topY(Math.floor(x / 22) * 22); L1.rect(x, ty, 1, BACK - ty, P.s4); }
      // ashlar courses
      L1.m = 1;
      for (let y = 88, row = 0; y < BACK; y += 22, row++) {
        L1.rect(-m1, y, W + m1 * 2, 1, P.s3);
        for (let x = -m1 - ((row & 1) ? 22 : 0); x < W + m1; x += 44) {
          L1.rect(x, y, 1, 22, P.s3);
          const v = r(); if (v < 0.16) L1.rect(x + 1, y + 1, 43, 21, P.s5); else if (v < 0.3) L1.rect(x + 1, y + 1, 43, 21, P.s3);
          if (v > 0.3 && v < 0.5) L1.rect(x + 1, y + 1, 43, 1, P.s5);
        }
      }
      L1.m = 0;
      // the gable recess that holds the rose
      const RX = CX, RY = 252, RR = 132;
      lancet(L1, RX - RR - 46, RX + RR + 46, 62, RY - 20, BACK, P.s5); lancet(L1, RX - RR - 36, RX + RR + 36, 76, RY - 14, BACK, P.s3);
      // lancet windows left + right (glass long gone: the sky shows through)
      for (const lx of [380, 900]) {
        lancet(L1, lx - 44, lx + 44, 136, 200, 404, P.s6); lancet(L1, lx - 36, lx + 36, 148, 206, 398, P.s2);
        L1.m = 1;
        for (let y = 150; y < 396; y++) for (let x = lx - 30; x < lx + 30; x++) { const i = (y + L1.oy) * L1.w + x + L1.ox; if (L1.d[i] === P.s2) L1.d[i] = 0; }
        L1.m = 0;
        L1.rect(lx - 2, 196, 4, 202, P.s3); L1.rect(lx - 36, 300, 72, 3, P.s3);
        for (let k = 0; k < 6; k++) { const sx = lx + r.pick([-1, 1]) * r.i(18, 32), sy = r.i(250, 392); L1.poly([[sx, sy], [sx + r.i(5, 10), sy + r.i(4, 12)], [sx - r.i(2, 6), sy + r.i(8, 16)]], r.pick([P.v0, P.v1, P.k3, P.v0])); }
        L1.rect(lx - 46, 404, 92, 8, P.s6); L1.rect(lx - 46, 404, 92, 2, P.s8); L1.rect(lx - 46, 412, 92, 2, P.s2);
      }
      // blind arcade under the rose (quiet — this sits behind the fighters)
      for (let k = -3; k <= 3; k++) { const ax = CX + k * 104; lancet(L1, ax - 40, ax + 40, 420, 462, BACK, P.s5); lancet(L1, ax - 34, ax + 34, 430, 466, BACK, P.s3); L1.rect(ax - 34, 466, 2, BACK - 466, P.s2); L1.rect(ax + 30, 466, 4, BACK - 466, P.s4); }
      L1.rect(-m1, 406, W + m1 * 2, 6, P.s5); L1.rect(-m1, 406, W + m1 * 2, 2, P.s7); L1.rect(-m1, 412, W + m1 * 2, 2, P.s2);
      // THE ROSE WINDOW
      const SEC = (a, n) => ((Math.floor((a / (Math.PI * 2) + 1) * n) % n) + n) % n;
      const roseAt = (dx, dy, lit) => {
        const rr = Math.hypot(dx, dy); if (rr > RR) return 0;
        const a = Math.atan2(dy, dx);
        if (rr > RR - 9) return rr > RR - 3 ? P.s2 : (rr > RR - 7 ? P.s6 : P.s4);
        const spoke = (n, wid, off0) => { const f = ((a + off0) / (Math.PI * 2) * n % 1 + 1) % 1, d = Math.min(f, 1 - f) * (Math.PI * 2 / n) * rr; return d < wid; };
        if (rr < 20) return rr > 16 ? P.s5 : (lit ? P.g3 : rr < 8 ? P.g3 : P.g2);
        if (rr < 24) return P.s4;
        if (rr < 70) {
          if (spoke(8, 2.2, 0)) return P.s5;
          const k = SEC(a, 8), mid = Math.abs(((a / (Math.PI * 2) * 8 % 1 + 1) % 1) - 0.5), tip = rr > 56 + (0.5 - mid) * 24;
          if (tip) return P.s4;
          if (rr > 53 + (0.5 - mid) * 24) return P.s6;
          const base = k % 2 ? [P.v1, P.v2, P.v3] : [P.c0, P.c1, P.c2];
          return base[(lit ? 1 : 0) + (rr > 40 && mid < 0.22 ? 1 : 0)];
        }
        if (rr < 76) return rr < 72 ? P.s5 : P.s3;
        if (spoke(16, 2, Math.PI / 16)) return P.s5;
        const k = SEC(a + Math.PI / 16, 16), ca = (k + 0.5) / 16 * Math.PI * 2 - Math.PI / 16, ex = Math.cos(ca) * 97, ey = Math.sin(ca) * 97, dd = Math.hypot(dx - ex, dy - ey);
        if (dd < 13) { if (dd > 11) return P.s6; const base = k % 4 === 0 ? [P.g1, P.g2, P.g3] : k % 2 ? [P.b1, P.b2, P.s8] : [P.v1, P.v2, P.v3]; return base[(lit ? 1 : 0) + (dd < 6 ? 1 : 0)]; }
        if (rr > 112) return P.s4;
        return lit ? (k % 2 ? P.v1 : P.b1) : (k % 2 ? P.v0 : P.k3);
      };
      const hole = (dx, dy) => { const rr = Math.hypot(dx, dy), a = Math.atan2(dy, dx); if (rr > 76 && rr < 112) { const k = SEC(a + Math.PI / 16, 16); return k === 2 || k === 3 || k === 11; } if (rr > 24 && rr < 54) return SEC(a, 8) === 5; return false; };
      const lit = new Pix(RR * 2 + 2, RR * 2 + 2, RR + 1, RR + 1);
      for (let dy = -RR; dy <= RR; dy++) for (let dx = -RR; dx <= RR; dx++) {
        let c = roseAt(dx, dy, false); if (!c) continue;
        const stone = c === P.s2 || c === P.s3 || c === P.s4 || c === P.s5 || c === P.s6;
        if (!stone && hole(dx, dy)) { L1.px(RX + dx, RY + dy, ((dx * 7 + dy * 13) & 15) < 3 ? P.v0 : P.k1); continue; }
        L1.px(RX + dx, RY + dy, c);
        if (!stone) lit.px(dx, dy, roseAt(dx, dy, true));
      }
      for (const [a0, len] of [[2.2, 120], [-0.5, 90]]) crack(L1, r, RX + Math.cos(a0) * 20, RY + Math.sin(a0) * 20, len, a0, P.s1, true);
      S.rose = lit.canvas(); S.RX = RX; S.RY = RY;
      // ivy pouring over the broken wall head
      for (let x = -m1; x < W + m1; x += r.i(14, 46)) ivy(L1, r, x, topY(Math.floor(x / 22) * 22) - 2, r.i(20, 120), [P.i0, P.i1, P.i1, P.i2], 5);
      for (const lx of [380, 900]) for (let k = 0; k < 3; k++) ivy(L1, r, lx + r.pick([-1, 1]) * r.i(26, 42), 150 + r.i(0, 20), r.i(40, 110), [P.i0, P.i1, P.i2], 4);
      streaks(L1, r, -m1, 120, W + m1 * 2, 400, P.s3, 80, 20, 90);
      // moonlight rakes the wall from the left; the rose stains it violet; the foot of the wall pales in dust
      L1.lsh = 1;
      L1.mix(-m1, 60, W + m1 * 2, 380, P.s1, (x, y) => clamp((x - 500) / 900, 0, 1) * 0.5 * (1 - (y - 60) / 500), 3);
      L1.mix(-m1, 60, W + m1 * 2, 300, P.s0, (x, y) => Math.pow(1 - (y - 60) / 300, 1.6) * 0.6, 3);
      L1.mix(-m1, 420, W + m1 * 2, BACK - 420, P.s6, (x, y) => (y - 420) / (BACK - 420) * 0.36, 3);
      L1.quant(Q, 0);
      S.L1 = mkLayer(L1, m1);

      // ── L2: broken nave arches, statues, candle stands ──
      const m2 = 18, L2 = new Pix(W + m2 * 2, BACK, m2, 0);
      const pier = (x, flip) => {
        L2.rect(x - 24, 250, 48, BACK - 250, P.s3);
        for (const [dx, w] of [[-24, 12], [-9, 18], [12, 12]]) { L2.rect(x + dx, 250, w, BACK - 250, P.s3); L2.rect(x + dx, 250, 2, BACK - 250, P.s6); L2.rect(x + dx + w - 3, 250, 3, BACK - 250, P.s2); }
        L2.rect(x - 30, 236, 60, 16, P.s4); L2.rect(x - 30, 236, 60, 3, P.s7); L2.rect(x - 26, 252, 52, 3, P.s2);          // capital
        L2.rect(x - 28, 404, 56, 7, P.s4); L2.rect(x - 28, 404, 56, 2, P.s6);
        // the rib springing off it, snapped mid-span
        const d = flip ? -1 : 1;
        let px = x, py = 238;
        for (let k = 1; k <= 22; k++) { const a = k / 22 * 1.25, nx = x + d * Math.sin(a) * 330, ny = 238 - (1 - Math.cos(a)) * 250 - Math.sin(a) * 40; L2.line(px, py, nx, ny, P.s2, 16); L2.line(px - 4, py - 4, nx - 4, ny - 4, P.s4, 3); px = nx; py = ny; }
        for (let k = 0; k < 6; k++) L2.rect(px + d * r.i(-6, 14), py + r.i(-10, 12), r.i(5, 12), r.i(5, 10), P.s2);        // broken end
        return [px, py];
      };
      const e1 = pier(168, false), e2 = pier(1112, true);
      for (const [ex, ey] of [e1, e2]) for (let k = 0; k < 4; k++) ivy(L2, r, ex + r.i(-30, 30), ey + r.i(-6, 10), r.i(30, 100), [P.i0, P.i1, P.i2], 5);
      for (const x of [168, 1112]) for (let k = 0; k < 3; k++) ivy(L2, r, x + r.i(-22, 22), 256, r.i(40, 130), [P.i0, P.i1, P.i1], 4);
      // statues on corbels
      const AC = { body: P.s5, hi: P.s7, lo: P.s3, wing: P.s4 };
      for (const [x, face, broken] of [[244, 1, false], [1036, -1, true]]) {
        L2.poly([[x - 26, 372], [x + 26, 372], [x + 14, 396], [x - 14, 396]], P.s3); L2.rect(x - 28, 368, 56, 5, P.s5); L2.rect(x - 28, 368, 56, 1, P.s7);
        angel(L2, x, 368, 132, face, AC, broken);
      }
      // iron candle stands
      S.candles = [];
      for (const x of [356, 924]) {
        L2.rect(x - 1, 444, 3, BACK - 444, P.s1); L2.rect(x - 9, BACK - 5, 19, 5, P.s1); L2.rect(x - 16, 446, 33, 2, P.s1);
        for (const dx of [-15, 0, 15]) { const cyy = dx ? 446 : 438; L2.rect(x + dx - 3, cyy, 7, 2, P.s1); L2.rect(x + dx - 1, cyy - 9, 3, 9, P.wax); S.candles.push({ x: x + dx, y: cyy - 10, L: 2 }); }
      }
      L2.lsh = 1;
      L2.mix(-m2, 0, W + m2 * 2, 300, P.s0, (x, y) => Math.pow(1 - y / 300, 1.3) * 0.75, 3);
      L2.mix(-m2, 400, W + m2 * 2, BACK - 400, P.s6, (x, y) => smooth((y - 400) / 160) * 0.5, 3);
      L2.quant(Q, 0);
      S.L2 = mkLayer(L2, m2);

      // ── world layer: sanctuary steps, altar, piers, the marble ──
      const LW = new Pix(W, H, 0, 0);
      const rowsY = []; for (let k = 0; k <= 6; k++) rowsY.push(Math.round(BACK + (H - BACK) * Math.pow(k / 6, 1.35)));
      for (let y = BACK; y < H; y++) {
        let row = 0; while (row < 5 && y >= rowsY[row + 1]) row++;
        const sc = 1 + (y - FLOOR) * PK;
        for (let x = 0; x < W; x++) {
          const xw = CX + (x - CX) / sc, col = Math.floor((xw + 400) / 84);
          LW.d[y * W + x] = ((col + row) & 1) ? P.f2 : P.f3;
        }
      }
      for (let xw = -400 + 84 * 2; xw <= W + 200; xw += 84) { floorRay(LW, xw, P.f1); }
      for (const y of rowsY) { LW.rect(0, y, W, 1, P.f1); LW.rect(0, y + 1, W, 1, P.f4); }
      // veins, chips, the odd shattered slab
      for (let i = 0; i < 60; i++) { const x = r.i(60, W - 60), y = r.i(BACK + 4, H - 6); LW.dither(0.5); LW.line(x, y, x + r.i(10, 40), y + r.i(-3, 3), r.chance(0.5) ? P.f4 : P.f1, 1); LW.dither(); }
      for (let k = 0; k < 7; k++) crack(LW, r, r.i(120, W - 120), r.i(BACK + 8, H - 10), r.i(40, 130), r.r(-0.5, 0.5) + (r.chance(0.5) ? 0 : Math.PI), P.f0, true);
      for (const [x, y] of [[238, 662], [1010, 606], [820, 700]]) { LW.dither(0.75); LW.ell(x, y, 30, 7, P.f0); LW.dither(); LW.ell(x, y, 20, 4, P.f0); for (let k = 0; k < 7; k++) { const px = x + r.i(-34, 34), py = y + r.i(-8, 8); LW.rect(px, py, r.i(3, 8), r.i(2, 4), P.f4); LW.rect(px, py + 3, 5, 1, P.f0); } }
      // the rose's light, fallen across the floor
      LW.glow(CX + 40, FLOOR + 14, 330, 60, P.f5, 0.42, 1.1);
      LW.mix(0, BACK, W, H - BACK, P.f0, (x, y) => Math.max(0, (y - FLOOR - 26) / 54) * 0.55 + Math.pow(Math.abs(x - CX) / CX, 3) * 0.5);
      LW.quant(new Quant([P.f0, P.f1, P.f2, P.f3, P.f4, P.f5]), 2, 1, 0, BACK, W, H - BACK);
      for (let k = 0; k < 8; k++) {                       // faint petals of coloured light
        const a = k / 8 * Math.PI * 2 + 0.2, px = CX + 40 + Math.cos(a) * 150, py = FLOOR + 16 + Math.sin(a) * 26;
        LW.dither(0.25); LW.ell(px, py, 44, 8, k % 2 ? P.fv : P.fg); LW.dither(0.5); LW.ell(px, py, 28, 4, k % 2 ? P.fv : P.fg);
      }
      LW.dither(0.25); LW.ell(CX + 40, FLOOR + 16, 50, 9, P.fg); LW.dither();
      // sanctuary steps
      LW.rect(FARX, BACK - 22, W - FARX * 2, 22, P.s5); LW.rect(FARX, BACK - 22, W - FARX * 2, 3, P.s7); LW.rect(FARX, BACK - 2, W - FARX * 2, 2, P.s3);
      LW.rect(250, BACK - 44, 780, 22, P.s5); LW.rect(250, BACK - 44, 780, 3, P.s7); LW.rect(250, BACK - 24, 780, 2, P.s3); LW.rect(250, BACK - 44, 2, 22, P.s6); LW.rect(1026, BACK - 44, 4, 22, P.s3);
      for (let x = FARX + 30; x < W - FARX; x += 110) LW.rect(x, BACK - 19, 1, 17, P.s4);
      for (let x = 300; x < 1020; x += 110) LW.rect(x, BACK - 41, 1, 17, P.s4);
      streaks(LW, r, FARX, BACK - 40, W - FARX * 2, 36, P.s4, 40, 4, 14);
      // the altar
      LW.rect(566, BACK - 100, 148, 56, P.s5); LW.rect(566, BACK - 100, 148, 3, P.s7); LW.rect(566, BACK - 100, 3, 56, P.s6); LW.rect(706, BACK - 100, 8, 56, P.s3);
      LW.rect(558, BACK - 106, 164, 8, P.s6); LW.rect(558, BACK - 106, 164, 2, P.s8); LW.rect(558, BACK - 98, 164, 2, P.s3);
      LW.rect(600, BACK - 104, 80, 44, P.c0); LW.rect(600, BACK - 104, 80, 2, P.c1); LW.rect(600, BACK - 64, 80, 4, P.g0); for (let x = 602; x < 680; x += 6) LW.rect(x, BACK - 60, 2, 3, P.g0);
      LW.rect(637, BACK - 92, 6, 26, P.g1); LW.rect(629, BACK - 84, 22, 5, P.g1); LW.rect(637, BACK - 92, 2, 26, P.g2);
      for (const x of [578, 700]) { LW.rect(x - 2, BACK - 124, 5, 18, P.wax); LW.rect(x - 4, BACK - 108, 9, 3, P.g0); S.candles.push({ x, y: BACK - 126, L: 0 }); }
      for (const [x0, n] of [[430, 4], [806, 5]]) for (let k = 0; k < n; k++) { const x = x0 + k * 11 + r.i(-2, 2), h = r.i(5, 14); LW.rect(x - 1, BACK - 44 - h, 3, h, P.wax); S.candles.push({ x, y: BACK - 46 - h, L: 0 }); }
      // rubble in the corners
      for (const [x0, x1] of [[80, 226], [1056, 1202]]) for (let k = 0; k < 16; k++) {
        const x = r.i(x0, x1 - 30), w = r.i(18, 44), h = r.i(10, 24), y = BACK - r.i(0, 26) * (1 - Math.abs((x - (x0 + x1) / 2) / ((x1 - x0) / 2)));
        LW.rect(x, y - h, w, h, P.s5); LW.rect(x, y - h, w, 2, P.s7); LW.rect(x + w - 3, y - h, 3, h, P.s3); LW.rect(x, y - 2, w, 2, P.s3);
      }
      LW.ell(1090, BACK - 30, 16, 14, P.s5); LW.ell(1086, BACK - 34, 9, 8, P.s7); LW.rect(1078, BACK - 22, 24, 3, P.s3);      // a fallen head
      // side walls: ashlar on the wall plane + a clustered pier on the contact line
      for (const side of [-1, 1]) {
        const R = (i, y, w, h, c) => LW.rect(side < 0 ? i : W - i - w, y, w, h, c);
        wallCols(LW, side, null, (x, yt, yb, u, i) => { LW.rect(x, 0, 1, yb, i < 30 ? P.s3 : P.s5); LW.rect(x, yb, 1, 3, P.f0); });
        for (let k = 0; k < 26; k++) {
          const y0 = 40 + k * 28;
          for (let i = 0; i <= FARX; i++) { const yy = Math.round(y0 - i * 0.5); if (yy < H - i * 2 - 3) { R(i, yy, 1, 1, i < 30 ? P.s2 : P.s4); if (i >= 30) R(i, yy + 1, 1, 1, P.s6); } }
          for (let i = (k & 1) ? 8 : 20; i <= FARX; i += 24) { const yy = Math.round(y0 - i * 0.5); for (let d = 1; d < 28; d++) if (yy + d < H - i * 2 - 3) R(i, yy + d, 1, 1, i < 30 ? P.s2 : P.s4); }
        }
        // the pier: three shafts, band, moulded base
        for (const [i0, w] of [[26, 7], [33, 10], [43, 7]]) { R(i0, 0, w, FLOOR + 2, P.s5); R(i0, 0, 2, FLOOR + 2, side < 0 ? P.s3 : P.s7); R(i0 + w - 2, 0, 2, FLOOR + 2, side < 0 ? P.s8 : P.s3); R(i0 + 2, 0, 1, FLOOR + 2, P.s6); }
        R(24, 300, 28, 9, P.s5); R(24, 300, 28, 2, P.s8); R(24, 309, 28, 2, P.s3);
        R(22, FLOOR - 34, 32, 10, P.s6); R(22, FLOOR - 34, 32, 2, P.s8); R(20, FLOOR - 24, 36, 26, P.s5); R(20, FLOOR - 24, 36, 2, P.s7); R(20, FLOOR - 4, 36, 6, P.s4); R(20, FLOOR + 2, 36, 3, P.f0);
        for (let k = 0; k < 14; k++) { const yy = r.i(120, FLOOR - 50); R(r.pick([26, 33, 43]) + r.i(0, 5), yy, r.i(2, 4), r.i(3, 10), P.s4); }
        for (let k = 0; k < 5; k++) ivy(LW, r, side < 0 ? r.i(2, 24) : W - r.i(2, 24), r.i(0, 40), r.i(90, 300), [P.i0, P.i1, P.i1, P.i2], 4);
      }
      LW.lsh = 1;
      LW.mix(0, 0, FARX + 2, 420, P.ink, (x, y) => Math.pow(1 - y / 420, 1.1) * 0.9, 4);
      LW.mix(W - FARX - 2, 0, FARX + 2, 420, P.ink, (x, y) => Math.pow(1 - y / 420, 1.1) * 0.9, 4);
      LW.quant(Q, 0, 1, 0, 0, FARX + 2, 424); LW.quant(Q, 0, 1, W - FARX - 2, 0, FARX + 2, 424);
      S.LW = LW.canvas(true);

      // moonbeams: shafts through the rose and the two lancets (additive stipple)
      { const b = new Pix(W, H - 120, 0, -120);
        const shaft = (x0, x1, y0, bx0, bx1, y1, str, spokes) => b.dfn(Math.min(x0, bx0), y0, Math.max(x1, bx1) - Math.min(x0, bx0), y1 - y0, P.s7, (x, y) => {
          const k = (y - y0) / (y1 - y0), l = lerp(x0, bx0, k), rr = lerp(x1, bx1, k); if (x < l || x > rr) return 0;
          const u = (x - l) / (rr - l), e = Math.min(u, 1 - u) < 0.08 ? 0.5 : 1;
          return (spokes && Math.floor(u * spokes) % 2 ? 0.55 : 1) * e * str * (1 - k * 0.55);
        }, 2);
        shaft(RX - 120, RX + 120, RY + 20, RX - 170, RX + 330, H - 10, 0.5, 9);
        shaft(344, 416, 300, 300, 500, H - 40, 0.36, 0);
        shaft(864, 936, 300, 900, 1120, H - 60, 0.3, 0);
        S.beams = b.canvas(); }
      // candle flame frames + halo
      S.flame = [0, 1, 2].map(f => { const b = new Pix(8, 12, 4, 11); b.rect(-1, -5 - (f === 1 ? 1 : 0), 3, 6, P.fl0); b.rect(-1 + (f === 2 ? 1 : 0), -7 - (f === 1 ? 1 : 0), 2, 3, P.fl0); b.rect(0, -4, 1, 4, P.fl1); b.rect(-1, -2, 3, 2, P.fl1); b.px(0, -1, P.fl2); b.px(f === 2 ? 1 : 0, -8 - (f === 1 ? 1 : 0), P.fl1); return b.canvas(); });
      { const b = new Pix(40, 40, 20, 20); b.dfn(-20, -20, 40, 40, P.fl0, (x, y) => { const d = Math.hypot(x, y) / 20; return d >= 1 ? 0 : Math.pow(1 - d, 1.2) * 0.8; }); S.halo = b.canvas(); }
      S.feather = [0, 1].map(f => { const b = new Pix(14, 8, 7, 4); if (f) { b.rect(-5, 0, 10, 1, P.s8); b.rect(-3, -1, 7, 1, P.s7); b.rect(-2, 1, 6, 1, P.s6); } else { b.rect(-4, 1, 3, 1, P.s8); b.rect(-2, 0, 4, 1, P.s8); b.rect(1, -1, 4, 1, P.s8); b.rect(-1, 1, 4, 1, P.s6); b.rect(2, 0, 3, 1, P.s7); } return b.canvas(); });
      S.bat = [0, 1].map(f => { const b = new Pix(16, 10, 8, 5); b.rect(-1, -1, 3, 3, P.ink); if (f) { b.rect(-6, -3, 5, 2, P.ink); b.rect(2, -3, 5, 2, P.ink); b.rect(-7, -1, 2, 1, P.ink); b.rect(6, -1, 2, 1, P.ink); } else { b.rect(-6, 0, 5, 2, P.ink); b.rect(2, 0, 5, 2, P.ink); b.rect(-7, 2, 2, 1, P.ink); b.rect(6, 2, 2, 1, P.ink); } return b.canvas(); });
      { const b = new Pix(420, 44, 0, 0); for (let k = 0; k < 7; k++) { const cx = 40 + k * 56 + r.i(-10, 10); b.dither(0.5, 2); b.ell(cx, 22 + r.i(-5, 5), r.i(40, 70), r.i(7, 13), P.k2); b.dither(); b.ell(cx, 24, r.i(20, 40), 5, P.k2); } S.cloud = b.canvas(); }
      // front: vignette + ivy dangling into frame at the top corners
      const F = new Pix(W, 190, 0, 0);
      F.dfn(0, 0, W, 150, P.ink, (x, y) => Math.max(0, 1 - y / 100) * 0.9 + Math.max(0, 1 - Math.min(x, W - x) / 80) * Math.max(0, 1 - y / 150) * 0.5, 2);
      for (let k = 0; k < 9; k++) { ivy(F, r, r.i(4, 110), 0, r.i(50, 170), [P.ink, P.i0, P.i0], 5); ivy(F, r, W - r.i(4, 110), 0, r.i(50, 170), [P.ink, P.i0, P.i0], 5); }
      S.F = F.canvas(true);
      S.moon = [moonX, moonY];
      return S;
    },
    back(ctx, S, t, pan) {
      const P = S.P;
      ctx.fillStyle = css(P.k4); ctx.fillRect(0, 440, W, BACK - 440);
      drawLayer(ctx, S.L0, pan);
      const o0 = off(S.L0, pan), o1 = off(S.L1, pan), o2 = off(S.L2, pan);
      // stars that twinkle; cloud wrack sliding past the moon
      S.stars.forEach(([x, y], i) => { if (((t + i * 37) % 120) < 16) { ctx.fillStyle = css(P.k1); ctx.fillRect(x + o0 - 1, y - 1, 3, 3); ctx.fillStyle = css(P.s6); ctx.fillRect(x + o0, y, 1, 1); } });
      { const cxp = ((t * 0.12) % (W + 500)) - 460; spr(ctx, S.cloud, cxp, S.moon[1] - 4); spr(ctx, S.cloud, ((t * 0.07 + 700) % (W + 500)) - 460, 300); }
      // bats, now and then
      { const bt = t % 760; if (bt < 320) for (let i = 0; i < 4; i++) { const x = 1340 - bt * (3.6 + i * 0.5) + i * 50, y = 150 + i * 26 + Math.sin(bt * 0.07 + i * 2) * 26; spr(ctx, S.bat[((t + i * 3) >> 2) & 1], x + o0, y); } }
      drawLayer(ctx, S.L1, pan);
      // the rose breathes
      { const pu = 0.5 + 0.5 * Math.sin(t * 0.021); ctx.globalAlpha = Math.round((0.15 + pu * 0.75) * 10) / 10; spr(ctx, S.rose, S.RX + o1, S.RY); ctx.globalAlpha = 1; }
      drawLayer(ctx, S.L2, pan);
      ctx.drawImage(S.LW.c, 0, 0);
      // moonbeams
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.2 + 0.04 * Math.round(2 * (0.5 + 0.5 * Math.sin(t * 0.021))) / 2;
      ctx.drawImage(S.beams.c, S.beams.x + Math.round(o1 * 0.5), S.beams.y);
      ctx.globalAlpha = 1;
      // candles
      for (let i = 0; i < S.candles.length; i++) {
        const c = S.candles[i], ox = c.L === 2 ? o2 : 0, fl = (hash((t >> 2) * 3 + i * 11) * 3) | 0;
        ctx.globalAlpha = 0.3 + 0.1 * fl; spr(ctx, S.halo, c.x + ox, c.y - 3);
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < S.candles.length; i++) { const c = S.candles[i]; spr(ctx, S.flame[(hash((t >> 2) * 3 + i * 11) * 3) | 0], c.x + (c.L === 2 ? o2 : 0), c.y + 1); }
      // dust turning in the shafts
      ctx.fillStyle = css(P.s8);
      for (let i = 0; i < 26; i++) {
        const life = 500 + hash(i * 3) * 300, a = (t + hash(i * 7) * life) % life, k = a / life;
        const x = S.RX - 120 + hash(i * 11) * 330 + k * 110 + Math.sin(a * 0.02 + i) * 10, y = 300 + k * 330;
        ctx.globalAlpha = 0.5 * Math.sin(k * Math.PI);
        ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
      }
      ctx.globalAlpha = 1;
    },
    front(ctx, S, t, pan) {
      const P = S.P;
      // feathers and motes sinking through the foreground
      for (let i = 0; i < 4; i++) {
        const life = 620 + i * 90, a = (t + i * 233) % life, k = a / life, x = 180 + hash(i * 5 + Math.floor((t + i * 233) / life)) * 900 + Math.sin(a * 0.03 + i) * 34, y = 80 + k * 620;
        spr(ctx, S.feather[Math.sin(a * 0.03 + i) > 0 ? 1 : 0], x, y);
      }
      ctx.fillStyle = css(P.s8);
      for (let i = 0; i < 16; i++) {
        const life = 700 + hash(i * 3 + 1) * 400, a = (t + hash(i * 7 + 2) * life) % life, k = a / life;
        ctx.globalAlpha = 0.45 * Math.sin(k * Math.PI);
        ctx.fillRect(Math.round(hash(i * 13 + 4) * W + Math.sin(a * 0.013 + i) * 30), Math.round(120 + k * 600), 2, 2);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(S.F.c, S.F.x, S.F.y);
    },
  };

  // ═══════════════════════════════════════════════════════════
  // Public API
  // ═══════════════════════════════════════════════════════════
  const built = {};          // id → built stage data (only the active stage is kept)
  const thumbs = {};
  let current = ORDER[0];
  let clock = 0, lastFrame = null, panS = 0, lastPan = 0;

  function get(id) {
    if (!DEFS[id]) id = ORDER.find(k => DEFS[k]);
    if (!built[id]) {
      const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
      built[id] = DEFS[id].build();
      api.buildMs[id] = ((typeof performance !== 'undefined') ? performance.now() : 0) - t0;
    }
    return built[id];
  }
  function tick(game) {
    const f = game && typeof game.frame === 'number' ? game.frame : null;
    const frozen = !!game && (game.hitstop > 0 || game.superFreeze > 0);
    if (f == null) { if (!frozen) clock++; }
    else {
      if (lastFrame == null || f < lastFrame) lastFrame = f;
      if (!frozen) clock += Math.min(4, f - lastFrame);
      lastFrame = f;
    }
    // parallax: where the action is. Use the engine's camPan when it exists, else the fighters' midpoint.
    let pan = 0;
    if (game && typeof game.camPan === 'number') pan = game.camPan;
    else if (game && game.fighters && game.fighters.length > 1) {
      const a = game.fighters[0], b = game.fighters[1];
      if (a && b && isFinite(a.x) && isFinite(b.x)) {
        const target = clamp(((a.x + b.x) / 2 - CX) / (CX - WL - 40), -1, 1);
        panS += (target - panS) * 0.06; pan = panS;
      }
    }
    lastPan = clamp(pan, -1, 1) * api.parallax;
  }

  const api = {
    list: ORDER.map(id => ({ id, name: '', sub: '', floorTint: '#666', ambient: '#fff', music: '' })),
    parallax: 1,                 // scale for the camPan shift (0 = static backdrop)
    buildMs: {},
    get current() { return current; },
    set current(id) { api.set(id); },
    set(id) {
      if (!DEFS[id]) return current;
      if (id !== current) { delete built[current]; current = id; clock = 0; lastFrame = null; }   // fresh ambience per stage (and deterministic)
      return current;
    },
    random() { const ids = ORDER.filter(k => DEFS[k]); return api.set(ids[Math.floor(Math.random() * ids.length)]); },
    info(id) { return api.list.find(s => s.id === (id || current)); },
    drawBack(ctx, game) {
      const D = DEFS[current] || DEFS[ORDER.find(k => DEFS[k])], S = get(current);
      tick(game);
      const sm = ctx.imageSmoothingEnabled, ga = ctx.globalAlpha, co = ctx.globalCompositeOperation, fs = ctx.fillStyle;
      ctx.imageSmoothingEnabled = false; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      if (game && game.shake > 0) { ctx.fillStyle = D.edge; ctx.fillRect(-48, -48, W + 96, H + 96); }   // bleed under the camera shake
      D.back(ctx, S, clock, lastPan);
      const dim = game && game.stageDim;
      if (dim > 0) { ctx.globalAlpha = Math.min(1, dim) * 0.72; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
      ctx.imageSmoothingEnabled = sm; ctx.globalAlpha = ga; ctx.globalCompositeOperation = co; ctx.fillStyle = fs;
    },
    drawFront(ctx, game) {
      const D = DEFS[current], S = built[current];
      if (!D || !S || !D.front) return;
      const sm = ctx.imageSmoothingEnabled, ga = ctx.globalAlpha, co = ctx.globalCompositeOperation, fs = ctx.fillStyle;
      ctx.imageSmoothingEnabled = false; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      D.front(ctx, S, clock, lastPan);
      ctx.imageSmoothingEnabled = sm; ctx.globalAlpha = ga; ctx.globalCompositeOperation = co; ctx.fillStyle = fs;
    },
    thumb(id) {
      if (!DEFS[id]) id = current;
      if (thumbs[id]) return thumbs[id];
      const had = !!built[id], S = get(id), D = DEFS[id];
      const full = mkCanvas(W, H), g = full.getContext('2d');
      g.imageSmoothingEnabled = false;
      D.back(g, S, 120, 0); if (D.front) D.front(g, S, 120, 0);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      const half = mkCanvas(W / 2, H / 2), hg = half.getContext('2d');
      hg.imageSmoothingEnabled = true; hg.drawImage(full, 0, 0, W / 2, H / 2);
      const th = mkCanvas(320, 180), tg = th.getContext('2d');
      tg.imageSmoothingEnabled = true; tg.drawImage(half, 0, 0, 320, 180);
      if (!had && id !== current) delete built[id];
      thumbs[id] = th;
      return th;
    },
    _defs: DEFS,
  };
  for (const e of api.list) {
    const D = DEFS[e.id]; if (!D) continue;
    e.name = D.name; e.sub = D.sub; e.floorTint = D.floorTint; e.ambient = D.ambient; e.music = D.music;
  }
  // Warm the thumbnails in idle slices after load (one stage per slice), so the first visit
  // to the stage-select screen never hitches. Purely an optimisation: thumb() is lazy anyway.
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof setTimeout === 'function') {
    let i = 0;
    const next = () => { if (i >= ORDER.length) return; try { api.thumb(ORDER[i++]); } catch (e) { return; } setTimeout(next, 150); };
    setTimeout(next, 900);
  }
  return api;
})();

// render.js calls this.
function drawStage(ctx) { Stage.drawBack(ctx, typeof game !== 'undefined' ? game : null); }
