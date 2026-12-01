#!/usr/bin/env python3
"""Registered sprite sheets: a whole character made to ONE reference, ONE scale, ONE floor line.

gen.py makes an animation at a time and repairs its size and footing afterwards (measure a
redrawn pose, guess where the feet are). That is where height drift and sliding feet come from.
rig.py turns it round: the registration is IN the request.

  TEMPLATE   Every cell of the sheet sent to the image model already holds the same reference
             figure, at the same scale, standing on a drawn ground line over a centre tick.
             The model EDITS each figure into its pose. Scale is the template's scale; a planted
             foot stays where the figure stood; a hop is drawn above the line; a step is drawn
             away from the tick. Nothing is guessed after the fact.
  CUT        Poses are lifted out as blobs and seated by the ground line and tick (found in the
             result, or taken from the template), never by their own bounding box.
  MEASURE    Each cel's HEAD is matched against the reference head over a range of scales: that
             is the cel's true size whatever the pose. Off-size cels are corrected; the drift,
             how far the planted feet move between cels, and how big each pose-to-pose step is
             are printed and written next to an onion-skin picture (tools/gen/qa/).
  GATE       A sheet whose numbers are out of bounds is reported FAIL: regenerate it, don't ship it.

Job file  tools/gen/rigs/<char>.json:

  { "model": "xamora", "ref": "idle:0",            the baked sprite every sheet is drawn from
    "head": [84, 11, 112, 42],                     her head in that sprite (px) — the size gauge
    "style": "extra prompt text for every sheet",
    "sheets": { "walk": { "cols": 4, "rows": 2, "k": 1.5, "anchor": 0.5, "base": 0.88,
                          "prompt": "a walk cycle…", "frames": ["…", "…"],       (cells 1…N-1)
                          "air": false,            true: no ground line; the anchor is the reference figure's feet
                          "ref": "@jump:4",        another sheet's cel as this sheet's figure
                          "planted": true,         feet should not move: gate on foot slide
                          "upright": true,         standing poses: where the head cannot be read, gauge size by standing height
                          "size": [1536, 1024] } },
    "anims":  { "walk": { "sheet": "walk", "pick": [1,2,3,4,5,6,7], "fps": 10, "mode": "loop" } } }

  rig.py run <char> [--only a,b] [--regen] [--budget 1.0]    generate what is missing, cut, measure
  rig.py cut <char> [--only a,b]                              cut + measure again (free)
  rig.py template <char> <sheet> out.png                      look at the template that would be sent

Needs FAL_KEY (or FAL_KEY_FILE) to generate. Results register in tools/bake/gen.json like gen.py's.
"""
import argparse, base64, io, json, os, sys, time, urllib.request
import numpy as np
from PIL import Image, ImageDraw
import gen

HERE = os.path.dirname(os.path.abspath(__file__))
RIGS = os.path.join(HERE, 'rigs')
QA = os.path.join(HERE, 'qa')
MARK = (255, 0, 220)                 # ground line + tick: a colour no character uses
BGC = (0, 200, 8)
MODEL = 'openai/gpt-image-2/edit'
PRICE = {'low': 0.018, 'medium': 0.054, 'high': 0.178}
SIZE = (1536, 1024)
FLOOR = gen.FLOOR
# gates
MAX_SCALE_DRIFT = 0.06               # a cel more than 6% off the reference size before correction
MIN_HEAD_SCORE = 0.45                # below this the head was not found (turned away, covered, upside down)
MAX_FOOT_SLIDE = 10                  # world px a planted foot may move between consecutive cels
FIX_HEAD_SCORE = 0.62                # a cel is only resized on a head match at least this good
MAX_BELIEVABLE = 0.12                # ...and only by this much; an edited template does not drift further
MIN_STEP_IOU = 0.18                  # consecutive cels overlapping less than this = a jump cut


def job_of(cid):
    return json.load(open(os.path.join(RIGS, cid + '.json')))


def raw_path(cid, name):
    return os.path.join(gen.CLIPS, cid, name + '.png')


# ───────────────────────── the reference figure ─────────────────────────

_fig_cache = {}


def figure(cid, job, c):
    """(RGBA image at the sheet's scale, feet point within it) for a sheet's reference figure."""
    k = c.get('k', 1.5); spec = c.get('ref', job.get('ref', 'idle:0'))
    ck = (cid, spec, k)
    if ck in _fig_cache:
        return _fig_cache[ck]
    if spec.startswith('@'):                         # a registered cel of another sheet of THIS character
        name, _, idx = spec[1:].partition(':')
        cells, _ = cut(cid, job, name, quiet=True)
        cel = cells[int(idx)]
        S = cel.shape[0]; ys, xs = np.where(cel[..., 3] > 0)
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        kk = k / job['sheets'][name].get('k', 1.5)
        im = Image.fromarray(cel[y0:y1, x0:x1], 'RGBA')
        im = im.resize((max(1, round(im.width * kk)), max(1, round(im.height * kk))), Image.BICUBIC)
        # an AIR figure's anchor is its own lowest point (its feet): that is the fighter's position in the air
        foot = ((S * 0.5 - x0) * kk, ((y1 - y0) if c.get('air') else (S * FLOOR - y0)) * kk)
    else:
        m, pages = gen.load_atlas(job.get('model', cid))
        key, _, fi = spec.partition(':')
        ids = m['anims'][key]['f']
        pg, x, y, w, h, ax, ay = m['frames'][ids[int(fi or 0) % len(ids)]]
        im = pages[pg].crop((x, y, x + w, y + h)).resize((round(w * k), round(h * k)), Image.BICUBIC)
        foot = (-ax * k, -ay * k)
    a = np.asarray(im).copy(); a[..., 3] = np.where(a[..., 3] > 127, 255, 0)
    _fig_cache[ck] = (Image.fromarray(a, 'RGBA'), foot)
    return _fig_cache[ck]


