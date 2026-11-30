#!/usr/bin/env python3
"""
bake.py — turn the original hand-nudged, mixed-resolution sprite sheets into
clean, uniform, feet-locked texture atlases the engine can draw 1:1.

What it fixes (all of these were visible glitches in the original):

  * PIXEL DENSITY   every sheet was drawn at its own arbitrary scale (0.3x .. 1.4x)
                    with nearest-neighbour at runtime, so pixel size changed between
                    animations and shimmered in motion. Here every frame is resampled
                    ONCE, offline, with an area filter to exactly one atlas pixel per
                    world pixel, with hard (binary) alpha.
  * FLOOR LEVEL     each sheet's feet sat 3..23 px off the floor depending on how it
                    was eyeballed. Grounded frames are snapped to one floor line.
  * STANCE DRIFT    AI-generated frames wander inside their cell. Planted frames are
                    registered against the character's idle stance (lower-body mask
                    correlation) so feet stay nailed down and animations don't pop
                    sideways when they start/end.
  * GREEN FRINGE    chroma key + despill happens here, not per-load in the browser.
  * CELL BLEED      slivers of the neighbouring cell / stray specks are removed.

Output per character:  assets/atlas/<char>/<char>_<n>.webp  +  assets/atlas/<char>.json

Usage:
  python3 tools/bake/bake.py --src /path/to/MindlessBrawler [--char brawler] [--qa DIR]
"""
import argparse, json, os, sys, hashlib
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sheetlib import load_prior, load_sheet, sprite_steps, color_adjust  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))

DENSITY = 1.0        # atlas px per world px (the game world is 1280x720)
SNAP_AIR = 6         # a grounded-anim frame this far above its sheet's floor line is a real hop
BAND = 34            # px of lower body (boots/shins) used for stance registration
SEARCH = 26          # max px a frame may be pulled sideways by registration
T_REF, T_CHAIN, T_WEAK = 0.56, 0.74, 0.62
PAGE = 2048
PAD = 1
MAX_FRAMES = 28      # long video-rate loops are decimated to this many frames

# Vertical handling per animation key.
#   ground  : feet on the floor -> snap to one floor line (frames clearly above it keep their hop)
#   airfeet : airborne pose -> every frame's lowest point sits on the fighter's feet position
#   prior   : tumbling / carried bodies -> keep the hand-placed relative motion
V_PRIOR = {'launched', 'thrown', 'suplexed', 'wallsplat', 'supercombo', 'swordfinish', 'executed', 'gpmounted', 'sawgrabbed'}
V_AIRFEET = {'air'}
# Horizontal handling: locomotion cycles are stabilised on the torso, not the feet.
H_TORSO = {'walk', 'run'}
H_PRIOR = {'backdash', 'backroll', 'wakeuproll', 'kipup', 'slidetackle', 'dashslide'} | V_PRIOR


# ───────────────────────── image helpers ─────────────────────────

def resample(rgba, W, H, up):
    """Area-resample an RGBA cell to (W,H) in premultiplied space, then harden alpha."""
    a = rgba.astype(np.float32)
    al = a[..., 3:4] / 255.0
    pm = np.concatenate([a[..., :3] * al, a[..., 3:4]], axis=2)
    if up > 1:   # chunky low-res art: expand on an integer grid first so the area filter keeps hard pixels
        pm = np.repeat(np.repeat(pm, up, axis=0), up, axis=1)
    chans = []
    for c in range(4):
        im = Image.fromarray(pm[..., c], 'F').resize((W, H), Image.BOX)
        chans.append(np.asarray(im))
    out = np.stack(chans, axis=2)
    alpha = out[..., 3]
    solid = alpha >= 128
    rgb = np.zeros((H, W, 3), np.float32)
    nz = alpha > 1
    rgb[nz] = out[..., :3][nz] / (alpha[nz, None] / 255.0)
    res = np.zeros((H, W, 4), np.uint8)
    res[..., :3] = np.clip(rgb + 0.5, 0, 255).astype(np.uint8)
    res[..., 3] = np.where(solid, 255, 0)
    res[~solid, :3] = 0
    return res


