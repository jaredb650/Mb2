# MINDLESS BRAWLER II

> MMA in a phone booth that occasionally summons a mech.

A 2D fighting game in vanilla JS + `<canvas>`. No build step, no dependencies.

This is the sequel-grade rebuild of [MindlessBrawler](https://github.com/jaredb650/MindlessBrawler):
the same combat engine, kits and character art, with the parts that never worked — the sprite
pipeline, animation timing and presentation — rebuilt from the ground up.

## Play

```bash
node server.js          # → http://localhost:8000      (PORT=8102 node server.js to pick a port)
```

Any static host works (it is plain files). `index.html` also runs straight from disk, but browsers
block file loading there, so the recorded sound effects stay silent (music still plays).

## What changed from the original

**Sprites that don't glitch.** The original drew AI-generated sheets at runtime with per-sheet scale
factors (0.3×–1.4×), nearest-neighbour resampling, a chroma key in the browser, and hundreds of
hand-nudged per-cell offsets. Feet sat anywhere from 3 to 23 px off the floor depending on the
animation, pixel size changed between moves, and any animation without a sheet fell back to a
stick figure. Now `tools/bake/` processes every sheet once, offline, into packed atlases:

- one atlas pixel per world pixel for every frame of every character — drawn 1:1, never rescaled
- every grounded frame snapped to a single floor line
- planted stances registered against the character's idle pose (feet stay nailed down, no
  sideways pop when a move starts or ends)
- background keyed and de-fringed, stray cell fragments and blackout frames removed
- 434 MB of source sheets → ~33 MB of atlases; the only hand-authored sprite data left is a small
  per-character overrides file

**Animation that follows the fight.** Frames used to be picked as `stateFrame × sheetFps`, so
punches looped back out during their own recovery and the visible contact rarely matched the
hitbox. The bake now measures which art frames fill each move's hitbox, and the animation
controller phase-locks every attack to its frame data: wind-up across startup, the contact frame
held through the active window (and through hit-stop), follow-through across the recovery the
move actually has — including the shortened recovery of a hit-confirm. Timed states stretch
across their real duration; idle/walk/run never restart mid-cycle; landings and stand-ups blend.
Every animation steps at one shared cadence (a new pose at most every 3 frames), so sheets made
from 30 video frames and sheets made from 3 hand-picked poses move with the same rhythm.

**A cel animator, piloted on Xamora.** On top of that, a character listed in `js/animset.js`
is animated the way hand-drawn fighters are: cel timing is eased (the wind-up lingers, the
frames into the hit flash by, the recovery settles), cels that are far apart blend for a few
ticks (a smear behind a snap, a dissolve while a pose settles, never across an impact), states
pick between clips (a low guard, a body-blow reaction, a wing-beat glide, a victory pose),
short transition clips bridge states (the parry deflect, turning around, braking out of a
run), a struck sprite recoils and springs back, footwork kicks up dust, and held poses keep
breathing. Xamora is the only fighter on it so far.

**Impact you can see.** The hit flash, hit-stop vibration and invulnerability flicker only ever
existed for the old placeholder bodies. Sprites now get all of it, plus a guard pose that comes
up *before* a blocked hit lands, afterimage trails, KO silhouettes, camera punch-ins on heavy
hits, supers and KOs, and grabs that reel the victim in instead of teleporting them.

**A whole game around the fight.** Rounds, a timer, round-win pips, announcer cards, five
animated pixel-art stages, a procedural soundtrack, a title screen with attract mode, character
and stage select, a VS card, Arcade (ladder with a final mirror match), VS CPU with five
difficulty levels, local Versus, Training (dummy modes, hitboxes, frame data), paged move lists,
options (saved), gamepad support, and a pixel font so the UI looks the same on every machine.

**A CPU that plays the characters.** The original AI threw Meka's strings with everyone. The new
one knows each kit, spaces with real move ranges, blocks high/low on a reaction delay, punishes,
anti-airs, techs, and scales across five difficulty levels.

**Hitboxes that match the art, and a balance pass.** Boxes were re-fitted to where the fist, foot
or blade is actually drawn at the contact frame, grab range was cut to what the grab art can
reach, and health/damage were re-tuned against thousands of simulated CPU-vs-CPU matches.

## Controls

| | Player 1 | Player 2 | Gamepad |
|---|---|---|---|
| Move | `A` `D` | `←` `→` | d-pad / stick |
| Crouch | `S` | `↓` | down |
| Up-modifier (**not** jump) | `W` | `↑` | up |
| Punch | `F` | `K` | X / □ |
| Kick | `G` | `L` | A / ✕ |
| Jump | `Space` | `;` | B / ○ |
| Super (full meter) | `H` | `'` | Y / △ |
| Grab (punch + kick) | `F`+`G` | `K`+`L` | RB / R1 |

`Esc` / `Enter` / `P` pause · `M` mute · `V` CRT scanlines.

- **Direction + button = a different move.** Neutral, toward, away, up and down each give a
  different punch and kick. The move list (main menu or pause) has every fighter's kit.
- **Double-tap toward** = run (run + punch/kick = dash attack, run + down = slide).
  **Double-tap away** = backdash.
- **Hold away** = block. **Down + away** blocks lows; overheads and jump-ins must be blocked
  standing. **Tap away just before impact** = parry.
- **Punch + kick** = grab (clinch, command grab, throw mid-string, ground & pound over a downed
  body, execution on a gassed opponent under 10% health).
