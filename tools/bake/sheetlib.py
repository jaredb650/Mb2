"""Shared sprite-sheet helpers for the bake pipeline.

Loads the ORIGINAL game's hand-tuned sprite config (prior.json: which cells each
animation uses, per-sheet scale/offsets/tint, per-cell nudges) and its source
sheets, with the background keyed out and the colour rim cleaned up. bake.py
builds everything else on top of these.
"""
import json, os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
_sheet_cache = {}


GEN_SHEETS = os.path.abspath(os.path.join(HERE, '..', 'gen', 'sheets'))


def load_prior():
    """The original game's sprite config, with generated animations (tools/gen → gen.json) merged
    over it. A gen.json entry replaces the prior's sheet for that key."""
    with open(os.path.join(HERE, 'prior.json')) as f:
        chars = json.load(f)['characters']
    gp = os.path.join(HERE, 'gen.json')
    if os.path.exists(gp):
        with open(gp) as f:
            for cid, sheets in json.load(f).items():
                chars.setdefault(cid, {'global': {}, 'sheets': {}})['sheets'].update(sheets)
    return chars


def load_sheet(src_root, rel):
    """RGBA float-free uint8 array of a source sheet, green-screen keyed."""
    # 'gen:<char>/<key>.png' = a sheet made by tools/gen, kept in THIS repo (already cut out)
    key = os.path.join(GEN_SHEETS, rel[4:]) if rel.startswith('gen:') else os.path.join(src_root, rel)
    if key in _sheet_cache:
        return _sheet_cache[key]
    im = Image.open(key).convert('RGBA')
    a = np.asarray(im).copy()
    if not rel.startswith('gen:'):
        a = chroma_key(a)
    _sheet_cache[key] = a
    if len(_sheet_cache) > 6:   # sheets are big; keep the cache small
        _sheet_cache.pop(next(iter(_sheet_cache)))
    return a


def chroma_key(a):
    """Green background -> transparent, with despill on the surviving rim.

    The original keyed at runtime with a hard threshold, which left a green
    fringe on every silhouette. Here: hard-key the clear background, then
    despill + soften any remaining green-biased pixel that touches transparency.
    """
    r = a[..., 0].astype(np.int32); g = a[..., 1].astype(np.int32); b = a[..., 2].astype(np.int32)
    mx = np.maximum(r, b)
    bg = (g > 80) & (g > r * 1.2) & (g > b * 1.2)
    out = a.copy()
    out[bg, 3] = 0
    # despill everything that is still green-dominant (rim pixels blended with the screen)
    spill = (~bg) & (g > mx)
    gg = out[..., 1]
    gg[spill] = mx[spill].astype(np.uint8)
    # rim pixels: opaque, strongly green-biased before despill, adjacent to keyed bg -> fade them
    alpha0 = out[..., 3] > 0
    nb_bg = np.zeros_like(bg)
    nb_bg[1:, :] |= bg[:-1, :]; nb_bg[:-1, :] |= bg[1:, :]
    nb_bg[:, 1:] |= bg[:, :-1]; nb_bg[:, :-1] |= bg[:, 1:]
    greenish = (g - mx) > 24
    rim = alpha0 & nb_bg & greenish
    out[rim, 3] = 0
    # pre-existing soft alpha (already-cut sheets): drop near-invisible haze
    out[out[..., 3] < 24, 3] = 0
    return defringe_magenta(out)


def _touches_clear(op):
    nb = np.zeros_like(op)
    nb[1:, :] |= ~op[:-1, :]; nb[:-1, :] |= ~op[1:, :]
    nb[:, 1:] |= ~op[:, :-1]; nb[:, :-1] |= ~op[:, 1:]
    return op & nb


def defringe_magenta(a, rounds=2):
    """Sheets that were cut from a MAGENTA screen keep a purple rim. Peel rim pixels
    that are dark/saturated magenta (bright pink FX arcs are spared by the g ceiling).
    Only runs on sheets whose rim is measurably magenta, so clean sheets are untouched."""
    r = a[..., 0].astype(np.int32); g = a[..., 1].astype(np.int32); b = a[..., 2].astype(np.int32)
    mag = (r - g > 34) & (b - g > 34) & (g < 110)
    op = a[..., 3] > 0
    rim = _touches_clear(op)
    n = rim.sum()
    if n == 0 or (mag & rim).sum() / n < 0.12:
        return a
    out = a
    for _ in range(rounds):
        op = out[..., 3] > 0
        kill = _touches_clear(op) & mag
        if not kill.any():
            break
        out[kill, 3] = 0
    return out


def sprite_included(sh, nf):
    loop = sh.get('loop') if (sh.get('loop') and sh['loop'].get('times', 0) > 1) else None
    excl = sh.get('exclude') or []
    if not excl and not loop:
        return None
    base = [i for i in range(nf) if i not in excl]
    if not loop:
        return base
    frm, to = int(loop.get('from', 0)), int(loop.get('to', 0))
    if to < frm:
        return base
    seg = [i for i in base if frm <= i <= to]
    if not seg:
        return base
    out = [i for i in base if i < frm]
    for _ in range(loop['times']):
        out += seg
    return out + [i for i in base if i > to]


def sprite_steps(sh):
    """Port of the original spriteSteps(): the ordered play list of
    {cell, dx, dy, ds, flip} with exclusions / loop repeats / explicit order."""
    nf = sh.get('frames') or 1
    if sh.get('order'):
        return [({'cell': e} if isinstance(e, (int, float)) else dict(e)) for e in sh['order']]
    inc = sprite_included(sh, nf)
    start = sh.get('start') or 0
    cells = sh.get('cells') or {}
    n = len(inc) if inc is not None else nf
    out = []
    for i in range(n):
        fr = inc[i] if inc is not None else i
        c = cells.get(str(fr))
        st = {'cell': start + fr}
        if c:
            for k in ('dx', 'dy', 'ds', 'flip'):
                if c.get(k) is not None:
                    st[k] = c[k]
        out.append(st)
    return out


def color_adjust(rgb, tint, bright, contrast, sat):
    """Port of the original per-sheet tint x brightness, contrast, saturation."""
    f = rgb.astype(np.float32)
    br = bright or 1
    if tint or br != 1:
        t = np.array(tint or [1, 1, 1], dtype=np.float32) * br
        f = np.minimum(255, f * t)
    c100 = contrast or 0
    if c100:
        C = c100 * 2.55
        cf = (259 * (C + 255)) / (255 * (259 - C))
        f = cf * (f - 128) + 128
    sv = 1 if sat is None else sat
    if sv != 1:
        gy = (0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2])[..., None]
        f = gy + (f - gy) * sv
    return np.clip(f, 0, 255).astype(np.uint8)