def label(mask):
    """8-connected component labels via iterative max-propagation (numpy only)."""
    H, W = mask.shape
    lab = np.where(mask, np.arange(1, H * W + 1, dtype=np.int32).reshape(H, W), 0)
    while True:
        p = np.pad(lab, 1)
        m = lab.copy()
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                np.maximum(m, p[dy:dy + H, dx:dx + W], out=m)
        m[~mask] = 0
        if np.array_equal(m, lab):
            return lab
        lab = m


def clean(cell):
    """Drop cell-edge bleed from the neighbouring frame and tiny stray specks."""
    mask = cell[..., 3] > 0
    if not mask.any():
        return cell
    lab = label(mask)
    ids, counts = np.unique(lab[lab > 0], return_counts=True)
    if len(ids) <= 1:
        return cell
    big = counts.max()
    H, W = mask.shape
    edge = set(np.unique(lab[:, :2])) | set(np.unique(lab[:, -2:]))
    kill = []
    for i, n in zip(ids, counts):
        if n < 5:
            kill.append(i)                     # speck
        elif i in edge and n < 0.12 * big:
            kill.append(i)                     # sliver of the next cell's character
    if kill:
        cell = cell.copy()
        cell[np.isin(lab, kill)] = 0
    return cell


def trim(img):
    a = img[..., 3] > 0
    if not a.any():
        return None, 0, 0
    ys, xs = np.where(a)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    return np.ascontiguousarray(img[y0:y1, x0:x1]), int(x0), int(y0)


# ───────────────────────── extraction ─────────────────────────

class F:
    """A baked frame: img (trimmed RGBA at atlas density), x/y = top-left relative to the
    fighter origin (feet centre, facing right, +y down), in world px."""
    __slots__ = ('img', 'x', 'y', 'px', 'py', 'tag')


def extract_anim(src_root, char, key):
    g = char.get('global') or {}
    sh = char['sheets'][key]
    sheet = load_sheet(src_root, sh['src'])
    cw = sh.get('cw') or g.get('cellW') or 161
    ch = sh.get('ch') or g.get('cellH') or 240
    cols = sh.get('cols') or 1
    pick = lambda k: sh[k] if sh.get(k) is not None else g.get(k)
    tint, bright, contrast, sat = pick('tint'), pick('bright'), pick('contrast'), pick('sat')
    faces_left = sh['faceLeft'] if sh.get('faceLeft') is not None else g.get('artFacesLeft')
    base_scale = sh['scale'] if sh.get('scale') is not None else (g['scale'] if g.get('scale') is not None else 1)
    base_ox = sh['offX'] if sh.get('offX') is not None else (g.get('offX') or 0)
    base_oy = sh['offY'] if sh.get('offY') is not None else (g.get('offY') or 0)
    adjust = bool(tint) or (bright or 1) != 1 or (contrast or 0) != 0 or (sat is not None and sat != 1)
    steps = sprite_steps(sh)
    if len(steps) > MAX_FRAMES and sh.get('mode') in ('loop', 'once', 'boomerang'):
        idx = np.round(np.linspace(0, len(steps) - 1, MAX_FRAMES)).astype(int)
        steps = [steps[i] for i in idx]
        decim = len(idx) / float(len(sprite_steps(sh)))
    else:
        decim = 1.0
    out, cache = [], {}
    for st in steps:
        cell = int(st['cell'])
        scale = (base_scale + (st.get('ds') or 0)) * DENSITY
        mirror = bool(faces_left) ^ bool(st.get('flip'))
        ck = (cell, round(scale, 4), mirror)
        if ck not in cache:
            sx, sy = (cell % cols) * cw, (cell // cols) * ch
            crop = sheet[sy:sy + ch, sx:sx + cw]
            if crop.shape[0] != ch or crop.shape[1] != cw:
                pad = np.zeros((ch, cw, 4), np.uint8); pad[:crop.shape[0], :crop.shape[1]] = crop; crop = pad
            crop = crop.copy()
            if adjust:
                crop[..., :3] = color_adjust(crop[..., :3], tint, bright, contrast, sat)
            if sh.get('flipY'):
                crop = crop[::-1]
            if mirror:
                crop = crop[:, ::-1]
            W, H = max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))
            up = 1 if scale <= 0.75 else (2 if scale <= 1.5 else 3)
            cellimg = clean(resample(crop, W, H, up))
            cache[ck] = (trim(cellimg), W, H)
        (img, tx, ty), W, H = cache[ck]
        offx = base_ox + (st.get('dx') or 0)
        offy = base_oy + (st.get('dy') or 0)
        if faces_left:
            offx = -offx
        f = F(); f.tag = cell
        if img is None:
            f.img = None; f.x = f.y = f.px = f.py = 0
        else:
            f.img = img
            f.px = (-W / 2 + offx * DENSITY) + tx      # prior placement (float)
            f.py = (-H + offy * DENSITY) + ty
            f.x, f.y = f.px, f.py
        out.append(f)
    drop_dark_frames(out)
    return out, sh, decim


