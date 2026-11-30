#!/usr/bin/env python3
"""Hitbox-vs-art report: for every melee move, how far the ART reaches at its contact frames
versus how far the HITBOX reaches. A box that ends well short of a visibly extended limb (or
weapon) reads as "that clearly hit and didn't"; a box that pokes far past the art reads as a
phantom hit.  usage: hitfit.py [char ...]   (reads assets/atlas/*.json + tools/bake/moves.json)
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ATLAS = os.path.join(HERE, '..', '..', 'assets', 'atlas')
moves = json.load(open(os.path.join(HERE, 'moves.json')))
chars = sys.argv[1:] or [c for c in moves if os.path.exists(os.path.join(ATLAS, c + '.json'))]
for cid in chars:
    A = json.load(open(os.path.join(ATLAS, cid + '.json'))); fr = A['frames']
    rows = []
    for key, info in moves[cid].items():
        a = A['anims'].get(key)
        if not a:
            continue
        for m in info['moves']:
            hb = m.get('hb'); sy = (a.get('sync') or {}).get(m['name'])
            if not hb or not sy:
                continue
            c0, cm, c1 = sy[0], sy[1], sy[2]
            reach = max(fr[a['f'][i]][5] + fr[a['f'][i]][3] for i in range(c0, c1 + 1))
            top = min(fr[a['f'][i]][6] for i in range(c0, c1 + 1))
            rows.append((reach - (hb[0] + hb[2]), m['name'], hb, reach, top))
    rows.sort()
    print(f'== {cid}  (art reach − hitbox reach, px; negative = box pokes past the art)')
    for d, name, hb, reach, top in rows:
        flag = 'BOX LONG ' if d < -20 else ('ART LONG ' if d > 35 else '')
        if flag:
            print(f'  {flag}{name:14s} {d:+4d}   box x={hb[0]} w={hb[2]} (ends {hb[0]+hb[2]})  art ends {reach}  → suggest w={max(20, reach - 8 - hb[0])}')
