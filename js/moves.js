// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Base Moveset (MEKA) & Move Resolution
// Hitbox coords are relative to fighter feet facing RIGHT.
// ─────────────────────────────────────────────────────────────
'use strict';

const MOVES = {
  jab: {
    anim: 'jab', startup: 2, active: 3, recovery: 5,
    damage: 30, hitstun: 16, blockstun: 6, stamina: 2,
    guard: 'mid', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_LIGHT,
    hitbox: { x: 22, y: -152, w: 84, h: 34 }, label: 'JAB',
    cancels: ['jab', 'cross', 'crouchjab', 'uppercut', 'axekick', 'legkick', 'sweep', 'machinegun', 'gazelle'],
  },
  cross: {
    anim: 'cross', startup: 4, active: 3, recovery: 9,
    damage: 55, hitstun: 19, blockstun: 11, stamina: 4,
    guard: 'mid', kind: 'punch', kbx: 3.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 22, y: -150, w: 70, h: 40 }, label: 'CROSS',
    cancels: ['hook', 'uppercut', 'crouchjab', 'axekick', 'legkick', 'spinelbow'],
  },
  hook: {
    anim: 'hook', startup: 6, active: 4, recovery: 15,
    damage: 80, hitstun: 0, blockstun: 13, stamina: 6,
    guard: 'mid', kind: 'punch', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 14, y: -160, w: 72, h: 45 }, label: 'HOOK',
    knockdown: true, chainOnly: true, heavy: true, popsGround: true,
  },
  gazelle: {
    anim: 'gazelle', startup: 7, active: 4, recovery: 17,
    damage: 78, hitstun: 0, blockstun: 13, stamina: 8,
    guard: 'mid', kind: 'punch', kbx: 3.5, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -156, w: 80, h: 58 }, label: 'GAZELLE HOOK',
    launcher: true, launchVy: CFG.GAZELLE_LAUNCH_VY,
    gazelleHop: { vx: CFG.GAZELLE_HOP_VX, apex: CFG.GAZELLE_HOP_APEX },
    heavy: true, popsGround: true, chainOnly: true,
  },
  uppercut: {
    anim: 'uppercut', startup: 6, active: 5, recovery: 22,
    damage: 90, hitstun: 0, blockstun: 14, stamina: 12,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 12, y: -185, w: 55, h: 80 }, label: 'UPPERCUT',
    launcher: true, launchVy: -13.5, heavy: true, popsGround: true, flyConvert: 'flyuppercut',
    cancels: ['cross'],
  },
  backfist: {
    anim: 'backfist', startup: 9, active: 4, recovery: 16,
    damage: 70, hitstun: 24, blockstun: 13, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 5.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 26, y: -160, w: 85, h: 40 }, label: 'BACKFIST',
    cancels: ['spinelbow', 'legkick', 'sweep'],
    lungeVx: 5, heavy: true, popsGround: true, armor: 1,
  },
  spinelbow: {
    anim: 'spinelbow', startup: 8, active: 4, recovery: 20,
    damage: 75, hitstun: 0, blockstun: 14, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -158, w: 88, h: 46 }, label: 'SPINNING ELBOW',
    lungeVx: 4, crumple: 'stand', chainOnly: true, heavy: true, popsGround: true, noFlowCancel: true,
  },
  dashpunch: {
    anim: 'dashpunch', startup: 7, active: 4, recovery: 16,
    damage: 70, hitstun: 22, blockstun: 14, stamina: CFG.DASH_ATTACK_STAMINA,
    guard: 'mid', kind: 'punch', kbx: 5.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 24, y: -150, w: 82, h: 42 }, label: 'DASH PUNCH',
    lungeVx: CFG.DASH_ATTACK_LUNGE, dashTrail: true, heavy: true, popsGround: true,
  },
  dashkick: {
    anim: 'dashkick', startup: 8, active: 4, recovery: 18,
    damage: 65, hitstun: 0, blockstun: 14, stamina: CFG.DASH_ATTACK_STAMINA,
    guard: 'mid', kind: 'kick', kbx: 7.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 28, y: -120, w: 90, h: 48 }, label: 'DASH KICK',
    lungeVx: CFG.DASH_ATTACK_LUNGE, dashTrail: true, knockdown: true, heavy: true, popsGround: true,
  },
  crouchjab: {
    anim: 'crouchjab', startup: 3, active: 3, recovery: 6,
    damage: 22, hitstun: 14, blockstun: 8, stamina: 2,
    guard: 'mid', kind: 'punch', kbx: 1.5, hitstop: CFG.HITSTOP_LIGHT, crouching: true,
    hitbox: { x: 16, y: -110, w: 55, h: 30 }, label: 'BODY JAB',
    cancels: ['crouchjab', 'livershot', 'cross', 'uppercut', 'axekick', 'sweep', 'legkick'],
  },
  livershot: {
    anim: 'livershot', startup: 5, active: 3, recovery: 13,
    damage: 45, hitstun: 14, blockstun: 10, stamina: 4,
    guard: 'low', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_ENDER, crouching: true,
    hitbox: { x: 14, y: -100, w: 58, h: 30 }, label: 'LIVER SHOT',
    crumple: 'stand', crumpleFrames: CFG.LIVERSHOT_CRUMPLE_FRAMES, staminaDrain: CFG.LIVERSHOT_DRAIN,
    chainOnly: true, heavy: true,
    cancels: ['axekick', 'sweep', 'soccer'],
  },
  frontkick: {
    anim: 'frontkick', startup: 5, active: 4, recovery: 10,
    damage: 45, hitstun: 17, blockstun: 10, stamina: 3,
    guard: 'mid', kind: 'kick', kbx: 4.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 30, y: -140, w: 80, h: 35 }, label: 'FRONT KICK',
    cancels: ['axekick', 'legkick', 'superman', 'tornado'], popsGround: true,
  },
  tornado: {
    anim: 'tornado', startup: 11, active: 5, recovery: 24,
    damage: 105, hitstun: 0, blockstun: 16, stamina: 13,
    guard: 'high', kind: 'kick', kbx: 6.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 22, y: -172, w: 92, h: 50 }, label: 'TORNADO KICK',
    lungeVx: 6, blast: true, heavy: true, popsGround: true, chainOnly: true, noFlowCancel: true,
  },
  axekick: {
    anim: 'axekick', startup: 14, active: 8, recovery: 16,
    damage: 95, hitstun: 0, blockstun: 16, stamina: 11,
    guard: 'high', kind: 'kick', kbx: 3.5, hitstop: CFG.HITSTOP_ENDER,
    hitbox: [
      { t0: 9, t1: 15, x: 2, y: -228, w: 44, h: 56 },
      { t0: 15, t1: 19, x: 20, y: -176, w: 58, h: 86 },
      { t0: 19, t1: 23, x: 30, y: -100, w: 86, h: 100 },
    ],
    label: 'AXE KICK',
    knockdown: true, heavy: true, popsGround: true, noFlowCancel: true, flyConvert: 'flyknee',
    spike: CFG.AXEKICK_SPIKE_VY,
  },
  backkick: {
    anim: 'backkick', startup: 12, active: 4, recovery: 26,
    damage: 100, hitstun: 0, blockstun: 16, stamina: 12,
    guard: 'mid', kind: 'kick', kbx: 6.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 24, y: -150, w: 95, h: 45 }, label: 'SPIN BACK KICK',
    lungeVx: 7, heavy: true, popsGround: true, blast: true, sideSpikeAir: true, noFlowCancel: true,
  },
  flyknee: {
    anim: 'flyknee', startup: 2, active: 999, recovery: 0,
    damage: 70, hitstun: 0, blockstun: 14, stamina: 8,
    guard: 'mid', kind: 'kick', kbx: 3.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 8, y: -95, w: 62, h: 48 }, label: 'FLYING KNEE',
    pbWindow: 6, pbDamage: 60,
    air: true, flight: { vx: 12, vy: -11.5 }, kneeSpot: true, heavy: true, popsGround: true,
  },
  flyuppercut: {
    anim: 'flyuppercut', startup: 2, active: 999, recovery: 0,
    damage: 35, hitstun: 0, blockstun: 14, stamina: 6,
    guard: 'mid', kind: 'punch', kbx: 2.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 6, y: -170, w: 55, h: 90 }, label: 'FLYING UPPERCUT',
    air: true, flight: { vx: 3.2, vy: -14 }, multihit: { times: 3, interval: 5 },
    launcher: true, launchVy: -15, heavy: true,
  },
  legkick: {
    anim: 'legkick', startup: 5, active: 3, recovery: 10,
    damage: 40, hitstun: 26, blockstun: 8, stamina: 4,
    guard: 'low', kind: 'kick', kbx: 1.0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 20, y: -95, w: 70, h: 35 }, label: 'LEG KICK',
    cancels: ['legkick', 'sweep'], popsGround: true,
  },
  calfkick: {
    anim: 'calfkick', startup: 6, active: 4, recovery: 18,
    damage: 55, hitstun: 22, blockstun: 10, stamina: 7,
    guard: 'low', kind: 'kick', kbx: 1.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -70, w: 78, h: 40 }, label: 'CALF KICK',
    crumple: 'kneel', chainOnly: true, heavy: true, popsGround: true,
  },
  sweep: {
    anim: 'sweep', startup: 7, active: 4, recovery: 20,
    damage: 60, hitstun: 0, blockstun: 12, stamina: 10,
    guard: 'low', kind: 'kick', kbx: 1.5, hitstop: CFG.HITSTOP_ENDER, crouching: true,
    hitbox: { x: 18, y: -40, w: 85, h: 32 }, label: 'SWEEP',
    knockdown: true, heavy: true, popsGround: true,
  },
  airpunch: {
    anim: 'airpunch', startup: 4, active: 999, recovery: 0,
    damage: 35, hitstun: 18, blockstun: 11, stamina: 2,
    guard: 'high', kbx: 2.0, hitstop: CFG.HITSTOP_LIGHT, air: true, kind: 'punch',
    hitbox: { x: 16, y: -80, w: 56, h: 44 }, label: 'AIR PUNCH',
    popsGround: true,
  },
  jumpkick: {
    anim: 'jumpkick', startup: 5, active: 999, recovery: 0,
    damage: 60, hitstun: 20, blockstun: 12, stamina: 3,
    guard: 'high', kbx: 2.0, hitstop: CFG.HITSTOP_MED, air: true, kind: 'kick',
    hitbox: { x: 14, y: -60, w: 65, h: 50 }, label: 'JUMP KICK',
    popsGround: true,
  },
  divekick: {
    anim: 'divekick', startup: 3, active: 999, recovery: 0,
    damage: 70, hitstun: 24, blockstun: 13, stamina: 6,
    guard: 'high', kbx: 3.0, hitstop: CFG.HITSTOP_ENDER, air: true, kind: 'kick',
    hitbox: { x: 14, y: -52, w: 64, h: 60 }, label: 'DIVEKICK',
    dive: { vx: CFG.DIVEKICK_VX, vy: CFG.DIVEKICK_VY },
    knockdown: true, heavy: true, popsGround: true,
  },
  elbowdrop: {
    anim: 'elbowdrop', startup: 7, active: 999, recovery: 0,
    damage: 30, hitstun: 24, blockstun: 13, stamina: 8,
    guard: 'high', kbx: 2.5, hitstop: CFG.HITSTOP_ENDER, air: true, kind: 'punch',
    hitbox: { x: -4, y: -50, w: 70, h: 64 }, label: 'METEOR ELBOW',
    dive: { vx: 0, vy: CFG.ELBOWDROP_DROP_VY },
    spike: CFG.ELBOWDROP_SPIKE_VY,
    otgNuke: true, heavy: true,
  },
  soccer: {
    anim: 'soccer', startup: 10, active: 4, recovery: 22,
    damage: 110, hitstun: 22, blockstun: 14, stamina: 10,
    guard: 'mid', kind: 'kick', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 16, y: -70, w: 75, h: 70 }, label: 'SOCCER KICK',
    otg: true, heavy: true, popsGround: true, popVy: -11.5,
  },
  clinchpunch: {
    anim: 'clinchpunch', startup: 3, active: 3, recovery: 8,
    damage: 20, hitstun: 0, blockstun: 0, stamina: 3,
    guard: 'mid', kbx: 0, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 20, y: -130, w: 84, h: 44 }, label: 'DIRTY BOXING',
    clinchHit: true, kind: 'punch',
  },
  clinchknee: {
    anim: 'clinchknee', startup: 5, active: 3, recovery: 12,
    damage: 30, hitstun: 0, blockstun: 0, stamina: 4,
    guard: 'mid', kbx: 0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -112, w: 84, h: 54 }, label: 'CLINCH KNEE',
    staminaDrain: 18, clinchHit: true, kind: 'kick',
  },
  suplex: {
    anim: 'suplex', startup: 0, active: 0, recovery: 0,
    damage: 0, hitstun: 0, blockstun: 0, stamina: CFG.SUPLEX_STAMINA,
    guard: 'mid', kind: 'kick', kbx: 0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 0, y: 0, w: 0, h: 0 }, label: 'GERMAN SUPLEX',
    isThrow: true, noFlowCancel: true,
  },
  machinegun: {
    anim: 'machinegun', startup: 3, active: 18, recovery: 10,
    damage: 14, hitstun: 12, blockstun: 7, stamina: 7,
    guard: 'mid', kind: 'punch', kbx: 0, hitstop: CFG.HITSTOP_LIGHT,
    hitbox: { x: 16, y: -150, w: 70, h: 44 }, label: 'MACHINE-GUN BLOWS',
    multihit: { times: 4, interval: 1 }, noStunDecay: true, chainOnly: true, cancels: ['overhand'],
  },
  overhand: {
    anim: 'overhand', startup: 7, active: 4, recovery: 18,
    damage: 80, hitstun: 0, blockstun: 14, stamina: 9,
    guard: 'mid', kind: 'punch', kbx: 9, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 18, y: -168, w: 80, h: 58 }, label: 'ELECTRIC OVERHAND',
    blast: true, sideSpike: true, electric: true, heavy: true, popsGround: true,
    chainOnly: true, noFlowCancel: true, armor: 1, canFlatline: true,
  },
  superman: {
    anim: 'superman', startup: 4, active: 999, recovery: 0,
    damage: 105, hitstun: 0, blockstun: 16, stamina: 12,
    guard: 'high', kind: 'punch', kbx: 4.0, hitstop: CFG.HITSTOP_ENDER,
    hitbox: { x: 10, y: -120, w: 70, h: 64 }, label: 'SUPERMAN PUNCH',
    air: true, flight: { vx: CFG.SUPERMAN_VX, vy: CFG.SUPERMAN_VY },
    knockdown: true, groundBounce: true, heavy: true, popsGround: true, chainOnly: true, dashTrail: true,
  },
  slidetackle: {
    anim: 'slidetackle', startup: 4, active: 10, recovery: 16,
    damage: 50, hitstun: 0, blockstun: 12, stamina: 8,
    guard: 'low', kind: 'kick', kbx: 4, hitstop: CFG.HITSTOP_MED,
    hitbox: { x: 18, y: -46, w: 96, h: 46 }, label: 'SLIDE TACKLE',
    launcher: true, launchVy: -11, heavy: true, popsGround: true, slide: true,
  },
};

function resolveNeutralMove(btn, dirCat, oppDowned, closeToOpp, char) {
  const map = char && char.neutralMap && char.neutralMap[btn];
  if (!map) return null;
  if (btn === 'kick' && dirCat === 'forward' && oppDowned && closeToOpp && char.otgKickForward) {
    return char.otgKickForward;
  }
  return map[dirCat] != null ? map[dirCat] : map.neutral;
}

function resolveAirMove(btn, dirCat, char) {
  const map = char && char.airMap && char.airMap[btn];
  if (!map) return null;
  return map[dirCat] != null ? map[dirCat] : map.neutral;
}

function resolveDashMove(btn, char) {
  return (char && char.dashMap && char.dashMap[btn]) || null;
}