def drop_dark_frames(frames):
    """AI sheets occasionally contain a pure-black silhouette frame. In motion it reads
    as a one-frame blackout glitch, so replace any frame far darker than its sheet's
    norm with its nearest healthy neighbour."""
    lum = []
    for f in frames:
        if f.img is None:
            lum.append(None); continue
        px = f.img[f.img[..., 3] > 0][:, :3].astype(np.float32)
        lum.append(float((px @ np.array([0.299, 0.587, 0.114], np.float32)).mean()) if len(px) else None)
    vals = [v for v in lum if v is not None]
    if len(vals) < 3:
        return
    med = float(np.median(vals))
    bad = [i for i, v in enumerate(lum) if v is not None and v < 0.45 * med and med > 12]
    for i in bad:
        for d in range(1, len(frames)):
            j = next((k for k in (i - d, i + d) if 0 <= k < len(frames) and k not in bad and frames[k].img is not None), None)
            if j is not None:
                src = frames[j]
                frames[i].img, frames[i].px, frames[i].py = src.img, src.px, src.py
                frames[i].x, frames[i].y = src.px, src.py
                break


# ───────────────────────── stabilisation ─────────────────────────

def robust_floor(bots):
    """The sheet's floor line: the lowest level that at least two frames agree on."""
    b = np.sort(np.asarray(bots))[::-1]
    for i in range(len(b)):
        if i + 1 < len(b) and b[i] - b[i + 1] <= 2.0:
            return float(b[i])
    return float(b[0])


BW = 480   # band canvas width (origin at BW//2)


def band_mask(f, floor_y):
    """Boolean [BAND x BW] mask of the frame's rows within BAND px above the floor."""
    m = np.zeros((BAND, BW), bool)
    h, w = f.img.shape[:2]
    x0 = int(round(f.x)) + BW // 2
    y0 = int(round(f.y - floor_y)) + BAND        # row in band space for the frame's top
    a = f.img[..., 3] > 0
    ys0, ys1 = max(0, -y0), min(h, BAND - y0)
    xs0, xs1 = max(0, -x0), min(w, BW - x0)
    if ys1 > ys0 and xs1 > xs0:
        m[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1] = a[ys0:ys1, xs0:xs1]
    return m


def best_shift(ref, cur, search, penalty=0.004, contain=False):
    """Shift (px) to apply to `cur` so it best overlaps `ref`; returns (dx, score).

    contain=False scores by IoU (both stances must agree).  contain=True scores by
    overlap / smaller-area, which still locks on when only ONE foot stays planted
    (the other is mid-kick/step) — used between consecutive frames, with a short
    search so a left foot can never be matched to the previous frame's right foot.
    """
    best = (0, 0.0, -9.0)
    ra, ca = ref.sum(), cur.sum()
    if ra == 0 or ca == 0:
        return 0, 0.0
    for dx in range(-search, search + 1):
        if dx >= 0:
            c = cur[:, :BW - dx] if dx else cur
            r = ref[:, dx:]
        else:
            c = cur[:, -dx:]
            r = ref[:, :BW + dx]
        inter = np.logical_and(r, c).sum()
        val = inter / min(ra, ca) if contain else inter / (ra + ca - inter)
        score = val - penalty * abs(dx)
        if score > best[2]:
            best = (dx, val, score)
    return best[0], best[1]


