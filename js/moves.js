// ─────────────────────────────────────────────────────────────
// Move data. Everything an attack IS lives here — frame data,
// hitboxes, guard height, cancel routes, stamina cost.
// Fighter/Combat only interpret this table, so adding a move =
// adding an entry. `anim` is the animation key the renderer (and a
// future sprite system) looks up.
//
// Hitbox coords are relative to the fighter's feet, facing RIGHT
// (combat.js mirrors them for left-facing). y is negative = up;
// the box spans y .. y+h.
//
// Feel philosophy (v0.2 "relentless" pass):
//   lights are FAST and nearly free to whiff — spam is paid for in stamina
//   `heavy: true`  → pays the whiff tax + long recovery: raw whiffs get punished
//   `popsGround: true` → hitting a downed body pops it off the floor (ground juggle)
//
// Combo design intent:
//   stun strings  → jab/cross/crouchjab/frontkick/legkick (low dmg, keep pressure)
//   damage enders → hook (knockdown), uppercut (launcher), sweep (low knockdown)
//   ground game   → anything hits a downed body; kicks/heavies pop it up,
//                   soccer kick is the premium pop
// ─────────────────────────────────────────────────────────────
const MOVES = {
  // The range-finder: longest PUNCH in the game (out-reaches the cross), 0 knockback —
  // pure stun. Probe distance with it, and because it doesn't shove them away you can
  // walk them into a heavier short-range follow-up or roll the 3-jab → machine-gun chain.
  jab: {
    anim: 'jab', startup: 2, active: 3, recovery: 5,
    damage: 30, hitstun: 16, blockstun: 6, stamina: 2,   // blockstun 6 (was 9): −1 on block — the ONLY plus-on-block normal violated the "block hands the turn back" rule
    guard: 'mid', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_LIGHT,   // kbx 0: NO push — just stun
    hitbox: { x: 22, y: -152, w: 84, h: 34 },   // reaches ~106px — further than the cross (92)
    cancels: ['jab', 'cross', 'crouchjab', 'uppercut', 'axekick', 'legkick', 'sweep', 'machinegun', 'gazelle'],
  },
  cross: {
    anim: 'cross', startup: 4, active: 3, recovery: 9,
    damage: 55, hitstun: 19, blockstun: 11, stamina: 4,
    guard: 'mid', kind: 'punch', kbx: 3.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 22, y: -150, w: 70, h: 40 },
    cancels: ['hook', 'uppercut', 'crouchjab', 'axekick', 'legkick', 'spinelbow'],   // forward+P=hook; up+P=uppercut (ground→air); spinelbow=back+P
  },
  // Ender: cross → forward+P again. Drops them like a sack of potatoes.
  hook: {
    anim: 'hook', startup: 6, active: 4, recovery: 15,
    damage: 80, hitstun: 0, blockstun: 13, stamina: 6,
    guard: 'mid', kind: 'punch', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 14, y: -160, w: 72, h: 45 },
    knockdown: true, chainOnly: true, heavy: true, popsGround: true,
  },
  // Chains off TWO connected jabs + forward+P (see fighter.js tryCancel remap).
  // A LEAPING lead hook: gazelle-steps in (gazelleHop seeds attackDrift + a grounded-leap
  // arc) and LAUNCHES on hit for an air juggle. Reuses combat.js's grounded-launcher branch
  // verbatim (launcher+launchVy). chainOnly — never a raw neutral option; blooms out of the jab string.
  gazelle: {
    anim: 'gazelle', startup: 7, active: 4, recovery: 17,
    damage: 78, hitstun: 0, blockstun: 13, stamina: 8,
    guard: 'mid', kind: 'punch', kbx: 3.5, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -156, w: 80, h: 58 },   // a leaping hook to the head — high, but low enough to connect with the lowered hop apex
    launcher: true, launchVy: CFG.GAZELLE_LAUNCH_VY,
    gazelleHop: { vx: CFG.GAZELLE_HOP_VX, apex: CFG.GAZELLE_HOP_APEX },   // grounded-leap arc (read in startMove + attack case)
    heavy: true, popsGround: true, chainOnly: true,
  },
  // Ender: up+P. Launches → ground bounce → knockdown.
  uppercut: {
    anim: 'uppercut', startup: 6, active: 5, recovery: 22,
    damage: 90, hitstun: 0, blockstun: 14, stamina: 12,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 12, y: -185, w: 55, h: 80 },
    launcher: true, launchVy: -13.5, heavy: true, popsGround: true, flyConvert: 'flyuppercut',
    cancels: ['cross'],   // uppercut → forward+P → cross (the magic-combo link; combat.js keeps it grounded)
  },
  // back+P: spinning backfist — slower, more range, lunges forward to cover distance.
  // ROBOT-ARM ARMOR: the cyborg arm doesn't flinch — eats ONE hit through the windup
  // (reduced damage still lands; throws/multi-hit/armorBreak crack it, see combat.js).
  backfist: {
    anim: 'backfist', startup: 9, active: 4, recovery: 16,
    damage: 70, hitstun: 24, blockstun: 13, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 5.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 26, y: -160, w: 85, h: 40 },
    cancels: ['spinelbow', 'legkick', 'sweep'],   // forward+P off backfist → spinelbow (primary route)
    lungeVx: 5, heavy: true, popsGround: true, armor: 1,
  },
  // back+P chain ender — the Buzzsaw. A 360 back-elbow off a CONNECTED punch.
  //   PRIMARY:  backfist → forward+P · ALTERNATE: cross → back+P (both tryCancel remaps).
  // On a clean grounded hit it CRUMPLES (shared stand-stun): they stand frozen wide
  // open for a guaranteed follow-up. Spin plays to completion (noFlowCancel).
  spinelbow: {
    anim: 'spinelbow', startup: 8, active: 4, recovery: 20,
    damage: 75, hitstun: 0, blockstun: 14, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_ENDER,   // kbx only matters for the popsGround OTG pop
    hitbox: { x: 18, y: -158, w: 64, h: 46 },   // wide elbow arc out front, reaches ~106px like the backfist
    lungeVx: 4,                                  // small step-in on the spin (less than backfist's 5)
    crumple: 'stand', chainOnly: true, heavy: true, popsGround: true, noFlowCancel: true,
  },
  // run+P: dash punch — a committed leaping straight. More reach + damage than
  // cross, long recovery: whiff it and you're punished. Carries the run's momentum.
  dashpunch: {
    anim: 'dashpunch', startup: 7, active: 4, recovery: 16,
    damage: 70, hitstun: 22, blockstun: 14, stamina: CFG.DASH_ATTACK_STAMINA,
    guard: 'mid', kbx: 5.0, hitstop: CFG.HITSTOP_MED, kind: 'punch',
    hitbox: { x: 24, y: -124, w: 82, h: 42 },
    lungeVx: CFG.DASH_ATTACK_LUNGE, dashTrail: true, heavy: true, popsGround: true,
  },
  // run+K: dash kick — knocks down and BLASTS them toward the wall. The corner
  // carry: hit a launched/cornered body with this and they wall-splat.
  dashkick: {
    anim: 'dashkick', startup: 8, active: 4, recovery: 18,
    damage: 65, hitstun: 0, blockstun: 14, stamina: CFG.DASH_ATTACK_STAMINA,
    guard: 'mid', kbx: 7.0, hitstop: CFG.HITSTOP_ENDER, kind: 'kick',
    hitbox: { x: 28, y: -120, w: 90, h: 48 },
    lungeVx: CFG.DASH_ATTACK_LUNGE, dashTrail: true, knockdown: true, heavy: true, popsGround: true,
  },
  // down+P: quick crouching body jab.
  crouchjab: {
    anim: 'crouchjab', startup: 3, active: 3, recovery: 6,
    damage: 22, hitstun: 14, blockstun: 8, stamina: 2,
    guard: 'mid', kind: 'punch', kbx: 1.5, hitstop: CFG.HITSTOP_LIGHT, crouching: true,
    hitbox: { x: 16, y: -82, w: 66, h: 30 },
    cancels: ['crouchjab', 'livershot', 'cross', 'uppercut', 'axekick', 'sweep', 'legkick'],
  },
  // crouchjab (connected) → down+P AGAIN: LIVER SHOT. The gas-out setup — 0 knockback,
  // NO knockdown, STAYS GROUNDED. A clean hit folds them into a LONG doubled-over
  // crumple-STAND and rips ~30 stamina off the tank. Chains only off a connected
  // crouchjab; its own cancels are enders ONLY (no crouchjab/livershot → no re-loop).
  livershot: {
    anim: 'livershot', startup: 5, active: 3, recovery: 13,
    damage: 45, hitstun: 14, blockstun: 10, stamina: 4,
    guard: 'low', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_ENDER,   // kbx 0: NO push — they fold in place
    crouching: true,
    hitbox: { x: 14, y: -100, w: 58, h: 30 },   // tight, low, to the liver (just under crouchjab's box)
    crumple: 'stand', crumpleFrames: CFG.LIVERSHOT_CRUMPLE_FRAMES, staminaDrain: CFG.LIVERSHOT_DRAIN,
    chainOnly: true, heavy: true,
    cancels: ['axekick', 'sweep', 'soccer'],   // ender outs ONLY — no crouchjab/livershot
  },
  // neutral K: front kick — longest-range poke, makes a little space.
  frontkick: {
    anim: 'frontkick', startup: 5, active: 4, recovery: 10,
    damage: 45, hitstun: 17, blockstun: 10, stamina: 3,
    guard: 'mid', kind: 'kick', kbx: 4.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 30, y: -140, w: 80, h: 35 },
    cancels: ['axekick', 'legkick', 'superman', 'tornado'], popsGround: true,   // superman=fwd+P, tornado=back+K (orthogonal)
  },
  // ←+K out of a connected FRONT KICK: the TORNADO KICK — a 360 spinning heel
  // hook to the HEAD that BLASTS them across the stage (blast, like backkick).
  // chainOnly (only off frontkick) + noFlowCancel: the spin plays out, it ENDS
  // the string. Reuses the back-kick spin visual. KO ⇒ shared slow-mo + flash.
  tornado: {
    anim: 'tornado', startup: 11, active: 5, recovery: 24,
    damage: 105, hitstun: 0, blockstun: 16, stamina: 13,
    guard: 'high', kind: 'kick', kbx: 6.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 22, y: -172, w: 92, h: 50 },   // HIGH (head height) + long reach, like a head-hunting hook kick
    lungeVx: 6, blast: true, heavy: true, popsGround: true, chainOnly: true, noFlowCancel: true,
  },
  // ↑+K: AXE KICK — the overhead ender. Slow telegraphed lift, then the heel
  // chops STRAIGHT DOWN through the guard: a true overhead, must be blocked
  // STANDING (guard:'high'). Huge damage, hard knockdown, pops a downed body.
  // Caps the light strings (Fork A) and — like the knee before it — tap JUMP
  // during its startup (in range) still converts to the FLYING KNEE (Fork B).
  axekick: {
    anim: 'axekick', startup: 14, active: 8, recovery: 16,
    damage: 95, hitstun: 0, blockstun: 16, stamina: 11,
    guard: 'high', kind: 'kick', kbx: 3.5, hitstop: CFG.HITSTOP_ENDER,
    // PHASED hitbox — it FOLLOWS the heel: a small square on the rising heel
    // during the wind-up, then the big chop box out front as the heel drives
    // down. (Each segment is live for its own [t0,t1) frame window.)
    hitbox: [
      { t0: 9, t1: 15, x: 2, y: -228, w: 44, h: 56 },     // RAISE: square on the cocked heel (up high)
      { t0: 15, t1: 19, x: 20, y: -176, w: 58, h: 86 },   // SWING: heel descending through the front
      { t0: 19, t1: 23, x: 30, y: -100, w: 86, h: 100 },  // CHOP: the big box — low & out front, only once the heel drives in
    ],
    // noFlowCancel: the chop rides out its FULL recovery on hit — a clean landing
    // doesn't snap it short, so the swing reads as one committed motion.
    // spike: the heel CHOPS bodies down into the floor (grounded + tumbling) → bounce.
    knockdown: true, heavy: true, popsGround: true, noFlowCancel: true, flyConvert: 'flyknee',
    spike: CFG.AXEKICK_SPIKE_VY,
  },
  // ←+K: spinning back kick — huge telegraph, huge lunge, huge damage, and the
  // ONE strike that blasts people across the stage. Exempt from flow cancel:
  // even on hit you stand through the spin — it ENDS exchanges, never starts them.
  backkick: {
    anim: 'backkick', startup: 12, active: 4, recovery: 26,
    damage: 100, hitstun: 0, blockstun: 16, stamina: 12,
    guard: 'mid', kind: 'kick', kbx: 6.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 24, y: -150, w: 95, h: 45 },
    // sideSpikeAir: vs a TUMBLING/AERIAL victim the spin SIDE-SPIKES them flat across the stage (grounded → the normal blast).
    lungeVx: 7, heavy: true, popsGround: true, blast: true, sideSpikeAir: true, noFlowCancel: true,
  },
  // Flying knee (jump-converted from knee): flat arc, real travel.
  // THREE payoffs by spacing — the skill-shot move:
  //   point-blank (hit within pbWindow flight frames) = +pbDamage bonus,
  //     the hardest single strike in the game (harder than backkick/soccer)
  //   early/rising = blast them across the stage
  //   TIP of the arc = stamina zeroed, gassed on the spot
  flyknee: {
    anim: 'flyknee', startup: 2, active: 999, recovery: 0,
    damage: 70, hitstun: 0, blockstun: 14, stamina: 8,
    guard: 'mid', kind: 'kick', kbx: 3.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 8, y: -95, w: 62, h: 48 },
    pbWindow: 6, pbDamage: 60,
    air: true, flight: { vx: 12, vy: -11.5 }, kneeSpot: true, heavy: true, popsGround: true,   // real height — it FLIES, flatter than a jump but clearly airborne
  },
  // Flying uppercut (jump-converted from uppercut): near-vertical 3-hit rise
  // with startup invulnerability — the pop-out-of-pressure reversal. Final hit
  // launches them HIGH while you land first: juggle starter. Death on whiff.
  flyuppercut: {
    anim: 'flyuppercut', startup: 2, active: 999, recovery: 0,
    damage: 35, hitstun: 0, blockstun: 14, stamina: 6,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 6, y: -170, w: 55, h: 90 },
    air: true, flight: { vx: 3.2, vy: -14 }, multihit: { times: 3, interval: 5 },
    launcher: true, launchVy: -15, heavy: true,
  },
  // forward+K: leg kick — THE stun-string glue. Big stun, almost no pushback,
  // must be blocked low. Less damage; its value is keeping pressure alive.
  legkick: {
    anim: 'legkick', startup: 5, active: 3, recovery: 10,
    damage: 40, hitstun: 26, blockstun: 8, stamina: 4,
    guard: 'low', kind: 'kick', kbx: 1.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 20, y: -95, w: 100, h: 35 },
    cancels: ['legkick', 'sweep'], popsGround: true,   // neutral K off legkick → calfkick (via remap); down+K → sweep
  },
  // legkick (connected) → NEUTRAL K again → CALF KICK COLLAPSE: a chopping low that
  // buckles the leg. On a clean grounded hit it doesn't knock down — it CRUMPLES the
  // victim to one knee (shared crumple, KNEELING variant): a frozen, fully-hittable
  // guaranteed follow-up. chainOnly (only out of the leg-kick string); blocked LOW.
  // No cancels → a hard ender (the chain dead-ends here, no loop back to legkick).
  calfkick: {
    anim: 'calfkick', startup: 6, active: 4, recovery: 18,
    damage: 55, hitstun: 22, blockstun: 10, stamina: 7,
    guard: 'low', kind: 'kick', kbx: 1.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -70, w: 78, h: 40 },   // low chop at the lead leg — below the knee
    crumple: 'kneel',   // clean grounded hit → shared CRUMPLE state, KNEELING variant (combat.js router)
    chainOnly: true, heavy: true, popsGround: true,
  },
  // down+K: sweep — low ender, knocks down, very punishable on whiff.
  sweep: {
    anim: 'sweep', startup: 7, active: 4, recovery: 20,
    damage: 60, hitstun: 0, blockstun: 12, stamina: 10,
    guard: 'low', kind: 'kick', kbx: 1.5, hitstop: CFG.HITSTOP_ENDER, crouching: true,
    hitbox: { x: 18, y: -40, w: 85, h: 32 },
    knockdown: true, heavy: true, popsGround: true,
  },
  // Air P: jumping punch — fast, light, blocked standing only. The low-commitment
  // air poke (cheap, short landing recovery), vs the heavier jumpkick.
  airpunch: {
    anim: 'airpunch', startup: 4, active: 999, recovery: 0,   // active until landing
    damage: 35, hitstun: 18, blockstun: 11, stamina: 2,
    guard: 'high', kbx: 2.0, hitstop: CFG.HITSTOP_LIGHT, air: true, kind: 'punch',
    hitbox: { x: 30, y: -104, w: 80, h: 44 },   // relative to airborne feet — angled down-forward
    popsGround: true,
  },
  // Air K: jumping kick — blocked standing only (the jump-in opener).
  jumpkick: {
    anim: 'jumpkick', startup: 5, active: 999, recovery: 0,   // active until landing
    damage: 60, hitstun: 20, blockstun: 12, stamina: 3,
    guard: 'high', kbx: 2.0, hitstop: CFG.HITSTOP_MED, air: true, kind: 'kick',
    hitbox: { x: 14, y: -60, w: 100, h: 50 },   // relative to airborne feet — angled down-forward
    popsGround: true,
  },
  // down+K in the air: steep dive bomb. Redirects momentum hard down-forward on
  // start (dive:{vx,vy}, read in startMove), so it BEATS a slow anti-air and
  // changes your jump arc — but planting it whiffed is a long, punishable landing.
  // On hit it drives a grounded body down (knockdown) and juggles an airborne one.
  divekick: {
    anim: 'divekick', startup: 3, active: 999, recovery: 0,   // active until landing
    damage: 70, hitstun: 24, blockstun: 13, stamina: 6,
    guard: 'high', kbx: 3.0, hitstop: CFG.HITSTOP_ENDER, air: true, kind: 'kick',
    hitbox: { x: 14, y: -52, w: 64, h: 60 },   // relative to airborne feet — steep down-forward leg
    dive: { vx: CFG.DIVEKICK_VX, vy: CFG.DIVEKICK_VY },
    knockdown: true, heavy: true, popsGround: true,
  },
  // down+P in the air: METEOR ELBOW — Meka's grounded super-punish. He HANGS for the
  // windup (momentum killed), then drops DEAD-VERTICAL and the landing ERUPTS the floor
  // (wall-spike explosion + shockwave rings). The falling hitbox only catches AIRBORNE
  // bodies (the spike) — ALL grounded impact resolves AT TOUCHDOWN so the hit and the
  // explosion are one beat (resolveMelee gate + the fighter.js landing eruption):
  //   DOWNED body under the impact → the FINISHER: eruption launch sky-high
  //     (crescent-slam style, untechable) + big flat bonus — combo them to the floor, end it here.
  //   STANDING in eruption reach → brushed aside: small chip, knocked out of the way.
  //   AIRBORNE → the SPIKE (mid-fall, unchanged): driven straight down, bounce → OTG.
  // The plant is still a long, punishable landing on a true whiff.
  elbowdrop: {
    anim: 'elbowdrop', startup: 7, active: 999, recovery: 0,   // active until landing (slower load — it's a finisher, not a poke)
    damage: 30, hitstun: 24, blockstun: 13, stamina: 8,
    guard: 'high', kbx: 2.5, hitstop: CFG.HITSTOP_ENDER, air: true, kind: 'punch',
    hitbox: { x: -4, y: -50, w: 70, h: 64 },   // centered under the falling body — a straight-down elbow point
    dive: { vx: 0, vy: CFG.ELBOWDROP_DROP_VY },   // vx 0: he falls STRAIGHT DOWN from wherever he is
    spike: CFG.ELBOWDROP_SPIKE_VY,             // airborne-victim hit → drive their vy DOWN this hard (the spike)
    otgNuke: true, heavy: true,
  },
  // forward+K near a downed opponent: the PREMIUM ground hit — biggest pop,
  // biggest damage. Vs a standing opponent it's just a big slow kick.
  soccer: {
    anim: 'soccer', startup: 10, active: 4, recovery: 22,
    damage: 110, hitstun: 22, blockstun: 14, stamina: 10,
    guard: 'mid', kind: 'kick', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 16, y: -70, w: 96, h: 70 },
    otg: true, heavy: true, popsGround: true, popVy: -11.5,
  },
  // ── Clinch strikes (only from the 'clinch' hold; see fighter.js) ──
  // clinchHit:true → combat.js applies damage/stamina but NEVER changes the
  // victim's state: they stay 'clinched' so you keep working the body.
  clinchpunch: {
    anim: 'clinchpunch', startup: 3, active: 3, recovery: 8,
    damage: 20, hitstun: 0, blockstun: 0, stamina: 3,
    guard: 'mid', kbx: 0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 20, y: -130, w: 84, h: 44 },   // reaches the pinned victim (CLINCH_DIST) — dirty boxing never whiffs
    clinchHit: true, kind: 'punch',
  },
  clinchknee: {
    anim: 'clinchknee', startup: 5, active: 3, recovery: 12,
    damage: 30, hitstun: 0, blockstun: 0, stamina: 4,
    guard: 'mid', kbx: 0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -112, w: 84, h: 54 },   // reaches the pinned victim (CLINCH_DIST)
    staminaDrain: 18, clinchHit: true, kind: 'kick',
  },
  // GERMAN SUPLEX — clinch up+P+K: a canned THROW, not a hitbox move. NO live
  // hitbox (damage is dealt by the cine sequencer on the spike frame, like THROW_DMG
  // in the 'thrown' arc). This entry exists ONLY so animKey()/render resolves a pose
  // key and the kill-feed label looks up. startup/active/recovery are dummy — it never
  // runs in the 'attack' state (the state is 'suplexthrow', not in MOVE_STATES, so
  // activeHitbox() returns null and combat.js never resolves it as a strike).
  suplex: {
    anim: 'suplex', startup: 0, active: 0, recovery: 0,
    damage: 0, hitstun: 0, blockstun: 0, stamina: CFG.SUPLEX_STAMINA,
    guard: 'mid', kind: 'kick', kbx: 0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 0, y: 0, w: 0, h: 0 },   // never live — the sequencer owns the hit
    isThrow: true, noFlowCancel: true,
  },
  // jab → jab → jab (3 connect) → 4th becomes MACHINE-GUN BLOWS: a 4-hit rapid
  // flurry. Cancel it into a cross → OVERHAND that blasts them away.
  machinegun: {
    anim: 'machinegun', startup: 3, active: 18, recovery: 10,
    damage: 14, hitstun: 12, blockstun: 7, stamina: 7,
    guard: 'mid', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_LIGHT,   // kbx 0: NO push — freezes them in place
    hitbox: { x: 16, y: -150, w: 94, h: 44 },
    multihit: { times: 4, interval: 1 }, noStunDecay: true, chainOnly: true, cancels: ['overhand'],   // interval 1 = a blow EVERY frame
  },
  // the punctuation after the machine-gun: a rear-hand OVERHAND that smacks them
  // clear across the stage (blast, like the back kick). chains only off machinegun.
  // THE FLATLINER (just-frame): cancelled within CFG.FLATLINER_JF_WINDOW frames of the
  // machine-gun's FINAL (4th) hit, a CLEAN hit diverts to the one-punch-KO cinematic
  // instead of the blast (see fighter.tryCancel just-frame prime + combat.landAttack divert).
  overhand: {
    anim: 'overhand', startup: 7, active: 4, recovery: 18,
    damage: 80, hitstun: 0, blockstun: 14, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 9, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -168, w: 108, h: 58 },
    // sideSpike: horizontal blast (generic — other moves can use it). electric: + electrocution (overhand only).
    // armor: the robot arm powers THROUGH a mash-out attempt — the payoff punch can't be poked out.
    blast: true, sideSpike: true, electric: true, heavy: true, popsGround: true, chainOnly: true, noFlowCancel: true, armor: 1,
    canFlatline: true,   // eligible for the just-frame one-punch-KO divert (combat.js reads the prime)
  },
  // frontkick (connected) → forward+P: SUPERMAN PUNCH. A flying diving overhand
  // that LEAPS forward on a flat flyknee-style arc (real air state) and crashes a
  // rear-hand overhand down. On a grounded hit it GROUND-BOUNCES them (hard
  // knockdown that pops off the slam). String-only ender, huge commitment on whiff.
  superman: {
    anim: 'superman', startup: 4, active: 999, recovery: 0,   // active-until-landing, like the other flight moves
    damage: 105, hitstun: 0, blockstun: 16, stamina: 12,
    guard: 'high', kind: 'punch', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 10, y: -120, w: 70, h: 64 },   // relative to airborne feet — big overhand box angled down-forward
    air: true, flight: { vx: CFG.SUPERMAN_VX, vy: CFG.SUPERMAN_VY },   // flat, FAST leap (flyknee-modeled), travels a big chunk of screen
    knockdown: true, groundBounce: true, heavy: true, popsGround: true, chainOnly: true, dashTrail: true,   // afterimages stream off the leap — free swagger, zero art
  },
  // run + DOWN: a low SLIDE TACKLE that takes the legs out and POPS them airborne.
  slidetackle: {
    anim: 'slidetackle', startup: 4, active: 10, recovery: 16,
    damage: 50, hitstun: 0, blockstun: 12, stamina: 8,
    guard: 'low', kind: 'kick', kbx: 4, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 18, y: -46, w: 96, h: 46 },
    launcher: true, launchVy: -11, heavy: true, popsGround: true, slide: true,
  },
};

