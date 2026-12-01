# Generating new sprite animations

`gen.py` makes a new animation for any character and wires it into the game, with no
hand-scaling or hand-alignment. It has two ways to get the frames:

| | **Image sheet** (`"kind": "sheet"`) | **Video clip** (default) |
|---|---|---|
| Model (fal.ai) | `openai/gpt-image-2/edit` | `xai/grok-imagine-video/image-to-video` |
| Cost | ~$0.054 per animation at `medium` (~$0.018 at `low`) | ~$0.07 per second → $0.14–0.42 per clip |
| You get | 5 hand-posed key frames + the reference pose | 48–144 in-between frames to pick from |
| Best for | attacks, grabs, rolls, anything that reads as a few strong poses | long flowing motion: falls, get-ups, casts, loops |

**Use a sheet first.** It is 3–8× cheaper, the frames come back crisper than video frames, and
you say exactly which pose goes in which frame. Reach for video only when five poses are not
enough.

How it works: a clip is generated from a START FRAME cut out of the character's own baked
sprites (any frame of any animation), placed on a flat key-colour canvas at a known scale and
position. Because the clip starts from the game's own art, every frame of the result is already
at the right size and on the right floor line. `gen.py` then pulls frames from the clip, keys the
background, and registers the sheet in `tools/bake/gen.json`, which the bake merges over the
original sprite config. The bake does the rest (floor lock, stance registration, hit-frame sync)
and the animation controller picks the animation up by key.

## A whole character: `rig.py`

Animations made one at a time never quite agree on size or footing. `rig.py` makes a character
as one set. The sheet sent to the image model is a TEMPLATE: the same reference figure in every
cell, at one scale, standing on a magenta ground line over a centre tick. The model edits each
figure into its pose, so:

- scale is the template's scale (measured drift on XAMORA II: about 2–5% per sheet, against 16%
  between the old Xamora's animations);
- a planted foot stays where the figure stood, a hop is drawn above the line, a lunge is drawn
  away from the tick — and the cutter seats every cel by the line and tick, not its bounding box;
- air sheets use the character's own generated jump cel as their figure (`"ref": "@jump:5"`).

    python3 tools/gen/rig.py template xamora2 walk /tmp/t.png   # see the template + prompt
    FAL_KEY=… python3 tools/gen/rig.py run xamora2 --budget 3.5 # generate what is missing, cut, measure
    python3 tools/gen/rig.py cut xamora2                        # re-cut + re-measure (free)

Each sheet prints `ok` or `FAIL` with its size per cel, planted-foot slide and smallest
pose-to-pose overlap, and an onion-skin sheet goes to `tools/gen/qa/<char>/`. Treat the numbers
as a prompt to LOOK (a lunge legitimately moves its front foot; give that sheet a `slide`
allowance), not as the verdict. Then bake as usual, fit hitboxes with `tools/dev/hitgallery.mjs`,
and review the motion in `tools/dev/review.html`.

**Foot lock.** The model redraws each figure a few pixels off its mark, which reads as skating
feet. The cutter reads the soles in every cel, works out which foot stayed put (the one that moved
least; a lifting heel leaves the toe where it was) and slides the cel so that foot is where it was.
Small moves are cancelled in full, large ones are left alone as real steps, with a fade between
(`lockSoft` 6 / `lockHard` 14 px). Cycles and tumbles take `"footlock": "y"` (seat on the ground
only); `"footlock": false` turns it off for a sheet. The corrections are printed per sheet.
It also puts every cel's lowest body point on the floor line, however far off the model drew it
(it sometimes erases the line and floats the figure — Spear Rush hung 35 px up). Sheets where she
really leaves the ground (hops, falls, rolls) take `"ground": "near"`, which only snaps small gaps.

**Trace sheets (video motion, image-model drawing).** Video clips move well but draw badly (a staff
that turns into a glaive). A sheet with `"trace": "xamora:staffspin"` and `"traceFrames": [0, 1, …]`
puts those frames of an existing baked animation into cells 2… as POSE GUIDES — already at scale,
feet on the tick — and asks the model only to redraw each figure where it stands as the reference
character. Seven guides per sheet; a 28-frame animation is four sheets (about 29¢). Mark prepared
sheets `"draft": true` so `run` skips them until they are named with `--only`.
XAMORA II's Ring Smash (21 frames) and Crescent Slam (17) are made this way from the original
28-frame animations: the redraws came back clean on the first try in 6 of 7 sheets (one drew two
heads where the guides were motion-blurred; the prompt now says one head, one staff).

**Tween sheets (in-betweens for an animation she already has).** `"tween": {"sheet": "smite",
"keys": [1, 2, 3, 4]}` lays the cells out KEY, GHOST, KEY, GHOST…: each ghost is the key before and
the key after at half strength, and the model replaces it with one figure posed halfway. Only the
in-betweens are used (`"smite_tw1:2"` in an animation's `pick`); the keys in the game stay the
original cels. Expect about two usable in-betweens in three — the rest repeat a key or come back
as a double image — so LOOK at every one and leave the bad ones out of the pick. Remember to move
the move's forced `sync` frames when the pick grows. `"ghost": false` (a plain copy as the
placeholder) was tried and is worse: the model re-poses the keys too.

