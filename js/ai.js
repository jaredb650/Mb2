// ─────────────────────────────────────────────────────────────
// ai.js — the CPU opponent.
//
// A CPU drives a fighter's virtual Pad with synthetic HELD button states, so it
// plays by exactly the rules a human does: presses are edges, the direction held
// on the press frame picks the move, strings need real cancel timing, stamina
// gasses it out, and it can only block by holding away.
//
//     const cpu = new CPU(level);            // level 1..5, default 3
//     pad.update(cpu.update(self, opp, game))   // once per logic frame (freezes included)
//
// ARCHITECTURE (top to bottom in this file)
//
//   1. AI_LEVELS   the difficulty table. Every knob that separates a beginner
//                  from a killer: reaction time, guard discipline, combo hands,
//                  punish rate, patience between decisions, deliberate blunders.
//
//   2. AI_PLANS    one hand-authored game plan per character: the combo ROUTES
//                  it knows (as inputs + the move each input must produce), what
//                  it does to a floored / launched body, its jump-in buttons,
//                  and a few style weights (rushdown vs zoner, grab-happy…).
//                  Routes are verified in tools/sim (`sim.js --routes`).
//
//   3. Kit analysis   everything that CAN be derived from data is: reach comes
//                  from hitboxes (+lunge), speed from frame data, low/overhead/
//                  launcher/armor/projectile from move flags, walk/jump arcs
//                  from stats. The same analysis is run on the OPPONENT's kit,
//                  which is how it knows a threat's range and guard height.
//                  A character with no hand-authored plan still gets one built
//                  from its move table (aiGenericPlan).
//
//   4. class CPU   the brain. Each frame, in priority order:
//        perceive   the opponent's state changes reach the brain only after a
//                   reaction delay (it reads what a player SEES — state, move,
//                   position, projectiles — never the other pad).
//        forced     bodies it doesn't own: mash out of grabs, tech throws and
//                   knockdowns, pick a wakeup, hold guard through hitstun.
//        routes     a combo in progress: each link is pressed off the previous
//                   move's contact (hit-confirms, drops and all).
//        sequences  jump-ins, dash-ins, evasive backdashes.
//        defense    block / parry / anti-air / evade the perceived threat.
//        openings   execute, ground-and-pound, OTG, juggle, whiff- and
//                   block-punish, supers.
//        neutral    pick an intent (a route, a jump-in, a dash, a zoning tool),
//                   walk to ITS range, fire; otherwise hold spacing.
//
// Nothing here allocates per frame: the output object, the threat record and the
// perception queue are all reused.
// ─────────────────────────────────────────────────────────────

// ═════════════════════════════════════════════════════════════
// 1. DIFFICULTY
// ═════════════════════════════════════════════════════════════
//   react      frames before a visible change in the opponent reaches the brain [min,max]
//   block      chance to guard a threat it has perceived        blockHold  …once already blocking
//   late       chance a guard raised at the last instant still goes up (in this engine a guard
//              that fresh IS a parry — so slow eyes eat the hit instead of parrying by accident)
//   slow       how much of its remaining error disappears against a threat it saw coming from a
//              long way off (a jump-in, a big wind-up, a far projectile): telegraphs are easier
//   stance     chance to pick the right height vs a low / overhead it has seen
//   lowDef     chance its DEFAULT guard is crouching (covers lows + mids)
//   respect    chance to hold guard when it has no reason to yet (after its own blocked
//              string, on wakeup, standing in the opponent's range)
//   parry      chance to go for a timed parry instead of a plain block (never perfect)
//   link       chance each combo link comes out          linkJit  extra frames of hand delay
//   confirm    chance it hit-confirms (stops a string that was blocked)
//   punish     chance it punishes an opening it has seen
//   antiAir, tech, wake, throwTech    the corresponding skill checks
//   mash       frames between presses when mashing out of a grab
//   think      idle frames between offensive decisions [min,max]
//   rangeErr   ± px of error in its sense of distance
//   stam       stamina it refuses to dip below
//   pushblock  chance per blocked hit (after the first) to pushblock
//   mistake    chance per decision of a deliberate blunder
//   zone       how well it deals with projectiles, traps and supers
//   superIQ    1 thrown raw · 2 + at a sensible range · 3 + as a punish / confirm / counter
//   adapt      how strongly it leans toward routes that have been working this match
//   juggle     re-launches it will take off one launch before letting the body fall
const AI_LEVELS = [null,
  { react: [24, 34], block: 0.22, blockHold: 0.55, late: 0.12, slow: 0.15, stance: 0.30, lowDef: 0.15, respect: 0.12, parry: 0,
    link: 0.62, linkJit: 6, confirm: 0, punish: 0.10, antiAir: 0.06, tech: 0.06, wake: 0.10, throwTech: 0.02, mash: 11,
    think: [36, 72], rangeErr: 52, stam: 0, pushblock: 0, mistake: 0.14, zone: 0.20, superIQ: 1, adapt: 0, juggle: 1 },
  { react: [18, 27], block: 0.42, blockHold: 0.72, late: 0.28, slow: 0.30, stance: 0.48, lowDef: 0.45, respect: 0.35, parry: 0,
    link: 0.78, linkJit: 4, confirm: 0.20, punish: 0.28, antiAir: 0.20, tech: 0.20, wake: 0.28, throwTech: 0.07, mash: 8,
    think: [26, 52], rangeErr: 32, stam: 6, pushblock: 0.01, mistake: 0.07, zone: 0.40, superIQ: 1, adapt: 0.25, juggle: 1 },
  { react: [14, 21], block: 0.60, blockHold: 0.86, late: 0.62, slow: 0.45, stance: 0.66, lowDef: 0.70, respect: 0.55, parry: 0.04,
    link: 0.89, linkJit: 3, confirm: 0.50, punish: 0.50, antiAir: 0.40, tech: 0.40, wake: 0.50, throwTech: 0.16, mash: 6,
    think: [16, 34], rangeErr: 18, stam: 10, pushblock: 0.03, mistake: 0.035, zone: 0.60, superIQ: 2, adapt: 0.5, juggle: 2 },
  { react: [11, 16], block: 0.76, blockHold: 0.94, late: 0.80, slow: 0.55, stance: 0.80, lowDef: 0.82, respect: 0.70, parry: 0.10,
    link: 0.94, linkJit: 2, confirm: 0.72, punish: 0.68, antiAir: 0.56, tech: 0.56, wake: 0.66, throwTech: 0.28, mash: 4,
    think: [11, 23], rangeErr: 11, stam: 14, pushblock: 0.05, mistake: 0.015, zone: 0.80, superIQ: 3, adapt: 0.8, juggle: 2 },
  { react: [8, 11], block: 0.90, blockHold: 0.98, late: 0.94, slow: 0.65, stance: 0.92, lowDef: 0.90, respect: 0.82, parry: 0.20,
    link: 0.99, linkJit: 1, confirm: 0.92, punish: 0.96, antiAir: 0.85, tech: 0.85, wake: 0.90, throwTech: 0.42, mash: 3,
    think: [2, 8], rangeErr: 4, stam: 18, pushblock: 0.07, mistake: 0.003, zone: 0.94, superIQ: 3, adapt: 1, juggle: 3 },
];
const AI_DEFAULT_LEVEL = 3;

