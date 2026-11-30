// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Ground-Up Fighter State Machine
// Strict single-entry setState() cleanup guarantees zero leaked flags,
// zero stuck states, and zero NaN physics across all 5 characters.
// ─────────────────────────────────────────────────────────────
'use strict';

const MOVE_STATES = new Set(['attack', 'airattack', 'clinchattack', 'superstart']);
const CINEMATIC_STATES = new Set([
  'cinematic', 'suplexthrow', 'suplexed', 'gpmount', 'gppinned',
  'sawgrab', 'sawgrabbed', 'supercombo', 'swordfinish', 'throw', 'thrown',
]);

class Fighter {
  constructor(slot, x, facing, charOrId) {
    this.slot = slot; // 0 = P1, 1 = P2
    this.char = charDef(charOrId);
    this.charId = this.char.id;
    this.moves = this.char.moves;
    this.stats = this.char.stats;
    this.spawnX = x;
    this.spawnFacing = facing;
    this.roundWins = 0;
    this.reset(x, facing);
  }

  setCharacter(charOrId) {
    this.char = charDef(charOrId);
    this.charId = this.char.id;
    this.moves = this.char.moves;
    this.stats = this.char.stats;
    this.reset(this.spawnX, this.spawnFacing);
  }

  reset(x, facing) {
    this.x = x != null ? x : this.spawnX;
    this.y = CFG.FLOOR_Y;
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.facing = facing != null ? facing : this.spawnFacing;

    this.maxHp = this.stats.maxHp || CFG.MAX_HP;
    this.hp = this.maxHp;
    this.trailHp = this.maxHp;
    this.maxStamina = this.stats.maxStamina || CFG.MAX_STAMINA;
    this.stamina = this.maxStamina;
    this.meter = 0;
    this.meterReadyNotified = false;

    this.state = 'idle';
    this.stateFrame = 0;
    this.stateTimer = 0;
    this.crouching = false;
    this.invuln = 0;
    this.hitFlash = 0;
    this.armorFlash = 0;
    this.hitVib = 0;
    this.headless = false;

    // Attack runtime
    this.move = null;
    this.moveName = null;
    this.hitLanded = false;
    this.hitBlocked = false;
    this.hitsDealt = 0;
    this.nextHitFrame = 0;
    this.flowCancel = false;
    this.attackDrift = 0;
    this.armorHitsLeft = 0;
    this.projectileFired = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.shellEjected = false;
    this.bulletArtsCount = 0;
    this.bulletArtsTimer = 0;
    this.gazelleBaseY = CFG.FLOOR_Y;
    this.reversalWhiff = false;
    this.flatlinerPrimed = false;
    this.mgLastHitFrame = -999;

    // Special hold mechanics (Blackwill Saw Rev & Grenade Cook)
    this.sawRev = 0;
    this.sawRevBites = 0;
    this.sawMaxRev = false;
    this.cookFrames = 0;

    // Combos, rekkas, signature chains
    this.comboCount = 0;
    this.comboDamage = 0;
    this.lastHitMove = null;
    this.sameMoveStreak = 0;
    this.jabHits = 0;
    this.chainProgress = [];
    this.chainGrace = 0;
    this.swordFollowupTimer = 0;
    this.haymakerFollowupTimer = 0;
    this.comboMagnetActive = false;

    // Air options
    this.airAttacksUsed = 0;
    this.doubleJumped = false;
    this.airDashed = false;
    this.gliding = false;
    this.airHitsTaken = 0;
    this.groundHitsTaken = 0;

    // Defense & Timers
    this.blockHoldFrames = 0;
    this.pistolBlocked = 0;
    this.perfectWeaveTimer = 0;
    this.counterCooldown = 0;
    this.gpCooldown = 0;
    this.staminaLockTimer = 0;
    this.electrocuteTimer = 0;
    this.electrocuteTick = 0;
    this.rampageTimer = 0;
    this.witchSlowTimer = 0;
    this.crumpleKind = 'stand';

    // Knockdown / Launch / Spike flags
    this.noTech = false;
    this.hardSlam = false;
    this.sideSpikeFrames = 0;
    this.wallSpiked = false;
    this.nukeLaunch = null;
    this.delayedGetup = 0;
    this.groundedBounceDone = false;

    // Clinch & Super runtime
    this.clinchTimer = 0;
    this.mashProgress = 0;
    this.superKind = null;
    this.scorchedShotsLeft = 0;
    this.scorchedTimer = 0;
    this.scorchedRocket = false;
    this.beamTicks = 0;
    this.climaxTimer = 0;
    this.wrathTimer = 0;

    // Visual afterimages & frame data tracking
    this.trail = [];
    this.lastFrameData = { name: '', startup: 0, active: 0, recovery: 0, adv: 0 };
  }

  // Centralized state transition — prevents leaked state flags!
  setState(next, opts) {
    const o = opts || {};
    this.state = next;
    this.stateFrame = 0;
    if (o.timer != null) this.stateTimer = o.timer;
    else this.stateTimer = 0;

    // Clear attack-only state whenever leaving attack states
    if (!MOVE_STATES.has(next)) {
      this.move = null;
      this.moveName = null;
      this.hitLanded = false;
      this.hitBlocked = false;
      this.hitsDealt = 0;
      this.flowCancel = false;
      this.attackDrift = 0;
      this.armorHitsLeft = 0;
      this.projectileFired = false;
      this.burstLeft = 0;
      this.shellEjected = false;
      this.bulletArtsCount = 0;
      this.sawRev = 0;
      this.sawRevBites = 0;
      this.sawMaxRev = false;
      this.cookFrames = 0;
      this.reversalWhiff = false;
      this.comboMagnetActive = false;
    }

    if (next !== 'crouch' && next !== 'blockstun' && next !== 'attack') {
      this.crouching = false;
    }
    if (next !== 'air' && next !== 'airattack') {
      this.gliding = false;
    }
    if (next === 'idle' || next === 'walk' || next === 'run' || next === 'crouch') {
      this.airAttacksUsed = 0;
      this.doubleJumped = false;
      this.airDashed = false;
      this.airHitsTaken = 0;
      this.groundHitsTaken = 0;
      this.noTech = false;
      this.hardSlam = false;
      this.sideSpikeFrames = 0;
      this.wallSpiked = false;
      this.groundedBounceDone = false;
      this.y = CFG.FLOOR_Y;
      this.vy = 0;
      // Reset opponent combo counter if this fighter recovered to neutral
      if (next === 'idle' || next === 'walk' || next === 'run' || next === 'crouch') {
        this.pistolBlocked = 0;
      }
    }
    if (next !== 'clinch' && next !== 'clinched' && next !== 'clinchattack') {
      this.clinchTimer = 0;
    }
    if (next !== 'superstart') {
      this.superKind = null;
      this.scorchedShotsLeft = 0;
      this.scorchedRocket = false;
      this.climaxTimer = 0;
      this.wrathTimer = 0;
    }
  }

  isOverclocked() {
    return !!(this.char.overclock && this.hp > 0 && this.hp <= this.maxHp * CFG.OVERCLOCK_HP_FRAC);
  }

  hasIronWill() {
    return !!(this.char.ironWill && this.hp > 0 && this.hp <= this.maxHp * CFG.IRONWILL_HP_FRAC);
  }

  isGrounded() {
    return this.y >= CFG.FLOOR_Y - 0.5 && this.state !== 'air' && this.state !== 'airattack' && this.state !== 'launched';
  }

  isActionable() {
    return this.state === 'idle' || this.state === 'walk' || this.state === 'run' || this.state === 'crouch';
  }

  isDownedLike() {
    return this.state === 'downed' || this.state === 'fallheavy';
  }

  isHurtboxVulnerable() {
    if (this.invuln > 0) return false;
    if (this.state === 'ko' || this.state === 'getup' || this.state === 'cinematic') return false;
    if (this.state === 'thrown' || this.state === 'suplexed' || this.state === 'gppinned' || this.state === 'sawgrabbed') return false;
    return true;
  }

  hurtbox() {
    const scale = (this.stats && this.stats.bodyScale) || 1;
    if (this.state === 'downed' || this.state === 'gppinned' || this.state === 'ko') {
      const w = CFG.DOWNED_W * scale;
      const h = CFG.DOWNED_H * scale;
      return { x: this.x - w / 2, y: this.y - h, w, h };
    }
    const w = CFG.BODY_W * scale;
    const h = (this.crouching || this.state === 'crouch' || (this.state === 'crumple' && this.crumpleKind === 'kneel'))
      ? CFG.CROUCH_H * scale
      : CFG.BODY_H * scale;
    return { x: this.x - w / 2, y: this.y - h, w, h };
  }

  pushbox() {
    const scale = (this.stats && this.stats.bodyScale) || 1;
    const w = CFG.PUSHBOX_W * scale;
    return { x: this.x - w / 2, y: this.y - CFG.BODY_H * scale, w, h: CFG.BODY_H * scale };
  }

  activeHitbox() {
    if (!MOVE_STATES.has(this.state) || !this.move) return null;
    const m = this.move;
    const sf = this.stateFrame;
    // Saw revving / Grenade cooking holds before active frames
    if (this.sawRev > 0 && sf < m.startup) return null;
    if (this.cookFrames > 0 && sf < m.startup) return null;

    let box = null;
    if (Array.isArray(m.hitbox)) {
      for (const seg of m.hitbox) {
        if (sf >= seg.t0 && sf < seg.t1) { box = seg; break; }
      }
    } else {
      const activeEnd = m.startup + m.active;
      if (sf >= m.startup && sf < activeEnd) {
        box = (this.sawMaxRev && m.revHitbox) ? m.revHitbox : m.hitbox;
      }
    }
    if (!box || box.w <= 0 || box.h <= 0) return null;
    // Multihit gating
    if (m.multihit) {
      const maxHits = m.multihit.times + (m.revBites ? this.sawRevBites : 0);
      if (this.hitsDealt >= maxHits) return null;
      if (sf < this.nextHitFrame) return null;
    } else if (this.hitLanded || this.hitBlocked) {
      return null;
    }

    const scale = (this.stats && this.stats.bodyScale) || 1;
    const bx = this.facing > 0
      ? this.x + box.x * scale
      : this.x - (box.x + box.w) * scale;
    return {
      x: bx,
      y: this.y + box.y * scale,
      w: box.w * scale,
      h: box.h * scale,
    };
  }

