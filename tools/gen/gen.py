#!/usr/bin/env python3
"""
gen.py — make new sprite animations with an image-to-video model and wire them into the game.

Everything is driven by a job file, tools/gen/jobs/<char>.json:

  {
    "bg": "green",                         key colour behind the sprite (green | magenta | blue)
    "suffix": "…",                         text appended to every prompt (camera / style rules)
    "clips": {                             one generated video each
      "fall": { "start": "idle:0",         START FRAME: <animation>[:frame] of the character's own
                "ox": 0.5, "lift": 0,      baked sprites; ox = where the feet sit across the canvas
                "duration": 3,             (0..1), lift = world px off the floor (air poses)
                "prompt": "…" } },
    "anims": {                             one game animation each, cut from a clip
      "fallheavy": { "clip": "fall", "from": 0.08, "to": 0.6, "frames": 8 },
      "downed":    { "clip": "fall", "pick": [50, 72], "mode": "loop", "fps": 2 },
      "getup":     { "clip": "fall", "from": 0.05, "to": 0.6, "frames": 8, "reverse": true } }
  }

Because a clip starts from the game's own art at a known scale and position, the result needs no
hand-scaling or hand-alignment: ingest writes the sheet + its entry in tools/bake/gen.json (which
the bake merges over prior.json), the bake locks it to the floor and to the idle stance, and the
animation controller picks it up by key.

A clip is a VIDEO by default. Give it "kind": "sheet" to have an image model draw the whole
animation as ONE sprite-sheet image instead: cell 0 is the reference pose (it calibrates the
scale), "frames" describes the other cells. About 5 cents instead of 15-40, and crisper; there
are no in-betweens, so use it for moves that read as a few strong poses. Optional: "quality"
(low | medium | high), "anchor" (feet | back | front | center).

      "upknee": { "kind": "sheet", "start": "idle:0", "cols": 3, "rows": 2,
                  "prompt": "a rising knee strike…",
                  "frames": ["guard, weight shifting back", "knee driving up", "…"] }

Its animations pick CELLS instead of video frames:  "upshot": { "clip": "upknee", "pick": [0,1,2,3,4,5] }

  gen.py run <char> [--only clip,clip] [--regen] [--budget 1.0]
        generate any clip that has no video yet (fal.ai, needs FAL_KEY or FAL_KEY_FILE), then
        re-cut every animation from the job file. Finish with:  python3 tools/bake/bake.py --char <char>
  gen.py cut <char>                       re-cut all animations from the clips already on disk
  gen.py start <char> <anim[:frame]> out.png [--ox 0.5] [--lift 0] [--bg green]
  gen.py preview out.png <n> clip.mp4 …   filmstrip of clips, for choosing frames
"""
import argparse, base64, io, json, os, subprocess, sys, tempfile, time, urllib.request
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
ATLAS = os.path.join(ROOT, 'assets', 'atlas')
GEN_JSON = os.path.join(ROOT, 'tools', 'bake', 'gen.json')
SHEETS = os.path.join(HERE, 'sheets')
CLIPS = os.path.join(HERE, 'clips')
JOBS = os.path.join(HERE, 'jobs')

CANVAS = 960            # start-frame canvas (square)
WORLD = 480             # world px shown across that canvas → 2 canvas px per world px
FLOOR = 0.84            # floor line, as a fraction of canvas height
BG = {'green': (0, 212, 3), 'magenta': (255, 0, 255), 'blue': (0, 60, 255)}

MODEL = 'xai/grok-imagine-video/image-to-video'     # the model family the original sheets came from
PRICE_PER_SEC = 0.07                                # 720p; used only for the budget guard
SHEET_MODEL = 'openai/gpt-image-2/edit'             # image model for "kind": "sheet" clips
SHEET_PRICE = {'low': 0.018, 'medium': 0.054, 'high': 0.178}   # fal's listed per-image cost at this size (budget guard)
SHEET_SIZE = (1536, 1024)
SHEET_CELL = 640                                    # each extracted pose is re-seated in a square cell this big


# ───────────────────────── start frames ─────────────────────────