// ═════════════════════════════════════════════════════════════
// 2. GAME PLANS
// ═════════════════════════════════════════════════════════════
// A ROUTE is a list of steps  [input, expect, cond?, opts?] :
//   input   direction letters + buttons:  f forward · b back · u up · d down  +  P K J S
//           ('fP' = forward+punch, 'PK' = punch+kick together, 'b' = just hold back)
//   expect  the move (or state) that input must produce — the link is only "landed" when it does
//   cond    WHEN to press, relative to the previous step:
//             (none) on contact (hit or block)      'h'    only on a clean hit (the confirm)
//             'now'  at once (jump-converts, weave)  'auto' no press: the engine chains it itself
//             'last' after a multi-hit's final hit   'late' …and a beat after that
//             'jf'   on the final hit's freeze (the Flatliner just-frame)
//             'idle' once it can act again (after a cinematic / knockdown the route caused)
//             'clinch' once the clinch is locked
//   opts    { hold: frames to keep the button down, post: direction to hold afterwards, postN: for how long }
// Route fields:
//   w     weight when choosing          lv   minimum level that knows it
//   use   where it applies:  n neutral · p punish · o on a floored body · j juggle · a anti-air · z zoning
//   tag   low | high | grab | gb(guard break) | armor — drives the mix-up weighting vs a blocker
//   r     [min,max] start range override (melee ranges are derived from the starter's hitbox)
//   cd    frames before it may be picked again      drift  false = don't walk forward during it
//   fin   a finisher: only considered once the opponent is at or below this fraction of their health
//   meter true = needs a full super meter (a confirm INTO a super)
// `air` = jump-in buttons, `a2a` = air-to-air answers to a jump, `dash` = run options,
// `style` = how the character likes to play.
const AI_PLANS = {
  // ── MEKA: all-round bruiser. Jab strings into knockdowns, liver shots, the magic combo,
  //    then the floor game (soccer kick / ground-and-pound / meteor elbow).
  brawler: {
    style: { keep: [150, 235], rush: 0.80, jump: 0.35, dash: 0.40, grab: 0.50, zone: 0 },
    routes: [
      { id: 'jab-cross-hook', w: 5, use: 'np', s: [['P', 'jab'], ['fP', 'cross'], ['fP', 'hook', 'h']] },
      { id: 'magic-combo', w: 4, use: 'np', lv: 2, s: [['P', 'jab'], ['fP', 'cross'], ['uP', 'uppercut', 'h'], ['fP', 'cross'], ['bK', 'backkick', 'idle']] },
      { id: 'machinegun-overhand', w: 3.5, use: 'np', s: [['P', 'jab'], ['P', 'jab'], ['P', 'jab'], ['', 'machinegun', 'auto'], ['fP', 'overhand', 'late']] },
      { id: 'flatliner', w: 1.2, use: 'np', lv: 4, fin: 0.4, s: [['P', 'jab'], ['P', 'jab'], ['P', 'jab'], ['', 'machinegun', 'auto'], ['fP', 'overhand', 'jf']] },
      { id: 'gazelle', w: 2, use: 'n', s: [['P', 'jab'], ['P', 'jab'], ['fP', 'gazelle', 'h']] },
      { id: 'liver-axe', w: 3, use: 'np', s: [['dP', 'crouchjab'], ['dP', 'livershot'], ['uK', 'axekick', 'h']] },
      { id: 'liver-sweep', w: 1.5, use: 'n', tag: 'low', s: [['dP', 'crouchjab'], ['dP', 'livershot'], ['dK', 'sweep']] },
      { id: 'liver-super-combo', w: 6, use: 'np', lv: 4, meter: true, s: [['dP', 'crouchjab'], ['dP', 'livershot'], ['bS', 'superstart', 'idle']] },   // the crumple is long enough for the back-super's grab
      { id: 'frontkick-superman', w: 3, use: 'np', s: [['fK', 'frontkick'], ['fP', 'superman', 'h']] },
      { id: 'frontkick-tornado', w: 2, use: 'n', tag: 'high', s: [['fK', 'frontkick'], ['bK', 'tornado']] },
      { id: 'legkick-calf', w: 2.5, use: 'n', tag: 'low', s: [['K', 'legkick'], ['K', 'calfkick']] },
      { id: 'backfist-elbow', w: 2, use: 'n', tag: 'armor', s: [['bP', 'backfist'], ['fP', 'spinelbow']] },
      { id: 'jab-cross-elbow', w: 2, use: 'np', s: [['P', 'jab'], ['fP', 'cross'], ['bP', 'spinelbow', 'h']] },
      { id: 'jab-sweep', w: 2, use: 'n', tag: 'low', s: [['P', 'jab'], ['dK', 'sweep']] },
      { id: 'jab-axe', w: 1.2, use: 'n', tag: 'high', s: [['P', 'jab'], ['uK', 'axekick']] },
      { id: 'frontkick', w: 2, use: 'n', s: [['fK', 'frontkick']] },
      { id: 'backkick', w: 0.8, use: 'np', s: [['bK', 'backkick']] },
      { id: 'flying-knee', w: 1.2, use: 'n', lv: 2, r: [230, 400], s: [['uK', 'axekick'], ['J', 'flyknee', 'now']] },
      { id: 'soccer-kick', w: 4, use: 'o', r: [0, 150], s: [['fK', 'soccer']] },
      { id: 'meteor-elbow', w: 2, use: 'o', lv: 2, special: 'meteor', r: [40, 230] },
      { id: 'juggle-uppercut', w: 3, use: 'ja', s: [['uP', 'uppercut']] },
      { id: 'juggle-backkick', w: 1.5, use: 'j', lv: 3, s: [['bK', 'backkick']] },
      { id: 'flying-uppercut', w: 2, use: 'a', lv: 4, s: [['uP', 'uppercut'], ['J', 'flyuppercut', 'now']] },
    ],
    air: [{ in: 'K', m: 'jumpkick', w: 3 }, { in: 'dK', m: 'divekick', w: 2 }, { in: 'P', m: 'airpunch', w: 1 }],
    a2a: [{ in: 'P', m: 'airpunch' }, { in: 'dP', m: 'elbowdrop' }],                 // air-to-air (the elbow spikes a jumper and drags them under the eruption)
    dash: [{ in: 'P', m: 'dashpunch', w: 2 }, { in: 'K', m: 'dashkick', w: 2 }, { in: 'd', m: 'slidetackle', w: 1.5 }, { in: 'PK', m: 'clinchgrab', w: 1 }],
  },

  // ── ANDROMEDA: rushdown knife + gun. Every string is a signature chain into a cinematic;
  //    pistol / rifle at range, tele-slash and dive grab from the air, bullet arts by holding.
  vesper: {
    style: { keep: [150, 260], rush: 0.85, jump: 0.55, dash: 0.55, grab: 0.30, zone: 0.45 },
    routes: [
      { id: 'aerial-rave', w: 5, use: 'np', s: [['P', 'slash'], ['fP', 'thrust'], ['uP', 'risingslash', 'h']] },
      { id: 'shish-kebab', w: 4, use: 'np', s: [['P', 'slash'], ['P', 'slash2'], ['fP', 'thrust']] },
      { id: 'execution', w: 4, use: 'np', s: [['fP', 'thrust'], ['dP', 'hamstring'], ['bP', 'pistol', 'h']] },
      { id: 'skeet', w: 3, use: 'np', s: [['fP', 'thrust'], ['dP', 'hamstring'], ['bK', 'shotgun', 'h']] },
      { id: 'knife-rekka', w: 2.5, use: 'n', s: [['P', 'slash'], ['P', 'slash2'], ['P', 'slash3', 'h']] },
      { id: 'skyhook', w: 1.5, use: 'np', lv: 2, s: [['uP', 'risingslash'], ['uP', 'risingslash'], ['uK', 'upshot', 'idle']] },
      { id: 'gunkick-bullets', w: 2.5, use: 'n', tag: 'low', s: [['K', 'gunkick', '', { hold: 22 }]] },
      { id: 'frontkick-sidekick', w: 3, use: 'n', s: [['fK', 'heelshot'], ['K', 'sidekick', 'h']] },
      { id: 'hamstring-shotgun', w: 2.5, use: 'np', tag: 'low', s: [['dP', 'hamstring'], ['bK', 'shotgun', 'h']] },
      { id: 'hamstring-tango', w: 5, use: 'np', lv: 4, meter: true, s: [['dP', 'hamstring'], ['fS', 'superstart', 'idle']] },   // buckle → Killer Tango
      { id: 'stab-thrust-bullets', w: 2, use: 'n', s: [['P', 'slash'], ['fP', 'thrust', '', { hold: 26 }]] },
      { id: 'stab-bullets', w: 1.5, use: 'n', s: [['P', 'slash', '', { hold: 22 }]] },
      { id: 'shotgun', w: 1, use: 'np', s: [['bK', 'shotgun']] },
      { id: 'pistol', w: 3, use: 'z', r: [230, 760], s: [['bP', 'pistol']] },
      { id: 'rifle', w: 3, use: 'z', tag: 'gb', r: [300, 1100], s: [['dK', 'rifleburst']] },
      { id: 'soccer-kick', w: 3, use: 'o', r: [0, 150], s: [['fK', 'soccer']] },
      { id: 'rifle-scoop', w: 1.5, use: 'o', lv: 3, r: [220, 800], s: [['dK', 'rifleburst']] },
      { id: 'upshot', w: 3, use: 'ja', s: [['uK', 'upshot']] },
      { id: 'rising-slash', w: 1.5, use: 'ja', s: [['uP', 'risingslash']] },
    ],
    air: [{ in: 'fP', m: 'teleslash', w: 3, band: [240, 420], trig: 350 }, { in: 'dP', m: 'elbowdrop', w: 2 }, { in: 'K', m: 'jumpkick', w: 2 },
      { in: 'dK', m: 'airspike', w: 1.5 }, { in: 'fK', m: 'airuzi', w: 1, band: [220, 420], trig: 420 },
      { in: 'K', m: 'jumpkick', w: 1.5, band: [300, 470], dash: true }, { in: 'dP', m: 'elbowdrop', w: 1.5, band: [300, 470], dash: true }],   // jump → air dash → strike
    a2a: [{ in: 'uK', m: 'scissorkick' }, { in: 'uP', m: 'aerupslash' }, { in: 'P', m: 'airslash' }],   // the scissor is an air GRAB
    dash: [{ in: 'P', m: 'dashpunch', w: 2 }, { in: 'K', m: 'dashkick', w: 2 }, { in: 'd', m: 'slidetackle', w: 2 }, { in: 'PK', m: 'clinchgrab', w: 1 }],
    airDash: true,
  },

  // ── XAMORA: slow winged zoner. Owns the mid-screen with the staff, throws orbs and traps
  //    from range, and snatches anyone who gets inside with the unblockable Talon.
  xamora: {
    style: { keep: [240, 360], rush: 0.35, jump: 0.20, dash: 0.08, grab: 0.60, zone: 0.85 },
    routes: [
      { id: 'staff-rekka', w: 4, use: 'np', drift: false, s: [['P', 'staffswat'], ['P', 'staffswat2'], ['P', 'staffswat3', 'h']] },
      { id: 'swat-thrust', w: 3, use: 'n', drift: false, s: [['P', 'staffswat'], ['fP', 'extendthrust']] },
      { id: 'swat-sweep', w: 2, use: 'n', tag: 'low', drift: false, s: [['P', 'staffswat'], ['dP', 'staffsweep']] },
      { id: 'swat-pole', w: 2, use: 'n', drift: false, s: [['P', 'staffswat'], ['uP', 'risingpole']] },
      { id: 'extend-thrust', w: 3, use: 'n', drift: false, r: [190, 0], s: [['fP', 'extendthrust']] },
      { id: 'spear-rush', w: 3, use: 'np', drift: false, s: [['fK', 'spearrush']] },
      { id: 'staff-sweep', w: 2, use: 'n', tag: 'low', drift: false, s: [['dP', 'staffsweep']] },
      { id: 'rising-pole', w: 1.5, use: 'nja', drift: false, s: [['uP', 'risingpole']] },
      { id: 'crescent-slam', w: 1.6, use: 'np', tag: 'gb', drift: false, s: [['bP', 'crescentslam']] },
      { id: 'smite', w: 1.4, use: 'np', tag: 'high', drift: false, r: [100, 0], s: [['bK', 'smite']] },
      { id: 'shockwave', w: 3, use: 'z', r: [260, 900], s: [['uP', 'risingpole']] },
      { id: 'vacuum', w: 3, use: 'z', r: [260, 800], s: [['K', 'vacuum']] },
      { id: 'lantern', w: 2, use: 'z', r: [150, 430], cd: 200, s: [['dK', 'lantern']] },
      { id: 'soccer-kick', w: 3, use: 'o', r: [0, 150], s: [['fK', 'soccer']] },
      { id: 'lantern-oki', w: 1.5, use: 'o', lv: 3, r: [60, 180], cd: 200, s: [['dK', 'lantern']] },
      { id: 'skypillar', w: 3, use: 'ja', s: [['uK', 'skypillar']] },
    ],
    air: [{ in: 'fP', m: 'glidepoke', w: 3 }, { in: 'dK', m: 'divebomb', w: 2 }, { in: 'P', m: 'airstaff', w: 1.5 }, { in: 'dP', m: 'meteorstaff', w: 1 }, { in: 'K', m: 'fallingstar', w: 0.8, band: [60, 200], trig: 60, any: true }],   // drop the orb from directly overhead
    a2a: [{ in: 'uK', m: 'skytalon' }, { in: 'uP', m: 'wingbeat' }],                 // Sky Talon snatches a jumper out of the air
    dash: [{ in: 'PK', m: 'clinchgrab', w: 2 }, { in: 'P', m: 'dashpunch', w: 1 }],
    glide: true,
  },

  // ── GIIIOOO: fastest boxer, tiny hits, endless strings. Flicker pressure into the
  //    COMBINATION, shin rain → haymaker, the dempsey roll, low/overhead off the slide,
  //    three air normals per jump, the weave, and the install super.
  giiiooo: {
    style: { keep: [120, 200], rush: 0.95, jump: 0.50, dash: 0.60, grab: 0.40, zone: 0 },
    routes: [
      { id: 'combination', w: 5, use: 'np', s: [['P', 'gjab'], ['P', 'gjab'], ['fP', 'onetwo'], ['fP', 'goverhand', 'h'], ['bP', 'checkhook', 'idle']] },
      { id: 'shin-rain-haymaker', w: 4, use: 'np', s: [['K', 'footjab'], ['K', 'footjab2'], ['K', 'footjab3'], ['fP', 'haymaker', 'last']] },
      { id: 'shin-rain-whip', w: 2, use: 'n', s: [['K', 'footjab'], ['K', 'footjab2'], ['K', 'footjab3'], ['bK', 'whipkick', 'last']] },
      { id: 'dempsey-roll', w: 4, use: 'np', s: [['dP', 'shovelhook'], ['fP', 'dempsey'], ['fP', 'goverhand', 'last']] },
      { id: 'slide-skipsmash', w: 3, use: 'n', tag: 'low', s: [['fK', 'slidekick'], ['fP', 'skipsmash']] },
      { id: 'jab-slide-skipsmash', w: 2, use: 'n', tag: 'high', s: [['P', 'gjab'], ['fK', 'slidekick'], ['fP', 'skipsmash']] },
      { id: 'jab-rising-hook', w: 2.5, use: 'n', then: 'air', s: [['P', 'gjab'], ['uP', 'risinghook', 'h']] },
      { id: 'foot-snap-lift', w: 2, use: 'n', then: 'air', s: [['K', 'footjab'], ['uK', 'snaplift', 'h']] },
      { id: 'check-hook', w: 1.5, use: 'np', s: [['bP', 'checkhook']] },
      { id: 'whip-kick', w: 1.2, use: 'np', s: [['bK', 'whipkick']] },
      { id: 'ankle-jabs', w: 1.2, use: 'n', tag: 'low', s: [['dK', 'anklflick'], ['P', 'gjab'], ['fP', 'onetwo']] },
      { id: 'jab-weave-hook', w: 2, use: 'n', lv: 3, s: [['P', 'gjab'], ['P', 'gjab'], ['bJ', 'backdash'], ['P', 'checkhook', 'now']] },
      { id: 'ankle-otg', w: 1, use: 'o', r: [0, 150], s: [['fK', 'anklflick']] },
      { id: 'rising-hook', w: 3, use: 'ja', then: 'air', s: [['uP', 'risinghook']] },
      { id: 'snap-lift', w: 2, use: 'ja', then: 'air', s: [['uK', 'snaplift']] },
    ],
    air: [{ in: 'K', m: 'gairkick', w: 3 }, { in: 'P', m: 'gairjab', w: 2 }, { in: 'dK', m: 'stompdive', w: 2 }, { in: 'fK', m: 'jetkick', w: 1.5 }, { in: 'fP', m: 'gaircross', w: 1.5 }, { in: 'dP', m: 'gairdown', w: 1 }],
    a2a: [{ in: 'uP', m: 'gairupper' }, { in: 'uK', m: 'bicyclekick' }],
    dash: [{ in: 'P', m: 'dashrush', w: 3 }, { in: 'K', m: 'dashslide', w: 2 }, { in: 'PK', m: 'clinchgrab', w: 1 }],
    airChain: true,
    gpWeight: 5,          // tiny OTG damage of his own → the ground-and-pound is his real knockdown payoff
  },

  // ── BLACKWILL: slow heavy grappler. Machete rekka, the Meat Hook, the armored Executioner,
  //    grenades and fire at range, and the chainsaw grab that out-reaches everyone.
  blackwill: {
    style: { keep: [190, 290], rush: 0.60, jump: 0.20, dash: 0.30, grab: 0.80, zone: 0.60 },
    routes: [
      { id: 'machete-rekka', w: 5, use: 'np', s: [['P', 'machete'], ['P', 'machete2'], ['P', 'cleave']] },
      { id: 'meat-hook', w: 4, use: 'np', s: [['P', 'machete'], ['dP', 'gutslash'], ['fP', 'harpoonchop']] },
      { id: 'gut-boot-saw', w: 3, use: 'n', tag: 'low', s: [['dP', 'gutslash'], ['K', 'boot'], ['fK', 'sawsweep', 'h']] },
      { id: 'harpoon-rekka', w: 3, use: 'np', r: [0, 185], s: [['fP', 'harpoonchop'], ['P', 'machete'], ['P', 'machete2'], ['P', 'cleave']] },   // from max harpoon range the backswing whiffs
      { id: 'boot-grenade', w: 2, use: 'n', s: [['K', 'boot'], ['dK', 'grenadetoss']] },
      { id: 'boot-saw', w: 2, use: 'n', s: [['K', 'boot'], ['fK', 'sawsweep', 'h']] },
      { id: 'executioner', w: 2.2, use: 'np', tag: 'armor', s: [['bP', 'executioner']] },
      { id: 'saw-swing', w: 1.8, use: 'n', tag: 'high', s: [['uK', 'sawswing'], ['fK', 'sawsweep', 'last']] },
      { id: 'saw-rev', w: 0.8, use: 'np', tag: 'high', lv: 2, s: [['uK', 'sawswing', '', { hold: 42 }]] },
      { id: 'saw-sweep', w: 2, use: 'nj', s: [['fK', 'sawsweep']] },
      { id: 'ripper', w: 1.2, use: 'nja', s: [['uP', 'ripperupper']] },
      { id: 'grenade', w: 3, use: 'z', r: [200, 400], cd: 90, s: [['dK', 'grenadetoss']] },
      { id: 'grenade-cooked', w: 1.5, use: 'z', lv: 3, r: [150, 330], cd: 90, s: [['dK', 'grenadetoss', '', { hold: 34 }]] },
      { id: 'molotov', w: 3, use: 'z', r: [360, 560], cd: 120, s: [['bK', 'molotovtoss']] },
      { id: 'molotov-deep', w: 2, use: 'z', r: [560, 900], cd: 120, s: [['bK', 'molotovtoss', '', { post: 'f', postN: 18 }]] },
      { id: 'curb-stomp', w: 4, use: 'o', r: [0, 140], s: [['fK', 'curbstomp']] },
      { id: 'executioner-aa', w: 1.5, use: 'a', lv: 3, s: [['bP', 'executioner']] },
    ],
    air: [{ in: 'fP', m: 'horizonchop', w: 3 }, { in: 'K', m: 'bodysplash', w: 2 }, { in: 'fK', m: 'dropkick', w: 2 }, { in: 'dK', m: 'sawplunge', w: 1.5 }, { in: 'P', m: 'airmachete', w: 1 }, { in: 'dP', m: 'gravedigger', w: 1 }],
    a2a: [{ in: 'uP', m: 'skycleave' }, { in: 'uK', m: 'airfrag' }],
    dash: [{ in: 'P', m: 'runcleave', w: 2 }, { in: 'K', m: 'runtackle', w: 2 }, { in: 'PK', m: 'clinchgrab', w: 2 }],
  },
};

// How each projectile-throwing MOVE threatens (keyed by move.projectile): rough speed in px/frame
// and guard height. Projectiles already in the air are read straight from the Projectiles array.
const AI_PROJ = {
  pistolround: { v: 22 }, rifleround: { v: 44, gb: true }, wisp: { v: 9 }, tremor: { v: 11, low: true }, shockwave: { v: 11, low: true },
  vacuum: { v: 7 }, burst: { v: 22 }, lantern: { trap: true }, wispdown: { trap: true }, grenade: { trap: true }, molotov: { trap: true },
};

// ═════════════════════════════════════════════════════════════
// 3. KIT ANALYSIS — derived from the move / character data
// ═════════════════════════════════════════════════════════════
const AI_KITS = new Map();      // character def → kit
const AI_PLAN_CACHE = new Map();   // character def → compiled plan

const AI_ACT = { idle: 1, walk: 1, crouch: 1, run: 1 };            // can start an action
const AI_NEUTRAL = { idle: 1, walk: 1, crouch: 1 };
const AI_MOVE = { attack: 1, airattack: 1, flyattack: 1 };         // a strike is live
const AI_FLOOR = { downed: 1, fallheavy: 1 };
const AI_MASH = { clinched: 1, gpmounted: 1, sawgrabbed: 1 };      // grabs you mash out of
const AI_HELD = { thrown: 1, suplexed: 1 };                        // throws with a tech window
const AI_STUN = { hitstun: 1, crumple: 1, parried: 1, gassed: 1, wallsplat: 1, electrified: 1 };
// states the opponent is put INTO by our own action — we know they are coming, so they register fast
const AI_CAUSED = { hitstun: 1, launched: 1, crumple: 1, fallheavy: 1, downed: 1, wallsplat: 1, electrified: 1, blockstun: 1,
  thrown: 1, clinched: 1, parried: 1, executed: 1, countered: 1, gpmounted: 1, sawgrabbed: 1, suplexed: 1, crumpled: 1 };
// "expect" names that are fighter STATES rather than moves
const AI_STATE_EXPECT = { clinchgrab: 1, throwgrab: 1, backdash: 1, suplexthrow: 1, throwanim: 1, gpmount: 1, superstart: 1, prejump: 1, run: 1 };

function aiRand(a, b) { return a + Math.random() * (b - a); }
function aiRandInt(a, b) { return a + ((Math.random() * (b - a + 1)) | 0); }
function aiChance(p) { return Math.random() < p; }