What we learned:
- 4×2 cells at 2048×1024 (7 new cels + the reference) is the sweet spot; ask for "even steps".
- Say which foot stays planted. Describe a walk/run as "in place over the tick" (the game moves her).
- Tell it what NOT to draw for effects the game draws itself (lightning, walls, opponents).
- Detached specks (her three-dot halo) come and go between cels, so the cutter drops them.
- Set a loop's `fps` from the art: stride length ÷ move speed = ticks per step, or the feet skate.

## Doing it

1. Describe the clips and the animations cut from them in `jobs/<char>.json` (format is at the
   top of `gen.py`; `jobs/xamora.json` is a full worked example of both kinds).
2. `FAL_KEY=… python3 tools/gen/gen.py run <char>` — generates every clip that has no file yet
   on fal.ai, then cuts all animations. It prints the estimated cost first, and a `--budget`
   guard (default $1) stops a run that would cost more than you allow. `--only a,b` limits it to
   named clips; `--regen` redoes one that exists.
3. Look at what came back before using it: open `clips/<char>/<clip>.png` for a sheet, or
   `python3 tools/gen/gen.py preview out.png 9 clips/<char>/<clip>.mp4 …` for a video. Then set
   `pick` (cells, or clip frames) or `from`/`to`/`frames` in the job file and re-run
   `gen.py cut <char>` (free — no generation).
4. `node tools/bake/export_moves.js && python3 tools/bake/bake.py --src <original repo> --char <char>`
5. Check it: `tools/bake/strip.py` for the baked frames and measured hit frames,
   `tools/dev/sheet.mjs` for the real game frame by frame.

`clips/` holds the generated videos and image sheets (the source of truth); `sheets/` is derived
from them and is not committed — `gen.py cut <char>` rebuilds it.

## Image sheets

    "clips": {
      "lunge": { "kind": "sheet", "start": "idle:0", "cols": 3, "rows": 2, "quality": "medium",
                 "prompt": "a fast lunging two-handed staff thrust. She steps forward and …",
                 "frames": ["crouching slightly, staff drawn back at her hip",
                            "front foot stepping forward, staff starting to push out",
                            "full extension: deep lunge, both arms straight, staff horizontal",
                            "holding the extended thrust",
                            "recovering upright, staff pulled halfway back"] } },
    "anims": { "dashpunch": { "clip": "lunge", "pick": [1, 2, 3, 2, 5], "fps": 14 } }

One call draws the whole animation as a 3×2 grid on a flat backdrop, with the character's own
baked sprite (`start`) as the reference image. Cell 0 is always that reference pose redrawn — it
is how the sheet's scale is measured (its height against the sprite's known height), so no scale
is ever typed in. `frames` describes cells 1…5; an animation's `pick` lists CELLS (repeats and
any order are fine, so a wind-up cell can double as recovery). `jobs/xamora.json` has seven
worked examples.

What the cutter does (`sheet_cells`): keys the backdrop by distance from its exact measured
colour (so the character's own green/teal details survive, unlike the video key), pulls each pose
out as a blob rather than slicing on the grid (a staff that crosses a cell line stays whole;
halos and other detached bits stay with their body), and re-seats every pose with its feet
centred on the floor line. `"anchor": "back" | "front" | "center"` on the clip changes which
part of the footprint is treated as the fighter's position.

More sheet options:

- `"refs": ["staffrise:3"]` sends extra baked frames as further reference images — existing key
  poses the new sheet must hit. That is how to add in-betweens AROUND original art: describe the
  last cell as "exactly the pose of the second reference image" and the wind-up cells lead into it.
- A `pick` entry may be `"othersheet:3"`: a cell borrowed from another sheet of the same
  character, rescaled to match. Xamora's extending thrust takes its wind-up and recovery from the
  normal lunge sheet and its long-staff cells from a wide 2×2 sheet.
- Use `"cols": 2, "rows": 2` when a pose needs room (a weapon three times its length). Cells are
  seated in a square big enough for the widest pose, so nothing is clipped.
- A run that dies does not pay twice: submitted jobs are remembered in
  `clips/<char>/.pending.json` and picked back up on the next `gen.py run`.

- `medium` is the right default. `low` keeps the poses but smears the pixel work (faces, trim);
  use it to test a prompt, not to ship. `high` costs as much as a video.
- Say what each frame is. A general description alone gives five near-identical poses.
- Props drop out of poses where they are awkward (the staff vanished from a crouch). Name the
  prop in the prompt AND in each frame ("staff in hand") and it stays.
- Crouched or lying poses sometimes come back a few percent small. Compare against the idle in
  `strip.py` and leave a shrunken cell out of `pick`.
- For anything done to an opponent (grabs, throws) say "no opponent is drawn".
- A sheet has no in-betweens, so the contact frame is whatever cell you drew for it. After
  baking, check the measured `sync` in `strip.py`; if the move's hitbox does not sit on the
  drawn limb/weapon, fix the hitbox (or force `sync` in `overrides/<char>.json`).

## What we learned (video clips)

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