def load_atlas(cid):
    m = json.load(open(os.path.join(ATLAS, cid + '.json')))
    pages = [Image.open(os.path.join(ATLAS, p)).convert('RGBA') for p in m['pages']]
    return m, pages


def start_frame(cid, anim, ox=0.5, lift=0, bg='green', flip=False):
    m, pages = load_atlas(cid)
    key, _, fi = anim.partition(':')
    ids = m['anims'][key]['f']
    pg, x, y, w, h, ax, ay = m['frames'][ids[int(fi or 0) % len(ids)]]
    spr = pages[pg].crop((x, y, x + w, y + h))
    if flip:
        spr = spr.transpose(Image.FLIP_LEFT_RIGHT); ax = -(ax + w)
    k = CANVAS // WORLD
    spr = spr.resize((w * k, h * k), Image.NEAREST)
    cv = Image.new('RGBA', (CANVAS, CANVAS), BG[bg] + (255,))
    cv.alpha_composite(spr, (int(CANVAS * ox) + ax * k, int(CANVAS * FLOOR) + (ay - lift) * k))
    return cv.convert('RGB')


# ───────────────────────── clip → sheet ─────────────────────────

def key_mask(rgb, bg):
    """True where a pixel is the key colour (tolerant of video compression)."""
    r, g, b = [rgb[..., i].astype(np.int32) for i in range(3)]
    if bg == 'green':
        return (g > 90) & (g > r * 1.25) & (g > b * 1.25)
    if bg == 'magenta':
        return (r > 110) & (b > 110) & (g < r * 0.62) & (g < b * 0.62)
    return (b > 110) & (b > r * 1.5) & (b > g * 1.35)


def cut_frame(frame, bg):
    """Video frame → RGBA with the key colour removed and its spill pulled off the rim."""
    rgb = np.asarray(frame.convert('RGB')).copy()
    k = key_mask(rgb, bg)
    g = k.copy()            # grow the key by one pixel: compression smears the backdrop into the outline
    g[1:] |= k[:-1]; g[:-1] |= k[1:]; g[:, 1:] |= k[:, :-1]; g[:, :-1] |= k[:, 1:]
    r, gg, b = [rgb[..., i].astype(np.int32) for i in range(3)]
    if bg == 'green':
        spill = gg > np.maximum(r, b)
        rgb[..., 1] = np.where(spill, np.maximum(r, b), gg).astype(np.uint8)
        tinted = (gg - np.maximum(r, b)) > 18
    elif bg == 'magenta':
        # the model lets a saturated backdrop bleed into dark or neutral details (chains, prints):
        # take the magenta component back out of everything that is left
        m = np.clip(np.minimum(r, b) - gg, 0, 255)
        rgb[..., 0] = (r - m).astype(np.uint8); rgb[..., 2] = (b - m).astype(np.uint8)
        tinted = m > 40
    else:
        tinted = (b - np.maximum(r, gg)) > 40
    alpha = np.where(k | (g & tinted), 0, 255).astype(np.uint8)
    return np.dstack([rgb, alpha])


def clip_frames(path):
    tmp = tempfile.mkdtemp(prefix='mb2gen_')
    subprocess.run(['ffmpeg', '-v', 'error', '-i', path, os.path.join(tmp, 'f%04d.png')], check=True)
    return [os.path.join(tmp, f) for f in sorted(os.listdir(tmp))]


def cut_sheet(img):
    """Image-model sheet → RGBA. Unlike video, the backdrop is one exact flat colour, so key by
    distance from it (measured off the border) instead of "anything greenish" — the character's
    own green or teal details survive. Only the anti-aliased rim against the backdrop is trimmed."""
    rgb = np.asarray(img.convert('RGB')).astype(np.int32)
    edge = np.concatenate([rgb[:6].reshape(-1, 3), rgb[-6:].reshape(-1, 3), rgb[:, :6].reshape(-1, 3), rgb[:, -6:].reshape(-1, 3)])
    bgc = np.median(edge, axis=0)
    d = np.sqrt(((rgb - bgc) ** 2).sum(-1))
    k = d < 48
    near = k.copy()
    near[1:] |= k[:-1]; near[:-1] |= k[1:]; near[:, 1:] |= k[:, :-1]; near[:, :-1] |= k[:, 1:]
    alpha = np.where(k | (near & (d < 105)), 0, 255).astype(np.uint8)
    return np.dstack([rgb.astype(np.uint8), alpha])