- **Stamina** is the law: swing with an empty tank and you're gassed and wide open.

Training keys: `1` dummy stands · `2` dummy blocks · `3` dummy fights back · `4` second player ·
`5` fill meters · `0` hitboxes + frame data · `R` reset.

## The fighters

| | | |
|---|---|---|
| **MEKA** | cyborg street bruiser | deep strings, armored robot-arm swings, a just-frame one-punch KO, three supers |
| **ANDROMEDA** | gun-kata assassin | knife rekkas into point-blank gunfire, air dash, double and wall jump |
| **GIIIOOO** | street boxer | fastest hands in the game, triple air strings, the weave, an install super |
| **BLACKWILL** | heavy grappler | machete rekkas, armor, grenades and molotovs, a chainsaw command grab |
| **XAMORA** | winged staff zoner | long staff pokes, traps and orbs, a command grab, glide, a meteor-storm super |
| **XAMORA II** | the same fighter, redrawn | every frame regenerated as one registered set: one reference, one scale, one floor line |

Xamora shipped in the original with 13 of ~70 animations. The rest of her kit — hit reactions,
knockdown, get-up, casts, air attacks, dash attacks, grab, throw, rolls — was generated with
`tools/gen` (see below).

## Project layout

```
index.html            script tags in dependency order — that is the whole build
js/
  config.js           CFG: every tuning number
  options.js          saved settings
  sfx.js sfx-synth.js sound effects (files by logical name; synthesized stand-ins for missing ones)
  music.js            procedural soundtrack (Web Audio, no audio files)
  input.js            keyboard + gamepads → virtual pads (buffered presses)
  moves.js            the data-driven move table (frame data, hitboxes, cancels)
  characters.js       per-character kits, stats, input maps
  fighter.js          the fighter state machine + physics
  combat.js           hit / block / parry resolution, projectiles
  cine.js             scripted cinematics (finishers, throws, signature combos)
  atlas.js            baked sprite atlases
  animset.js          per-character animation direction for the cel animator
  anim.js             animation controller: game state → sprite frame
  fx.js               particles, blood, sparks, decals
  stage.js            the five stages
  render.js           draws the fight
  pixfont.js hud.js   bitmap font + fight HUD / announcer
  ai.js               the CPU
  menu.js             every screen that isn't the fight
  game.js             match state, round flow, the 60 Hz logic step
  main.js             boot, display pipeline, frame loop
assets/atlas/         baked sprites (generated — do not edit by hand)
assets/sfx/           sound effects
tools/bake/           the sprite pipeline
tools/gen/            generate new animations (image-model sprite sheets or video clips)
tools/sim/            headless logic simulator (CPU vs CPU, invariant checks)
tools/dev/            headless-browser capture tools (contact sheets, soak test)
```

## Re-baking sprites

The source sheets live in the original repo, not here.

```bash
git clone https://github.com/jaredb650/MindlessBrawler ../MindlessBrawler
tools/bake/run_all.sh ../MindlessBrawler            # every character (~5 min)
python3 tools/bake/bake.py --src ../MindlessBrawler --char brawler --qa /tmp/qa   # one, with QA sheets
```

Needs Python 3 with Pillow and NumPy. Fixes go in `tools/bake/overrides/<char>.json`
(format: `tools/bake/overrides/README.md`). To add a new animation sheet, add it to
`tools/bake/prior.json` under the character (`src`, grid, `scale`, frame list) and re-bake — the
bake aligns it, and the animation controller picks it up by key.

## Generating new animations

`tools/gen/gen.py` makes a new animation with an image model (a 6-pose sprite sheet, about 5¢)
or an image-to-video model (a clip to pick frames from, 15–40¢), starting from the character's
own baked sprite so the result needs no hand-scaling or alignment, and registers it for the
bake. Describe it in `tools/gen/jobs/<char>.json`, then:

```bash
FAL_KEY=… python3 tools/gen/gen.py run xamora        # generate missing clips (fal.ai), cut frames
python3 tools/bake/bake.py --src ../MindlessBrawler --char xamora
```

Details, costs and prompting notes: `tools/gen/README.md`.

To make (or remake) a whole character consistently, use `tools/gen/rig.py` instead: every sheet is
drawn into a registration template — the same reference figure in every cell on a ground line —
and every cel is measured for size drift and foot slide before it is used. XAMORA II is the
worked example (`tools/gen/rigs/xamora2.json`, 46 sheets, about $3.30).

## Verifying changes

```bash
node tools/sim/sim.js --matches 20          # headless CPU-vs-CPU matches + invariant checks
node tools/dev/soak.mjs                     # the same, in a real browser with rendering
node tools/dev/sheet.mjs out.png '{"char":"brawler","action":"move:hook","frames":30}'   # frame-by-frame capture
node tools/dev/tour.mjs /tmp/tour           # screenshots of every menu screen
node tools/dev/animaudit.mjs xamora         # which moves sit on one sprite frame in play
node tools/dev/hitgallery.mjs xamora2 /tmp/hits.png   # every hitbox drawn over its contact frame
node tools/dev/clip.mjs /tmp/clip.mp4 '{"char":"xamora","opp":"vesper","mode":"versus","p1Mode":"cpu","oppMode":"cpu","frames":900}'   # record a fight
```

The `tools/dev` scripts need `playwright-core` and a Chromium build (see `tools/dev/README.md`).