  spendStamina(cost) {
    if (!cost || cost <= 0) return;
    this.stamina = Math.max(0, this.stamina - cost);
    if (this.stamina <= 0 && this.state !== 'gassed' && this.state !== 'ko') {
      // Gas out once recovery/action allows (or immediately if hit zero mid-move recovery)
      this._pendingGas = true;
    }
  }

  gainMeter(amount) {
    if (!amount || amount <= 0 || this.rampageTimer > 0) return;
    const mult = this.char.meterMult || 1;
    const prev = this.meter;
    this.meter = Math.min(CFG.MAX_METER, this.meter + amount * mult);
    if (prev < CFG.MAX_METER && this.meter >= CFG.MAX_METER) {
      playSfx('meter_ready');
      addCallout(this.x, this.y - 190, 'SUPER READY!', this.char.accent, 0.95);
    }
  }

  // Advance signature combo chain tracker on hit
  advanceChains(moveName) {
    const chains = comboChainsOf(this.char);
    if (!chains.length) return null;
    if (this.chainProgress.length !== chains.length) {
      this.chainProgress = chains.map(() => 0);
    }
    let triggered = null;
    for (let i = 0; i < chains.length; i++) {
      const seq = chains[i].sequence;
      const cur = this.chainProgress[i] || 0;
      if (seq[cur] === moveName) {
        this.chainProgress[i] = cur + 1;
        this.chainGrace = CFG.PUNCHCHAIN_GRACE;
        if (this.chainProgress[i] >= chains[i].finish.atChain) {
          triggered = chains[i].finish;
          this.chainProgress[i] = 0;
        }
      } else if (seq[0] === moveName) {
        this.chainProgress[i] = 1;
        this.chainGrace = CFG.PUNCHCHAIN_GRACE;
      } else {
        this.chainProgress[i] = 0;
      }
    }
    return triggered;
  }

  isNextInChain(moveName) {
    const chains = comboChainsOf(this.char);
    for (let i = 0; i < chains.length; i++) {
      const cur = this.chainProgress[i] || 0;
      if (cur > 0 && chains[i].sequence[cur] === moveName) return true;
    }
    return false;
  }

  startMove(name, opp, opts) {
    const m = this.moves[name];
    if (!m) return false;
    const o = opts || {};

    // Carry forward run/walk momentum into strike
    const keep = this.stats.momentumKeep != null ? this.stats.momentumKeep : CFG.MOMENTUM_KEEP;
    const inheritedDrift = (this.state === 'walk' || this.state === 'run') ? this.vx * keep : 0;

    const targetState = m.clinchHit ? 'clinchattack' : (m.air ? 'airattack' : 'attack');
    this.setState(targetState);
    this.move = m;
    this.moveName = name;
    this.crouching = !!m.crouching;
    this.nextHitFrame = m.startup;
    this.hitsDealt = 0;
    this.hitLanded = false;
    this.hitBlocked = false;
    this.projectileFired = false;
    this.shellEjected = false;
    this.flatlinerPrimed = !!o.flatliner;
    this.reversalWhiff = !!o.reversal;

    // Armor setup (move armor + Blackwill Iron Will + GIIIOOO Rampage armor)
    let armor = m.armor || 0;
    if (armor > 0 && this.hasIronWill()) armor += 1;
    if (this.rampageTimer > 0 && this.char.rampageArmor && armor < 1) armor = 1;
    this.armorHitsLeft = armor;

    // Movement / Lunge / Flight / Dive / Slide / Gazelle Hop
    if (m.planted) {
      this.vx = 0;
      this.attackDrift = 0;
    } else if (m.slide) {
      this.vx = this.facing * CFG.SLIDE_TACKLE_SPEED;
      this.attackDrift = this.vx;
    } else if (m.flight) {
      this.vx = this.facing * m.flight.vx;
      this.vy = m.flight.vy;
      if (this.y >= CFG.FLOOR_Y) this.y = CFG.FLOOR_Y - 2;
      if (name === 'flyuppercut') this.invuln = Math.max(this.invuln, 10);
      playSfx('fly_takeoff');
    } else if (m.dive) {
      this.vx = this.facing * m.dive.vx;
      this.vy = m.dive.vy;
    } else if (m.gazelleHop) {
      this.attackDrift = this.facing * m.gazelleHop.vx;
      this.gazelleBaseY = CFG.FLOOR_Y;
    } else {
      this.attackDrift = inheritedDrift + (m.lungeVx ? this.facing * m.lungeVx : 0);
    }

    // Burst setup (Upshot / Air Uzi)
    if (m.burst) {
      this.burstLeft = m.burst.count;
      this.burstTimer = m.startup;
    }

    // Combo magnet for Andromeda confirmed chains
    if (this.char.comboMagnet && this.isNextInChain(name) && opp) {
      this.comboMagnetActive = true;
    }

    // Spend stamina
    this.spendStamina(m.stamina || 0);

    // Record frame data for Training HUD
    this.lastFrameData = {
      name: m.label || name.toUpperCase(),
      startup: m.startup,
      active: m.active > 100 ? 'AIR' : m.active,
      recovery: m.recovery,
      adv: 0,
    };

    // Swing whoosh SFX
    if (m.fireSfx) { /* plays at active frame */ }
    else if (m.weapon === 'knife' || m.weapon === 'machete') playSfx('swipe', { vol: 0.7 });
    else if (m.heavy) playSfx('whoosh_heavy', { vol: 0.85 });
    else playSfx('whoosh_light', { vol: 0.7 });

    return true;
  }

  // Try chaining/canceling out of a connected attack
  tryCancel(pad, opp, game) {
    if (this.state !== 'attack' || !this.move) return false;
    const m = this.move;
    const sf = this.stateFrame;

    // 1. Feint cancel during startup (press Jump + Back or Jump during heavy startup)
    if (sf < m.startup && m.heavy && !m.flyConvert && pad.buffered('jump') && this.stamina >= CFG.FEINT_COST) {
      pad.consume('jump');
      this.spendStamina(CFG.FEINT_COST);
      this.setState('idle');
      playSfx('dash', { vol: 0.65 });
      addCallout(this.x, this.y - 180, 'FEINT!', '#9aa6c8', 0.85);
      return true;
    }

    // 2. Flying conversion (MEKA ↑P+Jump → Fly Uppercut, ↑K+Jump → Fly Knee)
    if (m.flyConvert && sf < m.startup + 2 && pad.buffered('jump')) {
      const dist = opp ? Math.abs(opp.x - this.x) : 999;
      const maxRange = m.flyConvert === 'flyknee' ? CFG.FLY_KNEE_RANGE : CFG.FLY_UPPERCUT_RANGE;
      if (dist <= maxRange) {
        pad.consume('jump');
        return this.startMove(m.flyConvert, opp);
      }
    }

    // 3. Super cancel on hit!
    if (this.hitLanded && pad.buffered('superBtn') && this.meter >= CFG.SUPER_COST) {
      pad.consume('superBtn');
      const dir = pad.dirCategory(this.facing, pad.snap.superBtn);
      return this.startSuper(dir, opp, game);
    }

    // 4. Mid-string Clinch Throw (P+K on connected light/mid)
    if (this.hitLanded && pad.buffered('punch') && pad.buffered('kick') && opp && Math.abs(opp.x - this.x) <= CFG.THROW_RANGE) {
      pad.consume('punch');
      pad.consume('kick');
      return this.tryGrab(opp, game, true);
    }

    // 5. GIIIOOO THE WEAVE: Back + Jump on connected hit dissolves into sway backdash
    if (this.hitLanded && this.char.weaveCancel && pad.buffered('jump') && pad.holdingBack(this.facing) && this.stamina >= CFG.WEAVE_CANCEL_COST) {
      pad.consume('jump');
      this.spendStamina(CFG.WEAVE_CANCEL_COST);
      this.setState('backdash', { timer: this.stats.backdashFrames || CFG.BACKDASH_FRAMES });
      this.invuln = Math.max(this.invuln, CFG.BACKDASH_INVULN);
      this.vx = -this.facing * (this.stats.backdashSpeed || CFG.BACKDASH_SPEED);
      playSfx('dash');
      addCallout(this.x, this.y - 175, 'WEAVE', '#7ee08a', 0.85);
      return true;
    }

    // Standard cancel window (must have connected hit or block, within active + pad)
    const connected = this.hitLanded || this.hitBlocked;
    if (!connected) return false;
    if (sf < m.startup || sf > m.startup + m.active + CFG.CANCEL_WINDOW_PAD) return false;

    const btn = pad.buffered('punch') ? 'punch' : (pad.buffered('kick') ? 'kick' : null);
    if (!btn) return false;
    const dir = pad.dirCategory(this.facing, pad.snap[btn]);

    // Determine candidate next move with character-specific remaps & rekkas
    let next = null;

    // Character Rekka progression (Andromeda slash→slash2→slash3, Xamora staffswat→2→3, GIIIOOO footjab→2→3, Blackwill machete→2→cleave)
    if (this.char.rekka && this.hitLanded) {
      const steps = this.char.rekka.steps;
      const idx = steps.indexOf(this.moveName);
      const isTriggerBtn = (this.moves[steps[0]].kind === btn);
      if (idx >= 0 && idx < steps.length - 1 && isTriggerBtn && dir === 'neutral') {
        next = steps[idx + 1];
      }
    }

    // MEKA special chain remaps
    if (!next && this.charId === 'brawler') {
      if (this.moveName === 'jab' && btn === 'punch') {
        if (dir === 'neutral' && this.jabHits >= 3) next = 'machinegun';
        else if (dir === 'forward' && this.jabHits >= 2) next = 'gazelle';
      } else if (this.moveName === 'machinegun' && btn === 'punch' && dir === 'forward') {
        next = 'overhand';
      } else if (this.moveName === 'cross' && btn === 'punch') {
        if (dir === 'forward') next = 'hook';
        else if (dir === 'back') next = 'spinelbow';
      } else if (this.moveName === 'backfist' && btn === 'punch' && dir === 'forward') {
        next = 'spinelbow';
      } else if (this.moveName === 'crouchjab' && btn === 'punch' && dir === 'down') {
        next = 'livershot';
      } else if (this.moveName === 'legkick' && btn === 'kick' && dir === 'neutral') {
        next = 'calfkick';
      } else if (this.moveName === 'frontkick') {
        if (btn === 'punch' && dir === 'forward') next = 'superman';
        else if (btn === 'kick' && dir === 'back') next = 'tornado';
      }
    }

    // ANDROMEDA remaps (front kick → K = sidekick)
    if (!next && this.charId === 'vesper') {
      if (this.moveName === 'heelshot' && btn === 'kick' && (dir === 'neutral' || dir === 'forward')) {
        next = 'sidekick';
      }
    }

    // GIIIOOO remaps (onetwo → →P = goverhand, shovelhook → →P = dempsey, slidekick → →P = skipsmash, footjab3 → →P = haymaker)
    if (!next && this.charId === 'giiiooo') {
      if (this.moveName === 'onetwo' && btn === 'punch' && dir === 'forward') next = 'goverhand';
      else if (this.moveName === 'shovelhook' && btn === 'punch' && dir === 'forward') next = 'dempsey';
      else if (this.moveName === 'slidekick' && btn === 'punch' && dir === 'forward') next = 'skipsmash';
      else if (this.moveName === 'footjab3' && btn === 'punch' && dir === 'forward') next = 'haymaker';
      else if (this.moveName === 'dempsey' && btn === 'punch' && dir === 'forward') {
        next = (this.rampageTimer > 0 && this.hitsDealt < 6) ? 'dempsey' : 'goverhand';
      }
    }

    // Fallback to neutral map
    if (!next) {
      const oppDown = opp ? opp.isDownedLike() : false;
      const close = opp ? Math.abs(opp.x - this.x) < 150 : false;
      next = resolveNeutralMove(btn, dir, oppDown, close, this.char);
    }

    if (!next) return false;
    const allowed = (m.cancels && m.cancels.includes(next))
      || (this.rampageTimer > 0 && m.rampageCancels && m.rampageCancels.includes(next));
    if (!allowed) return false;

    // Chain-only moves require a clean HIT (not block), except rekka link 2
    const nextMove = this.moves[next];
    if (nextMove && nextMove.chainOnly && !this.hitLanded) return false;

    pad.consume(btn);

    // Check MEKA Just-Frame Flatliner prime!
    const isFlatliner = (this.moveName === 'machinegun' && next === 'overhand'
      && this.hitsDealt >= 4
      && (this.stateFrame - this.mgLastHitFrame) <= CFG.FLATLINER_JF_WINDOW);

    return this.startMove(next, opp, { flatliner: isFlatliner });
  }