def components(mask):
    """8-connected labels by iterative max-propagation (numpy only; fine at low resolution)."""
    H, W = mask.shape
    lab = np.where(mask, np.arange(1, H * W + 1, dtype=np.int32).reshape(H, W), 0)
    while True:
        p = np.pad(lab, 1); m = lab.copy()
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                np.maximum(m, p[dy:dy + H, dx:dx + W], out=m)
        m[~mask] = 0
        if np.array_equal(m, lab):
            return lab
        lab = m


def sheet_cells(path, c, cid):
    """An image-model sprite sheet → one RGBA pose per grid cell, each re-seated in a square cell
    with its feet on the floor line, plus the sheet's scale (world px per sheet px).

    The model is asked to redraw the reference pose in cell 0, so the sheet's scale is read off
    that cell: its height against the known height of the sprite it was given. Poses are pulled
    out as blobs (assigned to the cell holding their centre), so a limb or weapon that strays
    over a cell line stays with its owner instead of being sliced. Blobs are found on a coarse,
    slightly grown mask so detached details (a halo, a thin staff) stay with their body."""
    cols, rows = c.get('cols', 3), c.get('rows', 2)
    im = cut_sheet(Image.open(path))
    H, W = im.shape[:2]
    q = 4
    hq, wq = H // q, W // q
    solid = (im[:hq * q, :wq * q, 3] > 0).reshape(hq, q, wq, q).any(axis=(1, 3))
    grown = solid.copy()
    for _ in range(3):                                          # bridge gaps up to ~24 sheet px
        g = grown.copy()
        g[1:] |= grown[:-1]; g[:-1] |= grown[1:]; g[:, 1:] |= grown[:, :-1]; g[:, :-1] |= grown[:, 1:]
        grown = g
    lab = components(grown)
    owner = {}
    for i in np.unique(lab[lab > 0]):
        ys, xs = np.where((lab == i) & solid)
        if len(ys) < 2:
            continue                                            # a lone stray block
        owner[i] = (min(rows - 1, int(ys.mean() * rows / hq)), min(cols - 1, int(xs.mean() * cols / wq)))
    full = np.zeros((H, W), np.int32)
    full[:hq * q, :wq * q] = np.repeat(np.repeat(lab, q, axis=0), q, axis=1)
    poses = []
    for r in range(rows):
        for cc in range(cols):
            mine = [i for i, o in owner.items() if o == (r, cc)]
            m = np.isin(full, mine) & (im[..., 3] > 0)
            if not m.any():
                poses.append(None); continue
            ys, xs = np.where(m)
            y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
            crop = im[y0:y1, x0:x1].copy(); crop[~m[y0:y1, x0:x1]] = 0
            poses.append(crop)
    ref = next((p for p in poses if p is not None), None)
    if ref is None:
        sys.exit(f'{path}: nothing found on the sheet')
    # scale: the reference sprite's known height / its height as drawn in the first cell
    m_, pages = load_atlas(cid)
    key, _, fi = c.get('start', 'idle:0').partition(':')
    world_h = m_['frames'][m_['anims'][key]['f'][int(fi or 0)]][4]
    scale = world_h / float(ref.shape[0])
    anchor = c.get('anchor', 'feet')
    out = []
    for p in poses:
        cell = np.zeros((SHEET_CELL, SHEET_CELL, 4), np.uint8)
        if p is not None:
            h, w = p.shape[:2]
            bx = np.where(p[int(h * 0.9):, :, 3] > 0)[1]        # the feet: where the pose meets the ground
            if not len(bx) or anchor == 'center':
                fx = w / 2
            elif anchor == 'back':                              # the rear foot stays where the idle stood
                fx = np.percentile(bx, 12)
            elif anchor == 'front':
                fx = np.percentile(bx, 88)
            else:
                fx = (bx.min() + bx.max()) / 2
            x = int(round(SHEET_CELL * 0.5 - fx)); y = int(SHEET_CELL * FLOOR) - h
            xs0, ys0 = max(0, -x), max(0, -y)
            xe, ye = min(w, SHEET_CELL - x), min(h, SHEET_CELL - y)
            if xe > xs0 and ye > ys0:
                cell[y + ys0:y + ye, x + xs0:x + xe] = p[ys0:ye, xs0:xe]
        out.append(cell)
    return out, scale


