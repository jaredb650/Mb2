# Stage art tooling

`js/stage.js` draws every arena in code. These scripts are how the art gets looked at.
The dev server must be running (`PORT=8102 node server.js`).

    node tools/dev/stage/shots.mjs                 # all stages → tools/dev/stage/out/
    node tools/dev/stage/shots.mjs rooftop --quick # one stage, first shot only
    node tools/dev/stage/shots.mjs --at 1000,1200  # fighters off-centre → parallax check
    node tools/dev/stage/shots.mjs --bare          # no fighters / HUD
    node tools/dev/stage/perf.mjs                  # build ms, ms/frame, determinism
    node tools/dev/stage/perf.mjs --thumbs t.png   # …and a contact sheet of Stage.thumb()

Per stage `shots.mjs` writes

    <id>_a.png     fighters mid-screen, ~90 frames in
    <id>_b.png     40 frames later (the ambient animation must have moved)
    <id>_wall.png  fighters pressed against both walls (judges the wall art)

What to look for: dark fighters must pop (the band behind them, y ≈ 400–640, and the floor stay
mid-value and quiet), hard pixel edges everywhere, 3+ depth layers, solid walls at x = 40 / 1240.