  startSuper(dirCat, opp, game) {
    if (this.meter < CFG.SUPER_COST) return false;
    const map = this.char.superMap || { neutral: 'cannon' };
    const kind = map[dirCat] || map.neutral || 'cannon';
    this.meter = 0;

    // GIIIOOO Mindless Rampage install!
    if (kind === 'rampage') {
      this.rampageTimer = CFG.RAMPAGE_FRAMES;
      this.stamina = this.maxStamina;
      game.superFreeze = 30;
      game.superOwner = this;
      game.flash = 8;
      playSfx('super_freeze');
      spawnRing(this.x, this.y - 100, 140, '#ff3850', 18);
      spawnElectricBurst(this.x, this.y - 100, 26);
      addCallout(this.x, this.y - 200, 'MINDLESS RAMPAGE!!', '#ff3850', 1.3);
      pushFeed(this.slot, 'MINDLESS RAMPAGE!!', '#ff3850');
      pulseZoom(1.12, this.x, this.y - 110);
      return true;
    }

    // Andromeda Witch Time invulnerable dodge!
    if (kind === 'witchtime') {
      this.setState('superstart');
      this.superKind = 'witchtime';
      this.stateTimer = CFG.WITCH_DODGE_FRAMES;
      this.invuln = CFG.WITCH_DODGE_FRAMES;
      this.vx = -this.facing * 5;
      playSfx('super_freeze');
      spawnRing(this.x, this.y - 100, 96, '#c06bff', 14);
      addCallout(this.x, this.y - 190, 'WITCH TIME!', '#c06bff', 1.15);
      pushFeed(this.slot, 'WITCH TIME!', '#c06bff');
      return true;
    }

    // Standard Super Freeze → Super Start
    this.setState('superstart');
    this.superKind = kind;
    this.vx = 0;
    this.vy = 0;
    this.invuln = 24;
    game.superFreeze = CFG.SUPER_FREEZE;
    game.superOwner = this;
    game.flash = 6;
    playSfx('super_freeze');
    pulseZoom(1.14, this.x, this.y - 115);

    const titles = {
      cannon: 'MECH CANNON!!',
      beam: 'OVERDRIVE BEAM!!',
      combo: 'SUPER COMBO!!',
      climax: 'BULLET CLIMAX!!',
      tango: 'KILLER TANGO!!',
      wrath: 'WRATH OF GOD!!',
      scorched: 'SCORCHED EARTH!!',
    };
    addCallout(this.x, this.y - 205, titles[kind] || 'SUPER!!', this.char.accent, 1.3);
    pushFeed(this.slot, titles[kind] || 'SUPER!!', this.char.accent);

    if (kind === 'beam') {
      this.stateTimer = CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE + CFG.BEAM_RECOVERY;
      playSfx('beam_activate');
    } else if (kind === 'cannon') {
      this.stateTimer = CFG.SUPER_STARTUP + CFG.SUPER_RECOVERY;
    } else if (kind === 'combo' || kind === 'tango') {
      this.stateTimer = 34;
    } else if (kind === 'climax') {
      this.climaxTimer = CFG.CLIMAX_FRAMES;
      this.stateTimer = CFG.CLIMAX_FRAMES + 22;
    } else if (kind === 'wrath') {
      this.wrathTimer = CFG.WRATH_FRAMES;
      this.stateTimer = CFG.WRATH_FRAMES + 28;
    } else if (kind === 'scorched') {
      this.scorchedShotsLeft = CFG.SCORCHED_NADES;
      this.scorchedTimer = 10;
      this.scorchedRocket = false;
      this.stateTimer = CFG.SCORCHED_NADES * CFG.SCORCHED_NADE_INTERVAL + CFG.SCORCHED_ROCKET_DELAY + 36;
    }
    return true;
  }

  // Unified P+K Grab Router (Execution → Ground & Pound → Character Command Grab → Clinch/Throw)
  tryGrab(opp, game, midString) {
    if (!opp || opp.state === 'ko' || opp.invuln > 0) return false;
    const dist = Math.abs(opp.x - this.x);

    // 1. EXECUTION: opponent gassed + low HP + close!
    if (opp.state === 'gassed' && opp.hp <= opp.maxHp * CFG.EXECUTE_HP_FRAC && dist <= CFG.EXECUTE_RANGE) {
      Cinematics.start('execution', this, opp, game);
      return true;
    }

    // 2. GROUND & POUND: opponent downed + close + off cooldown
    if (opp.state === 'downed' && dist <= CFG.GROUNDPOUND_RANGE && this.gpCooldown <= 0) {
      Cinematics.start('groundpound', this, opp, game);
      return true;
    }

    // 3. Mid-string Judo Throw
    if (midString) {
      if (opp.isGrounded() && dist <= CFG.THROW_RANGE * (this.char.grabRangeMult || 1)) {
        this.startThrow(opp, game);
        return true;
      }
      return false;
    }

    // 4. Neutral P+K grab reach (with momentum slide!)
    const slide = this.state === 'run' ? CFG.GRAB_SLIDE_RUN : (this.state === 'walk' ? CFG.GRAB_SLIDE_WALK : 0);
    this.setState('clinchgrab', { timer: CFG.CLINCH_REACH_FRAME + CFG.CLINCH_WHIFF_RECOVERY });
    this.vx = this.facing * slide;
    playSfx('whoosh_light');
    return true;
  }

  startThrow(opp, game) {
    this.setState('throw', { timer: CFG.THROW_FRAMES });
    opp.setState('thrown', { timer: CFG.THROW_FRAMES });
    opp.facing = -this.facing;
    opp.vx = 0; opp.vy = 0;
    this.vx = 0;
    playSfx('throw_grab');
    addCallout(opp.x, opp.y - 170, 'THROW!', '#ffd24a', 0.95);
    pushFeed(this.slot, 'JUDO THROW', this.char.accent);
  }