// Everything worth knowing about one move, read off its data.
function aiMoveInfo(name, mv) {
  let near = 1e9, far = -1e9, top = 1e9, bot = -1e9;
  const hb = mv.hitbox, segs = Array.isArray(hb) ? hb : (hb ? [hb] : []);
  for (const s of segs) {
    if (!(s.w > 0 && s.h > 0)) continue;
    near = Math.min(near, s.x); far = Math.max(far, s.x + s.w);
    top = Math.min(top, s.y); bot = Math.max(bot, s.y + s.h);
  }
  const melee = far > -1e9;
  const startup = mv.startup || 0, endless = (mv.active || 0) >= 900;   // 999 = "active until landing"
  const active = endless ? 0 : (mv.active || 0), recovery = mv.recovery || 0;
  // ground travel before the hit: authored lunge, the gazelle-style hop, the slide
  const lunge = (mv.lungeVx || 0) * startup + (mv.gazelleHop ? mv.gazelleHop.vx * 8 : 0) + (mv.slide ? 110 : 0);
  const multi = mv.multihit ? mv.multihit.times : 0;
  return {
    name, mv, startup, active, recovery, endless, total: startup + active + recovery,
    melee, near: melee ? near : 0, far: melee ? far : 0, top: melee ? top : 0, bot: melee ? bot : 0,
    lunge, reach: melee ? far + lunge : 0,
    low: mv.guard === 'low', high: mv.guard === 'high',
    proj: mv.projectile || (mv.burst ? 'burst' : null),
    launcher: !!mv.launcher, crumple: !!mv.crumple, armor: mv.armor || 0, heavy: !!mv.heavy, gb: !!mv.guardBreak,
    kd: !!(mv.knockdown || mv.groundBounce || mv.blast || mv.spike != null || mv.groundCrush || mv.launcher || mv.crescentSlam),
    multi, cost: mv.stamina || 0, dmg: (mv.damage || 0) * (multi || 1), air: !!mv.air, flight: !!mv.flight,
  };
}

function aiKit(ch) {
  let K = AI_KITS.get(ch);
  if (K) return K;
  const moves = ch.moves || {}, S = ch.stats || {};
  K = { ch, id: ch.id, info: {}, input: {}, airInput: {}, raw: [], aa: [], fast: null, threat: 120 };
  for (const name in moves) K.info[name] = aiMoveInfo(name, moves[name]);
  // which raw input throws each move ('' = neutral)
  const DIRS = [['neutral', ''], ['forward', 'f'], ['back', 'b'], ['up', 'u'], ['down', 'd']];
  const BTNS = [['punch', 'P'], ['kick', 'K']];
  const fill = (map, table) => {
    if (!map) return;
    for (const [btn, B] of BTNS) {
      const m = map[btn]; if (!m) continue;
      for (const [dir, D] of DIRS) {
        const name = m[dir];
        if (name != null && moves[name] && table[name] == null) table[name] = D + B;
      }
    }
  };
  fill(ch.neutralMap, K.input); fill(ch.airMap, K.airInput);
  for (const name in K.input) { const inf = K.info[name]; if (inf.melee) K.raw.push(inf); }
  // fastest practical poke (interrupts, punishes), longest practical threat (spacing), anti-airs
  let threat = 0, poke = 0;
  for (const inf of K.raw) {
    if (!K.fast || inf.startup < K.fast.startup || (inf.startup === K.fast.startup && inf.reach > K.fast.reach)) K.fast = inf;
    if (inf.startup <= 13) threat = Math.max(threat, inf.reach + 30);
    if (inf.startup <= 6) poke = Math.max(poke, inf.reach + 30);
    if (inf.top <= -176 && !inf.high) K.aa.push(inf);
  }
  K.aa.sort((a, b) => (b.launcher - a.launcher) || (a.startup - b.startup));
  K.threat = threat || 130;            // how far its practical buttons reach (spacing)
  K.poke = poke || K.threat;           // …and its FAST ones (who wins a walk-up exchange)
  // locomotion
  const g = S.gravity || CFG.GRAVITY, jv = Math.abs(S.jumpVel || CFG.JUMP_VEL);
  K.walk = S.walkSpeed || CFG.WALK_SPEED; K.run = S.runSpeed || CFG.RUN_SPEED;
  K.airTime = 2 * jv / g; K.jumpDist = (S.jumpDriftFwd || CFG.JUMP_DRIFT_FWD) * K.airTime;
  K.prejump = S.prejumpFrames || CFG.PREJUMP_FRAMES;
  K.grab = CFG.CLINCH_GRAB_RANGE * (ch.grabRangeMult || 1);
  K.half = (CFG.BODY_W / 2) * (S.bodyScale || 1);
  AI_KITS.set(ch, K);
  return K;
}

// A plan for a character nobody wrote one for: every raw normal is a poke, and every
// cancel that can be reached with a raw input becomes a 2-hit string.
function aiGenericPlan(K) {
  const routes = [];
  for (const a of K.raw) {
    const ia = K.input[a.name];
    routes.push({ id: a.name, w: a.heavy ? 1 : 2, use: a.heavy ? 'n' : 'np', tag: a.low ? 'low' : a.high ? 'high' : undefined, s: [[ia, a.name]] });
    for (const c of (a.mv.cancels || [])) {
      if (K.input[c] == null || !K.info[c] || c === a.name) continue;
      routes.push({ id: a.name + '-' + c, w: 2.5, use: 'np', s: [[ia, a.name], [K.input[c], c]] });
    }
    if (a.top <= -176 && !a.high) routes.push({ id: 'aa-' + a.name, w: 2, use: 'ja', s: [[ia, a.name]] });
  }
  for (const name in K.input) { const inf = K.info[name]; if (!inf.melee && inf.proj) routes.push({ id: name, w: 2, use: 'z', r: [250, 800], s: [[K.input[name], name]] }); }
  const air = [];
  for (const name in K.airInput) { const inf = K.info[name]; if (inf.melee) air.push({ in: K.airInput[name], m: name, w: 1 }); }
  return { style: { keep: [150, 250], rush: 0.7, jump: 0.35, dash: 0.35, grab: 0.4, zone: routes.some(r => r.use === 'z') ? 0.4 : 0 }, routes, air, dash: [] };
}

function aiParseInput(str) {
  let d = '', m = 0;
  for (const c of String(str || '')) {
    if (c === 'P') m |= 1; else if (c === 'K') m |= 2; else if (c === 'J') m |= 4; else if (c === 'S') m |= 8; else d += c;
  }
  return { d, m };
}

// Turn a plan table into something the brain can run: parsed steps, derived ranges/costs,
// per-situation lists. Routes that reference a move the character doesn't have are dropped.
function aiCompilePlan(ch) {
  let P = AI_PLAN_CACHE.get(ch);
  if (P) return P;
  const K = aiKit(ch), src = AI_PLANS[ch.kit || ch.id] || AI_PLANS[ch.id] || aiGenericPlan(K), style = src.style;
  const all = [];
  const add = (def) => {
    const r = { id: def.id, w: def.w == null ? 1 : def.w, use: def.use || 'n', tag: def.tag || '', lv: def.lv || 1, cd: def.cd || 0,
      drift: def.drift !== false, special: def.special || '', then: def.then || '', fin: def.fin || 0, meter: !!def.meter, steps: [], min: 0, max: 0, cost: 0, dmg: 0, startup: 0, idx: all.length,
      ground: true, air: def.air || null, goal: def.goal || null };
    for (const st of (def.s || [])) {
      const p = aiParseInput(st[0]), o = st[3] || {};
      const x = st[1];
      if (!ch.moves[x] && !AI_STATE_EXPECT[x]) return null;          // not in this kit (renamed / removed) → skip the route
      r.steps.push({ d: p.d, m: p.m, x, c: st[2] || '', hold: o.hold || 0, post: o.post || '', postN: o.postN || 0 });
      const inf = K.info[x];
      if (inf) { r.cost += inf.cost; r.dmg += inf.dmg; }
    }
    const first = r.steps.length ? K.info[r.steps[0].x] : null;
    if (first) { r.startup = first.startup; r.max = first.melee ? first.reach + K.half - 8 : 0; }
    if (def.r) { r.min = def.r[0] || 0; if (def.r[1]) r.max = def.r[1]; }
    if (def.startup != null) r.startup = def.startup;
    if (def.cost != null) r.cost = def.cost;
    if (def.dmg != null) r.dmg = def.dmg;
    if (r.tag === 'grab' && !r.cd) r.cd = 170;
    r.ground = r.use.indexOf('z') < 0 && !r.special;
    all.push(r);
    return r;
  };
  for (const def of src.routes) add(def);
  // generic tools every character has: a tick throw off its fastest poke, the raw grab, the mount
  if (K.fast && K.input[K.fast.name] != null) add({ id: 'tick-throw', w: 1.5, use: 'n', tag: 'grab', lv: 2, s: [[K.input[K.fast.name], K.fast.name], ['PK', 'throwgrab']] });
  const cmdGrab = ch.chainsawGrab || ch.kit === 'xamora';
  if (cmdGrab) add({ id: ch.chainsawGrab ? 'chainsaw-rip' : 'talon-snatch', w: 3.5, use: 'n', tag: 'grab', r: [0, K.grab - 18], startup: CFG.CLINCH_REACH_FRAME, dmg: 120, cost: 1, s: [['PK', 'clinchgrab']] });
  else {
    add({ id: 'clinch-suplex', w: 1.4, use: 'n', tag: 'grab', r: [0, K.grab - 18], startup: CFG.CLINCH_REACH_FRAME, dmg: 130, cost: 18, s: [['PK', 'clinchgrab'], ['uPK', 'suplexthrow', 'clinch']] });
    add({ id: 'clinch-knee-suplex', w: 1.2, use: 'n', tag: 'grab', r: [0, K.grab - 18], startup: CFG.CLINCH_REACH_FRAME, dmg: 160, cost: 22,
      s: [['PK', 'clinchgrab'], ['K', 'clinchknee', 'clinch'], ['uPK', 'suplexthrow', '', { hold: 3, post: 'u', postN: 26 }]] });
    add({ id: 'clinch-knees-toss', w: 1, use: 'n', tag: 'grab', r: [0, K.grab - 18], startup: CFG.CLINCH_REACH_FRAME, dmg: 110, cost: 10,
      s: [['PK', 'clinchgrab'], ['K', 'clinchknee', 'clinch'], ['K', 'clinchknee', 'clinch'], ['b', 'throwanim', 'clinch']] });
    add({ id: 'clinch-punches-toss', w: 0.8, use: 'n', tag: 'grab', r: [0, K.grab - 18], startup: CFG.CLINCH_REACH_FRAME, dmg: 90, cost: 8,
      s: [['PK', 'clinchgrab'], ['P', 'clinchpunch', 'clinch'], ['P', 'clinchpunch', 'clinch'], ['b', 'throwanim', 'clinch']] });
  }
  add({ id: 'ground-pound', w: src.gpWeight || 3, use: 'o', special: 'gp', r: [0, CFG.GROUNDPOUND_RANGE - 6], dmg: 136, cost: 1, s: [['PK', 'gpmount']] });
  // pseudo-routes: jump-ins (one per air button) and dash-ins (one per run option)
  for (const a of (src.air || [])) {
    const inf = K.info[a.m]; if (!inf) continue;
    const p = aiParseInput(a.in);
    const band = a.band || [K.jumpDist * 0.52, K.jumpDist * 0.97];
    const dive = inf.mv.dive ? Math.abs(inf.mv.dive.vx || 0) * 6 : 0;
    const r = add({ id: (a.dash ? 'airdash-' : 'jump-') + a.m, w: (a.w || 1) * 3 * style.jump, use: 'n', special: 'jump', r: band, cost: inf.cost + 2 + (a.dash ? CFG.AIR_DASH_COST : 0), dmg: inf.dmg });
    r.air = { d: p.d, m: p.m, x: a.m, trig: a.trig || (inf.reach + K.half + 46 + dive), inf, dash: !!a.dash, any: !!a.any };
  }
  for (const d of (src.dash || [])) {
    const inf = K.info[d.m];
    if (!inf && !AI_STATE_EXPECT[d.m]) continue;
    const p = aiParseInput(d.in);
    const trig = inf ? Math.min(250, inf.reach + K.half + 60 + (inf.mv.slide ? 20 : 0)) : K.grab - 10;
    const r = add({ id: 'dash-' + d.m, w: (d.w || 1) * 1.6 * style.dash, use: 'n', special: 'dash', tag: d.m === 'clinchgrab' ? 'grab' : (inf && inf.low ? 'low' : ''), r: [trig + 18, 720], cost: (inf ? inf.cost : 0) + 2, dmg: inf ? inf.dmg : 100 });
    r.goal = { d: p.d, m: p.m, x: d.m, trig };
  }
  const a2a = [];
  for (const a of (src.a2a || [])) { const inf = K.info[a.m]; if (!inf) continue; const p = aiParseInput(a.in); a2a.push({ d: p.d, m: p.m, x: a.m, trig: 150, inf, dash: false }); }
  const pick = (flag) => all.filter(r => r.use.indexOf(flag) >= 0);
  P = { style, routes: all, neutral: all.filter(r => r.use.indexOf('n') >= 0 || r.use.indexOf('z') >= 0), punish: pick('p'), otg: pick('o'), juggle: pick('j'), antiAir: pick('a'),
    airChain: !!src.airChain, airDash: !!src.airDash, glide: !!src.glide, airList: all.filter(r => r.special === 'jump'), a2a,
    supers: {
      neutral: { id: 'super', steps: [{ d: '', m: 8, x: 'superstart', c: '', hold: 0, post: '', postN: 0 }], drift: false, idx: -1, cost: 0, dmg: 300, min: 0, max: 1e4, special: '', then: '', use: 's', tag: '' },
      forward: { id: 'super-forward', steps: [{ d: 'f', m: 8, x: 'superstart', c: '', hold: 0, post: '', postN: 0 }], drift: false, idx: -1, cost: 0, dmg: 300, min: 0, max: 1e4, special: '', then: '', use: 's', tag: '' },
      back: { id: 'super-back', steps: [{ d: 'b', m: 8, x: 'superstart', c: '', hold: 0, post: '', postN: 0 }], drift: false, idx: -1, cost: 0, dmg: 300, min: 0, max: 1e4, special: '', then: '', use: 's', tag: '' },
    },
    fastRoute: null, byId: {}, reach: 0, cmdGrab: !!cmdGrab };
  for (const r of all) P.byId[r.id] = r;
  // the quickest thing we can hit with (interrupts, tight punishes)
  for (const r of P.punish) if (!P.fastRoute || r.startup < P.fastRoute.startup) P.fastRoute = r;
  if (!P.fastRoute) for (const r of P.neutral) if (r.ground && r.steps.length && (!P.fastRoute || r.startup < P.fastRoute.startup)) P.fastRoute = r;
  // how far our own quick ground starters reach (are we out-ranged in this matchup?)
  for (const r of P.neutral) if (r.ground && r.steps.length && r.tag !== 'grab' && r.startup <= 6 && r.max > P.reach) P.reach = r.max;
  AI_PLAN_CACHE.set(ch, P);
  return P;
}

// ═════════════════════════════════════════════════════════════
// 4. THE BRAIN
// ═════════════════════════════════════════════════════════════
const AI_EVN = 12;                    // perception queue size
const AI_SEQ_JUMP = 1, AI_SEQ_DASH = 2;
const AI_NOGAME = {};

