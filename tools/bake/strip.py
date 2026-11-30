"""QA: lay out baked animation frames (from the atlas) in a row, with floor line + origin tick.
usage: strip.py out.png zoom char:key[:step] [char:key ...]   (one row per item)"""
import sys, json, os
from PIL import Image, ImageDraw
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'atlas'))
_cache = {}
def load(cid):
    if cid not in _cache:
        m = json.load(open(os.path.join(ROOT, cid + '.json')))
        _cache[cid] = (m, [Image.open(os.path.join(ROOT, p)).convert('RGBA') for p in m['pages']])
    return _cache[cid]
def main():
    out, zoom, items = sys.argv[1], float(sys.argv[2]), sys.argv[3:]
    cw, ch, gy, ox, maxn = int(os.environ.get('CW', 250)), int(os.environ.get('CH', 250)), int(os.environ.get('GY', 225)), int(os.environ.get('OX', 105)), int(os.environ.get('MAXN', 14))
    rows = []
    for it in items:
        parts = it.split(':'); cid, key = parts[0], parts[1]; step = int(parts[2]) if len(parts) > 2 else 0
        m, pages = load(cid); a = m['anims'][key]; ids = a['f']
        st = step or max(1, -(-len(ids) // maxn))
        rows.append((cid, key, a, ids[::st], st, m, pages))
    W = cw * max(len(r[3]) for r in rows); H = ch * len(rows)
    cv = Image.new('RGBA', (W, H), (36, 40, 54, 255)); d = ImageDraw.Draw(cv)
    for r, (cid, key, a, ids, st, m, pages) in enumerate(rows):
        for i, fi in enumerate(ids):
            pg, x, y, w, h, ax, ay = m['frames'][fi]
            im = pages[pg].crop((x, y, x + w, y + h))
            px, py = i * cw + ox + ax, r * ch + gy + ay
            sx, sy = max(0, -px), max(0, r * ch - py)
            cv.alpha_composite(im.crop((sx, sy, w, h)) if (sx or sy) else im, (max(0, px), max(r * ch, py)))
            d.line([(i * cw + ox, r * ch + gy - 5), (i * cw + ox, r * ch + gy + 5)], fill=(90, 255, 90, 255))
            d.text((i * cw + 3, r * ch + 14), str(i * st), fill=(255, 235, 90, 255))
        d.line([(0, r * ch + gy), (W, r * ch + gy)], fill=(255, 70, 70, 255))
        sync = a.get('sync'); d.text((3, r * ch + 2), f'{cid}/{key} n={len(a["f"])} fps={a["fps"]} {a["mode"]} {"sync="+json.dumps(sync) if sync else ""}', fill=(255, 235, 90, 255))
    if zoom != 1: cv = cv.resize((int(W * zoom), int(H * zoom)), Image.NEAREST if zoom >= 1 else Image.LANCZOS)
    cv.convert('RGB').save(out); print(out, cv.size)
main()
