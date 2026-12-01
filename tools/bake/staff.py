"""Find a long straight weapon (a staff) in a sprite frame: its two ends, far end first.

Used by bake.py for characters whose overrides ask for it ("sockets": {"staff": {...}}): the ends
are stored with each frame so the game can hang effects on the weapon — swing trails, sparks
crawling along it, a glow at the tip — without anyone marking frames by hand.

How: everything thin in the silhouette (what a morphological opening removes) is a candidate; the
straight line that the most thin pixels lie on is the staff; its ends are pushed outward while the
silhouette continues (the ornate head is too thick to count as "thin"). A frame where no line is
long enough (staff hidden behind the body, pointing at the camera) simply has no socket."""
import numpy as np


def _erode(m, r):
    for _ in range(r):
        p = np.pad(m, 1)
        m = p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
    return m


def _dilate(m, r):
    for _ in range(r):
        p = np.pad(m, 1)
        m = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    return m


def find_staff(img, thick=6, min_len=90, gap=46, seed=7):
    """img: RGBA uint8 (H,W,4). → (far_x, far_y, near_x, near_y) in image px, or None."""
    mask = img[..., 3] > 0
    if mask.sum() < 400:
        return None
    body = _dilate(_erode(mask, thick), thick) & mask
    thin = mask & ~_dilate(body, 1)
    ys, xs = np.where(thin)
    if len(ys) < 50:
        return None
    P = np.stack([xs, ys], axis=1).astype(np.float32)
    rng = np.random.default_rng(seed)
    best = None
    n = len(P)
    for _ in range(260):
        i, j = rng.integers(0, n, 2)
        d = P[j] - P[i]; L = float(np.hypot(*d))
        if L < 40:
            continue
        u = d / L; nrm = np.array([-u[1], u[0]], np.float32)
        rel = P - P[i]
        inl = np.abs(rel @ nrm) <= 2.2
        if inl.sum() < 40:
            continue
        t = np.sort(rel[inl] @ u)
        # the longest stretch of the line with no hole longer than `gap` (a hand or the body may cover part of it)
        cut = np.where(np.diff(t) > gap)[0]
        starts = np.concatenate([[0], cut + 1]); ends = np.concatenate([cut, [len(t) - 1]])
        k = int(np.argmax(t[ends] - t[starts]))
        t0, t1 = float(t[starts[k]]), float(t[ends[k]])
        fill = (ends[k] - starts[k] + 1) / max(1.0, t1 - t0)       # thin pixels per px of length: a staff is dense
        score = (t1 - t0) * min(1.0, fill / 2.0)
        if best is None or score > best[0]:
            best = (score, P[i].copy(), u.copy(), t0, t1)
    if best is None or best[4] - best[3] < min_len:
        return None
    _, o, u, t0, t1 = best
    H, W = mask.shape

    def push(t, step):                               # walk outward while the silhouette goes on (the thick ornate head)
        miss = 0
        for _ in range(48):
            x, y = o + u * (t + step)
            xi, yi = int(round(x)), int(round(y))
            if not (0 <= xi < W and 0 <= yi < H):
                break
            if mask[max(0, yi - 1):yi + 2, max(0, xi - 1):xi + 2].any() and not body[yi, xi]:
                t += step; miss = 0
            else:
                miss += 1
                if miss > 2:
                    break
                t += step
        return t - step * miss

    t0, t1 = push(t0, -1.0), push(t1, 1.0)
    a, b = o + u * t0, o + u * t1
    by, bx = np.where(body)
    c = np.array([bx.mean(), by.mean()]) if len(bx) else np.array([W / 2, H / 2])
    if np.hypot(*(a - c)) < np.hypot(*(b - c)):
        a, b = b, a
    return float(a[0]), float(a[1]), float(b[0]), float(b[1])


def footfalls(frames, at=None):
    """A walk or run cycle → [[frame index, x of the foot], …]: the frames where a foot comes down.
    Read off the soles (the strip of body touching the ground): while a foot is planted it travels
    BACK under her, frame by frame; when the leading edge of the footprint suddenly jumps FORWARD,
    the other foot has just landed in front. The game puts a dust puff there (anim.js), which also
    hides the last pixel of foot placement."""
    n = len(frames)
    if n < 4:
        return []
    lead = []
    for f in frames:
        m = f.img[..., 3] > 0
        b = _dilate(_erode(m, 3), 3) & m
        ys = np.where(b.any(axis=1))[0]
        if not len(ys):
            lead.append(None); continue
        bot = int(ys.max()) + 1
        xs = np.where(b[max(0, bot - 6):bot].any(axis=0))[0]
        lead.append(int(round(f.x + xs.max())))
    known = [v for v in lead if v is not None]
    if len(known) < 4:
        return []
    lead = [v if v is not None else known[0] for v in lead]
    if at is not None:                               # the frames are given (an override): only the foot position is read
        return [[int(i), lead[int(i) % n]] for i in at]
    thr = max(16, 0.2 * (max(lead) - min(lead)))
    out, gap = [], max(2, n // 5)
    for i in range(n):
        if lead[i] - lead[i - 1] >= thr:
            if out and (i - out[-1][0]) % n < gap:       # still the same foot coming down
                out[-1][1] = max(out[-1][1], lead[i]); continue
            out.append([i, max(lead[i], lead[(i + 1) % n])])
    if len(out) > 1 and (out[0][0] - out[-1][0]) % n < gap:
        out.pop(0)
    return out
