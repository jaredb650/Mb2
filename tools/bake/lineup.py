"""QA: the tallest frame of several baked animations side by side (scale consistency check).
usage: lineup.py out.png zoom char key[:frameIdx] ..."""
import sys, json, os
from PIL import Image, ImageDraw
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'atlas'))
out, zoom, cid = sys.argv[1], float(sys.argv[2]), sys.argv[3]
m = json.load(open(os.path.join(ROOT, cid + '.json')))
pages = [Image.open(os.path.join(ROOT, p)).convert('RGBA') for p in m['pages']]
items = sys.argv[4:]
cw, ch, gy = 200, 250, 240
cv = Image.new('RGBA', (cw * len(items), ch), (36, 40, 54, 255)); d = ImageDraw.Draw(cv)
ref = None
for i, it in enumerate(items):
    key, _, fi = it.partition(':')
    ids = m['anims'][key]['f']
    fid = ids[int(fi)] if fi else max(ids, key=lambda j: m['frames'][j][4])
    pg, x, y, w, h, ax, ay = m['frames'][fid]
    im = pages[pg].crop((x, y, x + w, y + h))
    px, py = i * cw + 100 + ax, gy + ay
    cv.alpha_composite(im.crop((max(0, -px + i * cw), max(0, -py), w, h)), (max(i * cw, px), max(0, py)))
    if ref is None: ref = gy + ay
    d.text((i * cw + 3, 3), f'{key} h={h}', fill=(255, 235, 90, 255))
d.line([(0, ref), (cv.width, ref)], fill=(255, 70, 70, 255)); d.line([(0, gy), (cv.width, gy)], fill=(255, 70, 70, 255))
if zoom != 1: cv = cv.resize((int(cv.width * zoom), int(cv.height * zoom)), Image.NEAREST)
cv.convert('RGB').save(out); print(out, cv.size)
