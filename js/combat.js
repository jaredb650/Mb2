// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Combat, Projectiles & Collision Engine
// Unified hitbox/hurtbox resolution, parries, armor, slip-counters,
// spikes, side-spikes, Overdrive Beam, and pushbox separation.
// ─────────────────────────────────────────────────────────────
'use strict';

const Combat = {
  projectiles: [],
  firePools: [],

  reset() {
    this.projectiles.length = 0;
    this.firePools.length = 0;
  },

  aabb(a, b) {
    return a && b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  },

  // Pushboxes prevent fighters from standing inside one another cleanly
  resolvePushboxes(p1, p2) {
    if (!p1 || !p2) return;
    if (Cinematics.isRunning()) return;
    const skip = new Set(['downed', 'ko', 'cinematic', 'thrown', 'suplexed', 'gpmount', 'gppinned', 'backroll', 'wakeuproll']);
    if (skip.has(p1.state) || skip.has(p2.state)) return;
    if (Math.abs(p1.y - p2.y) > 120) return;

    const a = p1.pushbox(), b = p2.pushbox();
    if (!this.aabb(a, b)) return;
    const overlap = Math.min(a.x + a.w - b.x, b.x + b.w - a.x);
    if (overlap <= 0) return;

    const push = overlap * 0.52;
    const dir = (p1.x === p2.x) ? (p1.slot === 0 ? -1 : 1) : (p1.x < p2.x ? -1 : 1);
    p1.x += dir * push;
    p2.x -= dir * push;
    p1.clampToStage();
    p2.clampToStage();
  },

  // Check melee attacks for both fighters symmetrically
  resolveMelee(p1, p2, p1Pad, p2Pad, game) {
    if (Cinematics.isRunning()) return;
    this._checkAttacker(p1, p2, p2Pad, game);
    if (!Cinematics.isRunning()) {
      this._checkAttacker(p2, p1, p1Pad, game);
    }
  },

  _checkAttacker(att, def, defPad, game) {
    const hb = att.activeHitbox();
    if (!hb) return;

    // Check GIIIOOO Perfect Weave (attack passing through invulnerable sway backdash)
    if (def.state === 'backdash' && def.char.weaveCancel && def.invuln > 0 && this.aabb(hb, def.hurtbox())) {
      if (def.perfectWeaveTimer <= 0) {
        def.perfectWeaveTimer = CFG.PERFECT_WEAVE_WINDOW;
        playSfx('counter_slip', { vol: 0.7 });
        addCallout(def.x, def.y - 185, 'PERFECT WEAVE!', '#7ee08a', 1.0);
      }
      return;
    }

    // Check Andromeda Witch Time invulnerable dodge!
    if (def.state === 'superstart' && def.superKind === 'witchtime' && def.invuln > 0 && this.aabb(hb, def.hurtbox())) {
      att.witchSlowTimer = CFG.WITCH_TIME_FRAMES;
      def.setState('idle');
      game.flash = 8;
      playSfx('parry');
      spawnRing(def.x, def.y - 100, 140, '#c06bff', 18);
      addCallout(def.x, def.y - 195, 'WITCH TIME!!', '#c06bff', 1.3);
      return;
    }

    if (!def.isHurtboxVulnerable()) return;

    // MEKA Meteor Elbow only hits AIRBORNE targets mid-fall; grounded resolves at touchdown!
    if (att.move && att.move.otgNuke && def.isGrounded()) return;

    const hurt = def.hurtbox();
    if (!this.aabb(hb, hurt)) return;

    // Contact!
    const m = att.move;
    const hitX = (Math.max(hb.x, hurt.x) + Math.min(hb.x + hb.w, hurt.x + hurt.w)) * 0.5;
    const hitY = (Math.max(hb.y, hurt.y) + Math.min(hb.y + hb.h, hurt.y + hurt.h)) * 0.5;

    // Advance multihit counters
    att.hitsDealt++;
    if (m.multihit) {
      att.nextHitFrame = att.stateFrame + m.multihit.interval;
      if (att.moveName === 'machinegun') att.mgLastHitFrame = att.stateFrame;
    }

    // Check Block & Parry
    const canBlock = !m.clinchHit && !m.isThrow && def.isGrounded()
      && (def.isActionable() || def.state === 'blockstun')
      && defPad.holdingBack(def.facing);

    let blocked = false;
    if (canBlock) {
      if (m.guard === 'low' && !defPad.held.down && !def.crouching) blocked = false;
      else if (m.guard === 'high' && (defPad.held.down || def.crouching)) blocked = false;
      else blocked = true;
    }

    if (blocked) {
      // PARRY check!
      if (def.blockHoldFrames > 0 && def.blockHoldFrames <= CFG.PARRY_WINDOW && !m.guardBreak) {
        att.hitBlocked = true;
        att.setState('parried', { timer: CFG.PARRY_ATTACKER_STAGGER });
        def.gainMeter(CFG.METER_ON_PARRY);
        def.stamina = Math.min(def.maxStamina, def.stamina + 20);
        game.hitstop = Math.max(game.hitstop, CFG.PARRY_HITSTOP);
        game.flash = 5;
        playSfx('parry');
        spawnHitSpark(hitX, hitY, 'parry', 0);
        shakeCamera(6);
        addCallout(def.x, def.y - 190, 'PARRY!!', '#ffe066', 1.25);
        pushFeed(def.slot, 'PERFECT PARRY!', '#ffe066');
        return;
      }

      // Guard Break moves shatter block!
      if (m.guardBreak) {
        addCallout(def.x, def.y - 190, 'GUARD BREAK!!', '#ff4838', 1.2);
      } else {
        att.hitBlocked = true;
        const chip = Math.max(0, Math.round(m.damage * CFG.CHIP_RATIO));
        def.hp = Math.max(CFG.CHIP_FLOOR, def.hp - chip);
        att.gainMeter(CFG.METER_ON_BLOCK);
        def.setState('blockstun', { timer: m.blockstun || 10 });
        def.crouching = !!defPad.held.down;
        def.vx = att.facing * CFG.BLOCK_PUSHBACK;
        def.hitFlash = CFG.HIT_FLASH_BLOCK;
        game.hitstop = Math.max(game.hitstop, Math.round((m.hitstop || CFG.HITSTOP_LIGHT) * 0.7));
        playSfx('block');
        spawnHitSpark(hitX, hitY, 'block', att.facing > 0 ? 0 : Math.PI);
        att.lastFrameData.adv = (m.blockstun || 10) - ((m.startup + m.active + m.recovery) - att.stateFrame);
        return;
      }
    }

    // ── CLEAN HIT! ──
    att.hitLanded = true;
    att.flowCancel = !m.noFlowCancel;
    if (att.moveName === 'jab') att.jabHits++;

    // 1. Check MEKA Just-Frame FLATLINER divert!
    if (m.canFlatline && att.flatlinerPrimed && def.isGrounded()) {
      Cinematics.start('flatliner', att, def, game);
      return;
    }

    // 2. Check GIIIOOO Perfect Weave Check Hook OR Counter-Hit Cinematic!
    const isPerfectWeaveHook = (att.moveName === 'checkhook' && att.perfectWeaveTimer > 0);
    const isStartupCounter = (def.state === 'attack' && def.move && def.stateFrame < def.move.startup && att.counterCooldown <= 0 && !m.clinchHit && !m.multihit && def.isGrounded());
    if (isPerfectWeaveHook || isStartupCounter) {
      att.perfectWeaveTimer = 0;
      Cinematics.start('counter', att, def, game, { move: m, perfectWeave: isPerfectWeaveHook });
      return;
    }

    // 3. Check Super-Armor (Move armor + Xamora Forward Walk armor)
    const walkArmored = (def.char.walkArmor && def.state === 'walk' && defPad.holdingForward(def.facing) && def.stamina >= CFG.ARMOR_WALK_STAMINA);
    const moveArmored = (def.state === 'attack' && def.armorHitsLeft > 0);
    if (!m.armorBreak && !m.clinchHit && (moveArmored || walkArmored)) {
      if (moveArmored) def.armorHitsLeft--;
      else def.spendStamina(CFG.ARMOR_WALK_STAMINA);
      const chipDmg = Math.round(this._calcDamage(att, def, m) * CFG.ARMOR_CHIP);
      def.hp = Math.max(1, def.hp - chipDmg);
      def.armorFlash = 7;
      game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_LIGHT);
      playSfx('block', { vol: 1.0 });
      spawnHitSpark(hitX, hitY, 'armor', att.facing > 0 ? 0 : Math.PI);
      addCallout(def.x, def.y - 185, 'ARMOR!', '#ffd24a', 1.0);
      return;
    }

    // 4. Special cinematic hooks (Scissor Grab, Sky Talon, Slash Combo, Kick Followup)
    if (m.scissorGrab && !def.isDownedLike()) {
      Cinematics.start('scissor', att, def, game, m.scissorGrab);
      return;
    }
    if (m.skyTalon && !def.isDownedLike()) {
      Cinematics.start('skytalon', att, def, game, m.skyTalon);
      return;
    }
    if (m.slashCombo && !def.isDownedLike()) {
      Cinematics.start('slashcombo', att, def, game, m.slashCombo);
      return;
    }
    if (m.kickFollow && def.isGrounded()) {
      this._dealHitDamageAndJuice(att, def, m, hitX, hitY, game);
      if (def.hp > 0) Cinematics.start('kickfollow', att, def, game, m.kickFollow);
      return;
    }

    // 5. Advance Signature Combo Chains (Auto-Combo / Aerial Rave / Skyhook / Shish Kebab / Execution / Skeet / Meat Hook!)
    const chainFinish = att.advanceChains(att.moveName);
    if (chainFinish && def.hp > 0) {
      this._dealHitDamageAndJuice(att, def, m, hitX, hitY, game);
      if (def.hp > 0) {
        const k = chainFinish.kind === 'execution' ? 'execution3' : chainFinish.kind;
        Cinematics.start(k, att, def, game, chainFinish.opts);
      }
      return;
    }

    // 6. Standard Hit Resolution!
    this._dealHitDamageAndJuice(att, def, m, hitX, hitY, game);
    if (def.hp <= 0) {
      if (m.gib) {
        def.headless = true;
        spawnGibHead(def.x, def.y - 140, att.facing * 12, def.charId);
      }
      Combat.triggerKO(att, def, game);
      return;
    }

    // Clinch hits keep victim clinched
    if (m.clinchHit) {
      if (m.staminaDrain) def.stamina = Math.max(0, def.stamina - m.staminaDrain);
      return;
    }

    // Xamora Extend Thrust Tip Sweet-Spot!
    if (m.tipSpot && Math.abs(def.x - att.x) >= m.tipSpot) {
      def.stamina = 0;
      def.staminaLockTimer = CFG.TIPPED_STAMINA_LOCK;
      spawnExplosion(hitX, hitY, 90, '#ffd24a');
      addCallout(def.x, def.y - 195, 'TIPPER! WINDED!', '#ffd24a', 1.15);
    }

    // Stamina drain (Liver Shot / Shovel Hook)
    if (m.staminaDrain) {
      def.stamina = Math.max(0, def.stamina - m.staminaDrain);
    }

    // Electrocution (MEKA Electric Overhand / Xamora Smite)
    if (m.electric || m.electrocute) {
      def.electrocuteTimer = CFG.ELECTRIC_FRAMES;
      def.electrocuteTick = 0;
      playSfx('electrocute');
      spawnElectricBurst(hitX, hitY, CFG.ELECTRIC_BURST);
    }

    // Blackwill Saw Swing max-rev final bite → Side-Spike!
    const maxBites = m.multihit ? (m.multihit.times + (m.revBites ? att.sawRevBites : 0)) : 1;
    const isRevWallSpike = (m.revFinalSideSpike && att.sawMaxRev && att.hitsDealt >= maxBites);

    // GIIIOOO Air Freedom 3rd air normal → Punctuation Spike!
    const isAirPunctuation = (att.char.airAttacks >= 3 && m.air && att.airAttacksUsed >= 3 && !def.isGrounded());

    // MEKA Flying Knee 3-tier spacing sweet-spots!
    if (m.kneeSpot) {
      if (att.stateFrame <= m.pbWindow) {
        def.hp = Math.max(0, def.hp - m.pbDamage);
        def.noTech = true;
        addCallout(def.x, def.y - 200, 'POINT BLANK!!', '#ff4838', 1.3);
        if (def.hp <= 0) { Combat.triggerKO(att, def, game); return; }
      } else if (att.vy > 4) {
        def.stamina = 0;
        def.setState('gassed', { timer: CFG.GASSED_FRAMES });
        addCallout(def.x, def.y - 195, 'TIP GASSED!!', '#ffaa33', 1.15);
        playSfx('gassed');
        return;
      }
    }

    // 7. Determine Knockback / Launch / Spike / Crumple / OTG Reaction
    const isLastMultiHit = !m.multihit || att.hitsDealt >= maxBites;

    // Downed OTG hit!
    if (def.state === 'downed') {
      def.groundHitsTaken++;
      if (def.groundHitsTaken >= CFG.MAX_GROUND_HITS) {
        def.setState('getup', { timer: CFG.GETUP_FRAMES });
        def.invuln = CFG.GETUP_FRAMES + CFG.GETUP_INVULN_EXTRA;
        playSfx('getup');
      } else if (m.popsGround || m.otg) {
        def.setState('launched');
        def.vx = att.facing * (m.kbx || 3);
        def.vy = m.popVy || CFG.GROUND_POP_VY;
        def.y = CFG.FLOOR_Y - 6;
        playSfx('ground_pop');
      }
      return;
    }

    // Xamora Crescent Slam direct hit → huge bounce!
    if (m.crescentSlam) {
      def.hp = Math.max(0, def.hp - CFG.CRESCENT_BONUS);
      game.hitstop = Math.max(game.hitstop, CFG.CRESCENT_FREEZE);
      game.flash = 8;
      shakeCamera(14, 0, 8);
      spawnExplosion(def.x, CFG.FLOOR_Y - 12, 140, '#ffd24a');
      playSfx('meteor_crush');
      if (def.hp <= 0) { Combat.triggerKO(att, def, game); return; }
      def.setState('launched');
      def.vx = att.facing * 5;
      def.vy = CFG.CRESCENT_BOUNCE_VY;
      def.hardSlam = true;
      def.noTech = true;
      return;
    }

    // Ground Crush (Blackwill Executioner & Saw Plunge final bite)
    if (m.groundCrush && isLastMultiHit && def.isGrounded()) {
      game.hitstop = Math.max(game.hitstop, CFG.GROUNDCRUSH_FREEZE);
      game.impactDim = CFG.GROUNDCRUSH_FREEZE + CFG.GROUNDCRUSH_DELAY;
      def.setState('downed', { timer: 30 });
      def.nukeLaunch = { delay: CFG.GROUNDCRUSH_DELAY, vx: att.facing * 4, vy: CFG.GROUNDCRUSH_VY };
      return;
    }

    // Side-Spike!
    if (isRevWallSpike || (m.sideSpike && isLastMultiHit) || (m.sideSpikeAir && !def.isGrounded())) {
      this.applySideSpike(att, def, game);
      return;
    }

    // Downward Spike (Axe Kick, Air Spike, Meteor Staff, Dive Bomb, Air Punctuation)
    if ((m.spike || isAirPunctuation) && isLastMultiHit) {
      def.setState('launched');
      if (def.isGrounded()) def.y = CFG.FLOOR_Y - CFG.SPIKE_LIFT;
      def.vx = att.facing * 3;
      def.vy = m.spike || CFG.AXEKICK_SPIKE_VY;
      def.hardSlam = true;
      playSfx('spike');
      return;
    }

    // Crumple stun (Liver Shot, Calf Kick, Spinning Elbow, Hamstring, Check Hook)
    if (m.crumple && def.isGrounded()) {
      def.setState('crumple', { timer: m.crumpleFrames || CFG.CRUMPLE_FRAMES });
      def.crumpleKind = m.crumple;
      playSfx(m.crumple === 'kneel' ? 'buckle' : 'crumple');
      addCallout(def.x, def.y - 180, m.crumple === 'kneel' ? 'BUCKLED!' : 'CRUMPLE!', '#ff9444', 1.0);
      return;
    }

    // Launcher / Ground-Bounce / Blast / Knockdown / Air Juggle
    if (!def.isGrounded()) {
      def.airHitsTaken++;
      const cap = m.airHitCap || CFG.MAX_AIR_HITS;
      def.setState('launched');
      def.vx = att.facing * Math.max(3, m.kbx || 3);
      def.vy = (def.airHitsTaken <= cap) ? Math.min(-7.5, m.launchVy || -9.5) : 4;
      return;
    }

    if (m.blast && isLastMultiHit) {
      def.setState('launched');
      def.vx = att.facing * 15;
      def.vy = -10.5;
      def.y = CFG.FLOOR_Y - 6;
      def.hardSlam = true;
      return;
    }

    if (m.launcher && isLastMultiHit) {
      def.setState('launched');
      def.vx = att.facing * (m.kbx || 2.5);
      def.vy = m.launchVy || -13;
      def.y = CFG.FLOOR_Y - 6;
      return;
    }

    if (m.groundBounce && isLastMultiHit) {
      def.setState('launched');
      def.vx = att.facing * (m.kbx || 4);
      def.vy = CFG.GROUND_BOUNCE_VY;
      def.y = CFG.FLOOR_Y - 12;
      def.hardSlam = true;
      return;
    }

    if (m.knockdown && isLastMultiHit) {
      def.setState('fallheavy');
      def.vx = att.facing * (m.kbx || 4);
      return;
    }

    // Standing Hitstun (with gentle combo decay)
    let hs = m.hitstun || 14;
    if (!m.noStunDecay) {
      const decay = Math.max(
        CFG.MIN_HITSTUN_SCALE,
        1 - (att.comboCount - 1) * CFG.HITSTUN_DECAY_PER_HIT - def.sameMoveStreak * CFG.SAME_MOVE_EXTRA_DECAY
      );
      hs = Math.max(6, Math.round(hs * decay));
    }
    def.setState('hitstun', { timer: hs });
    def.vx = att.facing * (m.kbx || 0);
    att.lastFrameData.adv = hs - Math.max(1, (m.startup + m.active + (m.noFlowCancel ? m.recovery : CFG.FLOW_CANCEL_RECOVERY)) - att.stateFrame);
  },

  _calcDamage(att, def, m) {
    const base = m.damage || 10;
    const charMult = att.char.dmgMult || 1;
    const rampMult = att.rampageTimer > 0 ? CFG.RAMPAGE_DMG_MULT : 1;
    const perHit = att.char.dmgScalePerHit != null ? att.char.dmgScalePerHit : CFG.DMG_SCALE_PER_HIT;
    const minScale = att.char.minDmgScale != null ? att.char.minDmgScale : CFG.MIN_DMG_SCALE;
    const scale = Math.max(minScale, 1 - Math.max(0, att.comboCount) * perHit);
    return Math.max(1, Math.round(base * charMult * rampMult * scale));
  },

  _dealHitDamageAndJuice(att, def, m, hitX, hitY, game) {
    if (def.lastHitMove === att.moveName) def.sameMoveStreak++;
    else { def.lastHitMove = att.moveName; def.sameMoveStreak = 0; }

    const dmg = this._calcDamage(att, def, m);
    att.comboCount++;
    att.comboDamage += dmg;
    def.hp = Math.max(0, def.hp - dmg);
    def.hitFlash = CFG.HIT_FLASH;
    def.hitVib = m.hitstop || CFG.HITSTOP_LIGHT;
    att.gainMeter(dmg * CFG.METER_PER_DAMAGE);
    def.gainMeter(dmg * CFG.METER_PER_DAMAGE * 0.45);

    const hs = m.hitstop || CFG.HITSTOP_LIGHT;
    game.hitstop = Math.max(game.hitstop, hs);
    const heavy = hs >= CFG.HITSTOP_ENDER || m.heavy;
    shakeCamera(heavy ? CFG.SHAKE_HEAVY : (hs >= CFG.HITSTOP_MED ? CFG.SHAKE_MED : CFG.SHAKE_LIGHT), att.facing * (heavy ? 4 : 1.5), 0);

    spawnHitSpark(hitX, hitY, heavy ? 'heavy' : 'light', att.facing > 0 ? 0 : Math.PI);
    if (m.weapon === 'knife' || m.weapon === 'machete' || m.weapon === 'saw') {
      spawnSlash(hitX, hitY, att.facing, m.launcher ? 'up' : 'arc', att.char.accent);
      spawnBlood(hitX, hitY, heavy ? 16 : 7, att.facing > 0 ? 0 : Math.PI, heavy ? 1.5 : 0.9);
      playSfx(heavy ? 'stab_heavy' : 'stab_light');
    } else {
      if (heavy) spawnBlood(hitX, hitY, CFG.HEAVY_BLOOD, att.facing > 0 ? 0 : Math.PI, 1.4);
      if (att.moveName === 'machinegun') playSfx('gunshot');
      else if (m.electric) playSfx('overhand_hit');
      else playSfx(heavy ? 'hit_heavy' : (hs >= CFG.HITSTOP_MED ? 'hit_med' : 'hit_light'));
    }

    // Pain grunts on heavy hits
    if (dmg >= CFG.GRUNT_DMG && Math.random() < CFG.GRUNT_CHANCE && def.char.grunts && def.char.grunts.length) {
      const g = def.char.grunts[Math.floor(Math.random() * def.char.grunts.length)];
      playSfx(g, { vol: 0.78 });
    }

    if (m.label) pushFeed(att.slot, m.label, att.char.accent);
  },

  applyDirectDamage(att, def, dmg, game) {
    att.comboCount++;
    att.comboDamage += dmg;
    def.hp = Math.max(0, def.hp - dmg);
    def.hitFlash = CFG.HIT_FLASH;
    def.hitVib = 5;
    att.gainMeter(dmg * CFG.METER_PER_DAMAGE);
    def.gainMeter(dmg * CFG.METER_PER_DAMAGE * 0.4);
  },

  applySideSpike(att, def, game) {
    def.setState('launched');
    def.y = Math.min(def.y, CFG.FLOOR_Y - CFG.SIDESPIKE_LIFT);
    def.vx = att.facing * CFG.SIDESPIKE_VX;
    def.vy = -1.5;
    def.sideSpikeFrames = CFG.SIDESPIKE_FRAMES;
    def.noTech = true;
    def.hardSlam = true;
    game.hitstop = Math.max(game.hitstop, 14);
    playSfx('sidespike');
    spawnParticles(def.x, def.y - 90, CFG.SIDESPIKE_BURST, {
      color: '#ffd24a', color2: '#ffffff', speed: 14, grav: 0.05, size: 8, life: 16,
      dir: att.facing > 0 ? 0 : Math.PI, spread: 0.55, glow: true,
    });
  },

  triggerKO(winner, loser, game) {
    if (game.koTriggered) return;
    game.koTriggered = true;
    game.winner = winner;
    game.koFreeze = CFG.KO_FREEZE;
    game.slowmo = CFG.KO_SLOWMO_FRAMES;
    game.flash = CFG.KO_FLASH;
    loser.hp = 0;
    if (loser.state !== 'launched') {
      loser.setState('launched');
      const away = winner ? (loser.x >= winner.x ? 1 : -1) : 1;
      loser.vx = away * 12 * CFG.KO_KNOCKBACK_MULT;
      loser.vy = -14;
    } else {
      loser.vx *= CFG.KO_KNOCKBACK_MULT;
    }
    loser.noTech = true;
    playSfx('ko_freeze');
    playSfx('ko');
    shakeCamera(16);
    pulseZoom(1.16, loser.x, loser.y - 100);
    addCallout(CFG.STAGE_W / 2, 260, 'K.O.!!', '#ff2c42', 2.2);
  },

  // ── MEKA Meteor Elbow Touchdown Floor Eruption ──────────────
  triggerMeteorTouchdown(att, def, game) {
    spawnExplosion(att.x, CFG.FLOOR_Y - 10, 155, '#ff7733');
    playSfx('meteor_crush');
    shakeCamera(14, 0, 9);
    if (!def || !def.isHurtboxVulnerable()) return;
    const dist = Math.abs(def.x - att.x);

    if (def.state === 'downed' && dist <= CFG.ELBOWDROP_NUKE_RANGE) {
      const dmg = Math.round((att.move.damage + CFG.ELBOWDROP_OTG_BONUS) * (att.char.dmgMult || 1));
      this.applyDirectDamage(att, def, dmg, game);
      game.hitstop = CFG.ELBOWDROP_FREEZE;
      game.impactDim = CFG.ELBOWDROP_FREEZE + CFG.ELBOWDROP_LAUNCH_DELAY;
      addCallout(def.x, def.y - 170, 'METEOR CRUSH!!', '#ff4838', 1.35);
      pushFeed(att.slot, 'METEOR CRUSH!!', '#ff4838');
      if (def.hp <= 0) { this.triggerKO(att, def, game); return; }
      def.nukeLaunch = { delay: CFG.ELBOWDROP_LAUNCH_DELAY, vx: att.facing * 4, vy: CFG.ELBOWDROP_OTG_VY };
    } else if (def.isGrounded() && dist <= CFG.ELBOWDROP_AOE_RANGE) {
      this.applyDirectDamage(att, def, CFG.ELBOWDROP_AOE_DMG, game);
      def.setState('hitstun', { timer: 16 });
      def.vx = (def.x >= att.x ? 1 : -1) * CFG.ELBOWDROP_SHOVE_VX;
      if (def.hp <= 0) this.triggerKO(att, def, game);
    }
  },

  // ── Xamora Crescent Slam Whiff Floor AoE ────────────────────
  triggerCrescentWhiffAoE(att, def, game) {
    const cx = att.x + att.facing * 95;
    spawnExplosion(cx, CFG.FLOOR_Y - 8, 120, '#ffd24a');
    playSfx('hard_slam');
    shakeCamera(8, 0, 5);
    if (def && def.isHurtboxVulnerable() && def.isGrounded() && Math.abs(def.x - cx) <= CFG.CRESCENT_AOE_RANGE) {
      this.applyDirectDamage(att, def, CFG.CRESCENT_AOE_DMG, game);
      def.setState('launched');
      def.vx = (def.x >= cx ? 1 : -1) * 9;
      def.vy = -10;
      if (def.hp <= 0) this.triggerKO(att, def, game);
    }
  },

  // ── MEKA Overdrive Beam Tick ────────────────────────────────
  tickOverdriveBeam(att, def, game) {
    const elapsed = att.stateFrame - CFG.BEAM_CHARGE;
    if (elapsed % CFG.BEAM_HIT_INTERVAL !== 0) return;
    if (!def || !def.isHurtboxVulnerable()) return;

    const bx = att.facing > 0 ? att.x + 30 : att.x - 30 - CFG.BEAM_LEN;
    const beamBox = { x: bx, y: att.y - 105 - CFG.BEAM_H / 2, w: CFG.BEAM_LEN, h: CFG.BEAM_H };
    if (!this.aabb(beamBox, def.hurtbox())) return;

    const isFinish = elapsed >= CFG.BEAM_ACTIVE - CFG.BEAM_HIT_INTERVAL;
    const dmg = isFinish ? CFG.BEAM_FINISH_DMG : CFG.BEAM_TICK_DMG;
    this.applyDirectDamage(att, def, dmg, game);
    spawnHitSpark(def.x, def.y - 110, 'heavy', att.facing > 0 ? 0 : Math.PI);
    shakeCamera(isFinish ? 14 : 6);
    if (isFinish) {
      spawnExplosion(def.x, def.y - 105, 160, '#5ce1ff');
      playSfx('explosion');
      def.setState('launched');
      def.vx = att.facing * CFG.BEAM_FINISH_VX;
      def.vy = CFG.BEAM_FINISH_VY;
      def.hardSlam = true;
    } else {
      def.setState('hitstun', { timer: 10 });
      def.x += att.facing * CFG.BEAM_PUSH;
    }
    if (def.hp <= 0) this.triggerKO(att, def, game);
  },

  // ── Projectiles, Burst Rounds, Meteors, Grenades, Molotovs ──
  spawnProjectile(owner, kind, game, pad) {
    const f = owner.facing;
    const base = {
      owner,
      slot: owner.slot,
      kind,
      x: owner.x + f * 48,
      y: owner.y - 118,
      vx: f * 18,
      vy: 0,
      grav: 0,
      r: 12,
      dmg: 20,
      life: 110,
      color: owner.char.accent || '#ffd24a',
      arm: 0,
    };

    if (kind === 'bulletart') {
      base.vx = f * CFG.BULLET_SPEED; base.dmg = CFG.BULLET_DMG; base.r = 7; base.color = '#ffe08a';
    } else if (kind === 'pistolround') {
      base.vx = f * CFG.PISTOL_ROUND_SPEED; base.dmg = CFG.PISTOL_ROUND_DMG; base.r = 9; base.crumple = true;
      base.color = '#ffaa66'; playSfx('pistol_shot');
    } else if (kind === 'rifleround') {
      base.vx = f * CFG.RIFLE_ROUND_SPEED; base.dmg = CFG.RIFLE_ROUND_DMG; base.r = 14; base.guardBreak = true;
      base.blast = true; base.y = owner.y - 84; base.color = '#ff5533'; playSfx('rifle_shot');
    } else if (kind === 'climaxbullet') {
      const ang = (Math.random() - 0.5) * 0.45;
      base.vx = f * Math.cos(ang) * 28; base.vy = Math.sin(ang) * 28;
      base.dmg = 14; base.r = 8; base.color = '#ff9866';
    } else if (kind === 'cannon') {
      base.vx = f * CFG.SUPER_SHOT_SPEED; base.dmg = CFG.SUPER_DMG; base.r = 34; base.blast = true;
      base.color = '#5ce1ff'; base.y = owner.y - 110;
    } else if (kind === 'vacuum') {
      base.vx = f * CFG.VACUUM_SPEED; base.dmg = CFG.VACUUM_DMG; base.r = 22; base.pull = CFG.VACUUM_PULL;
      base.color = '#5ce6ff'; playSfx('whoosh_heavy');
    } else if (kind === 'tremor' || kind === 'shockwave') {
      base.vx = f * CFG.TREMOR_SPEED; base.dmg = CFG.TREMOR_DMG; base.r = 24; base.y = CFG.FLOOR_Y - 18;
      base.launcher = true; base.color = '#ffd24a'; playSfx('ground_pop');
    } else if (kind === 'lantern') {
      base.vx = 0; base.x = owner.x + f * 120; base.y = owner.y - 105; base.r = 24;
      base.dmg = CFG.LANTERN_DMG; base.life = CFG.LANTERN_LIFE; base.arm = CFG.LANTERN_ARM;
      base.launcher = true; base.color = '#ffe87a';
    } else if (kind === 'wispdown') {
      base.vx = f * 8; base.vy = 11; base.dmg = CFG.WISP_DMG; base.r = 16; base.color = '#7ae8ff';
    } else if (kind === 'grenade') {
      const cooked = owner.cookFrames || 0;
      base.vx = f * CFG.GRENADE_VX; base.vy = CFG.GRENADE_VY; base.grav = CFG.GRENADE_GRAV;
      base.r = 11; base.dmg = CFG.GRENADE_DMG; base.life = Math.max(8, CFG.GRENADE_FUSE - cooked);
      base.bounces = true; base.aoeR = CFG.GRENADE_RADIUS; base.color = '#6ca84c';
    } else if (kind === 'molotov') {
      let mult = 1;
      if (pad && pad.holdingForward(f)) mult = CFG.MOLOTOV_LONG_MULT;
      else if (pad && pad.holdingBack(f)) mult = CFG.MOLOTOV_SHORT_MULT;
      base.vx = f * CFG.MOLOTOV_VX * mult; base.vy = CFG.MOLOTOV_VY; base.grav = CFG.MOLOTOV_GRAV;
      base.r = 11; base.dmg = CFG.MOLOTOV_DMG; base.color = '#ff6a22';
    } else if (kind === 'rocket') {
      base.vx = f * CFG.ROCKET_VX; base.dmg = CFG.ROCKET_DMG; base.r = 20; base.aoeR = CFG.ROCKET_AOE_R;
      base.aoeDmg = CFG.ROCKET_AOE_DMG; base.blast = true; base.color = '#ff4422';
    }

    this.projectiles.push(base);
  },

  spawnBurstRound(owner, burst, game) {
    const f = owner.facing;
    if (burst.sfx) playSfx(burst.sfx, { vol: 0.72 });
    this.projectiles.push({
      owner,
      slot: owner.slot,
      kind: burst.move || 'uzi',
      x: owner.x + f * (burst.vertical ? 20 : 48),
      y: owner.y - (burst.vertical ? 165 : 115),
      vx: burst.vertical ? f * (burst.driftX || 2) : f * burst.speed,
      vy: burst.vertical ? -burst.speed : (burst.up || 0),
      grav: 0,
      r: 8,
      dmg: 8,
      life: 48,
      launcher: !!burst.vertical,
      color: '#ffd24a',
      arm: 0,
    });
  },

  spawnMeteor(owner, opp, game) {
    const tx = opp ? (opp.x + (Math.random() - 0.5) * 340) : (CFG.WALL_L + 100 + Math.random() * 1000);
    this.projectiles.push({
      owner,
      slot: owner.slot,
      kind: 'meteor',
      x: Math.max(CFG.WALL_L + 60, Math.min(CFG.WALL_R - 60, tx)),
      y: 30,
      vx: owner.facing * 2.5,
      vy: CFG.WRATH_SPEED,
      grav: CFG.WRATH_GRAV,
      r: 22,
      dmg: CFG.WRATH_DMG,
      life: 90,
      aoeR: 85,
      color: '#ffd24a',
      arm: 0,
    });
  },

  spawnImpactNade(owner, index, game) {
    const f = owner.facing;
    this.projectiles.push({
      owner,
      slot: owner.slot,
      kind: 'impactnade',
      x: owner.x + f * 52,
      y: owner.y - 125,
      vx: f * (CFG.IMPACT_NADE_VX + index * CFG.IMPACT_NADE_STEP),
      vy: CFG.IMPACT_NADE_VY,
      grav: CFG.IMPACT_NADE_GRAV,
      r: 12,
      dmg: CFG.IMPACT_NADE_DMG,
      aoeR: CFG.IMPACT_NADE_AOE_R,
      aoeDmg: CFG.IMPACT_NADE_AOE_DMG,
      life: 80,
      color: '#ff7733',
      arm: 0,
    });
  },

  updateProjectiles(p1, p2, p1Pad, p2Pad, game) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.x += pr.vx;
      pr.y += pr.vy;
      pr.vy += pr.grav;
      if (pr.arm > 0) pr.arm--;
      pr.life--;

      const target = pr.slot === 0 ? p2 : p1;
      const targetPad = pr.slot === 0 ? p2Pad : p1Pad;
      const pBox = { x: pr.x - pr.r, y: pr.y - pr.r, w: pr.r * 2, h: pr.r * 2 };

      // Floor interactions (grenade bounce, molotov firepool, impactnade/meteor explode)
      if (pr.y >= CFG.FLOOR_Y - pr.r) {
        if (pr.bounces) {
          pr.y = CFG.FLOOR_Y - pr.r;
          pr.vy = -Math.abs(pr.vy) * CFG.GRENADE_BOUNCE;
          pr.vx *= 0.78;
          playSfx('bounce', { vol: 0.55 });
        } else if (pr.kind === 'molotov') {
          this._spawnFirePool(pr.owner, pr.x);
          this.projectiles.splice(i, 1);
          continue;
        } else if (pr.kind === 'meteor' || pr.kind === 'impactnade') {
          this._explodeAoE(pr, target, game);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      // Fuse expiry (grenade boom!)
      if (pr.life <= 0) {
        if (pr.kind === 'grenade') this._explodeAoE(pr, target, game);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Wall expiry
      if (pr.x < CFG.WALL_L || pr.x > CFG.WALL_R || pr.y < -80) {
        if (pr.kind === 'rocket' || pr.kind === 'impactnade') this._explodeAoE(pr, target, game);
        this.projectiles.splice(i, 1);
        continue;
      }

      // Hit target!
      if (pr.arm <= 0 && target && target.isHurtboxVulnerable() && this.aabb(pBox, target.hurtbox())) {
        const blocking = target.isGrounded() && (target.isActionable() || target.state === 'blockstun') && targetPad.holdingBack(target.facing);
        if (blocking && !pr.guardBreak) {
          const chip = Math.max(1, Math.round(pr.dmg * CFG.CHIP_RATIO));
          target.hp = Math.max(CFG.CHIP_FLOOR, target.hp - chip);
          target.setState('blockstun', { timer: 10 });
          playSfx('block');
          spawnHitSpark(pr.x, pr.y, 'block', 0);
          if (pr.kind === 'pistolround') {
            target.pistolBlocked++;
            if (target.pistolBlocked >= 2) {
              target.pistolBlocked = 0;
              target.setState('crumple', { timer: 24 });
              addCallout(target.x, target.y - 185, 'GUARD CRUSH!', '#ef7a5a', 1.1);
            }
          }
        } else {
          const dmg = Math.round(pr.dmg * (pr.owner.char.dmgMult || 1));
          this.applyDirectDamage(pr.owner, target, dmg, game);
          spawnHitSpark(pr.x, pr.y, dmg >= 40 ? 'heavy' : 'light', Math.sign(pr.vx) >= 0 ? 0 : Math.PI);
          if (pr.kind === 'molotov') this._spawnFirePool(pr.owner, pr.x);
          else if (pr.kind === 'rocket') {
            game.hitstop = CFG.ROCKET_DIRECT_FREEZE;
            game.flash = 10;
            spawnExplosion(pr.x, pr.y, CFG.ROCKET_AOE_R, '#ff4422');
            playSfx('explosion');
            target.setState('launched');
            target.vx = Math.sign(pr.vx || 1) * 18;
            target.vy = -14;
            target.hardSlam = true;
          } else if (pr.kind === 'grenade' || pr.kind === 'impactnade' || pr.kind === 'meteor') {
            spawnExplosion(pr.x, pr.y, pr.aoeR || 100, pr.color);
            playSfx('explosion');
            target.setState('launched');
            target.vx = (target.x >= pr.x ? 1 : -1) * 9;
            target.vy = -12;
          } else if (pr.pull) {
            target.setState('hitstun', { timer: 18 });
            target.vx = (pr.owner.x >= target.x ? 1 : -1) * pr.pull;
            addCallout(target.x, target.y - 175, 'PULLED!', '#5ce6ff', 0.95);
          } else if (pr.crumple && target.isGrounded()) {
            target.setState('crumple', { timer: 26 });
            target.crumpleKind = 'stand';
            playSfx('crumple');
          } else if (pr.blast) {
            target.setState('launched');
            target.vx = Math.sign(pr.vx || 1) * 14;
            target.vy = -11;
            playSfx('explosion');
          } else if (pr.launcher) {
            target.setState('launched');
            target.vx = Math.sign(pr.vx || 1) * 3;
            target.vy = -12;
          } else {
            target.setState('hitstun', { timer: CFG.BULLET_HITSTUN });
          }
          if (target.hp <= 0) this.triggerKO(pr.owner, target, game);
        }
        this.projectiles.splice(i, 1);
      }
    }

    // Update burning Molotov Fire Pools
    for (let i = this.firePools.length - 1; i >= 0; i--) {
      const fp = this.firePools[i];
      fp.life--;
      if (fp.life % 4 === 0) {
        spawnParticles(fp.x + (Math.random() - 0.5) * fp.w, CFG.FLOOR_Y - 6, 2, {
          color: '#ff6622', color2: '#ffd24a', speed: 2.8, grav: -0.15, size: 6, life: 14, glow: true,
        });
      }
      const target = fp.slot === 0 ? p2 : p1;
      if (target && target.isGrounded() && target.hp > 1 && Math.abs(target.x - fp.x) <= fp.w * 0.5) {
        if (++fp.tick >= CFG.FIREPOOL_TICK) {
          fp.tick = 0;
          target.hp = Math.max(1, target.hp - CFG.FIREPOOL_DMG);
          target.hitFlash = 2;
        }
      }
      if (fp.life <= 0) this.firePools.splice(i, 1);
    }
  },

  _spawnFirePool(owner, x) {
    playSfx('glass_break');
    spawnExplosion(x, CFG.FLOOR_Y - 8, 70, '#ff6622');
    this.firePools.push({
      owner,
      slot: owner.slot,
      x: Math.max(CFG.WALL_L + 60, Math.min(CFG.WALL_R - 60, x)),
      w: CFG.FIREPOOL_W,
      life: CFG.FIREPOOL_FRAMES,
      tick: 0,
    });
  },

  _explodeAoE(pr, target, game) {
    const r = pr.aoeR || 110;
    spawnExplosion(pr.x, pr.y, r, pr.color);
    playSfx('explosion');
    shakeCamera(9);
    if (target && target.isHurtboxVulnerable()) {
      const dist = Math.hypot(target.x - pr.x, (target.y - 80) - pr.y);
      if (dist <= r) {
        const dmg = pr.aoeDmg || pr.dmg || 30;
        this.applyDirectDamage(pr.owner, target, dmg, game);
        target.setState('launched');
        target.vx = (target.x >= pr.x ? 1 : -1) * 9;
        target.vy = -12;
        if (target.hp <= 0) this.triggerKO(pr.owner, target, game);
      }
    }
  },

  drawProjectiles(ctx, p1, p2, tick) {
    // Fire pools
    for (const fp of this.firePools) {
      const pulse = 0.7 + Math.sin(tick * 0.3) * 0.25;
      ctx.fillStyle = `rgba(255, 80, 20, ${0.45 * pulse})`;
      ctx.fillRect(Math.round(fp.x - fp.w / 2), CFG.FLOOR_Y - 12, fp.w, 12);
      ctx.fillStyle = `rgba(255, 215, 75, ${0.55 * pulse})`;
      ctx.fillRect(Math.round(fp.x - fp.w * 0.35), CFG.FLOOR_Y - 6, Math.round(fp.w * 0.7), 6);
    }

    // Overdrive Beam visual!
    for (const f of [p1, p2]) {
      if (f && f.state === 'superstart' && f.superKind === 'beam') {
        const sf = f.stateFrame;
        if (sf < CFG.BEAM_CHARGE) {
          const r = 12 + (sf / CFG.BEAM_CHARGE) * 34;
          ctx.fillStyle = '#5ce1ff';
          ctx.fillRect(Math.round(f.x + f.facing * 44 - r), Math.round(f.y - 115 - r), Math.round(r * 2), Math.round(r * 2));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(f.x + f.facing * 44 - r * 0.5), Math.round(f.y - 115 - r * 0.5), Math.round(r), Math.round(r));
        } else if (sf < CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE) {
          const bx = f.facing > 0 ? f.x + 36 : f.x - 36 - CFG.BEAM_LEN;
          const by = f.y - 110;
          const jitter = (tick & 1) ? 8 : -8;
          ctx.fillStyle = 'rgba(79, 195, 247, 0.45)';
          ctx.fillRect(Math.round(bx), Math.round(by - CFG.BEAM_H / 2 + jitter), CFG.BEAM_LEN, CFG.BEAM_H);
          ctx.fillStyle = '#5ce1ff';
          ctx.fillRect(Math.round(bx), Math.round(by - CFG.BEAM_H * 0.32), CFG.BEAM_LEN, Math.round(CFG.BEAM_H * 0.64));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(bx), Math.round(by - CFG.BEAM_H * 0.16), CFG.BEAM_LEN, Math.round(CFG.BEAM_H * 0.32));
        }
      }
    }

    // Projectiles (pixel-aligned crisp blocks + cores)
    for (const pr of this.projectiles) {
      const s = Math.max(6, Math.round((pr.r * 2) / 3) * 3);
      const x = Math.round((pr.x - s / 2) / 3) * 3;
      const y = Math.round((pr.y - s / 2) / 3) * 3;
      ctx.fillStyle = '#090810';
      ctx.fillRect(x - 3, y - 3, s + 6, s + 6);
      ctx.fillStyle = pr.color;
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + 3, y + 3, Math.max(3, s - 6), Math.max(3, s - 6));
    }
  },
};