class CPU {
  constructor(level) {
    let lv = +level;
    if (!(lv >= 1)) lv = AI_DEFAULT_LEVEL;
    this.level = Math.max(1, Math.min(5, Math.round(lv)));
    this.L = AI_LEVELS[this.level];
    // output (reused every frame) + what we output last frame (edge bookkeeping)
    this.out = { left: false, right: false, up: false, down: false, punch: false, kick: false, jump: false, super: false };
    this.prev = { left: false, right: false, up: false, down: false, punch: false, kick: false, jump: false, super: false };
    this.hold = { punch: 0, kick: 0, jump: 0, super: 0 };   // frames a tapped button stays down
    this.lhMask = 0; this.lhT = 0;                          // a deliberate long hold (bullet arts, saw rev, cook), in engine frames
    this.postD = ''; this.postT = 0;                        // direction held after a press (suplex ↑, molotov aim)
    this.t = 0; this.lastFrame = -1; this.why = '';
    this.drill = null; this.drillOn = false;                // dev hook, see update()
    this.kit = null; this.plan = null; this.okit = null; this.lastUse = null; this.score = null; this.outranged = false;
    this.supMin = 0; this.spaceDir = 0; this.hp0 = 0; this.oppHp = 0; this.oppSwing = false;
    // perception: the opponent as the brain currently believes it to be
    this.pv = { state: 'idle', name: null, move: null, seq: 0 };
    this.ev = []; for (let i = 0; i < AI_EVN; i++) this.ev.push({ at: 0, state: '', name: null, move: null });
    this.th = { eta: -1, low: false, high: false, air: false, gb: false, shot: false, src: 0, id: 0 };   // the current threat
    this.haz0 = [0, 0, 0, 0]; this.haz1 = [0, 0, 0, 0]; this.hazN = 0;                     // enemy fire / traps on the floor
    this._clear();
  }

  // forget everything transient (new round, KO, long gap)
  _clear() {
    this.evHead = 0; this.evN = 0; this.evLast = 0; this.lvState = ''; this.lvName = null; this.pvCur = true;
    this.pv.state = 'idle'; this.pv.name = null; this.pv.move = null;
    this.run = null; this.ri = 0; this.rph = 0; this.rt = 0; this.rwait = 0; this.rdel = -1; this.rHit = false; this.rBlk = false; this.rConf = false;
    this.rMv = null; this.rF0 = 0; this.rSt = ''; this.cDone = false; this.lastHit = false; this.lastRoute = -1; this.learnIdx = -1;
    this.seq = 0; this.sIdx = -1; this.sp = 0; this.sT = 0; this.sSign = 1; this.sGoal = null; this.sTrig = 0; this.sAir = null; this.sHit = false; this.sChain = 0; this.sFlags = 0; this.sKey = ''; this.sGlide = 0; this.sG = 0; this.sRun = 0;
    this.intent = null; this.intentT = 0; this.err = 0; this.intentDash = false; this.hoverT = 0; this.hovered = false;
    this.cool = aiRandInt(this.L.think[0], this.L.think[1]); this.follow = 0; this.sleepT = 0; this.regen = false;
    this.guardT = 0; this.gLow = false; this.thId = -1; this.thBlock = false; this.thRead = false; this.thDefLow = false; this.thParry = false; this.parryLead = 3; this.thAA = false; this.thUp = false; this.thEvade = false; this.thWitch = false;
    this.stance = false; this.stanceT = 0; this.stanceLow = true; this.respectT = 0; this.preGuard = false;
    this.blockRun = 0; this.lastBlockT = -999; this.blk = 0.25;         // how often the opponent has been blocking us (0..1)
    this.myState = ''; this.myT = 0; this.stunGuard = false; this.stunLow = false;
    this.techTry = false; this.techJump = false; this.throwTry = false; this.throwAt = 0; this.mashAt = 0; this.mashI = 0;
    this.wakeOpt = 0; this.wakeAt = 0; this.wakeDir = -1; this.wakeN = 0;
    this.punId = -1; this.punGo = false; this.floorId = -1; this.floorPick = null; this.jugId = -1; this.jugGo = false; this.supId = -1; this.supSmart = false; this.supHit = false;
    this.jugN = 0; this.projSeen = false; this.projRoll = 0; this.hazWas = false; this.hazSmart = false; this.lastAct = this.t; this.airTried = false; this.hazWait = 0; this.sawBack = false;
    this.hold.punch = this.hold.kick = this.hold.jump = this.hold.super = 0; this.postT = 0; this.lhT = 0;
    this.pressing = false; this.dashOK = false; this.urgent = false; this.frozen = false;
    this.dx = 0; this.dist = 999; this.sx = 1; this.kT = 'right'; this.kA = 'left'; this.wallBehind = 999; this.oppWall = 999;
  }

  _bind(self, opp) {
    if (!this.kit || this.kit.ch !== self.char) {
      this.kit = aiKit(self.char); this.plan = aiCompilePlan(self.char);
      this.lastUse = new Array(this.plan.routes.length).fill(-9999);
      this.score = new Array(this.plan.routes.length).fill(0);   // what has been working (−3..3), kept across rounds
      this.run = null; this.intent = null; this.seq = 0;
    }
    if (!this.okit || this.okit.ch !== opp.char) { this.okit = aiKit(opp.char); if (this.score) this.score.fill(0); }
    // their fast pokes reach further than ours: walking straight in loses, so jump, dash and bait instead
    this.outranged = this.plan.reach < this.okit.poke - 10;
  }

  // ── the frame ──────────────────────────────────────────────
  update(self, opp, game) {
    const o = this.out;
    o.left = o.right = o.up = o.down = o.punch = o.kick = o.jump = o.super = false;
    this.t++;
    if (!self || !opp || !self.char || !opp.char) return o;
    game = game || AI_NOGAME;
    // not called for a while (round intro, pause, results) → start from a clean head
    if (game.frame != null) { if (game.frame - this.lastFrame > 6 || game.frame < this.lastFrame) this._clear(); this.lastFrame = game.frame; }
    const m = game.match;
    if (self.hp <= 0 || opp.hp <= 0 || game.matchState === 'ko' || (m && m.phase && m.phase !== 'fight')) {
      if (this.run || this.seq || this.intent) this._clear();
      return this._flush();                                   // the round is over: hands off the pad
    }
    this._bind(self, opp);
    this.frozen = game.hitstop > 0 || game.superFreeze > 0 || game.koFreeze > 0;
    const dx = opp.x - self.x;
    this.dx = dx; this.dist = dx < 0 ? -dx : dx;
    this.sx = dx > 0 ? 1 : dx < 0 ? -1 : (self.facing || 1);
    this.kT = this.sx === 1 ? 'right' : 'left'; this.kA = this.sx === 1 ? 'left' : 'right';
    const wl = CFG.WALL_L + 30, wr = CFG.WALL_R - 30;
    this.wallBehind = this.sx === 1 ? self.x - wl : wr - self.x;
    this.oppWall = this.sx === 1 ? wr - opp.x : opp.x - wl;
    this._perceive(self, opp);
    this.oppHp = opp.hp;
    this.oppSwing = AI_MOVE[opp.state] === 1 && !!opp.move && !opp.moveHitDone && this.dist < 300;
    const st = self.state;
    if (st !== this.myState) { const was = this.myState; this.myState = st; this.myT = this.t; this._onEnter(st, was, self, opp); }
    if (this.respectT > 0) this.respectT--;
    if (this.follow > 0) this.follow--;

    // 1 ── a cinematic owns both bodies
    if (game.cine || game.execution || game.counter) {
      if (this.run && game.cine && game.cine.att === self) { this.rHit = true; this.lastHit = true; }   // our route just started this: it landed
      this._cine(self, opp, game, o);
      return this._emit(self);
    }
    // 2 ── bodies we don't control: escape, tech, wake up, sit in stun
    if (AI_MASH[st]) { this._mash(o); return this._emit(self); }
    if (AI_HELD[st]) { if (this.throwTry && this.t >= this.throwAt && self.techWindow > 0) { o.punch = true; o.kick = true; } return this._emit(self); }
    if (st === 'launched') { this._fall(self, o); return this._emit(self); }
    if (st === 'fallheavy' || st === 'downed' || st === 'getup') { this._wake(self, opp, o); return this._emit(self); }
    if (AI_STUN[st]) { this._stunned(self, o); return this._emit(self); }
    // 3 ── a combo route or a movement sequence in progress
    if (this.run && this._runRoute(self, opp, game, o)) return this._emit(self);
    if (this.seq && this._runSeq(self, opp, game, o)) return this._emit(self);
    // dev hook (tools/sim --routes): run exactly one route / sequence, with the brain switched off
    if (this.drill) { if (!this.drillOn && AI_ACT[st] && !this.frozen) { this.drillOn = true; this.drill(this, self, opp); } return this._emit(self); }
    // 4 ── mid-action with nothing planned (recovery, landing, a stray jump)
    if (!AI_ACT[st] && st !== 'blockstun') { this._passive(self, opp, o); return this._emit(self); }
    // 5 ── free to act: defend → take openings → play neutral
    this._scanThreat(self, opp, game);
    if (st === 'blockstun') { this._inBlock(self, opp, o); return this._emit(self); }
    if (this._guard(self, opp, game, o)) return this._emit(self);
    if (this.pvCur && this.pv.state === 'superstart' && this._vsSuper(self, opp, game, o)) return this._emit(self);
    if (this._opportunity(self, opp, game, o)) return this._emit(self);
    this._neutral(self, opp, game, o);
    return this._emit(self);
  }

  // ── output stage ───────────────────────────────────────────
  _flush() {
    const p = this.prev;
    p.left = p.right = p.up = p.down = p.punch = p.kick = p.jump = p.super = false;
    this.hold.punch = this.hold.kick = this.hold.jump = this.hold.super = 0; this.postT = 0; this.lhT = 0;
    return this.out;
  }

  _emit(self) {
    const o = this.out, p = this.prev, h = this.hold;
    if (h.punch > 0) { o.punch = true; h.punch--; }
    if (h.kick > 0) { o.kick = true; h.kick--; }
    if (h.jump > 0) { o.jump = true; h.jump--; }
    if (h.super > 0) { o.super = true; h.super--; }
    if (this.lhT > 0) {                                       // a long hold doesn't run down during hitstop
      const m = this.lhMask;
      if (m & 1) o.punch = true; if (m & 2) o.kick = true; if (m & 4) o.jump = true;
      if (!this.frozen) this.lhT--;
    }
    if (this.postT > 0 && !this.pressing) { this.postT--; this._dirs(o, this.postD); }
    if (o.left && o.right) o[this.kT] = false;               // never both: keep "away" (the safe one)
    // In this engine a guard raised in the last few frames before impact IS a parry. Levels that
    // don't parry (L.parry 0) must not get them for free by starting to back up mid-swing: their
    // late guard is simply late. (A handicap — it only ever makes the low levels easier to hit.)
    if (this.L.parry === 0 && this.oppSwing && o[this.kA] && !p[this.kA] && AI_NEUTRAL[self.state]) o[this.kA] = false;
    // A direction pressed twice inside the double-tap window is a DASH. When that isn't what we
    // mean (plain walking, re-taking a stance), wait the window out instead of lunging by accident.
    if (!this.pressing && !this.dashOK && !this.urgent) {
      const pad = self.pad, armed = pad && pad._tapTimer > 0 ? pad._lastTapDir : 0;
      if (armed === -1 && o.left && !p.left) o.left = false;
      else if (armed === 1 && o.right && !p.right) o.right = false;
    }
    p.left = o.left; p.right = o.right; p.up = o.up; p.down = o.down;
    p.punch = o.punch; p.kick = o.kick; p.jump = o.jump; p.super = o.super;
    this.pressing = false; this.dashOK = false; this.urgent = false;
    return o;
  }

  // direction letters → held keys (f/b are relative to the opponent, like the engine's dirCategory)
  _dirs(o, d) {
    for (let i = 0; i < d.length; i++) {
      const c = d.charCodeAt(i);
      if (c === 102) o[this.kT] = true; else if (c === 98) o[this.kA] = true; else if (c === 117) o.up = true; else if (c === 100) o.down = true;
    }
  }
  // is any button in `mask` still down (so pressing it now would NOT be a fresh edge)?
  _busy(mask) {
    const p = this.prev, h = this.hold;
    if (this.lhT > 0 && (mask & this.lhMask)) return true;
    return !!(((mask & 1) && (p.punch || h.punch > 0)) || ((mask & 2) && (p.kick || h.kick > 0)) || ((mask & 4) && (p.jump || h.jump > 0)) || ((mask & 8) && (p.super || h.super > 0)));
  }
  // a fresh press: EXACTLY these directions this frame, buttons held `n` frames
  _tap(o, d, mask, n) {
    o.left = o.right = o.up = o.down = false;
    this._dirs(o, d);
    if (n > 3) { this.lhMask = mask; this.lhT = n; n = 2; }   // held THROUGH the move: counted in engine frames (see _emit)
    const k = (n > 1 ? n : 2) - 1;
    if (mask & 1) { o.punch = true; this.hold.punch = k; }
    if (mask & 2) { o.kick = true; this.hold.kick = k; }
    if (mask & 4) { o.jump = true; this.hold.jump = k; }
    if (mask & 8) { o.super = true; this.hold.super = k; }
    this.pressing = true;
  }
  _think() { return aiRandInt(this.L.think[0], this.L.think[1]); }

  // ── perception: state changes arrive late ──────────────────
  _perceive(self, opp) {
    let st = opp.state; if (AI_NEUTRAL[st]) st = 'idle';
    const nm = opp.moveName || null;
    if (st !== this.lvState || nm !== this.lvName) {
      this.lvState = st; this.lvName = nm;
      const L = this.L;
      let d = AI_CAUSED[st] ? L.react[0] * 0.35 : aiRand(L.react[0], L.react[1]);
      if (self.state === 'blockstun' || this.guardT > 0) d *= 0.8;           // already watching for the next hit
      let at = this.t + (d | 0); if (at < this.evLast) at = this.evLast;     // events stay in order
      if (this.evN >= AI_EVN) this._applyEvent();                            // queue full: oldest lands now
      const e = this.ev[(this.evHead + this.evN) % AI_EVN];
      e.at = at; e.state = st; e.name = nm; e.move = opp.move || null;
      this.evN++; this.evLast = at;
    }
    while (this.evN > 0 && this.ev[this.evHead].at <= this.t) this._applyEvent();
    this.pvCur = this.pv.state === this.lvState && this.pv.name === this.lvName;   // is the belief up to date?
  }
  _applyEvent() {
    const e = this.ev[this.evHead], pv = this.pv;
    pv.state = e.state; pv.name = e.name; pv.move = e.move; pv.seq++;
    if (e.state === 'idle' || e.state === 'getup' || e.state === 'blockstun') this.jugN = 0;   // back on their feet: the juggle is over
    this.evHead = (this.evHead + 1) % AI_EVN; this.evN--;
  }

  // ── our own state changed ──────────────────────────────────
  _onEnter(st, was, self, opp) {
    const L = this.L;
    if (st === 'blockstun') {
      if (this.t - this.lastBlockT > 50) this.blockRun = 0;
      this.blockRun++; this.lastBlockT = this.t;
      return;
    }
    const hurt = st === 'hitstun' || st === 'launched' || st === 'crumple' || st === 'fallheavy' || st === 'wallsplat' || st === 'electrified' || st === 'gassed'
      || AI_MASH[st] || AI_HELD[st] || st === 'executed' || st === 'countered' || st === 'parried';
    if (hurt) {
      // whatever we were doing is over (and if it was a route that got us hit, remember that)
      if ((this.run || this.seq) && this.hp0 - this.oppHp < 1) this._learn(this.run ? this.learnIdx : this.sIdx, -1);
      this.run = null; this.seq = 0; this.intent = null; this.guardT = 0;
      this.hold.punch = this.hold.kick = this.hold.jump = this.hold.super = 0; this.postT = 0; this.lhT = 0;
      this.blockRun = 0;
      this.stunGuard = aiChance(Math.max(L.blockHold - 0.15, L.block)); this.stunLow = aiChance(L.lowDef);
      if (st === 'launched') { this.techTry = aiChance(L.tech); this.techJump = aiChance(0.35); }
      if (AI_HELD[st]) { this.throwTry = aiChance(L.throwTech); this.throwAt = this.t + aiRandInt(1, 4); }
      if (AI_MASH[st]) { this.mashAt = this.t + ((L.react[0] * 0.5) | 0); this.mashI = aiRandInt(0, 2); }
    }
    if ((st === 'fallheavy' || st === 'downed') && was !== 'fallheavy' && was !== 'downed') this._planWake(self, opp);   // every knockdown gets its own wakeup choice
    if (st === 'idle' && (was === 'hitstun' || was === 'getup' || was === 'blockstun' || was === 'kipup' || was === 'backroll' || was === 'wakeuproll' || was === 'crumple' || was === 'land')) {
      // just escaped pressure: likely to be swung at again
      if (aiChance(L.respect + 0.15)) { this.respectT = aiRandInt(12, 30); this.guardT = Math.max(this.guardT, aiRandInt(6, 16)); this.gLow = aiChance(L.lowDef); }
      this.cool = Math.max(this.cool, aiRandInt(2, 10));
    }
    if (st === 'air' && was !== 'airattack') this.airTried = false;
  }

