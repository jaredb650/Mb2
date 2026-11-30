# Headless simulator

`tools/sim/sim.js` runs the real game without a browser: it reads the `<script>` list out of
`index.html`, loads those files in order into a Node `vm` context with stubbed DOM / canvas /
audio, and calls `logicStep()` directly. Plain Node, no dependencies, nothing rendered, silent.
It exists to prove the CPU opponent (`js/ai.js`) works — and to catch engine regressions.

    node tools/sim/sim.js --help

## Modes

| command | what it does |
| --- | --- |
| `--matches N [--levels a,b] [--chars x,y]` | Round-robin CPU vs CPU. Win rates per character and per level, match length, timeouts, and a move-usage histogram (what each character actually threw, and how often it hit / was blocked / was parried). |
| `--ladder --matches N [--full]` | Level-vs-level strength table (adjacent levels, or all ten pairs with `--full`). |
| `--routes [--chars …] [--fails]` | Every combo route in the AI's plan tables, played by the CPU's own route runner into a staged dummy. The engine must produce each expected move, in order. Run this after changing move data. |
| `--gauntlet [--levels 1,3,5]` | The CPU against dummies that never attack, never stop blocking, jump, walk in, or mash. A timeout here means it could not open someone up. |
| `--flow [--matches N] [--levels a,b]` | Whole matches through the engine's own flow (`beginMatch` in vs-CPU mode, engine-built CPUs, round timer, intros, round resets) to the results screen. |
| `--script "P 8 fP 8 fP" --char brawler` | Play a fixed input sequence against a dummy and print which moves came out. For checking a route by hand. |
| `--trace --chars a,b --levels 3,5` | One match with the AI's reasoning printed whenever it changes. |
| `--kit [char]` | The moves a character can actually bring out. |

Common options: `--seed S` (matches are reproducible per seed), `--max-seconds 90` (the sim's own
time cap — a capped match is reported as a timeout and awarded on life lead), `--top K`,
`--no-usage`, `--keep-going`, `--strict`, `--quiet`.

## Invariants

Checked after every simulated frame, in every mode. A violation prints the frame, both fighters,
the cinematic slots and the last 30 frames of both players' inputs, and the process exits non-zero.

- `x / y / vx / vy / hp / stamina / meter` are finite; stamina and meter stay in range
- bodies stay inside the arena walls and above the floor
- no living fighter sits in one non-neutral state for more than 7 seconds
- `game.cine`, `game.execution` and `game.counter` always release; hitstop / freezes always drain
- projectiles never go non-finite

One engine issue is tolerated by default and tallied as a warning instead (see the comment in
`checkInvariants`): a canned cinematic that pins the victim relative to the attacker without
clamping can push the body a few pixels through a wall. `--strict` makes that fatal too.

## Script DSL (`--script`)

Whitespace-separated tokens; `f` / `b` are toward / away from the opponent.

    12        wait 12 frames
    P K J S   tap punch / kick / jump / super          PK   tap both together
    fP dK ubP direction(s) + button                    f*20 hold for 20 frames (any token)
    ff  bb    double-tap: run / backdash               +f … -f   keep a direction held

## The match adapter

`Match` near the top of `sim.js` is the only code that knows how a match starts, how its end is
detected and who won. It currently starts a one-round versus match through `beginMatch` with the
round timer off. If the match flow in `js/game.js` changes, that object is the one place to update.

## As a library

    const sim = require('./tools/sim/sim.js');
    const G = sim.loadGame({ seed: 1 });
    const r = sim.runMatch(G, { chars: ['brawler', 'xamora'], levels: [3, 5], seed: 42 });
    // r = { winner, timeout, frames, hpFrac, usage, violation }

`runMatch` also takes `drivers: [a, b]` (anything with `update(self, opp, game)`) and an
`onFrame(G, watch)` callback; `G.hook.{move,land,feed,state}` expose the engine events.