def solve_corr(n, absolute, links):
    """Per-frame x corrections from absolute constraints (frames tied to the idle
    stance) and relative links (frame i tied to frame i-1).  Unconstrained runs follow
    their links; a run pinned at BOTH ends spreads any disagreement over its weakest
    (unregistered) links so no single frame takes a visible jump."""
    corr = [0.0] * n
    fixed = [i for i in range(n) if absolute[i] is not None]
    if not fixed:
        for i in range(1, n):
            corr[i] = corr[i - 1] + links[i][0]
        return corr
    for i in fixed:
        corr[i] = float(absolute[i])
    for i in range(fixed[0] - 1, -1, -1):            # before the first pin: walk backward
        corr[i] = corr[i + 1] - links[i + 1][0]
    for i in range(fixed[-1] + 1, n):                # after the last pin: walk forward
        corr[i] = corr[i - 1] + links[i][0]
    for a, b in zip(fixed, fixed[1:]):               # between two pins
        if b - a < 2:
            continue
        run = list(range(a + 1, b + 1))
        chain = sum(links[i][0] for i in run)
        miss = (corr[b] - corr[a]) - chain
        weak = [i for i in run if not links[i][1]] or run
        acc = corr[a]
        for i in run[:-1]:
            acc += links[i][0] + (miss / len(weak) if i in weak else 0.0)
            corr[i] = acc
    return corr


def stabilise(frames, key, air, ref_band, stats, vmode=None, hmode=None):
    live = list({id(f): f for f in frames if f.img is not None}.values())   # unique (a play list may repeat a frame)
    if not live:
        return
    vmode = vmode or ('prior' if key in V_PRIOR else ('airfeet' if (air or key in V_AIRFEET) else 'ground'))
    hmode = hmode or ('prior' if (key in H_PRIOR or vmode != 'ground') else ('torso' if key in H_TORSO else 'feet'))
    bots = [f.y + f.img.shape[0] for f in live]

    if vmode == 'ground':
        floor = robust_floor(bots)
        for f, b in zip(live, bots):
            d = floor - b
            lift = d if d >= SNAP_AIR else 0.0
            f.y = -f.img.shape[0] - lift
    elif vmode == 'airfeet':
        for f in live:
            f.y = -f.img.shape[0]
    elif vmode == 'exact':                          # placement is already true (generated air clips)
        for f in live:
            f.y = f.py
    else:
        floor = stats['floor0']                     # the character's hand-tuned floor level
        for f in live:
            f.y = f.py - floor

    if hmode == 'feet':
        n = len(live)
        grounded = [abs(f.y + f.img.shape[0]) < 0.5 for f in live]
        bands = [band_mask(f, 0.0) if g else None for f, g in zip(live, grounded)]
        absolute = [None] * n
        links = [(0.0, False)] * n
        counts = {'ref': 0, 'chain': 0, 'keep': 0}
        for i in range(n):
            if bands[i] is None:
                counts['keep'] += 1; continue
            if ref_band is not None:
                dx, iou = best_shift(ref_band, bands[i], SEARCH)
                if iou >= T_REF:
                    absolute[i] = dx; counts['ref'] += 1
            if i and bands[i - 1] is not None:
                dx, val = best_shift(bands[i - 1], bands[i], 14, penalty=0.006, contain=True)
                if val >= T_CHAIN:
                    links[i] = (float(dx), True)
                    if absolute[i] is None:
                        counts['chain'] += 1
                    continue
            if absolute[i] is None:
                counts['keep'] += 1
        # weak tie for an otherwise-unpinned animation: its first/last grounded frame against
        # the idle stance by containment, so entering/leaving the move doesn't pop sideways
        if ref_band is not None and not any(a is not None for a in absolute):
            for i in ([0, n - 1] if n > 1 else [0]):
                if bands[i] is not None:
                    dx, val = best_shift(ref_band, bands[i], SEARCH, penalty=0.006, contain=True)
                    if val >= T_WEAK:
                        absolute[i] = dx; counts['weak'] = counts.get('weak', 0) + 1
        corr = solve_corr(n, absolute, links)
        for f, c in zip(live, corr):
            f.x = f.px + c
        stats['reg'][key] = counts
    elif hmode == 'torso':
        cx = []
        for f in live:
            a = f.img[..., 3] > 0
            h = a.shape[0]
            top = a[:int(h * 0.55)]
            xs = np.where(top)[1]
            cx.append(f.px + xs.mean())
        target = float(np.median(cx))
        for f, c in zip(live, cx):
            f.x = f.px + (target - c)
    for f in live:
        f.x = int(round(f.x)); f.y = int(round(f.y))