  // ── forced states ──────────────────────────────────────────
  // During a canned cinematic nobody acts — except the victim of a mashable hold, and
  // Blackwill choosing which way to hurl after the chainsaw.
  _cine(self, opp, game, o) {
    const st = self.state;
    if (AI_MASH[st]) { this._mash(o); return; }
    if (AI_HELD[st]) { if (this.throwTry && this.t >= this.throwAt && self.techWindow > 0) { o.punch = true; o.kick = true; } return; }
    if (st === 'sawgrab') {
      // hold BACK = toss over the shoulder (side switch). Do it when OUR back is near the wall:
      // they land in the corner we were standing in.
      if (this.myT === this.t) this.sawBack = this.wallBehind < 300 && aiChance(0.4 + this.L.zone * 0.5);
      if (this.sawBack) o[this.kA] = true;
    }
  }

  _mash(o) {
    if (this.t < this.mashAt) return;
    const gap = this.L.mash, k = (this.t - this.mashAt) % gap;
    if (k === 0) this.mashI++;
    if (k < (gap > 2 ? 2 : 1)) { const b = this.mashI % 3; if (b === 0) o.punch = true; else if (b === 1) o.kick = true; else o.jump = true; }
  }

  // launched: tech the landing (a fresh JUMP = kip-up, a fresh AWAY = back-roll, read at first floor contact)
  _fall(self, o) {
    if (!this.techTry || self.bounced || self.vy <= 0) return;
    let y = self.y, vy = self.vy, n = 0;
    const g = self.stats.gravity;
    while (n < 7 && y < CFG.FLOOR_Y) { vy += g; y += vy; n++; }
    if (n <= 5) { if (this.techJump) o.jump = true; else o[this.kA] = true; this.urgent = true; }
  }

  _planWake(self, opp) {
    const L = this.L, close = this.dist < 240;
    this.wakeN = 0;
    if (!aiChance(L.wake)) { this.wakeOpt = aiChance(0.15) ? 2 : 3; this.wakeAt = this.t + aiRandInt(20, 45); return; }   // 3 = just lie there
    const r = Math.random();
    if (close) this.wakeOpt = r < 0.70 ? 1 : r < 0.82 ? 2 : 3;      // 1 = roll, 2 = delayed getup
    else this.wakeOpt = r < 0.22 ? 1 : r < 0.40 ? 2 : 3;
    // roll away — unless our back is on the wall, then roll out through them
    this.wakeDir = this.wallBehind < 130 ? 1 : -1;
    this.wakeAt = this.t + aiRandInt(1, 6) + ((L.react[0] * 0.3) | 0);
  }

  _wake(self, opp, o) {
    const st = self.state;
    if (st === 'fallheavy') return;
    if (st === 'downed') {
      if (self.nukeLaunch) return;
      if (this.wakeOpt === 1) {
        if (this.t >= this.wakeAt && this.wakeN < 2) { o[this.wakeDir === 1 ? this.kT : this.kA] = true; this.wakeN++; this.urgent = true; }
      } else if (this.wakeOpt === 2) o.down = true;
      return;
    }
    // getup: the first frames read buffered rolls/reversals — keep the pad quiet, then be ready to block
    if (self.f > CFG.WAKEUP_REVERSAL_WINDOW + 1 && this.stunGuard) { o[this.kA] = true; if (this.stunLow) o.down = true; this.urgent = true; }
  }

  // hitstun / crumple / gassed…: nothing comes out, but holding away means the guard is already
  // up the frame the stun ends (and a gassed body can at least shuffle backwards)
  _stunned(self, o) {
    if (this.stunGuard || self.state === 'gassed') { o[this.kA] = true; if (this.stunLow && self.state !== 'gassed') o.down = true; this.urgent = true; }
  }

  // recovery / landing / airborne without a plan
  _passive(self, opp, o) {
    const st = self.state;
    if (st === 'air') {
      // a jump we didn't script (escape, stray): still swing if they're under us
      if (!this.airTried && self.vy > -3 && this.dist < 130 && this.plan.airList.length && !this._busy(3)) {
        const a = this.plan.airList[(Math.random() * this.plan.airList.length) | 0].air;
        this.airTried = true;
        if (self.stamina > a.inf.cost + 2) this._tap(o, a.d, a.m, 2);
      }
      return;
    }
    // recovering from our own (blocked) move: have the guard up the moment we can
    if ((st === 'attack' || st === 'land' || st === 'backdash') && this.preGuard) { o[this.kA] = true; if (this.gLow) o.down = true; this.urgent = true; }
  }

  // ── route runner ───────────────────────────────────────────
  _startRoute(r, self) {
    this.run = r; this.ri = 0; this.rph = 0; this.rt = 0; this.rwait = 0; this.rdel = -1;
    this.rHit = false; this.rBlk = false; this.cDone = false; this.lastHit = false; this.rConf = aiChance(this.L.confirm);
    this.rMv = null; this.rF0 = 0; this.rSt = '';
    this.intent = null; this.seq = 0; this.guardT = 0; this.preGuard = false;
    this.hp0 = this.oppHp; this.learnIdx = r.idx;
    if (r.idx >= 0) { this.lastUse[r.idx] = this.t; this.lastRoute = r.idx; }
    this.lastAct = this.t; this.why = r.id;
  }

  // 1 = press now · 0 = not yet · -1 = the route is dead
  _ready(s, prev, self) {
    const c = s.c, st = self.state, frozen = this.frozen;
    if (c === 'idle') {
      // wait out the move (and any cinematic it started); then go only if it actually landed
      if (AI_ACT[st]) return frozen ? 0 : (this.lastHit ? 1 : -1);
      if (!frozen && ++this.rwait > 260) return -1;
      return 0;
    }
    if (c === 'clinch') {
      if (st === 'clinch') { if (this.rdel < 0) this.rdel = aiRandInt(1, 4 + this.L.linkJit); if (this.rdel > 0) { this.rdel--; return 0; } return 1; }
      if (frozen || st === 'clinchgrab' || (st === 'attack' && self.move && self.move.clinchHit)) return 0;
      return ++this.rwait > 3 ? -1 : 0;
    }
    // everything else is a CANCEL: we must still be inside the previous step's move
    const inPrev = (AI_MOVE[st] === 1 && self.moveName === prev.x) || st === prev.x;
    if (!inPrev) { if (frozen) return 0; return ++this.rwait > 4 ? -1 : 0; }
    if (c === 'auto' || c === 'now') return 1;
    const mv = self.move;
    if (!mv) return 1;
    if (!self.madeContact) {
      if (!frozen && (mv.active || 0) < 900 && self.f > mv.startup + mv.active + 1) return -1;   // whiffed: stop swinging at air
      return 0;
    }
    if (!self.madeHit && c === 'h' && this.rConf) return -1;      // blocked: a confirming player keeps the unsafe ender home
    if (c === 'last' || c === 'late' || c === 'jf') {
      const n = mv.multihit ? mv.multihit.times : 1;
      if ((self.hitCount || 0) < n && (frozen || self.f <= mv.startup + mv.active)) return 0;
      if (c === 'late' && (frozen || self.f - self.lastHitF < 4)) return 0;
    }
    // a human beat between the contact and the next press — and sloppy hands drop links
    if (this.rdel < 0) { this.rdel = c === 'jf' ? 0 : aiRandInt(0, this.L.linkJit); if (!aiChance(this.L.link)) return -1; }
    if (this.rdel > 0) { this.rdel--; return 0; }
    return 1;
  }

  _runRoute(self, opp, game, o) {
    const r = this.run, steps = r.steps, st = self.state, frozen = this.frozen;
    // note the contact of the move that is out (hit-confirm + "does this opponent block?")
    if (AI_MOVE[st] && self.madeContact && self.madeHit) this.lastHit = true;      // (a multi-hit can turn a block into a hit)
    if (AI_MOVE[st] && self.madeContact && !this.cDone) {
      this.cDone = true;
      if (self.madeHit) { this.rHit = true; this.lastHit = true; this.blk *= 0.8; } else { this.rBlk = true; this.blk = this.blk * 0.8 + 0.2; }
    }
    if (this.rph === 0) {
      const s = steps[this.ri];
      const go = this.ri === 0 ? (AI_ACT[st] ? 1 : -1) : this._ready(s, steps[this.ri - 1], self);
      if (go < 0) return this._abort(self);
      if (go === 0) { this._drift(o, r, self); return true; }
      if (s.c !== 'auto') {
        if (s.m && this._busy(s.m)) { this._drift(o, r, self); return true; }      // let the button come up: the press must be an edge
        const inf = this.kit.info[s.x];
        if (inf && this.L.stam > 0 && self.stamina - inf.cost <= 1.5) return this._abort(self);   // never swing the tank dry
        this._tap(o, s.d, s.m, s.hold);
        if (s.post) { this.postD = s.post; this.postT = s.postN; }
      }
      this.rph = 1; this.rt = 0; this.rMv = self.moveName || null; this.rF0 = self.f; this.rSt = st;
      return true;
    }
    if (this.rph === 1) {
      const s = steps[this.ri];
      const out = (self.moveName === s.x && AI_MOVE[st] && (this.rMv !== s.x || self.f < this.rF0)) || (st === s.x && this.rSt !== s.x);
      if (out) {
        this.ri++; this.cDone = false; this.lastHit = false; this.rwait = 0; this.rdel = -1; this.rt = 0;
        this.rph = this.ri >= steps.length ? 2 : 0;
      } else {
        if (s.m === 0 && s.c !== 'auto') this._dirs(o, s.d);                         // direction-only step: keep holding it
        if (!frozen && ++this.rt > (s.c === 'auto' ? 46 : 14)) return this._abort(self);
        if (s.m !== 0 || s.c === 'auto') this._drift(o, r, self);
        return true;
      }
    }
    if (this.rph === 0) { this._drift(o, r, self); return true; }
    // rph 2: the last move is out — ride it home
    if (!AI_ACT[st] && st !== 'blockstun') {
      if (!frozen && ++this.rt > 320) return this._abort(self);
      this._drift(o, r, self);
      return true;
    }
    return this._finish(self);
  }

  // keep walking into them while the string plays (the engine's press-drift), unless the route says not to
  _drift(o, r, self) {
    if (r.drift && AI_MOVE[self.state] && this.dist > 86 && this.postT <= 0 && !(self.move && self.move.clinchHit)) o[this.kT] = true;
  }

  _abort(self) {
    const blocked = this.rBlk && !this.rHit;
    this.run = null; this.postT = 0; this.lhT = 0;
    this.hold.punch = this.hold.kick = this.hold.jump = this.hold.super = 0;
    this._after(blocked, this.rHit);
    return false;
  }
  _finish(self) {
    const r = this.run, blocked = this.rBlk && !this.rHit, hit = this.rHit;
    this.run = null;
    this._after(blocked, hit);
    // a launcher that is meant to be followed into the air
    if (hit && r.then === 'air' && this.plan.airList.length && AI_ACT[self.state] && this.dist < 190) {
      const a = this.plan.airList[0];
      this._startJump(1, a.air, 150, 4);
      return true;
    }
    return false;
  }
  // what did that just buy us? damage dealt since it started → a learning signal
  _gain(blocked) {
    const d = this.hp0 - this.oppHp;
    return d > 1 ? (d > 130 ? 1.6 : 0.3 + d / 100) : blocked ? -0.4 : -0.6;
  }
  // remember how a route / sequence went, so the next choice can lean on what works
  _learn(idx, d) {
    if (idx < 0 || !this.score) return;
    const v = this.score[idx] + d;
    this.score[idx] = v > 3 ? 3 : v < -3 ? -3 : v;
  }
  _after(blocked, hit) {
    const L = this.L;
    this._learn(this.learnIdx, this._gain(blocked));
    if (hit) { this.cool = aiRandInt(1, 5); this.follow = 70; this.preGuard = false; }
    else if (blocked) {
      // our turn is over: respect it (or don't, at low levels)
      this.preGuard = aiChance(L.respect + 0.2); this.gLow = aiChance(L.lowDef);
      if (this.preGuard) { this.guardT = aiRandInt(10, 24); this.respectT = aiRandInt(14, 34); }
      this.cool = (this._think() * 0.7) | 0;
    } else { this.preGuard = aiChance(L.respect); this.gLow = aiChance(L.lowDef); if (this.preGuard) this.guardT = aiRandInt(6, 14); this.cool = this._think(); }
  }

  // ── movement sequences: jump-ins and dashes ────────────────
  // flags: 1 = attack regardless of vy (meteor) · 2 = no attack · 4 = air chain allowed
  _startJump(sign, air, trig, flags) {
    this.seq = AI_SEQ_JUMP; this.sp = 0; this.sT = 0; this.sSign = sign; this.sAir = air; this.sTrig = trig; this.sFlags = flags | 0;
    this.sHit = false; this.sChain = 0; this.intent = null; this.run = null; this.guardT = 0; this.lastAct = this.t;
    this.hp0 = this.oppHp;
    this.sKey = sign > 0 ? this.kT : sign < 0 ? this.kA : '';
    this.why = 'jump';
  }
  _startDash(sign, goal, trig) {
    this.seq = AI_SEQ_DASH; this.sp = 0; this.sT = 0; this.sRun = 0; this.sSign = sign; this.sGoal = goal; this.sTrig = trig;
    this.sHit = false; this.intent = null; this.run = null; this.guardT = 0; this.lastAct = this.t;
    this.hp0 = this.oppHp;
    this.sKey = sign > 0 ? this.kT : this.kA;
    this.why = sign > 0 ? 'dash' : 'backdash';
  }
  _endSeq(hit) {
    this.seq = 0; this.lhT = 0;
    if (this.sIdx >= 0) { this._learn(this.sIdx, this._gain(false)); this.sIdx = -1; }
    if (hit) { this.cool = aiRandInt(0, 3); this.follow = 60; }
    else { this.cool = (this._think() * 0.5) | 0; this.preGuard = aiChance(this.L.respect); if (this.preGuard) this.guardT = aiRandInt(6, 14); }
    return false;
  }

  _runSeq(self, opp, game, o) {
    return this.seq === AI_SEQ_JUMP ? this._seqJump(self, opp, o) : this._seqDash(self, opp, o);
  }

