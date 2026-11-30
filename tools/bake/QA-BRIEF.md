# Sprite QA brief (one character)

You are polishing ONE character's baked sprites for "Mindless Brawler II" (read CLAUDE.md first). The original game drew AI-generated sheets with hand-nudged offsets and it looked
glitchy; this project replaces that with an automatic bake (tools/bake/bake.py) that resamples every frame
to one pixel density, snaps feet to one floor line, registers planted stances against the idle pose, and
measures which art frames are "the hit" for each move. Your job is the human-eye pass the automation can't
do: look at every animation of your character and fix what is still wrong, using ONLY the overrides file.

## File ownership
- You may create/edit ONLY: `tools/bake/overrides/<CHAR>.json` (see tools/bake/overrides/README.md for the
  format) and scratch files under your own temp dir. Re-baking writes `assets/atlas/<CHAR>*` — that is
  expected and yours.
- Do NOT edit bake.py, sheetlib.py, any js/ file, index.html, or other characters' files. No git commands
  that change state. If something needs a code change (bake pipeline bug, animation controller issue,
  missing alias, wrong move timing), write it down precisely for your final report instead.

## Tools
- Source sheets: a checkout of the original game, https://github.com/jaredb650/MindlessBrawler
  (`<SRC>` below; `tools/bake/prior.json` is its hand-tuned sprite config: which cells
  each animation uses, per-sheet scale, per-cell nudges).
- Re-bake: `python3 tools/bake/bake.py --src <SRC> --char <CHAR> --qa <your tmp dir>` (~1 min).
  The QA dir gets `<CHAR>_onion_N.png` (every animation with all frames overlaid: sharp feet = locked
  stance, smeared feet = drift; red line = floor, green tick = fighter origin) and `<CHAR>_reg.json`
  (registration stats + `cov` = how much of each move's hitbox the art fills at the contact frame).
- `python3 tools/bake/strip.py out.png <zoom> <CHAR>:<key>[:step] ...` — baked frames in a row, one row per
  animation, with floor line, origin tick, frame indices and the measured `sync` = [first, peak, last]
  contact frames per move.
- `python3 tools/bake/lineup.py out.png <zoom> <CHAR> key[:frame] ...` — one frame from several animations
  side by side, bottoms aligned (scale-consistency check; red line = first item's head height).
- In-engine truth: `node tools/dev/sheet.mjs out.png '<json>'` captures the real game frame by frame
  (see the header of tools/dev/sheet.mjs; needs the game served on http://localhost:8102).
  Examples:
    `'{"char":"<CHAR>","action":"move:jab","frames":24,"cell":[300,260],"cols":8}'`  (whiff, see whole move)
    `'{"char":"<CHAR>","opp":"brawler","dist":95,"inputs":[[2,"p",2],[14,"r+p",3]],"frames":60,"every":2,"follow":"mid","cell":[340,260],"cols":8}'`
    (real inputs: p/k/j/s = punch/kick/jump/super, l r u d = directions; P1 faces right so "r" = forward).
  Cells whose label shows `HIT` are frames where the move's hitbox is live — the strike should be visibly
  extended on exactly those cells. Move names/timings: js/moves.js and js/characters.js; input → move maps
  are in CHARACTERS[<CHAR>].neutralMap / airMap / dashMap.
- The animation controller (js/anim.js, read its header) maps game state → frame: attacks are phase-locked
  to frame data using `sync`; timed states stretch across their duration; idle/walk/run loop.

## What to check for EVERY animation of your character
1. SCALE: the character must be the same size in every animation. Compare head/torso size against the
   canonical standing size (pose differences are fine, a bigger/smaller body is not). Fix with `scaleMul`.
2. FLOOR + STANCE: grounded animations stand on the red line; planted feet don't slide between frames
   (onion page); the animation doesn't pop sideways relative to idle when it starts/ends (compare where the
   feet sit relative to the green tick vs idle). Fix with `dx`/`dy`, or `h`/`v` mode overrides.
3. BAD FRAMES: black silhouettes, frames from a different pose/costume, cut-off bodies, slivers of a
   neighbouring cell, obvious AI garbage, frames out of order. Fix with `frames` (drop/reorder/repeat).
4. HIT SYNC: for every attack reachable in the character's kit, the frame(s) shown while `HIT` is live must
   be the extended strike; wind-up before, follow-through after, ending near the idle stance. If the
   measured `sync` picked the wrong frames, set `sync` for that move. If the art simply has no wind-up or no
   recovery frames, that is fine — say so in the report.
5. LOOPS: idle / walk / run / gassed / downed loop without a visible hitch; walk and run don't moonwalk
   wildly (fps roughly matches travel); idle matches the design of the other sheets (same costume/props) —
   if the idle is from a visibly different design, synthesize one with `from` + `bob` from a good standing
   frame.
6. Anything else that would read as a glitch in motion.
Be conservative: only override what is visibly wrong, verify each change by re-baking and looking again,
and keep the overrides file tidy (no no-op entries). Prefer fixing a sheet as a whole over per-frame fuss.

## Final report (be factual, list what you verified vs. not)
- What you changed and why (per animation).
- Remaining art problems that overrides cannot fix (e.g. costume inconsistencies inside a sheet).
- Animation keys the character's kit needs but has no art for, with your suggested stand-in.
- Any pipeline / animation-controller / hitbox-vs-art mismatches worth a code change, with specifics
  (move name, what the art shows, what the engine does, suggested numbers).
