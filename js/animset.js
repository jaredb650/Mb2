// ─────────────────────────────────────────────────────────────
// animset.js — per-character animation DIRECTION for the cel animator (anim.js).
//
// anim.js alone gives every character the basics: attacks phase-locked to their frame data,
// timed states stretched over their real length. A character listed HERE also gets the things
// hand-animated fighters do on top of that, all of them view-only:
//
//   • EASED CEL TIMING   Real cel tables are not linear. The anticipation pose lingers and the
//                        frames into the hit flash by; after the hit the retract is quick and
//                        the settle is slow. `ease.in` / `ease.out` are those two curves
//                        (1 = linear, higher = more contrast); `ease.react` shapes hit reactions
//                        (snap back at once, recover slowly).
//   • CEL BLENDING       Between two cels that are far apart the outgoing cel is carried for a
//                        few ticks (MUGEN's "interpolate blend"): dissolved OVER the new one when
//                        a pose settles, left UNDER it as a smear when an attack snaps out.
//                        Impacts never blend — a hit lands on a hard cut.
//   • VARIANTS           One state, several clips, picked by what is actually happening:
//                        a low guard, a body blow, a glide, a won round.
//   • BRIDGES            Short transition clips laid over the next state: braking out of a run,
//                        turning around, the parry. Any new action cuts them (control first).
//   • RECOIL             Being hit or blocking shoves the SPRITE back a few pixels and lets it
//                        spring home (the body never moves; this is the cel offset fighters
//                        animate by hand).
//   • DUST               Footwork kicks up dust on its own: take-off, landing, braking, dashing.
//   • SUSTAIN            A pose that is held (a super's raised staff, a doubled-over stun) keeps
//                        moving across its last few cels instead of freezing on one.
//
// A character without an entry animates exactly as before.
//
// variants: state → [{ clip, when, ... }] first match wins. `when` names a test in anim.js
//           (WHEN): low | lowhit | gliding | won | settled.   mode: 'fit' | 'loop' | 'once'.
// bridges:  { clip, ticks, on: 'run>idle' | 'turn' | 'parry', over: states it may play across }
// trail:    states that leave afterimage ghosts while she is moving fast.
// weapon:   opt in to weaponfx.js (needs weapon sockets in the atlas): swing trails, element auras.
// ─────────────────────────────────────────────────────────────
const ANIMSET = {
  xamora: {
    ease: { in: 1.7, out: 1.5, react: 1.9 },
    blend: { settle: 4, step: 2, smear: 2, minHold: 4 },
    recoil: { perStun: 0.42, min: 4, max: 12, block: 5, decay: 0.7 },
    variants: {
      crouch:    [{ clip: 'crouchidle', when: 'settled', mode: 'loop' }],
      blockstun: [{ clip: 'crouchblock', when: 'low', mode: 'fit' }],
      hitstun:   [{ clip: 'hitlow', when: 'lowhit', mode: 'fit' }],
      air:       [{ clip: 'glide', when: 'gliding', mode: 'loop' }],
      idle:      [{ clip: 'victory', when: 'won', mode: 'once' }],
    },
    bridges: [
      { on: 'parry', clip: 'parry', ticks: 22, over: ['idle', 'walk', 'crouch'], flash: '#ffe9a8' },
      { on: 'turn', clip: 'turn', ticks: 8, over: ['idle', 'walk'] },
      { on: 'run>idle', clip: 'skid', ticks: 16, over: ['idle'], dust: 7 },
      { on: 'run>walk', clip: 'skid', ticks: 12, over: ['walk', 'idle'], dust: 5 },
    ],
    // footwork dust (puffs over her feet): counts are blobs per puff. step/runStep = each footfall of the
    // walk/run cycle (frames marked by the bake: sockets.steps); scrape = every 3 ticks while she
    // brakes out of a run, or moves along the floor in one of `states` / `moves`.
    dust: { land: 8, prejump: 3, backdash: 5, run: 5, step: 2, runStep: 3, scrape: 2,
      states: ['backroll', 'wakeuproll'], moves: ['slidetackle', 'dashpunch', 'dashkick'] },
    sustain: { superstart: 3, crumple: 2 },     // a HELD pose keeps breathing: its last N cels drift back and forth
  },
};
// XAMORA II: the same direction. Her turn art goes all the way round (seven cels, right → left),
// so it plays in full instead of being mirrored half way, and it takes its time.
ANIMSET.xamora2 = {
  ...ANIMSET.xamora,
  bridges: [
    { on: 'parry', clip: 'parry', ticks: 24, over: ['idle', 'walk', 'crouch'], flash: '#ffe9a8' },
    { on: 'turn', clip: 'turn', ticks: 18, full: true, over: ['idle', 'walk'] },
    { on: 'run>idle', clip: 'skid', ticks: 18, over: ['idle'], dust: 7 },
    { on: 'run>walk', clip: 'skid', ticks: 12, over: ['walk', 'idle'], dust: 5 },
  ],
  sustain: { superstart: 4, crumple: 3 },
  trail: ['backdash'],                            // her back-hop leaves afterimages (js/render.js drawFighterTrail)
  // The staff. Her atlas carries its two ends in every frame (bake sockets), so weaponfx.js can
  // sweep a trail behind each swing and hang a move's `element` on it. `element` here = the
  // colour of a plain, non-elemental swing.
  weapon: { element: 'steel' },
};