def ingest(cid, key, clip, o, bg='green', ox=0.5, lift=0, c=None):
    """Cut one game animation out of a clip. o = the job file's anim entry."""
    if clip.endswith('.png'):                    # an image-model sprite sheet: pick cells
        cells, scale = sheet_cells(clip, c or {}, cid)
        pick = [int(i) for i in o.get('pick', range(len(cells)))]
        sel = [cells[i] for i in pick if 0 <= i < len(cells) and cells[i][..., 3].any()]
        write_sheet(cid, key, sel, o, scale, 0.5, 0, air=bool(lift))
        print(f'  {cid}/{key}: {len(sel)} cells from {os.path.basename(clip)} {pick} (scale {scale:.3f})')
        return
    files = clip_frames(clip)
    n = len(files)
    if o.get('pick'):
        pick = [min(n - 1, max(0, int(i))) for i in o['pick']]
    else:
        lo, hi = int(o.get('from', 0.0) * (n - 1)), int(o.get('to', 1.0) * (n - 1))
        small = [np.asarray(Image.open(files[i]).convert('RGB').resize((120, 120)), np.int32) for i in range(lo, hi + 1)]
        keep = [0]          # drop frames that barely differ from the last kept one (the model idles at the ends of a clip)
        for i in range(1, len(small)):
            if np.abs(small[i] - small[keep[-1]]).mean() > o.get('mindiff', 1.2):
                keep.append(i)
        skip = o.get('skip', 0)
        keep = keep[skip:] if len(keep) > skip + 1 else keep
        want = min(o.get('frames', 10), len(keep))
        pick = sorted(set(lo + keep[int(round(i * (len(keep) - 1) / max(1, want - 1)))] for i in range(want)))
    sel = [cut_frame(Image.open(files[i]), bg) for i in pick]
    write_sheet(cid, key, sel, o, WORLD / float(sel[0].shape[1]), ox, lift)
    print(f'  {cid}/{key}: {len(sel)} frames from {os.path.basename(clip)} {pick}')


