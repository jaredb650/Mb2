# Sprite overrides

`<char>.json` here is the only hand-authored sprite data in the project. Everything else
(scale, floor line, stance registration, hit-frame sync, packing) is computed by `bake.py`
from the original sheets + `prior.json` (the original game's hand-tuned sprite config).

```jsonc
{
  "drop": ["key"],                       // don't bake this animation at all
  "inherit": { "from": "xamora", "keys": ["idle", "walk"] },   // take whole animations (and that character's
                                         // overrides for them) from another character; this file still applies on top
  "truepixel": { "colors": 48, "from": ["idle"] },   // TRUE PIXEL: snap every frame to one shared palette.
                                         // "from" = build it from these animations only, colour-locking the rest
                                         // to them. Also "hue" (weight of hue vs brightness, 1.6), "defringe" (true)
  "sockets": { "staff": {}, "steps": ["walk", "run"] },
                                         // staff: find a long straight weapon in every frame and store its two ends
                                         // with the frame (far end first) for js/weaponfx.js
                                         // steps: mark the footfalls of these cycles (anim.steps) for footstep dust
  "sheets": {
    "<animKey>": {
      "scaleMul": 0.92,                  // resize the whole animation (fix a sheet drawn too big/small)
      "despeck": 60, "maxFrames": 28,    // drop detached blobs up to this many px (a flickering halo); frame cap
      "dx": 0, "dy": 0,                  // nudge the whole animation (world px, +x = forward, +y = down)
      "frames": [0, 1, 2, 2, 3],         // explicit play list of step indices: drop / repeat / reorder
      "exclude": [3], "order": [...],    // replace the prior's own frame selection; order entries may be
                                         // plain cell numbers or {cell, dx, dy, ds, flip}
      "v": "ground|airfeet|prior|exact",       // vertical anchoring (default by animation type). "airfeet" puts every
                                         // frame's lowest pixel on the feet line — pair it with "h": "feet"
                                         // if the sheet should still register its stance against idle
      "h": "feet|torso|prior",           // horizontal stabilisation (default by animation type)
      "fps": 12, "mode": "loop|once|boomerang",
      "tint": [0.8, 1, 1], "bright": 1.1, // colour-match a sheet to the rest (also "contrast", "sat")
      "sync": { "<moveName>": [first, peak, last] },   // force which frames are 'the hit'
      "from": { "key": "machete", "frames": [0], "bob": [0, 1, 1, 0], "split": 0.42 }
                                         // synthesize from another animation's frames;
                                         // bob = px the upper body sinks per frame (a breathing idle)
    }
  }
}
```

Re-bake one character:  `python3 tools/bake/bake.py --src /path/to/MindlessBrawler --char blackwill --qa /tmp/qa`
Inspect:  `tools/bake/strip.py`, `tools/bake/lineup.py`, the onion pages in the QA dir, and
`tools/dev/sheet.mjs` (frame-by-frame capture of the real game).