  // ── Main Per-Frame Fighter Update ───────────────────────────
  update(pad, opp, game) {
    // Save previous positions for smooth render interpolation
    this.prevX = this.x;
    this.prevY = this.y;

    // Smooth delayed damage bar
    if (this.trailHp > this.hp) {
      this.trailHp = Math.max(this.hp, this.trailHp - Math.max(1.5, (this.trailHp - this.hp) * 0.08));
    } else {
      this.trailHp = this.hp;
    }

    // Tick passive timers
    if (this.invuln > 0) this.invuln--;
    if (this.hitFlash > 0) this.hitFlash--;
    if (this.armorFlash > 0) this.armorFlash--;
    if (this.hitVib > 0) this.hitVib--;
    if (this.counterCooldown > 0) this.counterCooldown--;
    if (this.gpCooldown > 0) this.gpCooldown--;
    if (this.perfectWeaveTimer > 0) this.perfectWeaveTimer--;
    if (this.swordFollowupTimer > 0) this.swordFollowupTimer--;
    if (this.haymakerFollowupTimer > 0) this.haymakerFollowupTimer--;
    if (this.staminaLockTimer > 0) {
      this.staminaLockTimer--;
      this.stamina = 0;
    }
    if (this.chainGrace > 0) {
      this.chainGrace--;
      if (this.chainGrace === 0) {
        this.chainProgress = [];
        this.jabHits = 0;
      }
    }

    // Electrocution DoT & seize once landed
    if (this.electrocuteTimer > 0 && this.state !== 'ko') {
      this.electrocuteTimer--;
      if (this.isGrounded() && (this.state === 'idle' || this.state === 'walk' || this.state === 'hitstun' || this.state === 'electrified')) {
        if (this.state !== 'electrified') this.setState('electrified', { timer: this.electrocuteTimer });
      }
      if (++this.electrocuteTick >= CFG.ELECTRIC_TICK) {
        this.electrocuteTick = 0;
        this.hp = Math.max(1, this.hp - CFG.ELECTRIC_DMG);
        spawnElectricBurst(this.x, this.y - 100, 6);
      }
      if (this.electrocuteTimer === 0 && this.state === 'electrified') this.setState('idle');
    }

    // MEKA Overclock crackle visuals
    if (this.isOverclocked() && (game.tick % 14 === 0)) {
      spawnBolt(this.x - 16, this.y - 130, this.x + 18, this.y - 70, '#5ce1ff', 5);
    }

    // GIIIOOO Mindless Rampage install tick
    if (this.rampageTimer > 0) {
      this.rampageTimer--;
      if (game.tick % 8 === 0) {
        spawnParticles(this.x, this.y - 90, 2, { color: '#ff3850', color2: '#ffd24a', speed: 3, grav: -0.1, size: 6, life: 12, glow: true });
      }
      if (this.rampageTimer === 0 && this.isActionable()) {
        this.setState('gassed', { timer: CFG.RAMPAGE_CRASH_FRAMES });
        addCallout(this.x, this.y - 180, 'CRASHED!', '#ff7744', 1.0);
        playSfx('gassed');
      }
    }

    // Delayed ground-crush / meteor-elbow nuke launch
    if (this.nukeLaunch) {
      this.nukeLaunch.delay--;
      if (this.nukeLaunch.delay <= 0) {
        const nl = this.nukeLaunch;
        this.nukeLaunch = null;
        this.setState('launched');
        this.vx = nl.vx;
        this.vy = nl.vy;
        this.y = CFG.FLOOR_Y - 6;
        this.noTech = true;
        this.hardSlam = true;
        spawnExplosion(this.x, CFG.FLOOR_Y - 12, 130, '#ff8833');
        playSfx('meteor_crush');
        shakeCamera(12, 0, -6);
      }
    }

    // Track block hold duration for Parry window
    const holdingBack = pad.holdingBack(this.facing);
    if (holdingBack && (this.isActionable() || this.state === 'blockstun')) {
      this.blockHoldFrames = Math.min(999, this.blockHoldFrames + 1);
    } else {
      this.blockHoldFrames = 0;
    }

    // Stamina regeneration
    if (this.staminaLockTimer <= 0 && !MOVE_STATES.has(this.state) && this.state !== 'gassed' && this.state !== 'ko') {
      let regen = this.stats.staminaRegen || CFG.STAMINA_REGEN;
      if (this.state === 'blockstun') regen *= CFG.BLOCK_REGEN_MULT;
      if (this.state === 'walk' && pad.holdingForward(this.facing)) regen += CFG.ADVANCE_REGEN_BONUS;
      if (this.isOverclocked()) regen *= CFG.OVERCLOCK_REGEN_MULT;
      this.stamina = Math.min(this.maxStamina, this.stamina + regen);
    }

    // Update afterimage trail
    const speed = Math.hypot(this.vx, this.vy);
    const wantsTrail = (this.move && this.move.dashTrail && speed >= CFG.TRAIL_MIN_SPEED)
      || this.rampageTimer > 0 && speed > 4
      || this.state === 'backdash'
      || this.state === 'supercombo';
    if (wantsTrail) {
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > CFG.TRAIL_GHOSTS) this.trail.shift();
    } else if (this.trail.length > 0) {
      this.trail.shift();
    }

    // State machine tick
    this.stateFrame++;

    // Cinematics are driven by Cinematics.update() — just keep in bounds
    if (CINEMATIC_STATES.has(this.state)) {
      this._updateCinematicSubstates(pad, opp, game);
      this.clampToStage();
      return;
    }

    switch (this.state) {
      case 'idle':
      case 'walk':
      case 'run':
      case 'crouch':
        this._updateNeutral(pad, opp, game);
        break;
      case 'prejump':
        this._updatePrejump(pad);
        break;
      case 'air':
        this._updateAir(pad, opp, game);
        break;
      case 'land':
        this.vx *= 0.72;
        this.x += this.vx;
        if (this.stateFrame >= (this.stateTimer || CFG.LAND_FRAMES)) {
          this.setState('idle');
        }
        break;
      case 'backdash':
        this._updateBackdash(pad, opp, game);
        break;
      case 'attack':
        this._updateGroundAttack(pad, opp, game);
        break;
      case 'airattack':
        this._updateAirAttack(pad, opp, game);
        break;
      case 'clinchgrab':
        this._updateClinchGrab(opp, game);
        break;
      case 'clinch':
        this._updateClinch(pad, opp, game);
        break;
      case 'clinchattack':
        this._updateClinchAttack(opp);
        break;
      case 'clinched':
        this._updateClinched(pad, opp);
        break;
      case 'superstart':
        this._updateSuperStart(opp, game);
        break;
      case 'blockstun':
        this._updateBlockstun(pad, opp);
        break;
      case 'hitstun':
      case 'parried':
      case 'crumple':
      case 'gassed':
      case 'electrified':
      case 'countered':
        this._updateStunned();
        break;
      case 'launched':
        this._updateLaunched(pad, opp, game);
        break;
      case 'wallsplat':
        this._updateWallsplat();
        break;
      case 'fallheavy':
        this.vx *= 0.85;
        this.x += this.vx;
        if (this.stateFrame >= CFG.FALL_FRAMES) {
          this.setState('downed', { timer: CFG.KNOCKDOWN_FRAMES });
          spawnDust(this.x, CFG.FLOOR_Y, 8);
          playSfx('body_slam', { vol: 0.7 });
        }
        break;
      case 'downed':
        this._updateDowned(pad, opp);
        break;
      case 'getup':
        this._updateGetup(pad, opp);
        break;
      case 'backroll':
      case 'wakeuproll':
      case 'kipup':
        this._updateWakeupMove();
        break;
      case 'ko':
        this.vx *= 0.85;
        this.x += this.vx;
        if (this.y < CFG.FLOOR_Y) {
          this.vy += this.stats.gravity || CFG.GRAVITY;
          this.y += this.vy;
          if (this.y >= CFG.FLOOR_Y) {
            this.y = CFG.FLOOR_Y;
            this.vy = Math.abs(this.vy) > 6 ? -this.vy * 0.35 : 0;
            spawnDust(this.x, CFG.FLOOR_Y, 10);
          }
        }
        break;
      default:
        this.setState('idle');
        break;
    }

    // Trigger pending gas-out once back in neutral
    if (this._pendingGas && this.isActionable()) {
      this._pendingGas = false;
      if (this.stamina <= 0) {
        this.setState('gassed', { timer: CFG.GASSED_FRAMES });
        playSfx('gassed');
        addCallout(this.x, this.y - 185, 'GASSED!', '#ff9444', 1.1);
      }
    }