def write_sheet(cid, key, sel, o, scale, ox, lift, air=False):
    """Frames → tools/gen/sheets/<char>/<key>.png + its entry in tools/bake/gen.json."""
    if o.get('reverse'):
        sel = sel[::-1]
    if o.get('pingpong'):
        sel = sel + sel[-2:0:-1]
    H, W = sel[0].shape[:2]
    cols = min(len(sel), 8); rows = (len(sel) + cols - 1) // cols
    sheet = np.zeros((rows * H, cols * W, 4), np.uint8)
    for i, f in enumerate(sel):
        sheet[(i // cols) * H:(i // cols + 1) * H, (i % cols) * W:(i % cols + 1) * W] = f
    os.makedirs(os.path.join(SHEETS, cid), exist_ok=True)
    rel = f'{cid}/{key}.png'
    Image.fromarray(sheet, 'RGBA').save(os.path.join(SHEETS, rel), optimize=True)
    entry = {
        'src': 'gen:' + rel, 'cols': cols, 'rows': rows, 'cw': W, 'ch': H, 'start': 0, 'frames': len(sel),
        'fps': o.get('fps', 12), 'mode': o.get('mode', 'once'), 'scale': round(scale, 5),
        'offX': round((0.5 - ox) * W * scale, 2), 'offY': round((1 - FLOOR) * H * scale, 2),
    }
    if lift:                                    # an AIR clip: the start pose's feet are the fighter's feet,
        entry['v'] = 'exact'; entry['dy'] = lift   # so keep its drawn height (a weapon may hang below)
    if air:
        entry['v'] = 'airfeet'                  # air poses from a sheet: lowest point on the feet line
    data = json.load(open(GEN_JSON)) if os.path.exists(GEN_JSON) else {}
    data.setdefault(cid, {})[key] = entry
    json.dump(data, open(GEN_JSON, 'w'), indent=1, sort_keys=True)


# ───────────────────────── fal.ai ─────────────────────────

def fal_key():
    k = os.environ.get('FAL_KEY')
    if not k and os.environ.get('FAL_KEY_FILE'):
        k = open(os.environ['FAL_KEY_FILE']).read().strip()
    if not k:
        sys.exit('set FAL_KEY or FAL_KEY_FILE to generate clips')
    return k


def fal_call(url, key, body=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Key ' + key, 'Content-Type': 'application/json'},
                                 method='POST' if body is not None else 'GET')
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def generate(cid, name, c, job, key):
    img = start_frame(cid, c.get('start', 'idle:0'), c.get('ox', 0.5), c.get('lift', 0), job.get('bg', 'green'), c.get('flip', False))
    buf = io.BytesIO(); img.save(buf, 'PNG')
    body = {
        'prompt': c['prompt'].strip() + ' ' + job.get('suffix', ''), 'image_url': 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode(),
        'duration': c.get('duration', 2), 'resolution': '720p', 'aspect_ratio': '1:1',
    }
    sub = fal_call('https://queue.fal.run/' + MODEL, key, body)
    return sub['status_url'], sub['response_url']


def generate_sheet(cid, name, c, job, key):
    """One image-model call that draws the whole animation as a grid of poses."""
    img = start_frame(cid, c.get('start', 'idle:0'), 0.5, c.get('lift', 0), job.get('bg', 'green'), c.get('flip', False))
    buf = io.BytesIO(); img.save(buf, 'PNG')
    cols, rows = c.get('cols', 3), c.get('rows', 2)
    n = cols * rows
    steps = c.get('frames')
    listing = (' Frames in order: ' + ' '.join(f'{i + 1}) {t}.' for i, t in enumerate(['exactly the reference pose, unchanged'] + list(steps)[:n - 1]))) if steps else ''
    bgname = job.get('bg', 'green')
    prompt = (f'Create a 2D pixel art fighting game sprite sheet: a grid of {cols} columns by {rows} rows, {n} equally sized frames, '
              f'read left to right then top to bottom, on a flat solid {bgname} background. It shows the SAME character as the reference image '
              f'performing this animation: {c["prompt"].strip()}{listing} Frame 1 is exactly the reference pose. '
              f'Keep the character exactly the same size, proportions, outfit, colours and pixel-art style in every frame, side view facing right, '
              f'feet on the same baseline within a row, each pose fully inside its own cell with empty {bgname} space around it. '
              f'No borders, no grid lines, no text, no numbers, no shadows, no background scenery.')
    body = {'prompt': prompt, 'image_urls': ['data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()],
            'image_size': {'width': SHEET_SIZE[0], 'height': SHEET_SIZE[1]}, 'quality': c.get('quality', 'medium'),
            'background': 'opaque', 'output_format': 'png', 'num_images': 1}
    sub = fal_call('https://queue.fal.run/' + SHEET_MODEL, key, body)
    return sub['status_url'], sub['response_url']


def clip_path(cid, name, c):
    return os.path.join(CLIPS, cid, name + ('.png' if c.get('kind') == 'sheet' else '.mp4'))


def cmd_run(a):
    job = json.load(open(os.path.join(JOBS, a.char + '.json')))
    os.makedirs(os.path.join(CLIPS, a.char), exist_ok=True)
    only = set(a.only.split(',')) if a.only else None
    todo = [n for n in job['clips'] if (only is None or n in only) and (a.regen or not os.path.exists(clip_path(a.char, n, job['clips'][n])))]
    cost = sum(SHEET_PRICE.get(job['clips'][n].get('quality', 'medium'), 0.06) if job['clips'][n].get('kind') == 'sheet'
               else job['clips'][n].get('duration', 2) * PRICE_PER_SEC + 0.002 for n in todo)
    print(f'{len(todo)} clip(s) to generate, about ${cost:.2f}: {" ".join(todo) or "-"}')
    if cost > a.budget:
        sys.exit(f'over the --budget of ${a.budget:.2f}; raise it to proceed')
    if todo:
        key = fal_key()
        pending = {n: (generate_sheet if job['clips'][n].get('kind') == 'sheet' else generate)(a.char, n, job['clips'][n], job, key) for n in todo}
        t0 = time.time()
        while pending and time.time() - t0 < 900:
            time.sleep(6)
            for n, (status_url, response_url) in list(pending.items()):
                st = fal_call(status_url, key)
                if st.get('status') == 'COMPLETED':
                    try:
                        out = fal_call(response_url, key)
                        if 'images' in out:
                            urllib.request.urlretrieve(out['images'][0]['url'], clip_path(a.char, n, job['clips'][n]))
                            print(f'  sheet {n}: %dx%d' % Image.open(clip_path(a.char, n, job['clips'][n])).size)
                        else:
                            urllib.request.urlretrieve(out['video']['url'], clip_path(a.char, n, job['clips'][n]))
                            print(f'  clip {n}: {out["video"].get("width")}x{out["video"].get("height")} {out["video"].get("num_frames")}f')
                    except Exception as e:
                        print(f'  clip {n}: FAILED ({e})')
                    del pending[n]
                elif st.get('status') not in ('IN_QUEUE', 'IN_PROGRESS'):
                    print(f'  clip {n}: {st.get("status")}'); del pending[n]
        for n in pending:
            print(f'  clip {n}: still running after 15 min — run again later')
    cmd_cut(a)


def cmd_cut(a):
    job = json.load(open(os.path.join(JOBS, a.char + '.json')))
    for key, o in job['anims'].items():
        c = job['clips'].get(o['clip'], {})
        path = clip_path(a.char, o['clip'], c)
        if os.path.exists(path):
            ingest(a.char, key, path, o, job.get('bg', 'green'), c.get('ox', 0.5), c.get('lift', 0), c)
        else:
            print(f'  {a.char}/{key}: waiting on clip {o["clip"]}')


def cmd_start(a):
    start_frame(a.char, a.anim, a.ox, a.lift, a.bg, a.flip).save(a.out); print(a.out)


def cmd_preview(a):
    rows = []
    for c in a.clips:
        fs = clip_frames(c)
        idx = [round(i * (len(fs) - 1) / (a.n - 1)) for i in range(a.n)]
        rows.append((os.path.basename(c), len(fs), [(i, Image.open(fs[i]).convert('RGB').resize((200, 200), Image.LANCZOS)) for i in idx]))
    sheet = Image.new('RGB', (200 * a.n, 200 * len(rows))); d = ImageDraw.Draw(sheet)
    for r, (name, total, frs) in enumerate(rows):
        for k, (i, im) in enumerate(frs):
            sheet.paste(im, (k * 200, r * 200)); d.text((k * 200 + 4, r * 200 + 4), str(i), fill=(255, 255, 0))
        d.text((4, r * 200 + 186), f'{name} ({total}f)', fill=(255, 255, 255))
    sheet.save(a.out); print(a.out, sheet.size)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('run'); r.add_argument('char'); r.add_argument('--only'); r.add_argument('--regen', action='store_true')
    r.add_argument('--budget', type=float, default=1.0); r.set_defaults(fn=cmd_run)
    c = sub.add_parser('cut'); c.add_argument('char'); c.set_defaults(fn=cmd_cut)
    s = sub.add_parser('start'); s.add_argument('char'); s.add_argument('anim'); s.add_argument('out')
    s.add_argument('--ox', type=float, default=0.5); s.add_argument('--lift', type=int, default=0)
    s.add_argument('--bg', default='green', choices=list(BG)); s.add_argument('--flip', action='store_true'); s.set_defaults(fn=cmd_start)
    p = sub.add_parser('preview'); p.add_argument('out'); p.add_argument('n', type=int); p.add_argument('clips', nargs='+'); p.set_defaults(fn=cmd_preview)
    a = ap.parse_args(); a.fn(a)


if __name__ == '__main__':
    main()