def head_template(cid, job, k):
    """The canonical head (job "head": [x0, y0, x1, y1] in the reference sprite), at a sheet's scale."""
    m, pages = gen.load_atlas(job.get('model', cid))
    key, _, fi = job.get('ref', 'idle:0').partition(':')
    ids = m['anims'][key]['f']
    pg, x, y, w, h, ax, ay = m['frames'][ids[int(fi or 0) % len(ids)]]
    x0, y0, x1, y1 = job['head']
    im = pages[pg].crop((x + x0, y + y0, x + x1, y + y1))
    return im.resize((round(im.width * k), round(im.height * k)), Image.BICUBIC)


def layout(c):
    W, H = c.get('size', SIZE); cols, rows = c.get('cols', 4), c.get('rows', 2)
    cw, ch = W // cols, H // rows
    cells = []
    for i in range(cols * rows):
        cx, cy = (i % cols) * cw, (i // cols) * ch
        cells.append((cx, cy, cx + cw * c.get('anchor', 0.5), cy + ch * c.get('base', 0.88)))
    return W, H, cw, ch, cells


def template(cid, job, c):
    W, H, cw, ch, cells = layout(c)
    im = Image.new('RGBA', (W, H), BGC + (255,)); d = ImageDraw.Draw(im)
    fig, foot = figure(cid, job, c)
    guides = trace_guides(job, c) if c.get('trace') else tween_guides(cid, job, c) if c.get('tween') else []
    for i, (cx, cy, ax, by) in enumerate(cells):
        if not c.get('air'):
            d.rectangle([cx + 14, by, cx + cw - 14, by + 4], fill=MARK + (255,))
            d.rectangle([ax - 2, by + 4, ax + 2, by + 16], fill=MARK + (255,))
        layers = guides[i - 1] if 0 < i <= len(guides) else [(fig, foot)]     # cell 1 is always the reference
        ghost = len(layers) > 1
        for g, gf in layers:
            if ghost:                                # an in-between cell: both neighbours, faded, laid over each other
                g = g.copy(); g.putalpha(g.getchannel('A').point(lambda v: v * 0.5))
            im.alpha_composite(g, (int(round(ax - gf[0])), int(round(by - gf[1]))))
    return im.convert('RGB')


def tween_guides(cid, job, c):
    """TWEEN sheets: in-betweens for an animation this character already has. Cells 2… alternate
    KEY, GHOST, KEY, GHOST… — each key is one of the animation's registered cels, each ghost is the
    key before and the key after laid over each other at half strength. The model replaces every
    ghost with one solid figure posed halfway. Only the in-betweens are taken from the result; the
    keys in the game stay the original cels. `tween`: {"sheet": name, "keys": [cel indices]}."""
    src = c['tween']['sheet']
    figs = [figure(cid, job, dict(c, ref=f'@{src}:{int(i)}', air=False)) for i in c['tween']['keys']]
    out = []
    for i, f in enumerate(figs):
        out.append([f])
        if i + 1 < len(figs):                        # "ghost": false → the cell just repeats the key before it
            out.append([f, figs[i + 1]] if c['tween'].get('ghost', True) else [f])
    return out


def trace_guides(job, c):
    """TRACE sheets: instead of the same reference figure in every cell, cells 2… hold the frames of
    an EXISTING animation (usually one cut from a video: smooth motion, unreliable drawing) as pose
    guides, already at the sheet's scale with their feet on the tick. The image model then only has
    to redraw each figure where it stands — motion and placement come from the video, the drawing
    from the reference. `trace`: "char:anim" (a baked animation), `traceFrames`: which of its frames."""
    k = c.get('k', 1.5)
    cid, _, key = c['trace'].partition(':')
    m, pages = gen.load_atlas(cid)
    ids = m['anims'][key]['f']
    out = []
    for fi in c.get('traceFrames', range(len(ids))):
        pg, x, y, w, h, ax, ay = m['frames'][ids[int(fi) % len(ids)]][:7]
        im = pages[pg].crop((x, y, x + w, y + h)).resize((round(w * k), round(h * k)), Image.BICUBIC)
        a = np.asarray(im).copy(); a[..., 3] = np.where(a[..., 3] > 127, 255, 0)
        out.append([(Image.fromarray(a, 'RGBA'), (-ax * k, -ay * k))])
    return out


def prompt_of(job, c):
    cols, rows = c.get('cols', 4), c.get('rows', 2); n = cols * rows
    style = c.get('style', job.get('style', ''))
    if c.get('tween') and not c['tween'].get('ghost', True):
        tw = ', '.join(str(i) for i in range(3, n + 1, 2))
        return (f'This image is a registration template for a 2D pixel-art fighting-game sprite sheet: a grid of {cols} columns by {rows} rows, '
                f'{n} cells, read left to right then top to bottom. Cell 1 is the CHARACTER REFERENCE. The even cells are finished KEY FRAMES '
                f'of one animation, in order ({c["prompt"].strip()}). Cells {tw} are PLACEHOLDERS: each is only a copy of the key frame before '
                f'it. Redraw each placeholder as the IN-BETWEEN frame: the pose exactly halfway between the key frame before it and the key '
                f'frame after it — halfway in the angle of every limb and of the torso, halfway in the angle and position of the staff, '
                f'halfway in where the body and feet are. It must be visibly different from both neighbours and sit between them, so that '
                f'the eight cells read as one smooth motion. One figure per cell, drawn in exactly the style, size, colours and detail of '
                f'the key frames, with the same plain straight staff; no blur, no motion lines. Leave cell 1 and every key-frame cell exactly '
                f'as they are. KEEP every magenta ground line and tick exactly where it is. A foot that is in the same place in both '
                f'neighbours stays exactly there. Each figure stays fully inside its own cell. Flat solid green background. No shadows, '
                f'no text, no numbers, no borders. {style}').strip()
    if c.get('tween'):
        ghosts = ', '.join(str(i) for i in range(3, n + 1, 2))
        return (f'This image is a registration template for a 2D pixel-art fighting-game sprite sheet: a grid of {cols} columns by {rows} rows, '
                f'{n} cells, read left to right then top to bottom. Cell 1 is the CHARACTER REFERENCE. The even cells are finished KEY FRAMES '
                f'of one animation, in order ({c["prompt"].strip()}). Cells {ghosts} are GHOST cells: each shows the key frame before it and the '
                f'key frame after it laid over each other and faded. Replace every ghost with ONE solid, fully drawn figure: the IN-BETWEEN '
                f'frame, posed exactly halfway between its two neighbours — halfway in the angle of every limb and of the torso, halfway in '
                f'the angle and position of the staff, halfway in where the body and feet are. One figure only: no double image, no '
                f'transparency, no blur, no motion lines. Draw it in exactly the style, size, colours and detail of the key frames, with the '
                f'same plain straight staff. Leave cell 1 and every key-frame cell exactly as they are. KEEP every magenta ground line and '
                f'tick exactly where it is. A foot that is in the same place in both neighbours stays exactly there. Each figure stays fully '
                f'inside its own cell. Flat solid green background. No shadows, no text, no numbers, no borders. {style}').strip()
    if c.get('trace'):
        return (f'This image is a registration template for a 2D pixel-art fighting-game sprite sheet: a grid of {cols} columns by {rows} rows, '
                f'{n} cells, read left to right then top to bottom. Cell 1 is the CHARACTER REFERENCE: it stays exactly as it is. '
                f'Every other cell holds a rough POSE GUIDE: the same character taken from consecutive frames of an older animation '
                f'({c["prompt"].strip()}). The guides have the right pose, size and position but unreliable drawing. '
                f'Redraw the figure in each guide cell IN PLACE as the character of cell 1: keep that guide\'s pose, the angle of every limb, '
                f'the angle and position of the staff, the figure\'s size and exactly where its feet are; replace the drawing with the '
                f'clean design of cell 1 — same face, hair, outfit, colours and proportions. Her staff is ALWAYS the plain straight staff '
                f'of cell 1, the same length and thickness, with the same ornate head: never a blade, glaive, axe, spear point or a bent '
                f'or glowing staff. Remove any motion blur, smears, slash effects, sparks and floating marks from the guides. '
                f'Exactly ONE figure with ONE head and ONE staff in each cell: where a guide is doubled or smeared by motion blur, draw '
                f'a single clean figure. If a guide has lost the staff, draw her holding it in both hands as in the cells beside it. '
                f'Do not change the order of the cells and do not make the poses more alike or more different than the guides are. '
                f'KEEP every magenta ground line and tick exactly where it is. Each figure stays fully inside its own cell. '
                f'Flat solid green background. No shadows, no text, no numbers, no borders. {style}').strip()
    steps = ' '.join(f'Cell {i + 2}: {t}.' for i, t in enumerate(list(c['frames'])[:n - 1]))
    if c.get('air'):
        where = ('She is AIRBORNE in every cell: no ground, feet never touching anything. Keep each figure in the same place '
                 'in its cell as it is now; only the pose changes.')
    else:
        where = ('Every cell has a magenta ground line with a small magenta tick under the spot where she stands. KEEP every magenta '
                 'line and tick exactly where it is. A foot that stays planted stays exactly where the figure is standing now. '
                 'When she steps, leans or lunges, draw that movement relative to the tick. When she leaves the ground, draw her '
                 'above the line by that height.')
    return (f'This image is a registration template for a 2D pixel-art fighting-game sprite sheet: a grid of {cols} columns by {rows} rows, '
            f'{n} cells, read left to right then top to bottom. Every cell holds the SAME character in the same pose. '
            f'Redraw the figures so the cells show the frames of this animation in order: {c["prompt"].strip()} '
            f'Cell 1 stays exactly as it is now. {steps} '
            f'{where} '
            f'The character must be EXACTLY the same size in every cell as she is now: same head size, same body proportions, same '
            f'limb lengths. Same pixel-art style, same outfit, same colours, same staff length. Side view facing right unless a cell says otherwise. '
            f'Each pose stays fully inside its own cell. Flat solid green background. No shadows, no text, no numbers, no borders, '
            f'no motion lines or effects unless a cell asks for one. {style}').strip()


# ───────────────────────── cut ─────────────────────────

def keyed(path, size):
    """Sheet → RGBA with the backdrop and the magenta markers removed, plus the marker mask."""
    im = Image.open(path).convert('RGB')
    if im.size != tuple(size):
        im = im.resize(tuple(size), Image.LANCZOS)
    a = gen.cut_sheet(im)
    rgb = a[..., :3].astype(np.int32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    edge = np.concatenate([rgb[:6].reshape(-1, 3), rgb[-6:].reshape(-1, 3)])
    dbg = np.sqrt(((rgb - np.median(edge, axis=0)) ** 2).sum(-1))
    mark = (r > 150) & (b > 110) & (g < 0.62 * np.minimum(r, b))
    near = mark.copy()                               # the markers' anti-aliased rim goes with them:
    for _ in range(3):                               # anything beside a marker that is a marker/backdrop blend
        n2 = near.copy()
        n2[1:] |= near[:-1]; n2[:-1] |= near[1:]; n2[:, 1:] |= near[:, :-1]; n2[:, :-1] |= near[:, 1:]
        near = n2
    # green spill: a soft edge (hair tips, the staff) blends with the backdrop and keeps a green cast.
    # Within two pixels of the cut-out's edge, pull green back down to the other channels.
    op = a[..., 3] > 0
    rim = ~op
    for _ in range(2):
        r2 = rim.copy()
        r2[1:] |= rim[:-1]; r2[:-1] |= rim[1:]; r2[:, 1:] |= rim[:, :-1]; r2[:, :-1] |= rim[:, 1:]
        rim = r2
    spill = op & rim & (g > np.maximum(r, b) + 8)
    a[..., 1] = np.where(spill, np.maximum(r, b), g).astype(np.uint8)
    if mark.any():                                   # a rim pixel lies on the line between backdrop and marker colour
        B = np.median(edge, axis=0); v = np.median(rgb[mark], axis=0) - B
        d = rgb - B
        t = np.clip((d * v).sum(-1) / float((v * v).sum()), 0, 1)
        res = np.sqrt(((d - t[..., None] * v) ** 2).sum(-1))
        a[..., 3] = np.where(mark | (near & (res < 45)), 0, a[..., 3])
    return a, mark


def find_marks(mark, c):
    """Where the model actually left each cell's ground line / tick (falls back to the template's)."""
    W, H, cw, ch, cells = layout(c)
    out = []
    for cx, cy, ax, by in cells:
        if c.get('air'):
            out.append((ax, by, False)); continue
        cx, cy = int(cx), int(cy)
        rowsum = mark[cy:cy + ch, cx:cx + cw].sum(axis=1)
        lo, hi = max(0, int(by - cy) - 40), min(ch, int(by - cy) + 40)
        seg = rowsum[lo:hi]
        found = len(seg) and seg.max() > cw * 0.3
        y = (cy + lo + int(np.argmax(seg >= seg.max() * 0.6))) if found else by      # top edge of the line
        x = ax
        if found:
            tk = mark[int(y) + 7:int(y) + 15, cx:cx + cw].sum(axis=0)
            if tk.max() >= 4:
                xs = np.where(tk >= tk.max() * 0.6)[0]
                if xs.max() - xs.min() < 14:
                    x = cx + xs.mean()
        out.append((x, y, bool(found)))
    return out


def head_scale(cel, head, k):
    """Size of this cel relative to the reference, read off its head: (scale, confidence 0..1).
    The reference head is laid over the cel at every position and a range of sizes; the fit is the
    mean colour error over the head's own pixels only (so what surrounds the head does not matter,
    and a smaller template gets no free advantage). The size with the lowest error wins."""
    S = cel.shape[0]
    ys, xs = np.where(cel[..., 3] > 0)
    if not len(ys):
        return 1.0, 0.0
    y0, y1, x0, x1 = max(0, ys.min() - 8), min(S, ys.max() + 9), max(0, xs.min() - 8), min(S, xs.max() + 9)
    img = cel[y0:y1, x0:x1, :3].astype(np.float32)
    img[cel[y0:y1, x0:x1, 3] == 0] = (0, 200, 8)       # empty = backdrop green: a head never matches it
    errs = []
    for s in np.arange(0.80, 1.221, 0.02):
        t = np.asarray(head.resize((max(6, round(head.width * s)), max(6, round(head.height * s))), Image.BICUBIC)).astype(np.float32)
        m = (t[..., 3] > 127).astype(np.float32); th, tw = m.shape
        if th >= img.shape[0] or tw >= img.shape[1] or m.sum() < 30:
            errs.append((float(s), 1e9)); continue
        fh, fw = img.shape[0] + th, img.shape[1] + tw
        Fm = np.conj(np.fft.rfft2(m, (fh, fw)))
        sse = 0.0
        for ch in range(3):
            I = img[..., ch]; T = t[..., ch] * m
            a = np.fft.irfft2(np.fft.rfft2(I * I, (fh, fw)) * Fm, (fh, fw))
            bb = np.fft.irfft2(np.fft.rfft2(I, (fh, fw)) * np.conj(np.fft.rfft2(T, (fh, fw))), (fh, fw))
            sse = sse + a - 2 * bb + (T * T).sum()
        sse = sse[:img.shape[0] - th + 1, :img.shape[1] - tw + 1]
        errs.append((float(s), float(np.sqrt(max(sse.min(), 0) / (3 * m.sum())))))
    i = int(np.argmin([e for _, e in errs])); s, e = errs[i]
    if 0 < i < len(errs) - 1:                        # refine between the sampled sizes
        e0, e1, e2 = errs[i - 1][1], e, errs[i + 1][1]
        den = e0 - 2 * e1 + e2
        if den > 1e-6:
            s += 0.02 * 0.5 * (e0 - e2) / den
    if i == 0 or i == len(errs) - 1:                 # pinned at the edge of the search: not a reading
        return s, 0.0
    return s, float(np.clip(1 - e / 70.0, 0, 1))     # rms colour error 0 → sure, 70+ → not a head at all


def body_mask(cel, k, reach=4.5):
    """The cel without thin parts (the staff): what is left is body, for foot and pose measures.
    `reach` = how thick (world px, half-width) a part must be to survive; the foot lock uses a
    slimmer one so ankles and pointed toes are not thrown out with the staff."""
    m = cel[..., 3] > 0
    r = max(3, int(round(reach * k)))
    e = m.copy()
    for _ in range(r):
        e2 = e.copy()
        e2[1:] &= e[:-1]; e2[:-1] &= e[1:]; e2[:, 1:] &= e[:, :-1]; e2[:, :-1] &= e[:, 1:]
        e = e2
    for _ in range(r):
        e2 = e.copy()
        e2[1:] |= e[:-1]; e2[:-1] |= e[1:]; e2[:, 1:] |= e[:, :-1]; e2[:, :-1] |= e[:, 1:]
        e = e2
    return e & m


def foot_lock(cels, k, c):
    """Pin the planted foot. The template seats every figure on the same line and tick, but the model
    redraws each one a few pixels off, and in motion that reads as her feet skating. Each cel is
    slid (never resized) so the foot that stayed put is where it was in the cel before.

    Which foot stayed put: the soles are read off the strip of body touching the ground, split into
    feet; each foot's heel and toe are compared with the same foot one cel earlier, and the edge
    that moved least is that foot's movement (a lifting heel leaves the toe where it was). The foot
    that moved least is the planted one. If the two feet moved in opposite directions she changed
    her stance and nothing is corrected; a long move is a real step, not drift.
    Returns the world-px (dx, dy) applied to each cel."""
    S = cels[0].shape[0]; strip = max(3, int(round(5 * k))); gap = max(2, int(round(3 * k)))
    soft = c.get('lockSoft', 6) * k; hard = c.get('lockHard', 14) * k; snap = c.get('lockSnap', 6) * k; still = 1.5 * k
    near = c.get('ground', 'all') == 'near'

    def soles(cel):                                  # (lowest body row, [(left, right) of each foot])
        b = body_mask(cel, k, 3.0)
        ys = np.where(b.any(axis=1))[0]
        if not len(ys):
            return None, []
        bot = int(ys.max()) + 1
        xs = np.where(b[max(0, bot - strip):bot].any(axis=0))[0]
        feet, st = [], int(xs[0])
        for u, v in zip(xs, xs[1:]):
            if v - u > gap:
                feet.append((st, int(u))); st = int(v)
        feet.append((st, int(xs[-1])))
        return bot, feet

    def drift(ref, cur):                             # px to slide cur so its planted foot sits on ref's
        per = []
        for cl, cr in cur:                           # each foot against the nearest foot of the reference
            d = min(((rl - cl) if abs(rl - cl) <= abs(rr - cr) else (rr - cr) for rl, rr in ref), key=abs, default=None)
            if d is not None and abs(d) <= 2 * hard:
                per.append(d)
        if not per:
            return 0
        per = [0 if abs(d) <= still else d for d in per]
        if any(d == 0 for d in per) or (min(per) < 0 < max(per)):
            return 0                                 # one foot never moved, or the stance changed
        d = min(per, key=abs)
        # small = drift, cancel it all; large = she really stepped; in between, fade — a hard cut-off
        # would correct one cel and not its neighbour, which is its own kind of jump
        w = float(np.clip((hard - abs(d)) / (hard - soft), 0, 1))
        return int(round(d * w))

    b0, f0 = soles(cels[0])
    if b0 is None:
        return [(0.0, 0.0)] * len(cels)
    span0 = f0[-1][1] - f0[0][0] + 1
    moves = [(0.0, 0.0)]; prev = f0
    for i in range(1, len(cels)):
        bi, fi = soles(cels[i])
        wide = bi is not None and sum(r - l + 1 for l, r in fi) > 1.6 * span0     # lying down: those are not feet
        # Standing on the floor is not optional: unless the sheet is one where she really leaves it
        # ("ground": "near" — hops, falls, rolls), every cel's lowest body point goes on the line, however
        # far off the model drew it (it sometimes erases the line and floats the figure).
        if bi is None or (near and abs(bi - b0) > snap):
            moves.append((0.0, 0.0)); prev = None; continue
        dy = b0 - bi
        dx = 0
        if c.get('footlock', True) != 'y' and not wide:   # 'y': a cycle or a tumble — its feet are meant to travel
            dx = drift(f0, fi)
            if dx == 0 and prev is not None and prev is not f0:
                dx = drift(prev, fi)
        if dx or dy:
            sh = np.zeros_like(cels[i])
            ys0, yd0 = max(0, -dy), max(0, dy); xs0, xd0 = max(0, -dx), max(0, dx)
            h, w = S - abs(dy), S - abs(dx)
            sh[yd0:yd0 + h, xd0:xd0 + w] = cels[i][ys0:ys0 + h, xs0:xs0 + w]
            cels[i] = sh
            fi = [(l + dx, r + dx) for l, r in fi]
        prev = None if wide else fi
        moves.append((dx / k, dy / k))
    return moves

_cut_cache = {}


def cut(cid, job, name, quiet=False):
    """One generated sheet → (registered cels, report). Cels are S×S RGBA with the fighter's feet
    point at (S/2, S*FLOOR), all at the template's scale k (off-size cels corrected)."""
    c = job['sheets'][name]; path = raw_path(cid, name)
    ck = (path, os.path.getmtime(path), json.dumps(c, sort_keys=True))
    if ck in _cut_cache:
        return _cut_cache[ck]
    k = c.get('k', 1.5)
    W, H, cw, ch, cells = layout(c)
    im, mark = keyed(path, (W, H))
    marks = find_marks(mark, c)
    q = 4; hq, wq = H // q, W // q
    solid = (im[:hq * q, :wq * q, 3] > 0).reshape(hq, q, wq, q).any(axis=(1, 3))
    grown = solid.copy()
    for _ in range(3):
        g2 = grown.copy()
        g2[1:] |= grown[:-1]; g2[:-1] |= grown[1:]; g2[:, 1:] |= grown[:, :-1]; g2[:, :-1] |= grown[:, 1:]
        grown = g2
    # stray specks (and her three-dot halo, which the model keeps in some cels and drops in others,
    # so it flickers): anything tiny that touches nothing else goes
    tiny = gen.components(solid)
    ids, cnt = np.unique(tiny[tiny > 0], return_counts=True)
    drop = np.isin(tiny, ids[cnt <= c.get('speck', 5)])
    if drop.any():
        solid &= ~drop
        im[:hq * q, :wq * q, 3][np.repeat(np.repeat(drop, q, axis=0), q, axis=1)] = 0
        grown = solid.copy()
        for _ in range(3):
            g2 = grown.copy()
            g2[1:] |= grown[:-1]; g2[:-1] |= grown[1:]; g2[:, 1:] |= grown[:, :-1]; g2[:, :-1] |= grown[:, 1:]
            grown = g2
    lab = gen.components(grown)
    cols, rows = c.get('cols', 4), c.get('rows', 2)
    owner = {}
    for i in np.unique(lab[lab > 0]):
        ys, xs = np.where((lab == i) & solid)
        if len(ys) >= 2:
            owner[i] = min(rows - 1, int(ys.mean() * q // ch)) * cols + min(cols - 1, int(xs.mean() * q // cw))
    full = np.zeros((H, W), np.int32)
    full[:hq * q, :wq * q] = np.repeat(np.repeat(lab, q, axis=0), q, axis=1)
    # Sheets already generated with the old air template had the figure floating above the anchor by
    # its jump height: `lift` puts the anchor back on its feet. (New templates stand the figure on it.)
    lift = 0.0
    if c.get('air') and c.get('ref', '').startswith('@') and c.get('legacyLift'):
        name0, _, idx0 = c['ref'][1:].partition(':')
        rc, _ = cut(cid, job, name0, quiet=True)
        ys0 = np.where(rc[int(idx0)][..., 3].any(axis=1))[0]
        lift = -(rc[int(idx0)].shape[0] * FLOOR - (ys0.max() + 1)) * k / job['sheets'][name0].get('k', 1.5)
    poses = []
    for i, (mx, my, found) in enumerate(marks):
        mine = [j for j, o in owner.items() if o == i]
        m = np.isin(full, mine) & (im[..., 3] > 0)
        if not m.any():
            poses.append(None); continue
        ys, xs = np.where(m)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        crop = im[y0:y1, x0:x1].copy(); crop[~m[y0:y1, x0:x1]] = 0
        poses.append((crop, mx - x0, my + lift - y0))
    need = 640
    for p in poses:
        if p:
            crop, fx, fy = p
            need = max(need, 2 * fx + 8, 2 * (crop.shape[1] - fx) + 8, fy / FLOOR + 8, (crop.shape[0] - fy) / (1 - FLOOR) + 8)
    S = int(-(-need // 64) * 64)
    cels = []
    for p in poses:
        cel = np.zeros((S, S, 4), np.uint8)
        if p:
            crop, fx, fy = p; h, w = crop.shape[:2]
            x, y = int(round(S * 0.5 - fx)), int(round(S * FLOOR - fy))
            xs0, ys0 = max(0, -x), max(0, -y); xe, ye = min(w, S - x), min(h, S - y)
            if xe > xs0 and ye > ys0:
                cel[y + ys0:y + ye, x + xs0:x + xe] = crop[ys0:ye, xs0:xe]
        cels.append(cel)
    # ── measure: true size from the head
    head = head_template(cid, job, k)
    scales = [head_scale(cel, head, k) if cel[..., 3].any() else (1.0, 0.0) for cel in cels]
    if c.get('upright'):                             # standing poses whose head cannot be read (turned to the viewer):
        def top(cel):                                # gauge by standing height instead — feet line to the top of the head
            ys = np.where(body_mask(cel, k).any(axis=1))[0]
            return (cel.shape[0] * FLOOR - ys.min()) if len(ys) else 0
        h0 = top(cels[0])
        if h0 > 0:
            scales = [sv if sv[1] >= MIN_HEAD_SCORE else ((top(cel) / h0, MIN_HEAD_SCORE) if top(cel) > 0 else sv) for sv, cel in zip(scales, cels)]
    # The template's scale is trusted. A head reading only overrides it when it is a GOOD match and
    # a believable size: a tilted or half-covered head can match "well" at a silly scale, and
    # resizing a cel on that evidence would create the very drift this is here to remove.
    scales = [(s, v if abs(s - 1) <= MAX_BELIEVABLE else min(v, MIN_HEAD_SCORE - 0.01)) for s, v in scales]
    known = [s for s, v in scales if v >= MIN_HEAD_SCORE]
    med = float(np.median(known)) if len(known) >= 2 else 1.0
    fixed = []
    for i, cel in enumerate(cels):
        s, v = scales[i]
        use = s if v >= FIX_HEAD_SCORE else med      # an unsure head takes the sheet's own level
        if abs(use - 1) > 0.025 and cel[..., 3].any():
            cel = gen.pad_cell(gen.rescale_cell(cel, 1.0 / use), S) if 1.0 / use <= 1 else gen.rescale_cell(cel, 1.0 / use)
            fixed.append(i)
        cels[i] = cel
    S = max(x.shape[0] for x in cels)
    cels = [gen.pad_cell(x, S) for x in cels]
    lock = [(0.0, 0.0)] * len(cels)
    if not c.get('air') and c.get('footlock', job.get('footlock', True)):
        lock = foot_lock(cels, k, c)
    rep = {'k': k, 'scales': scales, 'median': med, 'fixed': fixed, 'marks': sum(1 for m in marks if m[2]), 'cells': len(cels),
           'empty': [i for i, x in enumerate(cels) if not x[..., 3].any()], 'lock': lock}
    _cut_cache[ck] = (cels, rep)
    return cels, rep


def motion(cels, pick, k):
    """Between consecutive cels of an animation: how far the planted feet move (world px) and how
    much the bodies overlap (1 = same pose, 0 = nothing in common)."""
    S = cels[0].shape[0]; fy = int(S * FLOOR); band = int(14 * k)
    bodies = [body_mask(cels[i], k) for i in pick]
    slide, step = [], []
    for a, b in zip(bodies, bodies[1:]):
        fa, fb = a[fy - band:fy + 2], b[fy - band:fy + 2]
        xa, xb = np.where(fa.any(axis=0))[0], np.where(fb.any(axis=0))[0]
        if len(xa) and len(xb):                      # a planted foot keeps one edge of the footprint still
            slide.append(min(abs(int(xa.min()) - int(xb.min())), abs(int(xa.max()) - int(xb.max()))) / k)
        u = (a | b).sum()
        step.append(float((a & b).sum()) / u if u else 1.0)
    return slide, step


def qa_image(cid, name, cels, rep, out):
    S = cels[0].shape[0]; n = len(cels); z = 0.5
    w = int(S * z); im = Image.new('RGBA', (w * n, w * 2), (30, 32, 44, 255)); d = ImageDraw.Draw(im)
    fy = int(S * FLOOR * z)
    onion = np.zeros((S, S, 3), np.float32); cnt = 0
    for i, cel in enumerate(cels):
        t = Image.fromarray(cel, 'RGBA').resize((w, w), Image.BILINEAR)
        im.alpha_composite(t, (i * w, 0))
        d.line([i * w, fy, (i + 1) * w, fy], fill=(255, 60, 60, 255)); d.line([i * w + w // 2, fy - 6, i * w + w // 2, fy + 6], fill=(60, 255, 255, 255))
        s, v = rep['scales'][i]
        d.text((i * w + 4, 4), f'{i}  size {s:.2f}{"" if v >= MIN_HEAD_SCORE else "?"}{" fixed" if i in rep["fixed"] else ""}', fill=(255, 230, 120, 255))
        if cel[..., 3].any():
            onion += (cel[..., 3:4] > 0) * 1.0; cnt += 1
    if cnt:                                          # onion skin: where the body is across every cel (white = always)
        o = (onion / cnt * 255).astype(np.uint8)
        t = Image.fromarray(o, 'RGB').resize((w, w), Image.BILINEAR)
        im.paste(t, (0, w))
        d.line([0, w + fy, w, w + fy], fill=(255, 60, 60, 255)); d.line([w // 2, w + fy - 6, w // 2, w + fy + 6], fill=(60, 255, 255, 255))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im.convert('RGB').save(out)


def report(cid, job, name):
    c = job['sheets'][name]; cels, rep = cut(cid, job, name)
    k = rep['k']
    known = [(s, v) for s, v in rep['scales'] if v >= MIN_HEAD_SCORE]
    drift = max([abs(s - 1) for s, v in known], default=0.0)
    fails = []
    if drift > MAX_SCALE_DRIFT:
        fails.append(f'size drift {drift * 100:.0f}%')
    if rep['empty']:
        fails.append(f'empty cells {rep["empty"]}')
    if not c.get('air') and rep['marks'] < rep['cells'] * 0.6:
        fails.append(f'ground line kept in only {rep["marks"]}/{rep["cells"]} cells')
    lines = []
    for key, o in job['anims'].items():
        if o['sheet'] != name:
            continue
        pick = [int(i) for i in o['pick'] if not isinstance(i, str)]
        slide, step = motion(cels, pick, k)
        ms, mn = max(slide, default=0), min(step, default=1)
        if (c.get('planted') or c.get('slide')) and ms > c.get('slide', MAX_FOOT_SLIDE):
            fails.append(f'{key}: planted foot moves {ms:.0f}px')
        if mn < MIN_STEP_IOU and not o.get('jumpy'):
            fails.append(f'{key}: jump cut (overlap {mn:.2f})')
        lines.append(f'      {key:13} {len(pick)} cels   foot slide max {ms:4.1f}px   smallest overlap {mn:.2f}')
    sz = ' '.join((f'{s:.2f}' if v >= MIN_HEAD_SCORE else '?') for s, v in rep['scales'])
    print(f'  {"FAIL" if fails else "ok  "} {name:12} size per cel [{sz}]  drift {drift * 100:.0f}%  lines {rep["marks"]}/{rep["cells"]}'
          + (f'   ← {"; ".join(fails)}' if fails else ''))
    for l in lines:
        print(l)
    moved = [(i, dx, dy) for i, (dx, dy) in enumerate(rep['lock']) if abs(dx) >= 1 or abs(dy) >= 1]
    if moved:
        print('      foot lock   ' + '  '.join(f'cel {i}: {dx:+.0f},{dy:+.0f}' for i, dx, dy in moved))
    qa_image(cid, name, cels, rep, os.path.join(QA, cid, name + '.png'))
    return not fails


def write_anims(cid, job, only=None):
    for key, o in job['anims'].items():
        name = o['sheet']
        if only and name not in only:
            continue
        if not os.path.exists(raw_path(cid, name)):
            print(f'  {cid}/{key}: waiting on sheet {name}'); continue
        c = job['sheets'][name]; cels, rep = cut(cid, job, name)
        sel = []
        for i in o['pick']:
            if isinstance(i, str):                   # "othersheet:3": a cel of another sheet (same character, same scale rules)
                other, _, idx = i.partition(':')
                if not os.path.exists(raw_path(cid, other)):
                    continue
                oc, orep = cut(cid, job, other)
                x = gen.rescale_cell(oc[int(idx)], rep['k'] / orep['k'])
            else:
                x = cels[int(i)]
            if x[..., 3].any():
                sel.append(x)
        Smax = max(x.shape[0] for x in sel)
        sel = [gen.pad_cell(x, Smax) for x in sel]
        if o.get('mirror'):                          # cels listed here are flipped (the far half of a turn)
            sel = [x[:, ::-1].copy() if j in o['mirror'] else x for j, x in enumerate(sel)]
        Sx = sel[0].shape[0]
        colsN = min(len(sel), 8); rowsN = (len(sel) + colsN - 1) // colsN
        sheet = np.zeros((rowsN * Sx, colsN * Sx, 4), np.uint8)
        for i, f in enumerate(sel):
            sheet[(i // colsN) * Sx:(i // colsN + 1) * Sx, (i % colsN) * Sx:(i % colsN + 1) * Sx] = f
        os.makedirs(os.path.join(gen.SHEETS, cid), exist_ok=True)
        rel = f'{cid}/{key}.png'
        Image.fromarray(sheet, 'RGBA').save(os.path.join(gen.SHEETS, rel), optimize=True)
        air = o.get('v') == 'airfeet'              # only where asked: air sheets are registered on the feet already
        entry = {'src': 'gen:' + rel, 'cols': colsN, 'rows': rowsN, 'cw': Sx, 'ch': Sx, 'start': 0, 'frames': len(sel),
                 'fps': o.get('fps', 12), 'mode': o.get('mode', 'once'), 'scale': round(1.0 / rep['k'], 5),
                 'offX': 0.0, 'offY': round((1 - FLOOR) * Sx / rep['k'], 2),
                 'v': 'airfeet' if air else 'exact', 'dy': 0}       # 'exact': the template's registration IS the placement
        data = json.load(open(gen.GEN_JSON)) if os.path.exists(gen.GEN_JSON) else {}
        data.setdefault(cid, {})[key] = entry
        json.dump(data, open(gen.GEN_JSON, 'w'), indent=1, sort_keys=True)


# ───────────────────────── commands ─────────────────────────

def cmd_template(a):
    job = job_of(a.char)
    template(a.char, job, job['sheets'][a.sheet]).save(a.out); print(a.out)
    print(prompt_of(job, job['sheets'][a.sheet]))


def cmd_cut(a):
    job = job_of(a.char); only = set(a.only.split(',')) if a.only else None
    bad = [n for n in job['sheets'] if (not only or n in only) and os.path.exists(raw_path(a.char, n)) and not report(a.char, job, n)]
    write_anims(a.char, job, only)
    print(f'{len(bad)} sheet(s) failed the gates' + (': ' + ' '.join(bad) if bad else ''))


def cmd_run(a):
    job = job_of(a.char); only = set(a.only.split(',')) if a.only else None
    os.makedirs(os.path.join(gen.CLIPS, a.char), exist_ok=True)
    # a `draft` sheet is a prepared job nobody has paid for yet: it only runs when named with --only
    todo = [n for n in job['sheets'] if (not only or n in only) and (a.regen or not os.path.exists(raw_path(a.char, n)))
            and (not job['sheets'][n].get('draft') or (only and n in only))]
    # a sheet drawn from another sheet's cel can only go once that one exists
    ready = [n for n in todo if not job['sheets'][n].get('ref', '').startswith('@')
             or os.path.exists(raw_path(a.char, job['sheets'][n]['ref'][1:].partition(':')[0]))]
    cost = sum(PRICE[job['sheets'][n].get('quality', 'medium')] * (job['sheets'][n].get('size', SIZE)[0] * job['sheets'][n].get('size', SIZE)[1]) / (SIZE[0] * SIZE[1]) for n in ready)
    print(f'{len(ready)} sheet(s) to generate, about ${cost:.2f}: {" ".join(ready) or "-"}' + (f'   (waiting on a reference: {" ".join(n for n in todo if n not in ready)})' if len(ready) < len(todo) else ''))
    if cost > a.budget:
        sys.exit(f'over the --budget of ${a.budget:.2f}; raise it to proceed')
    if ready:
        key = gen.fal_key()
        pfile = os.path.join(gen.CLIPS, a.char, '.pending-rig.json')
        pending = {n: tuple(v) for n, v in (json.load(open(pfile)) if os.path.exists(pfile) else {}).items() if n in ready}
        for n in ready:
            if n in pending:
                continue
            c = job['sheets'][n]; W, H = c.get('size', SIZE)
            buf = io.BytesIO(); template(a.char, job, c).save(buf, 'PNG')
            imgs = ['data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()]
            body = {'prompt': prompt_of(job, c), 'image_urls': imgs, 'image_size': {'width': W, 'height': H},
                    'quality': c.get('quality', 'medium'), 'background': 'opaque', 'output_format': 'png', 'num_images': 1}
            for attempt in (1, 2, 3):
                try:
                    sub = gen.fal_call('https://queue.fal.run/' + MODEL, key, body)
                    pending[n] = (sub['status_url'], sub['response_url']); json.dump(pending, open(pfile, 'w')); break
                except Exception as e:
                    print(f'  {n}: submit failed ({e})' + (' — retrying' if attempt < 3 else ' — skipped')); time.sleep(4 * attempt)
        t0 = time.time()
        while pending and time.time() - t0 < 900:
            time.sleep(6)
            for n, (su, ru) in list(pending.items()):
                try:
                    st = gen.fal_call(su, key)
                except Exception:
                    continue
                if st.get('status') == 'COMPLETED':
                    try:
                        out = gen.fal_call(ru, key)
                        urllib.request.urlretrieve(out['images'][0]['url'], raw_path(a.char, n))
                        print(f'  got {n}: %dx%d' % Image.open(raw_path(a.char, n)).size)
                    except Exception as e:
                        print(f'  {n}: FAILED ({e})')
                    del pending[n]; json.dump(pending, open(pfile, 'w'))
                elif st.get('status') not in ('IN_QUEUE', 'IN_PROGRESS'):
                    print(f'  {n}: {st.get("status")}'); del pending[n]; json.dump(pending, open(pfile, 'w'))
    cmd_cut(a)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('run'); r.add_argument('char'); r.add_argument('--only'); r.add_argument('--regen', action='store_true')
    r.add_argument('--budget', type=float, default=1.0); r.set_defaults(fn=cmd_run)
    c = sub.add_parser('cut'); c.add_argument('char'); c.add_argument('--only'); c.set_defaults(fn=cmd_cut)
    t = sub.add_parser('template'); t.add_argument('char'); t.add_argument('sheet'); t.add_argument('out'); t.set_defaults(fn=cmd_template)
    a = ap.parse_args(); a.fn(a)


if __name__ == '__main__':
    main()
