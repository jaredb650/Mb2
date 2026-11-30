#!/usr/bin/env python3
"""
Mindless Brawler II — Automated Sprite Normalizer & Optimizer
Ingests original MindlessBrawler sprite sheets + sprites.json + portraits,
performs build-time HSV/RGB green-screen keying, border anti-fringe despill,
color grading bake, lossless empty-margin cropping (preserving exact foot &
center anchors), compact atlas repacking, and lossless WebP export.
"""
import json
import math
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
import numpy as np

SRC_ROOT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/mb1_src'
DST_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DST_SPRITES = os.path.join(DST_ROOT, 'assets', 'sprites')
DST_PORTRAITS = os.path.join(DST_ROOT, 'assets', 'portraits')

os.makedirs(DST_SPRITES, exist_ok=True)
os.makedirs(DST_PORTRAITS, exist_ok=True)


def key_and_grade(arr_rgba, tint, bright, contrast, sat):
    """Chroma-key green background, remove edge fringe, despill, and bake color grading."""
    arr = arr_rgba.astype(np.float32)
    r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]

    # Detect whether this sheet uses a green-screen background (check corners & border)
    h, w = a.shape
    border_a = np.concatenate([a[0, :], a[-1, :], a[:, 0], a[:, -1]])
    border_r = np.concatenate([r[0, :], r[-1, :], r[:, 0], r[:, -1]])
    border_g = np.concatenate([g[0, :], g[-1, :], g[:, 0], g[:, -1]])
    border_b = np.concatenate([b[0, :], b[-1, :], b[:, 0], b[:, -1]])
    green_border = (border_a > 200) & (border_g > 80) & (border_g > border_r * 1.2) & (border_g > border_b * 1.2)
    has_greenscreen = float(np.mean(green_border)) > 0.25

    if has_greenscreen:
        # Primary green-screen cutout
        bg = (g > 72.0) & (g > r * 1.18) & (g > b * 1.18)
        a = np.where(bg, 0.0, a)

        # 1px fringe cleanup around transparent background
        trans = a < 10.0
        adj = np.zeros_like(trans)
        adj[1:, :] |= trans[:-1, :]
        adj[:-1, :] |= trans[1:, :]
        adj[:, 1:] |= trans[:, :-1]
        adj[:, :-1] |= trans[:, 1:]

        mx = np.maximum(r, b)
        fringe_cut = adj & (~trans) & (g > 55.0) & (g > mx * 1.12) & ((g - mx) > 14.0)
        a = np.where(fringe_cut, 0.0, a)

        # Despill remaining foreground green rim
        g = np.minimum(g, mx)
    else:
        # Already transparent RGBA: gently clean any faint green spill on semi-transparent edges
        mx = np.maximum(r, b)
        edge_green = (a > 0) & (a < 250) & (g > mx + 12.0)
        g = np.where(edge_green, mx, g)
        # Also kill stray near-invisible alpha specks
        a = np.where(a < 16.0, 0.0, a)

    # Bake tint, brightness, contrast, saturation (exact match to original formula)
    br = float(bright) if bright is not None else 1.0
    tr, tg, tb = (float(tint[0]), float(tint[1]), float(tint[2])) if tint else (1.0, 1.0, 1.0)
    c100 = float(contrast) if contrast else 0.0
    sv = float(sat) if sat is not None else 1.0
    adj_color = (tint is not None) or (br != 1.0) or (c100 != 0.0) or (sv != 1.0)

    if adj_color:
        r = np.minimum(255.0, r * tr * br)
        g = np.minimum(255.0, g * tg * br)
        b = np.minimum(255.0, b * tb * br)
        if c100 != 0.0:
            C = c100 * 2.55
            cf = (259.0 * (C + 255.0)) / (255.0 * (259.0 - C))
            r = cf * (r - 128.0) + 128.0
            g = cf * (g - 128.0) + 128.0
            b = cf * (b - 128.0) + 128.0
        if sv != 1.0:
            gy = 0.299 * r + 0.587 * g + 0.114 * b
            r = gy + (r - gy) * sv
            g = gy + (g - gy) * sv
            b = gy + (b - gy) * sv

    out = np.empty((h, w, 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(np.round(r), 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(np.round(g), 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(np.round(b), 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(np.round(a), 0, 255).astype(np.uint8)
    # Zero RGB on fully transparent pixels for dramatically better WebP compression
    zero_mask = out[:, :, 3] == 0
    out[zero_mask, 0] = 0
    out[zero_mask, 1] = 0
    out[zero_mask, 2] = 0
    return out


def build_steps(sh):
    nf = int(sh.get('frames') or 1)
    if sh.get('order'):
        steps = []
        for e in sh['order']:
            if isinstance(e, (int, float)):
                steps.append({'cell': int(e)})
            else:
                steps.append(dict(e))
        return steps

    start = int(sh.get('start') or 0)
    excl = set(sh.get('exclude') or [])
    base = [i for i in range(nf) if i not in excl]
    loop = sh.get('loop')
    if loop and int(loop.get('times', 1)) > 1:
        fr_from = int(loop.get('from', 0))
        fr_to = int(loop.get('to', 0))
        if fr_to >= fr_from:
            seg = [i for i in base if fr_from <= i <= fr_to]
            if seg:
                head = [i for i in base if i < fr_from]
                tail = [i for i in base if i > fr_to]
                base = head + seg * int(loop['times']) + tail

    cells_map = sh.get('cells') or {}
    steps = []
    for fr in base:
        c = cells_map.get(str(fr))
        s = {'cell': start + fr}
        if c:
            for k in ('dx', 'dy', 'ds', 'flip'):
                if c.get(k):
                    s[k] = c[k]
        steps.append(s)
    return steps if steps else [{'cell': start}]


def process_sheet(task):
    cid, key, sh, gcfg = task
    src_rel = sh.get('src')
    if not src_rel:
        return cid, key, None
    src_path = os.path.join(SRC_ROOT, src_rel)
    if not os.path.exists(src_path):
        print(f'  [WARN] Missing {cid}.{key}: {src_rel}')
        return cid, key, None

    im = Image.open(src_path).convert('RGBA')
    arr = np.array(im)

    tint = sh.get('tint') if sh.get('tint') is not None else gcfg.get('tint')
    bright = sh.get('bright') if sh.get('bright') is not None else gcfg.get('bright')
    contrast = sh.get('contrast') if sh.get('contrast') is not None else gcfg.get('contrast')
    sat = sh.get('sat') if sh.get('sat') is not None else gcfg.get('sat')

    cleaned = key_and_grade(arr, tint, bright, contrast, sat)
    img_h, img_w = cleaned.shape[:2]

    cw = int(sh.get('cw') or gcfg.get('cellW') or 161)
    ch = int(sh.get('ch') or gcfg.get('cellH') or 240)
    cols = int(sh.get('cols') or max(1, img_w // cw))
    scale = float(sh.get('scale') if sh.get('scale') is not None else (gcfg.get('scale') if gcfg.get('scale') is not None else 1.0))
    offX = float(sh.get('offX') if sh.get('offX') is not None else (gcfg.get('offX') or 0.0))
    offY = float(sh.get('offY') if sh.get('offY') is not None else (gcfg.get('offY') or 0.0))

    steps = build_steps(sh)
    used_cells = []
    seen = set()
    for st in steps:
        cidx = int(st['cell'])
        if cidx not in seen:
            seen.add(cidx)
            used_cells.append(cidx)
    wind_frame = sh.get('windFrame')
    if wind_frame is not None and int(wind_frame) not in seen:
        used_cells.append(int(wind_frame))
        seen.add(int(wind_frame))

    # Extract each unique cell
    extracted = []
    for cidx in used_cells:
        sx = (cidx % cols) * cw
        sy = (cidx // cols) * ch
        cell_arr = np.zeros((ch, cw, 4), dtype=np.uint8)
        ex = min(img_w, sx + cw)
        ey = min(img_h, sy + ch)
        if sx < img_w and sy < img_h and ex > sx and ey > sy:
            cell_arr[:ey - sy, :ex - sx] = cleaned[sy:ey, sx:ex]
        extracted.append(cell_arr)

    # Compute tight union bounding box across all used cells (unless flip/flipY/ds is used)
    has_special_xform = bool(sh.get('flipY')) or any(st.get('flip') or st.get('ds') for st in steps)
    if not has_special_xform and extracted:
        union_alpha = np.zeros((ch, cw), dtype=bool)
        for ca in extracted:
            union_alpha |= (ca[:, :, 3] > 8)
        ys, xs = np.where(union_alpha)
        if len(xs) > 0 and len(ys) > 0:
            bx0 = max(0, int(xs.min()) - 2)
            by0 = max(0, int(ys.min()) - 2)
            bx1 = min(cw, int(xs.max()) + 3)
            by1 = min(ch, int(ys.max()) + 3)
            new_cw = bx1 - bx0
            new_ch = by1 - by0
            # Exact screen-space anchor preservation
            offX = round(offX + ((bx0 + bx1) / 2.0 - cw / 2.0) * scale, 2)
            offY = round(offY - (ch - by1) * scale, 2)
            extracted = [ca[by0:by1, bx0:bx1] for ca in extracted]
            cw, ch = new_cw, new_ch

    # Pack compactly into a clean WebP sprite sheet
    n_cells = len(extracted)
    out_cols = min(n_cells, 8) if n_cells > 0 else 1
    out_rows = max(1, math.ceil(n_cells / out_cols))
    atlas = np.zeros((out_rows * ch, out_cols * cw, 4), dtype=np.uint8)
    cell_remap = {}
    for idx, (orig_cidx, ca) in enumerate(zip(used_cells, extracted)):
        r_i = idx // out_cols
        c_i = idx % out_cols
        atlas[r_i * ch:(r_i + 1) * ch, c_i * cw:(c_i + 1) * cw] = ca
        cell_remap[orig_cidx] = idx

    char_dir = os.path.join(DST_SPRITES, cid)
    os.makedirs(char_dir, exist_ok=True)
    out_name = f'{key}.webp'
    out_path = os.path.join(char_dir, out_name)
    Image.fromarray(atlas, mode='RGBA').save(out_path, format='WEBP', lossless=True, method=4)

    # Remap steps
    new_steps = []
    for st in steps:
        ns = {'cell': cell_remap[int(st['cell'])]}
        if st.get('dx'): ns['dx'] = st['dx']
        if st.get('dy'): ns['dy'] = st['dy']
        if st.get('ds'): ns['ds'] = st['ds']
        if st.get('flip'): ns['flip'] = True
        new_steps.append(ns)

    entry = {
        'src': f'assets/sprites/{cid}/{out_name}',
        'cols': out_cols,
        'cw': cw,
        'ch': ch,
        'fps': sh.get('fps', 18),
        'mode': sh.get('mode', 'loop'),
        'scale': round(scale, 4),
        'offX': round(offX, 2),
        'offY': round(offY, 2),
        'steps': new_steps,
    }
    if sh.get('faceLeft') is not None:
        entry['faceLeft'] = bool(sh['faceLeft'])
    if sh.get('flipY'):
        entry['flipY'] = True
    if sh.get('snap'):
        entry['snap'] = True
    if wind_frame is not None:
        entry['windFrame'] = cell_remap[int(wind_frame)]

    return cid, key, entry


def import_portraits():
    out = {}
    for cid in ['brawler', 'vesper', 'xamora', 'giiiooo', 'blackwill']:
        src = os.path.join(SRC_ROOT, 'assets', 'portraits', f'{cid}.png')
        if not os.path.exists(src):
            continue
        im = Image.open(src).convert('RGBA')
        w, h = im.size
        # Center-top square crop so character face is framed nicely
        side = min(w, h)
        x0 = (w - side) // 2
        y0 = 0
        im = im.crop((x0, y0, x0 + side, y0 + side))
        im = im.resize((192, 192), Image.LANCZOS)
        dst = os.path.join(DST_PORTRAITS, f'{cid}.webp')
        im.save(dst, format='WEBP', quality=92, method=4)
        out[cid] = f'assets/portraits/{cid}.webp'
        print(f'  Portrait {cid}: {os.path.getsize(dst)//1024} KB')
    return out


def main():
    with open(os.path.join(SRC_ROOT, 'assets', 'sprites', 'sprites.json'), 'r') as f:
        src_data = json.load(f)

    print('Importing high-res portraits...')
    portraits = import_portraits()

    tasks = []
    manifest = {
        'version': 2,
        'portraits': portraits,
        'characters': {},
    }

    for cid, cdata in src_data.get('characters', {}).items():
        gcfg = cdata.get('global') or {}
        manifest['characters'][cid] = {
            'artFacesLeft': bool(gcfg.get('artFacesLeft', False)),
            'sheets': {},
        }
        for key, sh in (cdata.get('sheets') or {}).items():
            tasks.append((cid, key, sh, gcfg))

    print(f'Normalizing {len(tasks)} sprite sheets across 5 characters...')
    done = 0
    total_bytes = 0
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 4)) as ex:
        for cid, key, entry in ex.map(process_sheet, tasks):
            done += 1
            if entry:
                manifest['characters'][cid]['sheets'][key] = entry
                total_bytes += os.path.getsize(os.path.join(DST_ROOT, entry['src']))
            if done % 40 == 0 or done == len(tasks):
                print(f'  Processed {done}/{len(tasks)} sheets ({total_bytes / 1048576:.1f} MB total)...')

    manifest_path = os.path.join(DST_SPRITES, 'manifest.json')
    with open(manifest_path, 'w') as f:
        json.dump(manifest, f, separators=(',', ':'))

    print(f'Done! Manifest written to {manifest_path}')
    print(f'Total optimized WebP sprite size: {total_bytes / 1048576:.1f} MB (down from 206.5 MB raw!)')


if __name__ == '__main__':
    main()