    this.clampToStage();
  }

  _updateNeutral(pad, opp, game) {
    // Auto-face opponent in neutral
    if (opp && opp.x !== this.x) {
      this.facing = opp.x >= this.x ? 1 : -1;
    }

    // Clear opponent's combo counter on us once we're actionable
    if (opp && opp.comboCount > 0 && this.stateFrame === 1) {
      opp.comboCount = 0;
      opp.comboDamage = 0;
      this.sameMoveStreak = 0;
      this.lastHitMove = null;
    }

    // Super button
    if (pad.buffered('superBtn') && this.meter >= CFG.SUPER_COST) {
      pad.consume('superBtn');
      const dir = pad.dirCategory(this.facing, pad.snap.superBtn);
      if (this.startSuper(dir, opp, game)) return;
    }

    // Simultaneous P+K → Grab / Execution / Ground & Pound / Command Grab
    if (pad.buffered('punch') && pad.buffered('kick')) {
      pad.consume('punch');
      pad.consume('kick');
      if (this.tryGrab(opp, game, false)) return;
    }

    // Post-Auto-Combo followups (MEKA ←K Sword Combo, GIIIOOO ←P Haymaker)
    if (this.swordFollowupTimer > 0 && pad.buffered('kick') && pad.dirCategory(this.facing, pad.snap.kick) === 'back' && opp) {
      pad.consume('kick');
      this.swordFollowupTimer = 0;
      Cinematics.start('swordcombo', this, opp, game);
      return;
    }
    if (this.haymakerFollowupTimer > 0 && pad.buffered('punch') && pad.dirCategory(this.facing, pad.snap.punch) === 'back') {
      pad.consume('punch');
      this.haymakerFollowupTimer = 0;
      if (this.startMove('haymaker', opp)) return;
    }

    // Run + Down → Slide Tackle
    if (this.state === 'run' && pad.held.down) {
      if (this.startMove('slidetackle', opp)) return;
    }

    // Attack buttons
    if (pad.buffered('punch') || pad.buffered('kick')) {
      const btn = pad.buffered('punch') ? 'punch' : 'kick';
      pad.consume(btn);
      if (this.state === 'run') {
        const dashMove = resolveDashMove(btn, this.char);
        if (dashMove && this.startMove(dashMove, opp)) return;
      }
      const dir = pad.dirCategory(this.facing, pad.snap[btn]);
      const oppDown = opp ? opp.isDownedLike() : false;
      const close = opp ? Math.abs(opp.x - this.x) < 155 : false;
      const moveName = resolveNeutralMove(btn, dir, oppDown, close, this.char);
      if (moveName && this.startMove(moveName, opp)) return;
    }

    // Jump button
    if (pad.buffered('jump')) {
      pad.consume('jump');
      this.setState('prejump', { timer: this.stats.prejumpFrames || CFG.PREJUMP_FRAMES });
      return;
    }

    // Double-tap Back → Backdash
    if (pad.doubleTapBack(this.facing)) {
      this.setState('backdash', { timer: this.stats.backdashFrames || CFG.BACKDASH_FRAMES });
      this.invuln = CFG.BACKDASH_INVULN;
      this.vx = -this.facing * (this.stats.backdashSpeed || CFG.BACKDASH_SPEED);
      playSfx('dash');
      spawnDust(this.x, CFG.FLOOR_Y, 6, this.facing);
      return;
    }

    // Double-tap Forward → Run
    const speedMult = this.rampageTimer > 0 ? CFG.RAMPAGE_SPEED_MULT : 1;
    if (pad.doubleTapForward(this.facing)) {
      this.setState('run');
      this.vx = this.facing * (this.stats.runSpeed || CFG.RUN_SPEED) * speedMult;
      playSfx('dash');
      spawnDust(this.x, CFG.FLOOR_Y, 6, -this.facing);
      return;
    }

    // Crouch
    if (pad.held.down) {
      this.vx = 0;
      this.crouching = true;
      if (this.state !== 'crouch') this.setState('crouch');
      return;
    }
    this.crouching = false;

    // Maintain Run while holding forward
    if (this.state === 'run' && pad.holdingForward(this.facing)) {
      this.vx = this.facing * (this.stats.runSpeed || CFG.RUN_SPEED) * speedMult;
      this.x += this.vx;
      return;
    }

    // Walk Left / Right
    const dirX = (pad.held.right ? 1 : 0) - (pad.held.left ? 1 : 0);
    if (dirX !== 0) {
      if (this.state !== 'walk') this.setState('walk');
      const spd = (this.stats.walkSpeed || CFG.WALK_SPEED) * speedMult * (dirX === this.facing ? 1 : 0.82);
      this.vx = dirX * spd;
      this.x += this.vx;
    } else {
      this.vx = 0;
      if (this.state !== 'idle') this.setState('idle');
    }
  }

  _updatePrejump(pad) {
    this.vx *= 0.7;
    this.x += this.vx;
    if (this.stateFrame >= (this.stateTimer || CFG.PREJUMP_FRAMES)) {
      const fwd = pad.holdingForward(this.facing);
      const back = pad.holdingBack(this.facing);
      this.setState('air');
      this.vy = this.stats.jumpVel || CFG.JUMP_VEL;
      this.vx = fwd ? this.facing * (this.stats.jumpDriftFwd || CFG.JUMP_DRIFT_FWD)
        : back ? -this.facing * (this.stats.jumpDriftBack || CFG.JUMP_DRIFT_BACK) : 0;
      this.y = CFG.FLOOR_Y - 2;
      playSfx('jump');
      spawnDust(this.x, CFG.FLOOR_Y, 7);
    }
  }

  _updateAir(pad, opp, game) {
    // Wall jump (Andromeda — refreshes Double Jump + Air-Dash!)
    if (this.char.wallJump && pad.pressed.jump) {
      const nearL = this.x <= CFG.WALL_L + CFG.WALL_JUMP_REACH;
      const nearR = this.x >= CFG.WALL_R - CFG.WALL_JUMP_REACH;
      if ((nearL || nearR) && this.stamina >= CFG.WALL_JUMP_COST) {
        pad.consume('jump');
        this.spendStamina(CFG.WALL_JUMP_COST);
        this.vy = (this.stats.jumpVel || CFG.JUMP_VEL) * 0.96;
        this.vx = nearL ? CFG.WALL_JUMP_VX : -CFG.WALL_JUMP_VX;
        this.facing = nearL ? 1 : -1;
        this.doubleJumped = false;
        this.airDashed = false;
        this.airAttacksUsed = 0;
        playSfx('jump');
        spawnDust(nearL ? CFG.WALL_L + 4 : CFG.WALL_R - 4, this.y - 60, 8);
        addCallout(this.x, this.y - 160, 'WALL JUMP', '#ef7a5a', 0.8);
      }
    }

    // Double Jump (Andromeda / Xamora / GIIIOOO)
    if (this.char.doubleJump && !this.doubleJumped && pad.pressed.jump && this.stateFrame > 4 && this.stamina >= CFG.DOUBLE_JUMP_COST) {
      pad.consume('jump');
      this.spendStamina(CFG.DOUBLE_JUMP_COST);
      this.doubleJumped = true;
      this.airAttacksUsed = 0; // Resets GIIIOOO's 3 air attacks!
      this.vy = (this.stats.jumpVel || CFG.JUMP_VEL) * CFG.DOUBLE_JUMP_MULT;
      if (pad.holdingForward(this.facing)) this.vx = this.facing * (this.stats.jumpDriftFwd || CFG.JUMP_DRIFT_FWD);
      else if (pad.holdingBack(this.facing)) this.vx = -this.facing * (this.stats.jumpDriftBack || CFG.JUMP_DRIFT_BACK);
      playSfx('jump');
      spawnRing(this.x, this.y, 44, this.char.accent, 8);
    }

    // Air-Dash (Andromeda)
    if (this.char.airDash && !this.airDashed && (pad.doubleTapForward(this.facing) || pad.doubleTapBack(this.facing)) && this.stamina >= CFG.AIR_DASH_COST) {
      const dir = pad.doubleTapForward(this.facing) ? this.facing : -this.facing;
      this.spendStamina(CFG.AIR_DASH_COST);
      this.airDashed = true;
      this.vx = dir * CFG.AIR_DASH_VX;
      this.vy = CFG.AIR_DASH_VY;
      playSfx('dash');
      spawnRing(this.x, this.y - 80, 48, '#ef7a5a', 9);
    }

    // Air Attacks (1 per jump, or 3 for GIIIOOO Air Freedom)
    const maxAir = this.char.airAttacks || 1;
    if (this.airAttacksUsed < maxAir && (pad.buffered('punch') || pad.buffered('kick'))) {
      const btn = pad.buffered('punch') ? 'punch' : 'kick';
      pad.consume(btn);
      const dir = pad.dirCategory(this.facing, pad.snap[btn]);
      const moveName = resolveAirMove(btn, dir, this.char);
      if (moveName) {
        this.airAttacksUsed++;
        this.startMove(moveName, opp);
        return;
      }
    }

    // Xamora Wing Glide (hold jump while falling)
    this.gliding = !!(this.char.glide && pad.held.jump && this.vy > 0);
    let grav = this.stats.gravity || CFG.GRAVITY;
    if (this.gliding) {
      grav *= CFG.GLIDE_GRAV_MULT;
      if (pad.held.right) this.vx += CFG.GLIDE_DRIFT;
      if (pad.held.left) this.vx -= CFG.GLIDE_DRIFT;
      this.vx = Math.max(-7, Math.min(7, this.vx));
    }

    this.vy += grav;
    if (this.gliding && this.vy > CFG.GLIDE_MAX_VY) this.vy = CFG.GLIDE_MAX_VY;
    this.x += this.vx;
    this.y += this.vy;

    if (this.y >= CFG.FLOOR_Y) {
      this.y = CFG.FLOOR_Y;
      this.vy = 0;
      this.setState('land', { timer: CFG.LAND_FRAMES });
      spawnDust(this.x, CFG.FLOOR_Y, 6);
    }
  }

  _updateBackdash(pad, opp, game) {
    // GIIIOOO Check Hook counter out of Weave!
    if (this.char.weaveCancel && this.stateFrame <= CFG.WEAVE_COUNTER_WINDOW && pad.buffered('punch')) {
      pad.consume('punch');
      this.startMove('checkhook', opp);
      this.attackDrift = this.facing * 7.5;
      return;
    }

    this.vx *= 0.88;
    this.x += this.vx;
    if (this.stateFrame >= (this.stateTimer || CFG.BACKDASH_FRAMES)) {
      this.setState('idle');
    }
  }

  _updateGroundAttack(pad, opp, game) {
    const m = this.move;
    if (!m) { this.setState('idle'); return; }

    // Blackwill SAW REV (hold K during sawswing startup)
    if (m.revBites && this.stateFrame === m.startup - 1 && pad.held.kick && this.sawRev < CFG.SAW_REV_MAX) {
      this.sawRev++;
      this.stateFrame--; // hold right before swing
      this.sawRevBites = Math.min(CFG.SAW_REV_BITES_MAX, Math.floor(this.sawRev / CFG.SAW_REV_BITE_EVERY));
      this.sawMaxRev = this.sawRev >= CFG.SAW_REV_MAX;
      if (this.sawRev % 12 === 1) {
        playSfx('chainsaw_rev');
        spawnParticles(this.x + this.facing * 30, this.y - 140, 5, { color: '#ffaa33', color2: '#ffffff', speed: 6, size: 6, life: 10, glow: true });
      }
      if (this.sawMaxRev && this.sawRev === CFG.SAW_REV_MAX) {
        addCallout(this.x, this.y - 200, 'MAX REV!!', '#ff6622', 1.15);
      }
      return;
    }

    // Blackwill GRENADE COOK (hold K during grenadetoss startup)
    if (this.moveName === 'grenadetoss' && this.stateFrame === m.startup - 1 && pad.held.kick && this.cookFrames < CFG.GRENADE_COOK_MAX) {
      this.cookFrames++;
      this.stateFrame--;
      if (this.cookFrames % 12 === 1) {
        spawnParticles(this.x + this.facing * 20, this.y - 135, 3, { color: '#ffd24a', speed: 4, size: 6, life: 8, glow: true });
      }
      return;
    }

    // Cancel checks (feint, flying convert, super cancel, string cancel)
    if (this.tryCancel(pad, opp, game)) return;

    // Andromeda Bullet Arts (hold P or K after connected strike)
    if (this.char.bulletArts && this.hitLanded && m.bulletArts !== false && !m.projectile && this.bulletArtsCount < CFG.BULLET_MAX) {
      if ((pad.held.punch || pad.held.kick) && this.stamina >= CFG.BULLET_COST) {
        if (--this.bulletArtsTimer <= 0) {
          this.bulletArtsTimer = CFG.BULLET_INTERVAL;
          this.bulletArtsCount++;
          this.spendStamina(CFG.BULLET_COST);
          Combat.spawnProjectile(this, 'bulletart', game);
          playSfx('pistol_shot', { vol: 0.65 });
        }
      }
    }

    // Fire move projectile on startup frame
    if (m.projectile && !this.projectileFired && this.stateFrame >= m.startup) {
      this.projectileFired = true;
      Combat.spawnProjectile(this, m.projectile, game, pad);
    }

    // Shotgun fire SFX + shell eject
    if (m.fireSfx && this.stateFrame === m.startup) {
      playSfx(m.fireSfx);
      shakeCamera(5, -this.facing * 4, 0);
    }
    if (m.rackFrame && !this.shellEjected && this.stateFrame >= m.rackFrame) {
      this.shellEjected = true;
      spawnShell(this.x + this.facing * 20, this.y - 135, this.facing, 'shotgun');
    }

    // Burst streams (Upshot vertical Uzi)
    if (m.burst && this.burstLeft > 0 && this.stateFrame >= this.burstTimer) {
      this.burstLeft--;
      this.burstTimer = this.stateFrame + m.burst.interval;
      Combat.spawnBurstRound(this, m.burst, game);
    }

    // Xamora Crescent Slam whiff floor eruption!
    if (m.crescentSlam && !this.hitLanded && !this.hitBlocked && this.stateFrame === m.startup + m.active) {
      Combat.triggerCrescentWhiffAoE(this, opp, game);
    }

    // Movement & Forward pressure drift
    if (!m.planted) {
      const decay = this.stats.driftDecay || 0.92;
      if (this.comboMagnetActive && opp) {
        const targetX = opp.x - this.facing * CFG.MAGNET_DIST;
        this.x += (targetX - this.x) * CFG.MAGNET_PULL;
      } else {
        this.x += this.attackDrift;
        this.attackDrift *= decay;
        if (pad.holdingForward(this.facing) && this.stamina > 1 && this.stateFrame < m.startup + m.active) {
          this.x += this.facing * CFG.PRESS_DRIFT;
          this.stamina = Math.max(0, this.stamina - CFG.PRESS_DRIFT_STAMINA);
        }
      }
    }

    // Gazelle Hop visual arc (stays grounded state)
    if (m.gazelleHop) {
      const total = m.startup + m.active + 6;
      const t = Math.min(1, this.stateFrame / total);
      this.y = CFG.FLOOR_Y - Math.sin(t * Math.PI) * m.gazelleHop.apex;
    }

    // Compute end-of-move recovery (Flow Cancel on clean hit vs full recovery on block/whiff)
    let rec = m.recovery;
    if (this.hitLanded && !m.noFlowCancel) {
      rec = Math.min(rec, CFG.FLOW_CANCEL_RECOVERY);
    }
    if (this.reversalWhiff && !this.hitLanded && !this.hitBlocked) {
      rec += CFG.WAKEUP_REVERSAL_RECOVERY;
    }

    const totalFrames = m.startup + m.active + rec;
    if (this.stateFrame >= totalFrames) {
      // Heavy whiff stamina tax
      if (m.heavy && !this.hitLanded && !this.hitBlocked) {
        this.spendStamina((m.stamina || 6) * CFG.WHIFF_STAMINA_PENALTY);
      }
      this.y = CFG.FLOOR_Y;
      this.setState('idle');
    }
  }

  _updateAirAttack(pad, opp, game) {
    const m = this.move;
    if (!m) { this.setState('air'); return; }

    // Projectile / Burst in air (Falling Star, Air Frag, Air Uzi)
    if (m.projectile && !this.projectileFired && this.stateFrame >= m.startup) {
      this.projectileFired = true;
      Combat.spawnProjectile(this, m.projectile, game, pad);
    }
    if (m.burst && this.burstLeft > 0 && this.stateFrame >= this.burstTimer) {
      this.burstLeft--;
      this.burstTimer = this.stateFrame + m.burst.interval;
      Combat.spawnBurstRound(this, m.burst, game);
    }

    // GIIIOOO Air Freedom: chain up to 3 air normals mid-air on hit!
    const maxAir = this.char.airAttacks || 1;
    if (this.hitLanded && this.airAttacksUsed < maxAir && (pad.buffered('punch') || pad.buffered('kick'))) {
      const btn = pad.buffered('punch') ? 'punch' : 'kick';
      pad.consume(btn);
      const dir = pad.dirCategory(this.facing, pad.snap[btn]);
      const nextAir = resolveAirMove(btn, dir, this.char);
      if (nextAir) {
        this.airAttacksUsed++;
        this.startMove(nextAir, opp);
        return;
      }
    }

    // MEKA Meteor Elbow hangs during startup, then drops straight down!
    if (m.otgNuke && this.stateFrame < m.startup) {
      this.vx = 0;
      this.vy = 0;
    } else {
      this.vy += this.stats.gravity || CFG.GRAVITY;
      this.x += this.vx;
      this.y += this.vy;
    }

    if (this.y >= CFG.FLOOR_Y) {
      this.y = CFG.FLOOR_Y;
      this.vy = 0;
      const moveRef = m;
      const landedHit = this.hitLanded;

      // MEKA Meteor Elbow touchdown floor eruption!
      if (moveRef.otgNuke) {
        Combat.triggerMeteorTouchdown(this, opp, game);
        this.setState('land', { timer: CFG.ELBOWDROP_LAND_RECOVERY });
        return;
      }

      // Blackwill Saw Plunge whiff gets saw stuck in floor
      if (this.moveName === 'sawplunge' && !landedHit && !this.hitBlocked) {
        spawnDust(this.x, CFG.FLOOR_Y, 12);
        addCallout(this.x, this.y - 160, 'STUCK!', '#ff8844', 0.9);
        this.setState('land', { timer: CFG.SAWPLUNGE_STUCK_FRAMES });
        return;
      }

      let landRec = CFG.LAND_FRAMES;
      if (moveRef.flight) landRec = landedHit ? CFG.FLY_LAND_RECOVERY_HIT : CFG.FLY_LAND_RECOVERY;
      else if (moveRef.dive) landRec = landedHit ? 5 : CFG.DIVEKICK_LAND_RECOVERY;
      else if (this.moveName === 'airpunch') landRec = CFG.AIRPUNCH_LAND_RECOVERY;

      this.setState('land', { timer: landRec });
      spawnDust(this.x, CFG.FLOOR_Y, 7);
    }
  }

  _updateClinchGrab(opp, game) {
    this.x += this.vx;
    this.vx *= CFG.GRAB_SLIDE_DECAY;

    if (this.stateFrame === CFG.CLINCH_REACH_FRAME && opp && opp.isHurtboxVulnerable() && opp.isGrounded()) {
      const reach = CFG.CLINCH_GRAB_RANGE * (this.char.grabRangeMult || 1);
      if (Math.abs(opp.x - this.x) <= reach) {
        // Character-specific command grabs replace standard clinch!
        if (this.char.talonGrab) {
          Cinematics.start('talon', this, opp, game);
          return;
        }
        if (this.char.chainsawGrab) {
          Cinematics.start('sawgrab', this, opp, game);
          return;
        }
        // Standard MMA Clinch lock!
        this.setState('clinch', { timer: CFG.CLINCH_MAX_FRAMES });
        opp.setState('clinched', { timer: CFG.CLINCH_MAX_FRAMES });
        opp.facing = -this.facing;
        opp.mashProgress = 0;
        this.vx = 0; opp.vx = 0;
        playSfx('throw_grab');
        addCallout((this.x + opp.x) / 2, this.y - 180, 'CLINCH!', '#ffd24a', 1.0);
        return;
      }
    }

    if (this.stateFrame >= (this.stateTimer || 28)) {
      this.setState('idle');
    }
  }

  _updateClinch(pad, opp, game) {
    if (!opp || opp.state !== 'clinched') {
      this.setState('idle');
      return;
    }
    // Pin opponent at exact CLINCH_DIST cleanly
    opp.x = Math.max(CFG.WALL_L + 34, Math.min(CFG.WALL_R - 34, this.x + this.facing * CFG.CLINCH_DIST));
    opp.y = CFG.FLOOR_Y;

    // Up + P+K → German Suplex!
    if (pad.held.up && pad.buffered('punch') && pad.buffered('kick') && this.stamina >= CFG.SUPLEX_STAMINA) {
      pad.consume('punch'); pad.consume('kick');
      this.spendStamina(CFG.SUPLEX_STAMINA);
      Cinematics.start('suplex', this, opp, game);
      return;
    }
    // Back + (P or K) → Judo Throw side switch
    if (pad.holdingBack(this.facing) && (pad.buffered('punch') || pad.buffered('kick'))) {
      pad.consume('punch'); pad.consume('kick');
      this.startThrow(opp, game);
      return;
    }
    // P = dirty boxing, K = clinch knee
    if (pad.buffered('punch')) {
      pad.consume('punch');
      this.startMove('clinchpunch', opp);
      return;
    }
    if (pad.buffered('kick')) {
      pad.consume('kick');
      this.startMove('clinchknee', opp);
      return;
    }

    if (this.stateFrame >= (this.stateTimer || CFG.CLINCH_MAX_FRAMES)) {
      this.breakClinch(opp);
    }
  }

  _updateClinchAttack(opp) {
    const m = this.move;
    if (!m || !opp || opp.state !== 'clinched') {
      this.setState('idle');
      return;
    }
    opp.x = Math.max(CFG.WALL_L + 34, Math.min(CFG.WALL_R - 34, this.x + this.facing * CFG.CLINCH_DIST));
    if (this.stateFrame >= m.startup + m.active + m.recovery) {
      this.setState('clinch', { timer: Math.max(30, CFG.CLINCH_MAX_FRAMES - 40) });
    }
  }

  _updateClinched(pad, opp) {
    if (!opp || (opp.state !== 'clinch' && opp.state !== 'clinchattack')) {
      this.setState('idle');
      return;
    }
    // Throw tech window on initial grab
    if (this.stateFrame <= CFG.THROW_TECH_WINDOW && pad.buffered('punch') && pad.buffered('kick')) {
      pad.consume('punch'); pad.consume('kick');
      opp.breakClinch(this, true);
      return;
    }
    // Mash out of clinch
    const mashes = pad.freshMashCount();
    if (mashes > 0) this.mashProgress += mashes * CFG.CLINCH_MASH_PER_PRESS;
    if (this.mashProgress >= CFG.CLINCH_ESCAPE_THRESHOLD) {
      opp.breakClinch(this, true);
    }
  }

  breakClinch(opp, teched) {
    const dir = this.facing;
    this.setState('idle');
    this.vx = -dir * CFG.CLINCH_BREAK_PUSHBACK;
    if (opp && opp.state === 'clinched') {
      opp.setState('idle');
      opp.vx = dir * CFG.CLINCH_BREAK_PUSHBACK;
    }
    playSfx(teched ? 'tech' : 'clinch_break');
    if (teched) addCallout((this.x + (opp ? opp.x : this.x)) / 2, this.y - 180, 'TECH BREAK!', '#5ce1ff', 1.0);
  }

  _updateSuperStart(opp, game) {
    const k = this.superKind;

    if (k === 'witchtime') {
      this.x += this.vx;
      this.vx *= 0.88;
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'cannon') {
      if (this.stateFrame === CFG.SUPER_STARTUP) {
        Combat.spawnProjectile(this, 'cannon', game);
        playSfx('explosion');
        shakeCamera(10, -this.facing * 8, 0);
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'beam') {
      if (this.stateFrame === CFG.BEAM_CHARGE) {
        playSfx('beam_fire');
        shakeCamera(11, -this.facing * 7, 0);
      }
      if (this.stateFrame >= CFG.BEAM_CHARGE && this.stateFrame < CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE) {
        Combat.tickOverdriveBeam(this, opp, game);
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'combo' || k === 'tango') {
      // Dash forward starter check
      if (this.stateFrame >= 6 && this.stateFrame <= 18) {
        this.x += this.facing * 12;
        if (opp && opp.isHurtboxVulnerable() && Math.abs(opp.x - this.x) <= CFG.COMBO_STARTER_RANGE) {
          Cinematics.start(k === 'tango' ? 'tango' : 'supercombo', this, opp, game);
          return;
        }
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'climax') {
      if (this.stateFrame >= 8 && this.climaxTimer > 0) {
        this.climaxTimer--;
        if (this.climaxTimer % CFG.CLIMAX_INTERVAL === 0) {
          Combat.spawnProjectile(this, 'climaxbullet', game);
          playSfx('uzi_burst', { vol: 0.7 });
        }
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'wrath') {
      if (this.stateFrame >= 10 && this.wrathTimer > 0) {
        this.wrathTimer--;
        if (this.wrathTimer % CFG.WRATH_INTERVAL === 0) {
          Combat.spawnMeteor(this, opp, game);
        }
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (k === 'scorched') {
      if (this.scorchedShotsLeft > 0) {
        if (--this.scorchedTimer <= 0) {
          const idx = CFG.SCORCHED_NADES - this.scorchedShotsLeft;
          this.scorchedShotsLeft--;
          this.scorchedTimer = CFG.SCORCHED_NADE_INTERVAL;
          Combat.spawnImpactNade(this, idx, game);
          playSfx('grenade_launcher');
          shakeCamera(5, -this.facing * 4, 0);
          if (this.scorchedShotsLeft === 0) {
            this.scorchedTimer = CFG.SCORCHED_ROCKET_DELAY;
          }
        }
      } else if (!this.scorchedRocket) {
        if (--this.scorchedTimer <= 0) {
          this.scorchedRocket = true;
          Combat.spawnProjectile(this, 'rocket', game);
          playSfx('rocket_fire');
          shakeCamera(12, -this.facing * 10, 0);
          addCallout(this.x + this.facing * 40, this.y - 190, 'GUSTAV!!', '#ff4838', 1.2);
        }
      }
      if (this.stateFrame >= this.stateTimer) this.setState('idle');
      return;
    }

    if (this.stateFrame >= (this.stateTimer || 30)) this.setState('idle');
  }

  _updateBlockstun(pad, opp) {
    this.vx *= 0.82;
    this.x += this.vx;
    // Pushblock! Press P+K while blocking to shove attacker back to footsie range
    if (pad.buffered('punch') && pad.buffered('kick') && this.stamina >= CFG.PUSHBLOCK_COST && opp) {
      pad.consume('punch'); pad.consume('kick');
      this.spendStamina(CFG.PUSHBLOCK_COST);
      opp.vx = -this.facing * CFG.PUSHBLOCK_PUSH;
      opp.x += opp.vx * 2.2;
      spawnRing(this.x + this.facing * 35, this.y - 105, 92, '#5ce1ff', 12);
      playSfx('parry', { vol: 0.75 });
      addCallout(this.x, this.y - 180, 'PUSHBLOCK!', '#5ce1ff', 0.95);
    }
    if (this.stateFrame >= this.stateTimer) {
      this.setState(pad.held.down ? 'crouch' : 'idle');
    }
  }

  _updateStunned() {
    this.vx *= 0.84;
    this.x += this.vx;
    if (this.stateFrame >= this.stateTimer) {
      if (this.state === 'gassed') {
        this.stamina = Math.max(this.stamina, CFG.GASSED_RECOVER_STAMINA);
      }
      this.setState('idle');
    }
  }

  _updateLaunched(pad, opp, game) {
    // Directional Influence (DI) nudges flight slightly
    if (this.sideSpikeFrames <= 0) {
      if (pad.held.left) this.x -= CFG.DI_NUDGE * 0.28;
      if (pad.held.right) this.x += CFG.DI_NUDGE * 0.28;
    }

    let grav = this.stats.gravity || CFG.GRAVITY;
    if (this.sideSpikeFrames > 0) {
      this.sideSpikeFrames--;
      grav *= CFG.SIDESPIKE_GRAV_MULT;
    }
    this.vy += grav;
    this.x += this.vx;
    this.y += this.vy;

    // Wall impact check (Wall-Spike vs Wall-Splat vs Rebound)
    const hitLeft = this.x <= CFG.WALL_L + 30 && this.vx < -1;
    const hitRight = this.x >= CFG.WALL_R - 30 && this.vx > 1;
    if (hitLeft || hitRight) {
      const wallX = hitLeft ? CFG.WALL_L : CFG.WALL_R;
      const away = hitLeft ? 1 : -1;
      const spd = Math.abs(this.vx);
      this.x = hitLeft ? CFG.WALL_L + 32 : CFG.WALL_R - 32;

      if (this.sideSpikeFrames > 0) {
        // CATASTROPHIC WALL-SPIKE!
        this.sideSpikeFrames = 0;
        this.wallSpiked = true;
        this.hp = Math.max(0, this.hp - CFG.SIDESPIKE_WALL_DMG);
        game.hitstop = Math.max(game.hitstop, CFG.SIDESPIKE_WALL_FREEZE);
        game.flash = Math.max(game.flash, CFG.SIDESPIKE_WALL_FLASH);
        shakeCamera(CFG.SIDESPIKE_WALL_SHAKE, away * CFG.SIDESPIKE_WALL_SHAKE * CFG.SIDESPIKE_WALL_KICK, 0);
        spawnBlood(wallX + away * 10, this.y - 80, 26, away > 0 ? 0 : Math.PI, 2.2);
        spawnExplosion(wallX + away * 10, this.y - 80, 120, '#ff4838');
        addDecal('wallcrack', wallX, this.y - 80, 42);
        addDecal('wallblood', wallX, this.y - 80, 32);
        playSfx('wall_spike');
        addCallout(this.x + away * 40, this.y - 160, 'WALL SPIKE!!', '#ff4838', 1.3);
        if (this.hp <= 0) {
          Combat.triggerKO(opp, this, game);
          return;
        }
        this.setState('wallsplat', { timer: CFG.WALLSPIKE_SLIDE_FRAMES });
        this.vx = 0; this.vy = 0;
        return;
      } else if (spd >= CFG.WALLSPLAT_MIN_VX && !this.wallSpiked) {
        // Standard Wall-Splat (corner-carry juggle window!)
        this.wallSpiked = true;
        shakeCamera(CFG.WALLSPLAT_SHAKE, away * 5, 0);
        addDecal('wallcrack', wallX, this.y - 80, 26);
        spawnDust(wallX + away * 10, this.y - 80, 12, away);
        playSfx('wall_splat');
        addCallout(this.x + away * 30, this.y - 160, 'WALL SPLAT!', '#ffd24a', 1.05);
        this.setState('wallsplat', { timer: CFG.WALLSPLAT_FRAMES });
        this.vx = 0; this.vy = 0;
        return;
      } else {
        this.vx = -this.vx * 0.5;
        shakeCamera(3);
      }
    }

    // Floor contact check
    if (this.y >= CFG.FLOOR_Y) {
      this.y = CFG.FLOOR_Y;

      // Ground Tech check (fresh Back = Backroll, Jump = Kip-up)
      if (!this.noTech && this.hp > 0) {
        if (pad.bufferedWithin('jump', CFG.TECH_WINDOW)) {
          pad.consume('jump');
          this.setState('kipup', { timer: CFG.KIPUP_FRAMES });
          this.invuln = CFG.KIPUP_INVULN;
          this.vx = 0; this.vy = 0;
          playSfx('tech');
          addCallout(this.x, this.y - 160, 'KIP-UP TECH!', '#5ce1ff', 0.95);
          return;
        }
        if (pad.holdingBack(this.facing) && (pad.pressed.left || pad.pressed.right)) {
          this.setState('backroll', { timer: CFG.BACKROLL_FRAMES });
          this.invuln = CFG.BACKROLL_INVULN;
          this.vx = -this.facing * CFG.BACKROLL_SPEED;
          this.vy = 0;
          playSfx('tech');
          addCallout(this.x, this.y - 160, 'TECH ROLL!', '#5ce1ff', 0.95);
          return;
        }
      }

      // Impact energy juice!
      const energy = Math.abs(this.vy) + Math.abs(this.vx) * CFG.IMPACT_VX_WEIGHT + (this.hp <= 0 ? CFG.IMPACT_KO_BONUS : 0);
      let tier = null;
      if (this.hardSlam) tier = CFG.IMPACT_TIERS[CFG.IMPACT_TIERS.length - 1];
      else {
        for (const t of CFG.IMPACT_TIERS) if (energy >= t.min) tier = t;
      }
      this.hardSlam = false;
      if (tier) {
        spawnBlood(this.x, CFG.FLOOR_Y - 8, tier.blood, -Math.PI / 2, tier.power + 1);
        spawnDust(this.x, CFG.FLOOR_Y, tier.dust);
        shakeCamera(tier.shake, 0, tier.shake * 0.5);
        if (tier.sfx) playSfx(tier.sfx);
        if (tier.stains) addDecal('blood', this.x, CFG.FLOOR_Y, 16 + tier.stains * 6);
        if (tier.hitstop) game.hitstop = Math.max(game.hitstop, tier.hitstop);
        if (tier.flash) game.flash = Math.max(game.flash, 4);
      }

      // Ground bounce on hard landing
      if (!this.groundedBounceDone && this.vy >= CFG.BOUNCE_MIN_VY) {
        this.groundedBounceDone = true;
        this.vy = -this.vy * CFG.GROUND_BOUNCE;
        this.vx *= 0.65;
        playSfx('bounce', { vol: 0.8 });
        if (Math.abs(this.vy) > 4.5) return;
      }

      this.vy = 0;
      this.vx *= 0.4;
      if (this.hp <= 0) {
        this.setState('ko');
      } else {
        this.setState('downed', { timer: CFG.KNOCKDOWN_FRAMES });
      }
    }
  }

  _updateWallsplat() {
    if (this.wallSpiked && this.y < CFG.FLOOR_Y - 10) {
      this.y = Math.min(CFG.FLOOR_Y, this.y + CFG.WALLSPIKE_SLIDE_SPEED);
      if (this.stateFrame % 4 === 0) {
        addDecal('wallblood', this.x < CFG.STAGE_W / 2 ? CFG.WALL_L : CFG.WALL_R, this.y - 60, 14);
      }
    }
    if (this.stateFrame >= (this.stateTimer || CFG.WALLSPLAT_FRAMES)) {
      const away = this.x < CFG.STAGE_W / 2 ? 1 : -1;
      this.setState('launched');
      this.vx = away * 3.5;
      this.vy = CFG.WALLSPLAT_DROP_VY;
      this.wallSpiked = true; // no infinite re-splats
    }
  }

  _updateDowned(pad, opp) {
    this.vx *= 0.78;
    this.x += this.vx;
    if (this.hp <= 0) {
      this.setState('ko');
      return;
    }
    // Hold Down → delayed getup (okizeme timing mixup)
    if (pad.held.down && this.delayedGetup < CFG.DELAYED_GETUP_MAX) {
      this.delayedGetup++;
      return;
    }
    // Tap Left/Right on wakeup → reposition roll!
    if (this.stateFrame >= Math.floor((this.stateTimer || CFG.KNOCKDOWN_FRAMES) * 0.55) && (pad.pressed.left || pad.pressed.right)) {
      const dir = pad.pressed.right ? 1 : -1;
      this.setState('wakeuproll', { timer: CFG.WAKEUPROLL_FRAMES });
      this.invuln = CFG.WAKEUPROLL_INVULN;
      this.vx = dir * CFG.WAKEUPROLL_SPEED;
      playSfx('dash');
      return;
    }
    if (this.stateFrame >= (this.stateTimer || CFG.KNOCKDOWN_FRAMES)) {
      this.delayedGetup = 0;
      this.setState('getup', { timer: CFG.GETUP_FRAMES });
      this.invuln = CFG.GETUP_FRAMES + CFG.GETUP_INVULN_EXTRA;
      playSfx('getup');
    }
  }

  _updateGetup(pad, opp) {
    // Buffer P or K early during rise → Wakeup Reversal!
    if (this.stateFrame <= CFG.WAKEUP_REVERSAL_WINDOW && (pad.buffered('punch') || pad.buffered('kick'))) {
      this._queuedReversal = pad.buffered('punch') ? 'punch' : 'kick';
    }
    if (this.stateFrame >= (this.stateTimer || CFG.GETUP_FRAMES)) {
      if (opp) this.facing = opp.x >= this.x ? 1 : -1;
      const rev = this._queuedReversal;
      this._queuedReversal = null;
      this.setState('idle');
      this.invuln = CFG.GETUP_INVULN_EXTRA;
      if (rev) {
        pad.consume(rev);
        const dir = pad.dirCategory(this.facing, pad.snap[rev]);
        const moveName = resolveNeutralMove(rev, dir, false, true, this.char);
        if (moveName) {
          this.startMove(moveName, opp, { reversal: true });
          addCallout(this.x, this.y - 185, 'REVERSAL!', '#ffd24a', 0.95);
        }
      }
    }
  }

  _updateWakeupMove() {
    this.vx *= 0.90;
    this.x += this.vx;
    if (this.stateFrame >= (this.stateTimer || 16)) {
      this.setState('idle');
    }
  }

  // Handle simple non-sequencer throws (Judo Toss)
  _updateCinematicSubstates(pad, opp, game) {
    if (this.state === 'throw' && opp && opp.state === 'thrown') {
      // Victim Throw-Tech window!
      const t = Math.min(1, this.stateFrame / CFG.THROW_FRAMES);
      const startX = this.x + this.facing * 56;
      const endX = this.x - this.facing * 120;
      opp.x = startX + (endX - startX) * t;
      opp.y = CFG.FLOOR_Y - Math.sin(t * Math.PI) * 125;

      if (this.stateFrame >= CFG.THROW_FRAMES) {
        const dmg = Math.round(CFG.THROW_DMG * (this.char.throwDmgMult || 1));
        opp.hp = Math.max(0, opp.hp - dmg);
        this.gainMeter(dmg * CFG.METER_PER_DAMAGE);
        opp.setState('launched');
        opp.vx = -this.facing * 6.5;
        opp.vy = -8.5;
        opp.hardSlam = true;
        this.facing = -this.facing;
        this.setState('idle');
        shakeCamera(7, 0, 5);
        spawnDust(opp.x, CFG.FLOOR_Y, 12);
        playSfx('throw_slam');
        if (opp.hp <= 0) Combat.triggerKO(this, opp, game);
      }
    } else if (this.state === 'thrown' && opp && opp.state === 'throw') {
      if (this.stateFrame <= CFG.THROW_TECH_WINDOW && pad.buffered('punch') && pad.buffered('kick')) {
        pad.consume('punch'); pad.consume('kick');
        this.setState('idle');
        opp.setState('idle');
        this.vx = -this.facing * CFG.THROW_TECH_PUSHBACK;
        opp.vx = -opp.facing * CFG.THROW_TECH_PUSHBACK;
        playSfx('tech');
        addCallout((this.x + opp.x) / 2, this.y - 180, 'THROW TECH!', '#5ce1ff', 1.05);
      }
    }
  }

  // Strict invariant: never NaN, never escape the walled phone-booth arena!
  clampToStage() {
    if (!Number.isFinite(this.x)) this.x = CFG.STAGE_W / 2;
    if (!Number.isFinite(this.y)) this.y = CFG.FLOOR_Y;
    if (!Number.isFinite(this.vx)) this.vx = 0;
    if (!Number.isFinite(this.vy)) this.vy = 0;
    if (!Number.isFinite(this.hp)) this.hp = 0;
    if (!Number.isFinite(this.stamina)) this.stamina = 0;
    if (!Number.isFinite(this.meter)) this.meter = 0;

    this.x = Math.max(CFG.WALL_L + 30, Math.min(CFG.WALL_R - 30, this.x));
    if (this.y > CFG.FLOOR_Y) this.y = CFG.FLOOR_Y;
    if (this.y < 50) this.y = 50;
    this.hp = Math.max(0, Math.min(this.maxHp, this.hp));
    this.stamina = Math.max(0, Math.min(this.maxStamina, this.stamina));
    this.meter = Math.max(0, Math.min(CFG.MAX_METER, this.meter));
  }
}
