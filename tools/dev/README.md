# Dev / QA tooling

None of this is needed to play — it is how the game gets verified without a human at the keyboard.
Start the game first (`PORT=8102 node server.js`), then:

| Script | What it does |
|---|---|
| `sheet.mjs out.png '<json>'` | Frame-by-frame contact sheet of the REAL game: every cell is one logic frame as rendered, labelled with state / move / frame and `HIT` when the hitbox is live. Drives a move directly or scripted pad input through the real input path. Options are in the file header. |
| `shot.mjs out.png '<js>' [frames]` | Run a snippet in the page, step N frames, screenshot. |
| `tour.mjs /tmp/prefix` | Walk the front end with real key presses and screenshot every screen. |
| `soak.mjs [frames]` | CPU-vs-CPU matches for every character pairing in the real browser build (with rendering), watching for exceptions, NaNs and out-of-bounds bodies. |
| `music-check.mjs` | Renders every music track offline and reports peak / RMS / spectrum / loop seam. |
| `stage/shots.mjs`, `stage/perf.mjs` | Stage screenshots and draw-time measurements. |

`browser.mjs` is the shared helper: it opens the game in headless Chromium with
`requestAnimationFrame` captured, so a script advances the simulation one logic frame at a time
(`await step(n)`, or `window.__step(n)` inside the page) and captures exact frames. Game state is
reachable from `page.evaluate` through the page globals (`game`, `CFG`, `Atlas`, `Anim`,
`CHARACTERS`, `beginMatch`, …). Note that `beginMatch()` goes live only after its atlases resolve
(a promise) — yield to the event loop before stepping.

Environment: `PLAYWRIGHT_CORE` (path to a `playwright-core` package), `CHROME` (Chromium binary),
`GAME_URL` (default `http://localhost:8102/`).

The headless logic simulator (no browser needed) lives in `tools/sim/`.
