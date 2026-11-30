// ─────────────────────────────────────────────────────────────
// pixfont.js — the game's own bitmap font.
//
// All UI text is drawn with this 5×7 pixel face (scaled by whole numbers) so
// the HUD and menus live in the same pixel-art world as the sprites, and the
// game looks identical on every OS — no system-font roulette, no web fonts.
//
//   Pix.text(ctx, 'ROUND 1', x, y, { scale: 6, color: '#ffd54f', outline: '#1a0f08', align: 'center' })
//   Pix.width('ROUND 1', 6)
//
// Styles: color | grad:[top,bottom] (two-tone arcade lettering) | outline | shadow |
// italic (sheared) | align left/center/right | alpha. Rendered strings are cached as
// small canvases, so drawing text is one drawImage.
// ─────────────────────────────────────────────────────────────
const Pix = (() => {
  // 7 rows per glyph, 5 bits per row (16 = leftmost pixel).
  const G = {
    A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
    E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
    I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
    M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
    Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
    U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
    Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
    4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
    8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
    '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8], '!': [4, 4, 4, 4, 4, 0, 4], '?': [14, 17, 1, 2, 4, 0, 4],
    "'": [4, 4, 8, 0, 0, 0, 0], '"': [10, 10, 0, 0, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], ';': [0, 12, 12, 0, 12, 4, 8],
    '-': [0, 0, 0, 14, 0, 0, 0], '+': [0, 4, 4, 31, 4, 4, 0], '/': [1, 1, 2, 4, 8, 16, 16], '\\': [16, 16, 8, 4, 2, 1, 1],
    '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8], '[': [14, 8, 8, 8, 8, 8, 14], ']': [14, 2, 2, 2, 2, 2, 14],
    '<': [2, 4, 8, 16, 8, 4, 2], '>': [8, 4, 2, 1, 2, 4, 8], '=': [0, 0, 31, 0, 31, 0, 0], '%': [24, 25, 2, 4, 8, 19, 3],
    '&': [12, 18, 20, 8, 21, 18, 13], '*': [0, 21, 14, 31, 14, 21, 0], '#': [10, 10, 31, 10, 31, 10, 10], '_': [0, 0, 0, 0, 0, 0, 31],
    '|': [4, 4, 4, 4, 4, 4, 4], '~': [0, 0, 8, 21, 2, 0, 0], '@': [14, 17, 23, 21, 23, 16, 14], '$': [4, 15, 20, 14, 5, 30, 4],
    '^': [4, 10, 17, 0, 0, 0, 0],
    '▶': [8, 12, 14, 15, 14, 12, 8], '◀': [2, 6, 14, 30, 14, 6, 2], '↑': [4, 14, 21, 4, 4, 4, 4], '↓': [4, 4, 4, 4, 21, 14, 4],
    '→': [0, 4, 2, 31, 2, 4, 0], '←': [0, 4, 8, 31, 8, 4, 0], '·': [0, 0, 0, 4, 0, 0, 0], '—': [0, 0, 0, 31, 0, 0, 0],
    '…': [0, 0, 0, 0, 0, 21, 0], '×': [0, 17, 10, 4, 10, 17, 0], '≤': [2, 4, 8, 4, 2, 0, 14], '•': [0, 0, 14, 14, 14, 0, 0],
    '└': [8, 8, 8, 8, 15, 0, 0], '♥': [0, 10, 31, 31, 14, 4, 0], '★': [4, 4, 31, 14, 14, 10, 17],
  };
  // per-glyph horizontal extent → proportional spacing
  const M = {};
  for (const ch in G) {
    let lo = 5, hi = -1;
    for (const row of G[ch]) for (let b = 0; b < 5; b++) if (row & (16 >> b)) { if (b < lo) lo = b; if (b > hi) hi = b; }
    M[ch] = hi < 0 ? { lo: 0, w: 3 } : { lo, w: hi - lo + 1 };
  }
  const SPACE = 3, GAP = 1;
  const glyph = c => (G[c] ? c : (G[c.toUpperCase()] ? c.toUpperCase() : null));

  function width(str, scale) {
    let w = 0;
    for (const c of String(str)) { const g = glyph(c); w += (g ? M[g].w : SPACE) + GAP; }
    return Math.max(0, w - GAP) * (scale || 1);
  }

  const cache = new Map();
  const CACHE_MAX = 700;

  function build(str, o) {
    const s = o.scale || 1;
    const out = o.outline ? (s <= 2 ? s : Math.max(2, Math.round(s * 0.42))) : 0;   // big text gets a proportionally finer outline
    const fat = o.bold ? Math.max(1, Math.round(s * 0.5)) : 0;                       // bold: strokes half a font-pixel thicker
    const sh = o.shadow ? Math.max(1, Math.round(s * 0.6)) : 0;
    const lean = r => Math.round((6 - r) * s * 0.17);        // italic: a ~10° slant in SCREEN pixels (keeps glyph shapes intact)
    const shear = o.italic ? lean(0) : 0;
    const w = width(str, s) + out * 2 + sh + shear + fat, h = 7 * s + out * 2 + sh;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, w); cv.height = Math.max(1, h);
    const c = cv.getContext('2d');
    const rows = [];                                        // [x, y, len] runs in font pixels
    let pen = 0;
    for (const ch of String(str)) {
      const g = glyph(ch);
      if (!g) { pen += SPACE + GAP; continue; }
      const m = M[g], bits = G[g];
      for (let r = 0; r < 7; r++) {
        let run = -1;
        for (let b = 0; b <= m.w; b++) {
          const on = b < m.w && (bits[r] & (16 >> (b + m.lo)));
          if (on && run < 0) run = b;
          if (!on && run >= 0) { rows.push([pen + run, r, b - run]); run = -1; }
        }
      }
      pen += m.w + GAP;
    }
    const px = (x, r) => out + x * s + (o.italic ? lean(r) : 0);
    const paint = (dx, dy, fill) => {
      c.fillStyle = fill;
      for (const [x, r, len] of rows) c.fillRect(px(x, r) + dx, out + r * s + dy, len * s + fat, s);
    };
    if (o.shadow) paint(sh, sh, o.shadow);
    if (o.outline) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) paint(dx * out, dy * out, o.outline);
      if (o.shadow) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) paint(dx * out + sh, dy * out + sh, o.outline);
    }
    if (o.grad) {
      c.fillStyle = o.grad[0];
      for (const [x, r, len] of rows) { c.fillStyle = r < 3 ? o.grad[0] : r < 4 ? (o.grad[2] || o.grad[0]) : o.grad[1]; c.fillRect(px(x, r), out + r * s, len * s + fat, s); }
    } else paint(0, 0, o.color || '#fff');
    return { cv, ox: out, oy: out, w: width(str, s), h: 7 * s };
  }

  function get(str, o) {
    const key = str + '|' + (o.scale || 1) + '|' + (o.color || '') + '|' + (o.grad ? o.grad.join(',') : '') + '|' + (o.outline || '') + '|' + (o.shadow || '') + '|' + (o.italic ? 1 : 0) + (o.bold ? 'b' : '');
    let e = cache.get(key);
    if (e) { cache.delete(key); cache.set(key, e); return e; }      // refresh LRU position
    e = build(str, o);
    cache.set(key, e);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return e;
  }

  // Draws `str` with its top-left (or aligned anchor) at integer (x, y). Returns the text width.
  function text(ctx, str, x, y, o) {
    o = o || {};
    str = String(str);
    if (!str.length) return 0;
    const e = get(str, o);
    let dx = Math.round(x);
    if (o.align === 'center') dx -= Math.round(e.w / 2); else if (o.align === 'right') dx -= e.w;
    const prevA = ctx.globalAlpha;
    if (o.alpha != null) ctx.globalAlpha = prevA * o.alpha;
    if (o.zoom && o.zoom !== 1) {            // animated pop (banners): scale about the text centre
      const cx = dx + e.w / 2, cy = Math.round(y) + e.h / 2;
      ctx.drawImage(e.cv, cx - (e.w / 2 + e.ox) * o.zoom, cy - (e.h / 2 + e.oy) * o.zoom, e.cv.width * o.zoom, e.cv.height * o.zoom);
    } else ctx.drawImage(e.cv, dx - e.ox, Math.round(y) - e.oy);
    ctx.globalAlpha = prevA;
    return e.w;
  }

  // Word-wrapped paragraph; returns the y after the last line.
  function wrap(ctx, str, x, y, maxW, o) {
    o = o || {};
    const s = o.scale || 1, lh = (o.lineHeight || 10) * s;
    let line = '';
    for (const word of String(str).split(/\s+/)) {
      const tryLine = line ? line + ' ' + word : word;
      if (width(tryLine, s) > maxW && line) { text(ctx, line, x, y, o); y += lh; line = word; }
      else line = tryLine;
    }
    if (line) { text(ctx, line, x, y, o); y += lh; }
    return y;
  }

  return { text, width, wrap };
})();