  _seqJump(self, opp, o) {
    const st = self.state, frozen = this.frozen, plan = this.plan;
    if (this.sp === 0) {                                  // take off: JUMP is a fresh press, the drift direction is read when prejump ends
      if (!AI_ACT[st]) return this._endSeq(false);
      if (this._busy(4)) return true;
      // Xamora: keep JUMP held from take-off and she GLIDES on the way down (a fresh press in the
      // air would be a double jump instead) — the swing is then delayed while she hangs
      this.sGlide = plan.glide && this.sAir && !(this.sFlags & 1) && aiChance(0.6) ? aiRandInt(6, 20) : 0; this.sG = 0;
      this._tap(o, '', 4, this.sGlide ? 80 : 2);
      if (this.sKey) o[this.sKey] = true;
      this.sp = 1; this.sT = 0;
      return true;
    }
    if (this.sp === 1) {                                  // crouch → airborne
      if (this.sKey) o[this.sKey] = true;
      if (st === 'air') { this.sp = 2; this.sT = 0; }
      else if (st !== 'prejump' && !frozen && ++this.sT > 4) return this._endSeq(false);
      return true;
    }
    if (st === 'airattack' || st === 'flyattack') {
      if (self.madeContact && self.madeHit) this.sHit = true;
      // AIR FREEDOM: a character with several air normals keeps swinging
      if (plan.airChain && this.sAir && this.sChain < 2 && self.move && self.f > self.move.startup + 2
          && (self.airAtkUsed || 0) < (self.char.airAttacks || 1) && self.madeContact && !this._busy(3) && !frozen) {
        const list = plan.airList, a = list[(this.sChain + 1 + ((Math.random() * 2) | 0)) % list.length].air;
        if (self.stamina > a.inf.cost + 2) { this._tap(o, a.d, a.m, 2); this.sChain++; }
      }
      return true;
    }
    if (st !== 'air') return this._endSeq(this.sHit);     // landed (or got hit — _onEnter already cleared us)
    // airborne, not swinging yet
    const a = this.sAir;
    if (this.sp === 2) {
      this.sT++;
      // rushdown air mobility: blink in with an air dash when the jump would fall short
      if (plan.airDash && self.char.airDash && !self.usedAirDash && a && this.sSign > 0 && self.vy > -8 && (a.dash || this.dist > this.sTrig + 90) && this.sT > 5
          && self.stamina > CFG.AIR_DASH_COST + 4 && !frozen) { this.sp = 3; this.sT = 0; }
    }
    if (this.sp >= 3 && this.sp <= 6) {                   // double-tap toward, in the air
      const k = this.sp - 3;                              // 0 tap · 1 tap · 2 release · 3 tap
      if (k !== 2) { o[this.kT] = true; this.dashOK = true; }
      this.sp = this.sp === 6 ? 7 : this.sp + 1;
      return true;
    }
    if (!a || (this.sFlags & 2)) return true;
    const used = (self.airAtkUsed || 0) >= (self.char.airAttacks || 1);
    if (used || this._busy(a.m)) return true;
    if (this.sGlide) { if (self.gliding) this.sG++; if (this.sG < this.sGlide && CFG.FLOOR_Y - self.y > 70) return true; }   // hanging on the wings
    // swing when they'll be in reach by the time the button is live — or we're about to land
    const low = CFG.FLOOR_Y - self.y;
    const go = (this.sFlags & 1) ? this.dist <= this.sTrig
      : (this.dist <= this.sTrig && (self.vy > -5 || low < 60)) || (self.vy > 0 && low < 34 + a.inf.startup * self.vy && this.dist < this.sTrig + 60);
    if (go && self.stamina > a.inf.cost + 1) { this._tap(o, a.d, a.m, 2); this.sp = 8; }
    return true;
  }

  _seqDash(self, opp, o) {
    const st = self.state, frozen = this.frozen, key = this.sKey, fwd = this.sSign > 0;
    const target = fwd ? 'run' : 'backdash';
    if (this.sp < 4) {
      if (frozen) return true;                            // a double-tap that lands inside a freeze is eaten
      if (st === target) { this.sp = 4; this.sT = 0; }
      else if (!AI_NEUTRAL[st]) return this._endSeq(false);
    }
    switch (this.sp) {
      case 0: if (this.prev[key]) return true;            // let the key come up so tap one is an edge
        o[key] = true; this.dashOK = true; this.sp = 1; return true;
      case 1: o[key] = true; this.dashOK = true; this.sp = 2; return true;
      case 2: this.sp = 3; return true;                   // release
      case 3: o[key] = true; this.dashOK = true; this.sp = 4; this.sT = 0; return true;
      case 4: {
        if (!fwd) {                                       // backdash: just ride it out
          if (st === 'backdash') return true;
          if (!frozen && ++this.sT > 3) return this._endSeq(false);
          return true;
        }
        o[key] = true;
        if (st !== 'run') { if (!frozen && ++this.sT > 3) return this._endSeq(false); return true; }
        this.sT = 0;
        const g = this.sGoal;
        if (this.dist > this.sTrig && ++this.sRun < 90) return true;                 // keep running until in range (or it has gone on too long)
        if (!g || !g.m && !g.d) { o[key] = false; return this._endSeq(false); }          // just closing distance: let go → idle
        if (g.m && this._busy(g.m)) return true;
        if (g.m) this._tap(o, 'f', g.m, 2); else { o.down = true; }                    // run + P/K (/P+K), or run + down = slide
        this.sp = 5;
        return true;
      }
      default: {                                          // the dash attack is out
        if (this.sGoal && !this.sGoal.m && st === 'run') { o.down = true; o[key] = true; return true; }
        if (AI_MOVE[st] && self.madeContact && self.madeHit) this.sHit = true;
        if (AI_ACT[st] || st === 'blockstun') return this._endSeq(this.sHit);
        if (!frozen && ++this.sT > 240) return this._endSeq(false);
        return true;
      }
    }
  }

  // ── threat scan ────────────────────────────────────────────
  // Fills this.th with the most imminent thing that is about to hit us, as far as the brain
  // can SEE: the perceived move (reach from its hitbox), a jump-in, a run-in, a projectile in
  // flight. Also maps the opponent's fire and traps so movement can avoid them.
  _scanThreat(self, opp, game) {
    const th = this.th, pv = this.pv, dist = this.dist, half = this.kit.half;
    th.eta = -1; th.low = false; th.high = false; th.air = false; th.gb = false; th.shot = false; th.src = opp.x; th.id = -1;
    this.hazN = 0;
    // The brain knows WHAT the opponent is doing only as of its last perceived event (pv). But once
    // it has seen "they are swinging" / "they left the ground", it keeps tracking that live — it
    // just can't tell the height of a move it hasn't had time to recognise yet.
    const ps = pv.state, ls = this.lvState;
    const pAir = ps === 'prejump' || ps === 'air' || ps === 'airattack', lAir = ls === 'prejump' || ls === 'air' || ls === 'airattack';
    if (AI_MOVE[ps] && AI_MOVE[ls] && opp.move) {
      const inf = this.okit.info[opp.moveName];
      if (inf && pv.move === opp.move) {
        // recognised: its real reach, timing and guard height
        const f = opp.f;
        const live = inf.endless || f <= inf.startup + inf.active + 1;
        const spent = opp.moveHitDone && !inf.multi;
        if (live && !spent) {
          let eta = inf.startup + 1 - f; if (eta < 0) eta = 0;
          let hits = false, low = false, gb = inf.gb;
          if (ls === 'attack') {
            if (inf.melee) hits = dist <= inf.reach + half + 26;
            else if (inf.proj) {
              const pj = AI_PROJ[inf.proj] || AI_PROJ.burst;
              if (!pj.trap && f <= inf.startup + 2) { hits = true; eta += (dist / pj.v) | 0; low = !!pj.low; gb = gb || !!pj.gb; th.shot = true; }
            }
          } else {
            // air / flight strikes: they come to us
            const vx = opp.vx * this.sx;                              // negative = closing
            const span = inf.reach + half + 20;
            if (dist <= span + 30) hits = true;
            else if (vx < -0.5 && dist <= span + (-vx) * 26) { hits = true; eta = Math.max(eta, ((dist - span) / -vx) | 0); }
            th.air = ls === 'airattack';
          }
          if (hits) { th.eta = eta; th.low = low || inf.low; th.high = inf.high; th.gb = gb; th.id = pv.seq; }
        }
      } else if (inf) {
        // still swinging, but this particular move hasn't registered yet: guard on instinct
        const air = ls !== 'attack';
        if (dist <= (air ? 250 : this.okit.threat + 30) && !(opp.moveHitDone && !inf.multi)) {
          th.eta = 0; th.id = pv.seq; th.air = ls === 'airattack'; th.high = th.air;   // every air button must be blocked standing
        }
      }
    } else if (pAir && lAir) {
      // a jump coming our way: an air button is on it, or about to be
      const vx = opp.vx * this.sx;
      if ((vx < -1 && dist < 290) || dist < 120) { th.eta = Math.max(ls === 'airattack' ? 0 : 3, vx < -1 ? ((dist - 110) / -vx) | 0 : 6); th.high = true; th.air = true; th.id = pv.seq; }
    } else if (ps === 'run' && ls === 'run') {
      if (dist < 300) { th.eta = Math.max(2, ((dist - 190) / this.okit.run) | 0); th.id = pv.seq; }
    }
    // projectiles in flight (noticed only once they have been out for a reaction time)
    if (typeof Projectiles !== 'undefined') {
      const notice = (this.L.react[0] * 0.6) | 0;
      let any = false;
      for (let i = 0; i < Projectiles.length; i++) {
        const p = Projectiles[i];
        if (p.dead || p.owner === self) continue;
        if (p.age < notice) continue;
        const dxp = self.x - p.x, adx = dxp < 0 ? -dxp : dxp;
        const pw = (p.w || 20) / 2;
        let eta = -1, low = !!(p.move && p.move.guard === 'low'), gb = !!(p.move && p.move.guardBreak);
        if (p.kind === 'firepool' || (!p.vx && !p.vy && !p.grav && p.kind !== 'grenade')) {
          // stationary: a fire pool or a lantern trap → a no-go strip of floor
          if (this.hazN < 4) { this.haz0[this.hazN] = p.x - pw - 22; this.haz1[this.hazN] = p.x + pw + 22; this.hazN++; }
          continue;
        }
        if (p.kind === 'grenade') {
          if (p.fuse <= 22 && adx <= CFG.GRENADE_RADIUS + 46) eta = p.fuse;
        } else if (p.vx && (p.vx > 0) === (dxp > 0)) {
          const sp = p.vx < 0 ? -p.vx : p.vx;
          eta = ((adx - pw - half) / sp) | 0; if (eta < 0) eta = 0;
          // arcing shells that will come down short / fly over don't count until they are close
          if (p.grav && eta > 14) eta = -1;
        } else if (!p.vx && p.vy > 0 && adx < pw + half + 14) {
          // falling straight down (meteors)
          let y = p.y + (p.h || 20), vy = p.vy, n = 0; const top = self.y - CFG.BODY_H;
          while (n < 30 && y < top) { y += vy; vy += (p.grav || 0); n++; }
          eta = n < 30 ? n : -1;
        }
        if (eta >= 0 && eta <= 22 && (th.eta < 0 || eta < th.eta)) {
          th.eta = eta; th.low = low; th.high = false; th.air = false; th.gb = gb; th.shot = true; th.src = p.x; th.id = -2; any = true;
        }
      }
      if (this.hazN > 0 && !this.hazWas) this.hazSmart = aiChance(this.L.zone);   // did we clock the trap?
      this.hazWas = this.hazN > 0;
      if (any && !this.projSeen) this.projRoll++;          // a fresh volley → fresh decisions
      this.projSeen = any;
      if (th.id === -2) th.id = -2 - this.projRoll;
    }
  }

  // ── defense ────────────────────────────────────────────────
  // Returns true when it owns the frame (guarding, waiting to parry, or it started an
  // anti-air / evasion).
  _guard(self, opp, game, o) {
    const th = this.th, L = this.L;
    if (th.eta < 0) {
      if (this.guardT > 0) { this.guardT--; this._hold(o, opp.x, this.gLow, self); this.why = 'guard-linger'; return true; }
      return false;
    }
    if (th.id !== this.thId) {
      // a NEW perceived event: decide once how we answer it
      this.thId = th.id;
      const already = this.guardT > 0 || this.t - this.lastBlockT < 40;
      const ease = th.eta >= 10 ? L.slow : 0;                       // plenty of warning → fewer mistakes
      const pb = already ? L.blockHold : L.block;
      this.thBlock = aiChance(pb + (1 - pb) * ease);
      // seen too late: raising the guard now would be a parry — only sharp hands get it up in time
      if (this.thBlock && !already && th.eta <= CFG.PARRY_WINDOW && !(self.backHeldFrames > 0)) this.thBlock = aiChance(L.late);
      this.thRead = aiChance(L.stance + (1 - L.stance) * ease);
      this.thDefLow = aiChance(L.lowDef);
      this.thParry = !already && th.eta >= 9 && !(self.backHeldFrames > 0) && aiChance(th.gb ? L.parry * 2.5 : L.parry);
      this.parryLead = aiRandInt(2, 6);
      this.thAA = th.air && aiChance(L.antiAir);
      this.thUp = this.thAA && aiChance(0.3);                          // …by jumping to meet them
      this.thEvade = th.gb && !this.thParry && aiChance(L.zone);
      // a counter-super (Witch Time) is thrown AT a swing we have read
      const sm = self.char.superMap;
      this.thWitch = L.superIQ >= 2 && !th.shot && !!sm && sm.back === 'witchtime' && self.meter >= CFG.SUPER_COST && aiChance(0.2 + 0.1 * L.superIQ);
    }
    if (this.thWitch && th.eta >= 3 && th.eta <= 16 && this.dist < 185 && AI_ACT[self.state] && !this._busy(8)) {
      this.thWitch = false;
      this._startRoute(this.plan.supers.back, self); this.why = 'witch-time';
      return true;
    }
    // anti-air: meet the jump with the right button at the right moment — or go up after them
    if (this.thAA && th.air && AI_NEUTRAL[self.state]) {
      const a2a = this.plan.a2a;
      if (this.thUp && a2a.length && !this.frozen && this.dist > 110 && this.dist < 300 && opp.vy < 4 && CFG.FLOOR_Y - opp.y > 70) {
        this.thUp = false;
        const a = a2a[(Math.random() * a2a.length) | 0];
        if (self.stamina > a.inf.cost + 8) { this._startJump(1, a, a.trig, 1); this.why = 'air-to-air'; return true; }
      }
      if (this.plan.antiAir.length) {
        const r = this._pickAA(self, opp);
        if (r) { this._startRoute(r, self); this.why = 'anti-air'; return true; }
        if (th.eta > 5) { this.why = 'aa-wait'; return true; }               // hold still, watch the arc
      }
    }
    // guard breakers: a shot is hopped over, a swing is backed out of (if there is room behind)
    if (this.thEvade && AI_NEUTRAL[self.state] && !this.frozen) {
      if (th.shot) {
        if (th.eta >= this.kit.prejump + 1 && th.eta <= this.kit.prejump + 14) { this.thEvade = false; this._startJump(0, null, 0, 2); this.why = 'hop-shot'; return true; }
        if (th.eta > this.kit.prejump + 14) { this.why = 'hop-wait'; return true; }
      } else if (th.eta >= 7 && this.wallBehind > 150) {
        this.thEvade = false;
        this._startDash(-1, null, 0);
        return true;
      }
    }
    if (!this.thBlock) return false;
    if (this.thParry && th.eta > this.parryLead) { this.why = 'parry-wait'; return true; }   // hands off the stick until the last moment
    const low = th.low ? this.thRead : th.high ? !this.thRead : this.thDefLow;
    this.gLow = low; this.guardT = aiRandInt(5, 10);
    this._hold(o, th.src, low, self);
    this.why = 'guard';
    return true;
  }

