// ─────────────────────────────────────────────────────────────
// atlas.js — baked sprite atlases.
//
// Every character ships as a few packed WebP pages + one data script
// (assets/atlas/<id>.js) produced by tools/bake/bake.py. A frame is
//   [page, sx, sy, w, h, ax, ay]
// where (ax, ay) is the frame's top-left RELATIVE TO THE FIGHTER'S FEET
// (facing right, +y down), already scaled to exactly one atlas pixel per
// world pixel. So drawing is a single integer-aligned drawImage — there is
// no per-sheet scale, no per-cell nudge, no runtime chroma key, and nothing
// left to drift. All of that was resolved once, offline.
// ─────────────────────────────────────────────────────────────
const Atlas = {
  chars: {},        // id → { pages:[Image], frames:[...], anims:{key:{f,fps,mode,sync,air}}, ready }
  _pending: {},

  get(id) { const a = this.chars[id]; return a && a.ready ? a : null; },

  // Lazy per-character load. Data arrives as a script (works from file:// too), then the pages.
  load(id) {
    if (this._pending[id]) return this._pending[id];
    const p = new Promise((resolve) => {
      const finish = () => {
        const data = (window.ATLAS_DATA || {})[id];
        if (!data) { resolve(null); return; }
        const entry = { id, frames: data.frames, anims: data.anims, pages: [], ready: false };
        let left = data.pages.length;
        if (!left) { entry.ready = true; this.chars[id] = entry; resolve(entry); return; }
        data.pages.forEach((src, i) => {
          const img = new Image();
          img.onload = img.onerror = () => { if (--left === 0) { entry.ready = true; resolve(entry); } };
          img.src = 'assets/atlas/' + src;
          entry.pages[i] = img;
        });
        this.chars[id] = entry;
      };
      if ((window.ATLAS_DATA || {})[id]) { finish(); return; }
      const s = document.createElement('script');
      s.src = 'assets/atlas/' + id + '.js';
      s.onload = finish;
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
    this._pending[id] = p;
    return p;
  },

  loadMany(ids) { return Promise.all(ids.map(id => this.load(id))); },

  // 0..1 load progress across a set of characters (for the loading bar)
  progress(ids) {
    let n = 0;
    for (const id of ids) if (this.get(id)) n++;
    return ids.length ? n / ids.length : 1;
  },
};

// ── tinted silhouettes (hit flash / KO freeze) ─────────────────
// Canvas can't tint a sprite directly, so a frame is stamped into a scratch
// canvas and flooded with `source-atop`. No pixel reads → never taints.
const _tintCv = (typeof document !== 'undefined') ? document.createElement('canvas') : null;
const _tintCtx = _tintCv ? _tintCv.getContext('2d') : null;
function tintedFrame(page, fr, color) {
  const w = fr[3], h = fr[4];
  if (_tintCv.width < w || _tintCv.height < h) { _tintCv.width = Math.max(_tintCv.width, w); _tintCv.height = Math.max(_tintCv.height, h); }
  _tintCtx.globalCompositeOperation = 'source-over';
  _tintCtx.clearRect(0, 0, w, h);
  _tintCtx.drawImage(page, fr[1], fr[2], w, h, 0, 0, w, h);
  _tintCtx.globalCompositeOperation = 'source-atop';
  _tintCtx.fillStyle = color;
  _tintCtx.fillRect(0, 0, w, h);
  return _tintCv;
}