// Neutral-state button+direction → move name.
// 'forward'/'back' are relative to facing; up does NOT jump (jump is its own button).
// `oppDowned` includes the fallheavy collapse — soccer's startup bridges into the
// downed state, so kicking someone mid-drop comes out as the punish, not a whiffed legkick.
// Input → move name, driven by the active CHARACTER's maps (js/characters.js). `char` is the
// fighter's character def. dirCat ∈ up|down|forward|back|neutral (neutral = the fallback for any
// unlisted direction). Per-character maps let a 2nd character reuse the same input grammar with a
// totally different moveset. The brawler maps reproduce the original switch behavior exactly.
function resolveNeutralMove(btn, dirCat, oppDowned, closeToOpp, char) {
  const map = char && char.neutralMap && char.neutralMap[btn];
  if (!map) return null;
  // forward+K vs a close DOWNED opponent → the OTG kick (brawler: soccer kick) instead of forward
  if (btn === 'kick' && dirCat === 'forward' && oppDowned && closeToOpp && char.otgKickForward) return char.otgKickForward;
  return map[dirCat] != null ? map[dirCat] : map.neutral;
}

// In-air button+direction → aerial move name. One attack per jump (the caller gates with
// usedAirAttack). Brawler: down = the DIVE for both buttons; else the standard jump-in.
function resolveAirMove(btn, dirCat, char) {
  const map = char && char.airMap && char.airMap[btn];
  if (!map) return null;
  return map[dirCat] != null ? map[dirCat] : map.neutral;
}

// Run-state button → dash attack (the run COMMITS into a dedicated lunge instead of a normal).
function resolveDashMove(btn, char) {
  return (char && char.dashMap && char.dashMap[btn]) || null;
}