  // hold AWAY from the source (which may be a projectile behind us, not the opponent)
  _hold(o, srcX, low, self) {
    const key = self.x > srcX ? 'right' : self.x < srcX ? 'left' : this.kA;
    o[key] = true; if (low) o.down = true;
    this.urgent = true;
  }

  // in blockstun: keep the guard, read the next hit's height, shove them off under long pressure
  _inBlock(self, opp, o) {
    const th = this.th, L = this.L;
    let low = this.gLow, src = opp.x;
    if (th.eta >= 0) {
      if (th.id !== this.thId) { this.thId = th.id; this.thBlock = aiChance(L.blockHold); this.thRead = aiChance(L.stance); this.thDefLow = aiChance(L.lowDef); this.thParry = false; this.thAA = false; this.thEvade = false; }
      if (!this.thBlock) { this.why = 'guard-slip'; return; }             // a lapse: lets go mid-string
      low = th.low ? this.thRead : th.high ? !this.thRead : this.gLow;
      src = th.src;
    }
    this.gLow = low; this.guardT = aiRandInt(6, 12);
    this._hold(o, src, low, self);
    // pushblock: after eating a few, with gas to spare (more often with our back on the wall)
    if (self.f === 1 && this.blockRun >= 2 && self.stamina > CFG.PUSHBLOCK_COST + 22 && !this._busy(3)
        && aiChance(L.pushblock * this.blockRun * (this.wallBehind < 140 ? 2 : 1))) {
      o.punch = true; o.kick = true; this.hold.punch = 1; this.hold.kick = 1; this.blockRun = 0;
      this.why = 'pushblock';
    }
  }

  // will this move's hitbox meet their body when it goes active? (ballistic prediction)
  _willHit(inf, self, opp) {
    const n = inf.startup + 1 + (inf.active > 3 ? 2 : 0), g = opp.stats.gravity;
    let px = opp.x, py = opp.y;
    if (opp.isAirborne()) {
      px += opp.vx * n; py += opp.vy * n + 0.5 * g * n * n;
      if (py >= CFG.FLOOR_Y) { if (opp.state === 'launched') return false; py = CFG.FLOOR_Y; }
    }
    const rel = (px - self.x) * this.sx;
    if (rel + 26 < inf.near || rel - 26 > inf.far + inf.lunge) return false;
    return py > CFG.FLOOR_Y + inf.top + 8 && py - CFG.BODY_H < CFG.FLOOR_Y + inf.bot - 8;
  }