def contact_sync(frames, mv):
    """Which art frames are 'the hit' for a move: the frames whose pixels fill the move's
    hitbox the most. Returns [first, peak, last] indices into the animation, or None.
    The runtime pins `first` to the move's first active frame, so the strike you SEE and
    the hitbox that's LIVE are always the same frame."""
    hb = mv.get('hb')
    live = [(i, f) for i, f in enumerate(frames) if f.img is not None]
    if not live:
        return None
    if hb:
        x0, y0, w, h = hb
        cov = []
        for i, f in live:
            a = f.img[..., 3] > 0
            fx0, fy0 = int(f.x), int(f.y)
            ax0, ay0 = max(0, int(x0) - fx0), max(0, int(y0) - fy0)
            ax1, ay1 = min(a.shape[1], int(x0 + w) - fx0), min(a.shape[0], int(y0 + h) - fy0)
            cov.append(int(a[ay0:ay1, ax0:ax1].sum()) if ax1 > ax0 and ay1 > ay0 else 0)
        cov = np.array(cov, np.float64)
    else:
        cov = np.zeros(len(live))
    if cov.max() < 12:      # art never enters the box (or no box: projectile/command moves) -> furthest forward reach
        cov = np.array([f.x + f.img.shape[1] for _, f in live], np.float64)
        cov = cov - cov.min()
        if cov.max() < 4:
            return None
    peak = int(np.argmax(cov))
    base = float(cov.min())           # the body itself often sits inside the box: only the EXTRA fill is the strike
    thr = base + 0.62 * (cov[peak] - base)
    lo = peak
    while lo > 0 and cov[lo - 1] >= thr:
        lo -= 1
    hi = peak
    while hi + 1 < len(cov) and cov[hi + 1] >= thr:
        hi += 1
    return [live[lo][0], live[peak][0], live[hi][0]], float(cov[peak] / max(1.0, (hb[2] * hb[3]) if hb else 1.0))


# ───────────────────────── packing ─────────────────────────

class Packer:
    def __init__(self):
        self.pages = []          # list of [canvas, shelves]
        self.rects = []

    def add(self, img):
        h, w = img.shape[:2]
        for pi, (cv, shelves) in enumerate(self.pages):
            for s in shelves:
                if s['h'] >= h + PAD and s['x'] + w + PAD <= PAGE and s['h'] <= (h + PAD) * 1.35:
                    x, y = s['x'], s['y']; s['x'] += w + PAD
                    cv[y:y + h, x:x + w] = img
                    return pi, x, y
            top = shelves[-1]['y'] + shelves[-1]['h'] if shelves else PAD
            if top + h + PAD <= PAGE:
                shelves.append({'y': top, 'h': h + PAD, 'x': PAD + w + PAD})
                cv[top:top + h, PAD:PAD + w] = img
                return pi, PAD, top
        cv = np.zeros((PAGE, PAGE, 4), np.uint8)
        self.pages.append([cv, [{'y': PAD, 'h': h + PAD, 'x': PAD + w + PAD}]])
        cv[PAD:PAD + h, PAD:PAD + w] = img
        return len(self.pages) - 1, PAD, PAD


