#!/usr/bin/env python3
"""Normalise the character portraits to square 256px WebP (assets/portraits/<id>.webp).
usage: portraits.py /path/to/MindlessBrawler"""
import sys, os
from PIL import Image
SRC = os.path.join(sys.argv[1], 'assets', 'portraits')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'portraits')
# some portraits were exported with a baked-in bevel frame — crop it off so every card matches
INSET = {'blackwill': 0.035, 'giiiooo': 0.035}
for name in sorted(os.listdir(SRC)):
    cid, ext = os.path.splitext(name)
    if ext.lower() != '.png' or cid.startswith('locked'):
        continue
    im = Image.open(os.path.join(SRC, name)).convert('RGB')
    k = INSET.get(cid, 0)
    if k:
        w, h = im.size
        im = im.crop((int(w * k), int(h * k), int(w * (1 - k)), int(h * (1 - k))))
    im = im.resize((256, 256), Image.LANCZOS)
    im.save(os.path.join(OUT, cid + '.webp'), 'WEBP', quality=90, method=6)
    print(cid, os.path.getsize(os.path.join(OUT, cid + '.webp')))