  _pickAA(self, opp) {
    const list = this.plan.antiAir;
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.lv > this.level || self.stamina < r.cost + this.L.stam) continue;
      const inf = this.kit.info[r.steps[0].x];
      if (!inf || !this._willHit(inf, self, opp)) continue;
      if (!best || r.w * Math.random() > best.w * Math.random()) best = r;
    }
    return best;
  }

  // the opponent's super flash: there is a whole freeze to think in
  _vsSuper(self, opp, game, o) {
    const L = this.L, kind = opp.superKind, f = opp.f, S = CFG.SUPER_STARTUP;
    if (this.pv.seq !== this.supId) { this.supId = this.pv.seq; this.supSmart = aiChance(L.zone); this.supHit = aiChance(L.punish); }
    if (kind === 'witchtime') {                                   // swinging at her is the trap — don't
      if (!this.supSmart) return false;
      this._hold(o, opp.x, true, self); this.why = 'vs-witch'; return true;
    }
    // stuff it: a fast poke lands before the super's first live frame
    const fr = this.plan.fastRoute;
    if (this.supHit && fr && f < S - 2 && this.dist <= fr.max && fr.startup + 3 < S - f && AI_ACT[self.state] && self.stamina > fr.cost + 2) {
      this._startRoute(this._bestPunish(self, opp, S - f) || fr, self); this.why = 'stuff-super'; return true;
    }
    if (kind === 'combo' || kind === 'tango') {                   // an unblockable grab on frame S: don't be there
      if (!this.supSmart || f > S + 1) return false;
      if (this.dist < CFG.COMBO_STARTER_RANGE + 50 && AI_NEUTRAL[self.state] && !this.frozen) { this._startJump(this.wallBehind > 120 ? -1 : 1, null, 0, 2); this.why = 'jump-super'; return true; }
      if (this.dist < CFG.COMBO_STARTER_RANGE + 50) return true;  // frozen: wait for the world to move
      return false;
    }
    if (kind === 'rampage') return false;
    if (!this.supSmart) return false;
    // projectile supers: guard up before the first shot (the in-flight scan takes over after)
    const firing = (kind === 'cannon' && f <= S + 2) || (kind === 'beam' && f <= CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE) || (kind === 'climax' && f <= S + CFG.CLIMAX_FRAMES);
    if (firing) { this._hold(o, opp.x, false, self); this.gLow = false; this.guardT = 8; this.why = 'vs-super'; return true; }
    return false;
  }

  // ── openings ───────────────────────────────────────────────
  _opportunity(self, opp, game, o) {
    const pv = this.pv, L = this.L, st = pv.state;
    if (!this.pvCur) return false;
    // the kill: gassed + nearly dead + close → P+K
    if (st === 'gassed' && opp.hp <= opp.stats.maxHp * CFG.EXECUTE_HP_FRAC) {
      if (typeof canExecute === 'function' && canExecute(self, opp)) { if (!this._busy(3)) { this._tap(o, '', 3, 2); this.why = 'execute'; this.lastAct = this.t; } return true; }
      this._walk(o, 1, self); return true;
    }
    if (AI_FLOOR[st]) return this._floorGame(self, opp, o);
    if (st === 'launched') return this._juggle(self, opp, o);
    // how long are they unable to act?
    let open = 0;
    if (st === 'gassed') open = CFG.GASSED_FRAMES - opp.f;
    else if (st === 'crumple' || st === 'parried') open = (opp.stunFrames || 0) - opp.f;
    else if (st === 'electrified') open = opp.electrified || 0;
    else if (st === 'wallsplat') open = CFG.WALLSPLAT_FRAMES - opp.f + 6;
    else if (st === 'land') open = (opp.landFrames || 0) - opp.f;
    else if (st === 'clinchgrab') open = CFG.CLINCH_WHIFF_RECOVERY - opp.f;
    else if (st === 'throwgrab') open = 20 - opp.f;
    else if (st === 'superstart') open = this._superOpen(opp);
    else if (st === 'attack' && pv.move && pv.move === opp.move) {
      const inf = this.okit.info[pv.name];
      if (inf && !inf.endless) {
        if (opp.f > inf.startup + inf.active) open = inf.total - opp.f;                    // whiffed / blocked: in recovery
        else if (inf.startup >= 14 && opp.f < inf.startup && !inf.proj) open = inf.startup - opp.f - 1;   // a slow wind-up: beat it to the punch
      }
    }
    if (open < 3) return false;
    if (pv.seq !== this.punId) { this.punId = pv.seq; this.punGo = aiChance(L.punish); }
    if (!this.punGo) return false;
    // a full meter and a body that can't move: the super
    const sup = this._superPick(self, opp, open);
    if (sup) { this._startRoute(sup, self); this.why = 'super-punish'; return true; }
    const r = this._bestPunish(self, opp, open);
    if (!r) return false;
    if (this.hazN > 0 && this.hazSmart && this._hazBetween(self, opp)) return false;
    if (this.dist <= r.max && this.dist >= r.min) { this._startRoute(r, self); this.why = 'punish'; return true; }
    this._walk(o, this.dist > r.max ? 1 : -1, self);
    this.why = 'punish-walk';
    return true;
  }

  _superOpen(opp) {
    const S = CFG.SUPER_STARTUP, k = opp.superKind, f = opp.f;
    if (k === 'wrath') return S + CFG.WRATH_FRAMES + CFG.SUPER_RECOVERY - f;
    if (k === 'scorched') return S + CFG.SCORCHED_NADES * CFG.SCORCHED_NADE_INTERVAL + CFG.SCORCHED_ROCKET_DELAY + CFG.SUPER_RECOVERY - f;
    if (k === 'climax') return S + CFG.CLIMAX_FRAMES + CFG.SUPER_RECOVERY - f;
    if (k === 'beam') return f > CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE ? CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE + CFG.BEAM_RECOVERY - f : 0;
    if (k === 'witchtime') return 0;
    if (k === 'rampage') return S + 8 - f;
    return f > S ? S + CFG.SUPER_RECOVERY - f : 0;                // cannon / combo / tango: after the shot or the whiff
  }

  // the hardest-hitting route that still fits in `open` frames (walking in included)
  _bestPunish(self, opp, open) {
    const list = this.plan.punish, dist = this.dist, walk = this.kit.walk;
    let best = null, bs = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.lv > this.level || self.stamina < r.cost * 0.7 + this.L.stam) continue;
      if (r.cd && this.t - this.lastUse[r.idx] < r.cd) continue;
      if (r.fin && opp.hp > opp.stats.maxHp * r.fin) continue;
      if (r.meter && self.meter < CFG.SUPER_COST) continue;
      const gap = dist > r.max ? dist - r.max : dist < r.min ? r.min - dist : 0;
      const need = r.startup + 2 + gap / walk;
      if (need > open) continue;
      const s = r.dmg * (0.75 + Math.random() * 0.5) * (r.idx === this.lastRoute ? 0.7 : 1);
      if (s > bs) { bs = s; best = r; }
    }
    return best;
  }

  // they are on the floor: kick them, mount them, drop on them — or set up the wakeup
  _floorGame(self, opp, o) {
    const pv = this.pv, L = this.L;
    if (pv.seq !== this.floorId) {
      this.floorId = pv.seq; this.floorPick = null;
      // a knockdown is the safest moment there is for a slow super (the install, the storm)
      if (self.meter >= CFG.SUPER_COST && AI_ACT[self.state] && aiChance(0.6)) {
        const sup = this._superPick(self, opp, CFG.KNOCKDOWN_FRAMES, true);
        if (sup) { this._startRoute(sup, self); this.why = 'super-oki'; return true; }
      }
      if (aiChance(L.punish * 0.8 + 0.15) && (opp.groundHits || 0) < CFG.MAX_GROUND_HITS) {
        const list = this.plan.otg;
        let sum = 0;
        for (let i = 0; i < list.length; i++) sum += this._wFloor(list[i], self, opp);
        if (sum > 0) { let x = Math.random() * sum; for (let i = 0; i < list.length; i++) { x -= this._wFloor(list[i], self, opp); if (x <= 0) { this.floorPick = list[i]; break; } } }
      }
    }
    const r = this.floorPick;
    if (!r) return false;
    const down = opp.state === 'downed', left = down ? CFG.KNOCKDOWN_FRAMES - opp.f : CFG.KNOCKDOWN_FRAMES + CFG.FALL_FRAMES - opp.f;
    if (opp.invuln > 0 || left < r.startup + 2) { this.floorPick = null; return false; }      // too late: they're getting up
    if (r.special === 'gp') {
      if (typeof canGroundPound === 'function' && canGroundPound(self, opp) && AI_NEUTRAL[self.state]) { this._startRoute(r, self); this.why = 'ground-pound'; return true; }
      if (self.groundpoundCD > 0) { this.floorPick = null; return false; }
      if (this.dist > r.max - 8) { this._walk(o, 1, self); return true; }
      return true;
    }
    if (r.special === 'meteor') {
      // jump over the body, drop the elbow straight down onto it
      if (this.dist >= r.min && this.dist <= r.max && AI_NEUTRAL[self.state] && !this.frozen && left > 30 + this.dist / 7) {
        this._startJump(1, this._meteorAir(), 46, 1); this.floorPick = null; this.why = 'meteor-elbow'; return true;
      }
      if (this.dist > r.max) { this._walk(o, 1, self); return true; }
      this.floorPick = null; return false;
    }
    if (this.dist > r.max) { this._walk(o, 1, self); this.why = 'otg-walk'; return true; }
    if (this.dist < r.min) { this._walk(o, -1, self); return true; }
    if (!AI_ACT[self.state]) return true;
    this._startRoute(r, self); this.floorPick = null; this.why = 'otg';
    return true;
  }
  _wFloor(r, self, opp) {
    if (r.lv > this.level || self.stamina < r.cost + this.L.stam) return 0;
    if (r.cd && this.t - this.lastUse[r.idx] < r.cd) return 0;
    if (r.special === 'gp' && (self.groundpoundCD > 0 || this.dist > 260)) return 0;
    if (r.special === 'meteor' && !this._meteorAir()) return 0;
    if (!r.special && this.dist > r.max + 150) return r.w * 0.3;
    return r.w;
  }
  _meteorAir() {
    const inf = this.kit.info.elbowdrop;
    if (!inf || !inf.mv.otgNuke) return null;
    if (!this._mAir) this._mAir = { d: 'd', m: 1, x: 'elbowdrop', trig: 46, inf };
    return this._mAir;
  }

  // they are tumbling through the air after a launch: hit them again before they land
  _juggle(self, opp, o) {
    const pv = this.pv;
    if (pv.seq !== this.jugId) { this.jugId = pv.seq; this.jugGo = aiChance(this.L.punish * 0.85 + 0.1); }
    // A juggle is a couple of re-launches (L.juggle) — then let them fall. (Multi-hit launchers
    // ignore the engine's air-hit cap, so without this a combo never has to end.)
    if (!this.jugGo || opp.invuln > 0 || this.jugN >= this.L.juggle) return false;
    const list = this.plan.juggle;
    let best = null, bs = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.lv > this.level || self.stamina < r.cost + this.L.stam) continue;
      const inf = this.kit.info[r.steps[0].x];
      if (!inf || !this._willHit(inf, self, opp)) continue;
      const s = r.w * (0.6 + Math.random() * 0.8);
      if (s > bs) { bs = s; best = r; }
    }
    if (best && AI_ACT[self.state]) { this._startRoute(best, self); this.jugN++; this.why = 'juggle'; return true; }
    // get under where they will come down
    if (this.dist > 110) { this._walk(o, 1, self); this.why = 'juggle-walk'; return true; }
    return false;
  }

  // Which super, if any, makes sense right now. `open` = frames the opponent is known to be stuck
  // (0 = raw, in neutral). `oki` = they are on the floor: only the slow set-up supers apply.
  _superPick(self, opp, open, oki) {
    const iq = this.L.superIQ;
    if (iq === 0 || self.meter < CFG.SUPER_COST || !AI_ACT[self.state]) return null;
    const sm = self.char.superMap || { neutral: 'cannon' }, S = CFG.SUPER_STARTUP, dist = this.dist, sup = this.plan.supers;
    const grounded = !opp.isAirborne() && !AI_FLOOR[opp.state] && opp.state !== 'getup' && !(opp.invuln > 0);
    let best = null, bs = 0;
    const DIRS = ['neutral', 'forward', 'back'];
    for (let i = 0; i < 3; i++) {
      const dir = DIRS[i], kind = sm[dir] || sm.neutral;
      if (i > 0 && kind === sm.neutral) continue;                 // same super on every direction
      let s = 0;
      if (oki) {
        if (kind === 'rampage') { if (!(self.rampage > 0)) s = 25; }
        else if ((kind === 'wrath' || kind === 'scorched') && dist >= 220) s = 20;
      } else if (kind === 'combo' || kind === 'tango') {
        // a command grab on frame S: guaranteed on a body that is stuck long enough
        if (iq >= 3 && grounded && open >= S + 5 && dist <= CFG.COMBO_STARTER_RANGE - 22) s = 100;
        else if (open === 0 && grounded && dist <= 125 && AI_NEUTRAL[opp.state] && aiChance(iq <= 2 ? 0.25 : 0.06)) s = 20;
      } else if (kind === 'cannon') {
        if (iq >= 2 && open > 0 && dist >= 110 && dist <= 800 && open >= S + (dist - 70) / CFG.SUPER_SHOT_SPEED + 3) s = 60;
        else if (open === 0 && grounded && dist >= 260 && dist <= 640 && aiChance(0.2)) s = 10;
      } else if (kind === 'beam') {
        if (iq >= 2 && open > 0 && dist <= CFG.BEAM_LEN - 80 && open >= CFG.BEAM_CHARGE + 5) s = 70;
        else if (open === 0 && grounded && dist >= 200 && dist <= 700 && aiChance(0.2)) s = 12;
      } else if (kind === 'climax') {
        if (iq >= 2 && open > 0 && dist >= 100 && dist <= 760 && open >= S + dist / 34 + 3) s = 60;
        else if (open === 0 && grounded && dist >= 180 && dist <= 620 && aiChance(0.3)) s = 12;
      } else if (kind === 'wrath' || kind === 'scorched') {
        // long, loud, and she/he is a sitting duck while it rains: only from far away
        if (open === 0 && dist >= (iq >= 2 ? 330 : 200) && aiChance(0.3)) s = 15;
        else if (open > 60 && dist >= 240) s = 30;
      } else if (kind === 'rampage') {
        if (!(self.rampage > 0) && (dist >= 210 || open > 20 || iq < 2) && aiChance(0.5)) s = 25;
      }
      // witchtime is a reaction, picked in _neutral's counter check
      if (s > bs) { bs = s; best = sup[dir]; }
    }
    return best;
  }

  // ── neutral ────────────────────────────────────────────────
  _neutral(self, opp, game, o) {
    const L = this.L;
    if (self.state === 'run') { this.why = 'run-stop'; return; }                 // a run nobody planned: let go
    // gas tank: stop swinging before it's empty, come back once it has refilled
    const floor = 16 + L.stam;
    if (self.stamina < floor) this.regen = true; else if (self.stamina > floor + 30) this.regen = false;
    if (this.sleepT > 0) { this.sleepT--; this.why = 'blank'; return; }           // a beginner's blank moment
    // nothing has happened for a long time: stop being polite
    if (this.t - this.lastAct > 300 && !this.regen) { this.cool = 0; this.stance = false; this.stanceT = 40; }
    if (this.intent) { this._pursue(self, opp, o); return; }
    if (self.rampage > 0 && this.cool > 3) this.cool = 3;                        // the install is burning: no time to stand around
    if (this.cool > 0 && !(this.follow > 0 && this.cool > 6)) { this.cool--; this._space(self, opp, o); return; }
    this._decide(self, opp);
    if (this.run || this.seq) return;
    if (this.intent) this._pursue(self, opp, o); else this._space(self, opp, o);
  }

  // weight of a neutral option right now (deterministic: it is summed, then sampled)
  _w(r, self, opp) {
    if (r.lv > this.level) return 0;
    if (r.fin && opp.hp > opp.stats.maxHp * r.fin) return 0;
    if (r.meter && self.meter < CFG.SUPER_COST) return 0;
    if (self.stamina < r.cost * 0.7 + this.L.stam) return 0;
    if (r.cd && this.t - this.lastUse[r.idx] < r.cd) return 0;
    const style = this.plan.style, dist = this.dist;
    let w = r.w;
    if (w <= 0) return 0;
    const zone = r.use.indexOf('z') >= 0;
    if (zone) {
      if (dist < r.min - 60 && this.wallBehind < 120) return 0;                 // no room to make the space
      if (dist < r.min - 70) return 0;                                          // would have to walk half the stage backwards first
      w *= 0.35 + style.zone * 1.3;
      w *= dist >= r.min && dist <= r.max ? 1.5 : dist < r.min ? 0.5 : 0.2;
    } else if (r.special === 'jump') {
      w *= dist >= r.min - 40 && dist <= r.max + 60 ? 1 : 0.25;
      if (this.oppWall < 90 && r.max > dist + 60) w *= 0.6;                     // don't hop over a cornered opponent
      if (this.outranged && this.level >= 3) w *= 1.6;
    } else if (r.special === 'dash') {
      if (dist < r.min - 60) return 0;
      if (dist < r.min) w *= 0.4;
      if (this.outranged && this.level >= 3) w *= 1.8;
    } else {
      if (this.outranged && this.level >= 3 && r.tag !== 'grab' && r.tag !== 'armor' && r.max < this.okit.poke - 6) w *= 1.15 - 0.13 * this.level;
      if (dist > r.max + 260) w *= style.zone > 0.5 ? 0.35 : 0.7;               // a long walk away
      if (dist <= r.max) w *= 1.25;
    }
    // mix-ups pay off against someone who keeps blocking
    if (r.tag === 'grab') w *= style.grab * (0.5 + 2.4 * this.blk);
    else if (r.tag === 'low' || r.tag === 'high' || r.tag === 'gb') w *= 0.8 + 1.4 * this.blk;
    else if (r.tag === 'armor' && this.blk < 0.2) w *= 1.3;
    // inside their reach with nobody committed yet, the faster button wins the exchange
    if (this.level >= 3 && !zone && !r.special && dist <= this.okit.threat + 10 && r.tag !== 'armor' && r.tag !== 'grab') {
      if (r.startup <= 5) w *= 1.25; else if (r.startup >= 10) w *= 1 - 0.1 * this.level;
    }
    // lean on what has been working against this opponent
    const sc = this.score[r.idx];
    if (sc !== 0 && this.L.adapt > 0) { const k = 1 + this.L.adapt * 0.28 * sc; w *= k < 0.3 ? 0.3 : k > 2 ? 2 : k; }
    if (r.idx === this.lastRoute) w *= 0.4;                                     // don't be a broken record
    return w;
  }

  _decide(self, opp) {
    const L = this.L, plan = this.plan, list = plan.neutral;
    this.hovered = false;
    // deliberate blunders: this is what makes the low levels beatable
    if (aiChance(L.mistake)) {
      const k = Math.random();
      if (k < 0.45) { this.sleepT = aiRandInt(24, 70); this.cool = 0; return; }
      if (k < 0.70 && AI_NEUTRAL[self.state]) { this._startJump(aiChance(0.5) ? 1 : 0, null, 0, 2); return; }   // a pointless jump
      const r = list[(Math.random() * list.length) | 0];                                                       // swing from wherever
      if (r && r.steps.length && !r.special && self.stamina > r.cost + 4 && AI_ACT[self.state]) { this._startRoute(r, self); return; }
    }
    if (this.regen) { this.cool = aiRandInt(10, 26); return; }
    const sup = this._superPick(self, opp, 0);
    if (sup) { this._startRoute(sup, self); this.why = 'super'; return; }
    // a full bar on a super that needs room (the install, the meteor storm, the barrage): go and make the room
    if (L.superIQ >= 2 && self.meter >= CFG.SUPER_COST && aiChance(0.3)) {
      const kind = (self.char.superMap || {}).neutral;
      const need = kind === 'rampage' ? (self.rampage > 0 ? 0 : 200) : (kind === 'wrath' || kind === 'scorched') ? 340 : 0;
      if (need && this.wallBehind > need - this.dist + 60) {
        this.intent = plan.supers.neutral; this.supMin = need; this.intentT = aiRandInt(70, 130); this.err = 0; this.intentDash = false;
        return;
      }
    }
    let sum = 0;
    for (let i = 0; i < list.length; i++) sum += this._w(list[i], self, opp);
    // sometimes the right move is to wait and watch (more so for patient styles)
    const wait = sum * (0.10 + (1 - plan.style.rush) * 0.25) * (this.follow > 0 ? 0.2 : 1);
    let x = Math.random() * (sum + wait);
    if (sum <= 0 || x >= sum) { this.cool = aiRandInt(8, 22) + (this._think() >> 1); return; }
    let pick = null;
    for (let i = 0; i < list.length; i++) { x -= this._w(list[i], self, opp); if (x <= 0) { pick = list[i]; break; } }
    if (!pick) pick = list[0];
    this.intent = pick; this.intentT = aiRandInt(80, 160);
    this.err = (Math.random() * 2 - 1) * L.rangeErr;
    this.intentDash = !pick.special && aiChance(plan.style.dash * 0.6);
  }

  // walk to the intent's range and fire
  _pursue(self, opp, o) {
    const r = this.intent, L = this.L;
    if (--this.intentT <= 0 || self.stamina < r.cost * 0.6 || this.regen || (r.use === 's' && self.meter < CFG.SUPER_COST)) { this.intent = null; this.cool = aiRandInt(4, 14); this._space(self, opp, o); return; }
    const os = opp.state, dist = this.dist;
    // ground offense needs a hittable, standing body
    if (r.ground && (opp.isAirborne() || AI_FLOOR[os] || os === 'getup' || opp.invuln > 4)) { this._space(self, opp, o); this.why = 'wait-target'; return; }
    const d = dist + this.err, rmin = r.use === 's' ? this.supMin : r.min;
    if (d > r.max) {
      // footsies: at the edge of THEIR range, good players stop for a beat and look
      if (!this.hovered && r.ground && dist < this.okit.threat + 46 && dist > r.max + 10) {
        this.hovered = true;
        if (aiChance(L.respect * 0.55)) this.hoverT = aiRandInt(6, 22);
      }
      if (this.hoverT > 0) { this.hoverT--; this._hold(o, opp.x, this.stanceLow, self); this.urgent = false; this.why = 'hover'; return; }
      if (this.intentDash && d - r.max > 170 && AI_NEUTRAL[self.state] && !this.frozen && this.hazN === 0) {
        this.intentDash = false;
        const keep = this.intent;
        this._startDash(1, null, r.max + 24); this.intent = keep;
        return;
      }
      if (!this._walk(o, 1, self)) this._blockedPath(self, o);
      this.why = 'approach';
      return;
    }
    if (d < rmin) {
      if (!this._walk(o, -1, self)) { this.intent = null; this.cool = aiRandInt(2, 8); }   // no room to back up: pick something else
      this.why = 'make-space';
      return;
    }
    if (!AI_ACT[self.state] || (r.special && !AI_NEUTRAL[self.state]) || this.frozen) return;
    // a command grab whiffs on a body that is still in hit/block-stun (throw protection): wait it out
    if (r.tag === 'grab' && this.plan.cmdGrab && (os === 'hitstun' || os === 'blockstun') && (opp.stunFrames || 0) - opp.f > CFG.CLINCH_REACH_FRAME - 2) { this.why = 'grab-wait'; return; }
    // don't swing (or dash) through their fire / trap: it would be us who gets hit
    if (this.hazN > 0 && this.hazSmart && (r.ground || r.special === 'dash') && this._hazBetween(self, opp)) { this.intent = null; this.cool = aiRandInt(6, 16); this._blockedPath(self, o); return; }
    this.intent = null;
    this._go(r, self);
  }

  // launch a neutral option: a route, a jump-in or a dash-in
  _go(r, self) {
    if (r.special === 'jump') this._startJump(1, r.air, r.air.trig, r.air.any ? 5 : 4);
    else if (r.special === 'dash') this._startDash(1, r.goal, r.goal.trig);
    else { this._startRoute(r, self); return; }
    this.sIdx = r.idx; this.lastRoute = r.idx; this.lastUse[r.idx] = this.t;
  }

  // between decisions: hold the range this character likes, guard when in theirs
  _space(self, opp, o) {
    const L = this.L, keep = this.plan.style.keep, dist = this.dist;
    let lo = keep[0], hi = keep[1];
    if (this.outranged && this.level >= 3) { const edge = this.okit.poke + 14; if (lo < edge) { hi += edge - lo; lo = edge; } }   // stand just outside their pokes
    if (opp.rampage > 0) { lo += 60; hi += 80; }                               // a raging opponent: give ground
    if (this.regen) { lo += 70; hi += 110; }
    // re-roll the idle stance now and then (not every frame: that would be a twitch)
    if (--this.stanceT <= 0) {
      this.stanceT = aiRandInt(18, 40);
      this.stance = aiChance(L.respect + (this.respectT > 0 ? 0.3 : 0) + (opp.rampage > 0 ? 0.2 : 0));
      this.stanceLow = aiChance(L.lowDef);
    }
    const os = opp.state;
    const harmless = AI_FLOOR[os] || os === 'getup' || AI_STUN[os] || os === 'launched';
    // drift back into the band — with hysteresis, so the edge of the band isn't a tremor
    if (this.spaceDir > 0) { if (dist < hi - 34) this.spaceDir = 0; }
    else if (this.spaceDir < 0) { if (dist > lo + 34 || this.wallBehind < 90 || harmless) this.spaceDir = 0; }
    else if (dist > hi) this.spaceDir = 1;
    else if (dist < lo && this.wallBehind > 110 && !harmless) this.spaceDir = -1;
    // inside their reach a low guard beats backing off (walking back only ever blocks standing)
    const danger = !harmless && dist < this.okit.threat + 26;
    if (danger && this.stance && this.stanceLow && this.spaceDir <= 0) { this._hold(o, opp.x, true, self); this.urgent = false; this.why = 'stance'; return; }
    if (this.spaceDir < 0) { this._walk(o, -1, self); this.why = 'space-back'; return; }      // walking back IS a standing guard
    if (this.spaceDir > 0) { if (!this._walk(o, 1, self)) this._blockedPath(self, o); this.why = 'space-in'; return; }
    // in the band: crouch-guard in place (holding away while standing would just walk us off)
    if (this.stance && !harmless && dist < this.okit.threat + 60) {
      if (this.stanceLow) { this._hold(o, opp.x, true, self); this.urgent = false; this.why = 'stance'; return; }
      if (dist < (lo + hi) / 2 && this.wallBehind > 110) { this._walk(o, -1, self); this.why = 'stance-back'; return; }
    }
    this.why = 'idle';
  }

  // Walk toward (+1) / away (-1) — never into fire, a trap, or a wall. Returns false if it can't.
  _walk(o, sign, self) {
    const dirX = sign * this.sx, x = self.x;
    for (let i = 0; i < this.hazN; i++) {
      const a = this.haz0[i], b = this.haz1[i];
      if (x > a && x < b) {                                  // standing in it: out by the nearest edge
        const outDir = (x - a) < (b - x) ? -1 : 1;
        o[outDir === 1 ? 'right' : 'left'] = true;
        return true;
      }
      if (dirX === 1 ? (x <= a && x + 30 > a) : (x >= b && x - 30 < b)) return false;
    }
    if (sign < 0 && this.wallBehind < 8) return false;
    o[sign > 0 ? this.kT : this.kA] = true;
    return true;
  }

  // is there fire or a trap on the floor between us and them? (a lunge would carry us into it)
  _hazBetween(self, opp) {
    const a = self.x < opp.x ? self.x : opp.x, b = self.x < opp.x ? opp.x : self.x;
    for (let i = 0; i < this.hazN; i++) if (this.haz1[i] > a + 24 && this.haz0[i] < b - 24) return true;
    return false;
  }

  // the way in is on fire / trapped: hop it if we know how, else wait it out
  _blockedPath(self, o) {
    if (++this.hazWait > 40 && AI_NEUTRAL[self.state] && !this.frozen && aiChance(this.L.zone * 0.08)) {
      this.hazWait = 0;
      this._startJump(1, this.plan.airList.length ? this.plan.airList[0].air : null, 150, 0);
    }
  }
}

// the tables are part of the public surface: the sim verifies every route against the real engine
CPU.LEVELS = AI_LEVELS;
CPU.PLANS = AI_PLANS;
CPU.kit = aiKit;
CPU.plan = aiCompilePlan;