# ───────────────────────── QA ─────────────────────────

def qa_page(anims, order, out, cols=6, zoom=1.0):
    """Onion-skin of every animation: sharp feet = locked stance, smear = drift."""
    cw, ch, gy, ox = int(300 * zoom), int(270 * zoom), int(238 * zoom), int(130 * zoom)
    rows = (len(order) + cols - 1) // cols
    canvas = Image.new('RGBA', (cols * cw, rows * ch), (36, 40, 54, 255))
    d = ImageDraw.Draw(canvas)
    for n, key in enumerate(order):
        cx, cy = (n % cols) * cw, (n // cols) * ch
        frames = [f for f in anims[key]['frames'] if f.img is not None]
        tile = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
        k = max(1, len(frames))
        for f in frames:
            im = Image.fromarray(f.img, 'RGBA')
            if zoom != 1:
                im = im.resize((max(1, int(im.width * zoom)), max(1, int(im.height * zoom))), Image.NEAREST)
            im.putalpha(im.getchannel('A').point(lambda v: int(v * max(0.22, 1.0 / k ** 0.6))))
            x, y = ox + int(f.x * zoom), gy + int(f.y * zoom)
            sx, sy = max(0, -x), max(0, -y)
            if sx < im.width and sy < im.height:
                tile.alpha_composite(im.crop((sx, sy, im.width, im.height)), (max(0, x), max(0, y)))
        canvas.alpha_composite(tile, (cx, cy))
        d.line([(cx, cy + gy), (cx + cw, cy + gy)], fill=(255, 70, 70, 255))
        d.line([(cx + ox, cy + gy - 6), (cx + ox, cy + gy + 6)], fill=(90, 255, 90, 255))
        d.rectangle([cx, cy, cx + cw - 1, cy + ch - 1], outline=(70, 76, 96, 255))
        d.text((cx + 4, cy + 3), f'{key} n={len(frames)}', fill=(255, 235, 90, 255))
    canvas.convert('RGB').save(out)


# ───────────────────────── main ─────────────────────────

def load_overrides(cid):
    """tools/bake/overrides/<char>.json — the ONLY hand-authored sprite data. See overrides/README.md."""
    p = os.path.join(HERE, 'overrides', cid + '.json')
    if os.path.exists(p):
        with open(p) as f:
            return json.load(f)
    return {}


def bobbed(f, b, split):
    """A 'breathing' copy of a frame: everything above `split` (fraction of height) sinks b px."""
    nf = F(); nf.tag = f.tag
    img = f.img.copy()
    if b > 0:
        cut = int(img.shape[0] * split)
        top = img[:cut].copy()
        img[:cut] = 0
        img[b:cut + b] = np.where(top[..., 3:4] > 0, top, img[b:cut + b])
    nf.img = img
    nf.x, nf.y, nf.px, nf.py = f.x, f.y, f.px, f.py
    return nf


def bake_char(src_root, cid, chars, moves, out_dir, qa_dir, overrides):
    char = chars[cid]
    ov = load_overrides(cid) or overrides.get(cid, {})
    sov = ov.get('sheets', {})
    # scale / frame-window overrides are folded into the prior before extraction
    for key, o in sov.items():
        if key in char['sheets']:
            sh = char['sheets'][key]
            if 'scaleMul' in o:
                g = char.get('global') or {}
                base = sh['scale'] if sh.get('scale') is not None else (g['scale'] if g.get('scale') is not None else 1)
                sh['scale'] = base * o['scaleMul']
            for k in ('offX', 'offY', 'exclude', 'order', 'start', 'tint', 'bright', 'contrast', 'sat'):
                if k in o:
                    sh[k] = o[k]
    keys = [k for k in char['sheets'] if k not in ov.get('drop', [])]
    for key, o in sov.items():                      # synthesized animations may add brand-new keys
        if 'from' in o and key not in keys:
            keys.append(key)
    stats = {'reg': {}, 'floor0': 0.0, 'cov': {}}
    anims = {}

    def finish(key, frames, sh, decim, air, o):
        anims[key] = {'frames': frames, 'sh': sh, 'air': air, 'decim': decim}
        sync = {}
        for mv in moves.get(cid, {}).get(key, {}).get('moves', []):
            forced = (o.get('sync') or {}).get(mv['name'])
            r = (forced, 1.0) if forced else contact_sync(frames, mv)
            if r and r[0]:
                sync[mv['name']] = {'c': r[0], 'cov': round(r[1], 2), 's': mv['s'], 'a': mv['a'], 'phased': mv.get('phased')}
        anims[key]['sync'] = sync

    def build(key, ref_band):
        o = sov.get(key, {})
        air = bool(moves.get(cid, {}).get(key, {}).get('air'))
        if 'from' in o:                              # synthesize from another animation's frames
            src = o['from']; skey = src['key']
            if skey not in anims:
                build(skey, ref_band)
            live = [f for f in anims[skey]['frames'] if f.img is not None]
            picks = src.get('frames', [0]); bob = src.get('bob', [0] * len(picks))
            frames = [bobbed(live[picks[i % len(picks)]], bob[i], src.get('split', 0.42)) for i in range(len(bob))]
            for f in frames:
                f.x += o.get('dx', 0); f.y += o.get('dy', 0)
            finish(key, frames, {'fps': o.get('fps', 6), 'mode': o.get('mode', 'loop')}, 1.0, air, o)
            return
        frames, sh, decim = extract_anim(src_root, char, key)
        if 'frames' in o:                            # explicit play list: drop / repeat / reorder steps
            frames = [frames[i] for i in o['frames'] if 0 <= i < len(frames)]
        vmode = o.get('v') or sh.get('v')            # a generated sheet may carry its own defaults
        stabilise(frames, key, air, ref_band, stats, vmode, o.get('h') or ('prior' if vmode == 'exact' else None))
        ddx, ddy = int(o.get('dx', 0)), int(o.get('dy', sh.get('dy', 0)))
        if ddx or ddy:
            for f in {id(f): f for f in frames}.values():
                if f.img is not None:
                    f.x += ddx; f.y += ddy
        sh = dict(sh)
        for k in ('fps', 'mode'):
            if k in o:
                sh[k] = o[k]
        finish(key, frames, sh, decim, air, o)
        # a held "wind-up" cell that lives outside the play order (the sword finisher's raised blade)
        if sh.get('windFrame') is not None:
            saved = char['sheets'][key]
            char['sheets'][key] = dict(saved, order=[{'cell': int(sh['windFrame'])}])
            try:
                wf, _, _ = extract_anim(src_root, char, key)
                stabilise(wf, key, air, ref_band, stats, o.get('v'), o.get('h'))
                if wf and wf[0].img is not None:
                    anims[key]['wind'] = wf[0]
            finally:
                char['sheets'][key] = saved

    # idle first: it defines the floor level and the reference stance everything registers to
    ref_band = None
    if 'idle' in keys:
        if 'idle' in char['sheets']:
            fr0, _, _ = extract_anim(src_root, char, 'idle')
            stats['floor0'] = robust_floor([f.y + f.img.shape[0] for f in fr0 if f.img is not None])
        build('idle', None)
        live = [f for f in anims['idle']['frames'] if f.img is not None]
        ref_band = band_mask(live[0], 0.0)
        anims.clear(); stats['reg'].clear()
        build('idle', ref_band)
    for key in keys:
        if key not in anims:
            try:
                build(key, ref_band)
            except Exception as e:   # a broken sheet must not sink the whole character
                print(f'  !! {cid}/{key}: {e}')

    # pack
    packer = Packer(); frame_table = []; seen = {}
    meta = {'char': cid, 'density': DENSITY, 'pages': [], 'frames': frame_table, 'anims': {}}
    for key, a in anims.items():
        ids = []; remap = {}
        for fi, f in enumerate(a['frames']):
            if f.img is None:
                continue
            remap[fi] = len(ids)
            hsh = hashlib.md5(f.img.tobytes() + bytes(str((f.img.shape, f.x, f.y)), 'ascii')).hexdigest()
            if hsh not in seen:
                pi, x, y = packer.add(f.img)
                seen[hsh] = len(frame_table)
                frame_table.append([pi, x, y, int(f.img.shape[1]), int(f.img.shape[0]), int(f.x), int(f.y)])
            ids.append(seen[hsh])
        sh = a['sh']
        entry = {'f': ids, 'fps': round((sh.get('fps') or 12) * a['decim'], 2), 'mode': sh.get('mode') or 'loop'}
        if a['air']:
            entry['air'] = 1
        if a.get('wind') is not None:
            wf = a['wind']
            pi, x, y = packer.add(wf.img)
            entry['windf'] = len(frame_table)
            frame_table.append([pi, x, y, int(wf.img.shape[1]), int(wf.img.shape[0]), int(wf.x), int(wf.y)])
        if a.get('sync'):
            sy = {}
            for name, v in a['sync'].items():
                c = [remap.get(i, 0) for i in v['c']]
                sy[name] = c + ([v['s'], v['a']] if v.get('phased') else [])
                stats['cov'][f'{key}/{name}'] = v['cov']
            entry['sync'] = sy
        meta['anims'][key] = entry
    os.makedirs(os.path.join(out_dir, cid), exist_ok=True)
    total = 0
    for i, (cv, _) in enumerate(packer.pages):
        ys = np.where(cv[..., 3].any(axis=1))[0]
        hgt = int(ys.max()) + 2 if len(ys) else 2
        name = f'{cid}/{cid}_{i}.webp'
        Image.fromarray(cv[:hgt], 'RGBA').save(os.path.join(out_dir, name), 'WEBP', lossless=True, quality=100, method=6)
        meta['pages'].append(name)
        total += os.path.getsize(os.path.join(out_dir, name))
    with open(os.path.join(out_dir, f'{cid}.json'), 'w') as fjs:
        json.dump(meta, fjs, separators=(',', ':'))
    # the same data as a plain script, so the game also runs straight from file:// (no fetch)
    with open(os.path.join(out_dir, f'{cid}.js'), 'w') as fjs:
        fjs.write('(window.ATLAS_DATA=window.ATLAS_DATA||{})[' + json.dumps(cid) + ']=' + json.dumps(meta, separators=(',', ':')) + ';\n')
    print(f'{cid}: {len(anims)} anims, {len(frame_table)} unique frames, {len(packer.pages)} pages, {total/1e6:.1f} MB')
    if qa_dir:
        os.makedirs(qa_dir, exist_ok=True)
        order = list(anims.keys())
        for p in range(0, len(order), 18):
            qa_page(anims, order[p:p + 18], os.path.join(qa_dir, f'{cid}_onion_{p//18}.png'))
        with open(os.path.join(qa_dir, f'{cid}_reg.json'), 'w') as fjs:
            json.dump({'reg': stats['reg'], 'cov': stats['cov']}, fjs, indent=0)
    return anims


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True, help='path to a checkout of the original MindlessBrawler repo (source sheets)')
    ap.add_argument('--char', default=None)
    ap.add_argument('--out', default=os.path.join(ROOT, 'assets', 'atlas'))
    ap.add_argument('--qa', default=None)
    args = ap.parse_args()
    chars = load_prior()
    with open(os.path.join(HERE, 'moves.json')) as f:
        moves = json.load(f)
    ovp = os.path.join(HERE, 'overrides.json')
    overrides = json.load(open(ovp)) if os.path.exists(ovp) else {}
    for cid in chars:
        if args.char and cid != args.char:
            continue
        bake_char(args.src, cid, chars, moves, args.out, args.qa, overrides)


if __name__ == '__main__':
    main()
