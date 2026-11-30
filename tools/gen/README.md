# Generating new sprite animations

`gen.py` makes a new animation for any character with an image-to-video model and wires it
into the game, with no hand-scaling or hand-alignment.

How it works: a clip is generated from a START FRAME cut out of the character's own baked
sprites (any frame of any animation), placed on a flat key-colour canvas at a known scale and
position. Because the clip starts from the game's own art, every frame of the result is already
at the right size and on the right floor line. `gen.py` then pulls frames from the clip, keys the
background, and registers the sheet in `tools/bake/gen.json`, which the bake merges over the
original sprite config. The bake does the rest (floor lock, stance registration, hit-frame sync)
and the animation controller picks the animation up by key.

## Doing it

1. Describe the clips and the animations cut from them in `jobs/<char>.json` (format is at the
   top of `gen.py`; `jobs/xamora.json` is a full worked example).
2. `FAL_KEY=… python3 tools/gen/gen.py run <char>` — generates every clip that has no video yet
   on fal.ai (`xai/grok-imagine-video/image-to-video`, about $0.07 per second of clip; a
   `--budget` guard stops a run that would cost more than you allow), then cuts all animations.
3. `python3 tools/gen/gen.py preview out.png 9 clips/<char>/<clip>.mp4 …` — look at the clip,
   then set `from`/`to`/`frames` or an explicit `pick` list of clip frames in the job file and
   re-run `gen.py cut <char>` (free — no generation).
4. `node tools/bake/export_moves.js && python3 tools/bake/bake.py --src <original repo> --char <char>`
5. Check it: `tools/bake/strip.py` for the baked frames and measured hit frames,
   `tools/dev/sheet.mjs` for the real game frame by frame.

`clips/` holds the generated videos (the source of truth); `sheets/` is derived from them and is
not committed — `gen.py cut <char>` rebuilds it.

## What we learned

- Prompt for a "2D pixel art fighting game sprite animation", describe ONE action in plain
  physical terms, and end with: fixed side-view camera, no zoom, same size, same outfit, feet on
  the same ground line, no shadows/objects/text. The job files' `suffix` carries that boilerplate.
- "…then returns to her starting stance" gets you recovery frames. Models often ignore it for
  fast moves (a jab stays extended) — repeat early frames in reverse with a `pick` list instead.
- Pick the key colour per character. The model lets a saturated backdrop bleed into dark or
  neutral details: on green, a black shirt's white print came back green (and was keyed out).
  Magenta + the built-in de-spill is safer for dark characters; green is fine for bright ones.
- Air moves: start from an air pose with `lift` so there is room below the feet; the bake then
  keeps the drawn height, so a weapon can hang below the feet line into the hitbox.
- Exaggerating words get exaggerated literally ("enormous haymaker" produced a fist the size of
  his torso). Describe the motion, not the intensity.
- Look at every clip before using it: expect the occasional off-colour weapon or dropped prop,
  and drop those frames with `pick`.
