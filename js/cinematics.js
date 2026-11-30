// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Unified Glitch-Free Cinematic Sequencer
// Every cinematic owns both fighters cleanly, enforces a strict
// maxFrames safety cap, and guarantees clean release on completion.
// ─────────────────────────────────────────────────────────────
'use strict';

const Cinematics = {
  active: null,

  isRunning() {
    return this.active !== null;
  },

  reset() {
    this.active = null;
  },

  start(kind, att, def, game, opts) {
    if (!att || !def) return;
    // Never nest cinematics — release any prior one cleanly
    if (this.active) this.finish(game, true);

    const o = opts || {};
    const c = {
      kind,
      att,
      def,
      opts: o,
      frame: 0,
      maxFrames: 240,
      hitsDone: 0,
      nextBeat: 0,
      interval: 8,
      startX: def.x,
      startY: def.y,
      attStartX: att.x,
      mash: 0,
      dim: 0,
    };

    att.vx = 0; att.vy = 0;
    def.vx = 0; def.vy = 0;
    att.invuln = 4;
    def.invuln = 4;

    if (kind === 'execution') {
      c.maxFrames = 96;
      c.dim = 0.65;
      att.setState('cinematic');
      def.setState('cinematic');
      def.x = Math.max(CFG.WALL_L + 80, Math.min(CFG.WALL_R - 80, att.x + att.facing * 72));
      def.y = CFG.FLOOR_Y;
      def.facing = -att.facing;
      playSfx('exec_grab');
      addCallout(def.x, def.y - 200, 'EXECUTION!!', '#ff2c42', 1.45);
      pushFeed(att.slot, 'EXECUTION!!', '#ff2c42');
      pulseZoom(1.16, (att.x + def.x) / 2, CFG.FLOOR_Y - 115);
    } else if (kind === 'counter') {
      c.maxFrames = CFG.COUNTER_END + 4;
      c.dim = 0.45;
      att.setState('cinematic');
      def.setState('countered', { timer: CFG.COUNTER_END + 6 });
      att.counterCooldown = CFG.COUNTER_COOLDOWN;
      game.flash = CFG.COUNTER_FLASH;
      playSfx('counter_slip');
      addCallout(att.x, att.y - 195, o.perfectWeave ? 'PERFECT WEAVE!!' : 'COUNTER!!', '#ffd24a', 1.25);
      pushFeed(att.slot, o.perfectWeave ? 'PERFECT WEAVE COUNTER!' : 'COUNTER HIT!', '#ffd24a');
      pulseZoom(1.10, (att.x + def.x) / 2, CFG.FLOOR_Y - 120);
    } else if (kind === 'suplex') {
      c.maxFrames = CFG.SUPLEX_FRAMES + 4;
      att.setState('suplexthrow');
      def.setState('suplexed');
      def.facing = -att.facing;
      playSfx('throw_grab');
      addCallout(att.x, att.y - 190, 'GERMAN SUPLEX!!', '#ffd24a', 1.2);
      pushFeed(att.slot, 'GERMAN SUPLEX!!', att.char.accent);
    } else if (kind === 'groundpound') {
      c.maxFrames = CFG.GP_MOUNT + CFG.GP_FLURRY + CFG.GP_OUT + 4;
      att.setState('gpmount');
      def.setState('gppinned');
      att.x = def.x;
      att.y = CFG.FLOOR_Y;
      att.gpCooldown = CFG.GROUNDPOUND_COOLDOWN;
      playSfx('throw_grab');
      addCallout(def.x, def.y - 140, 'GROUND & POUND!', '#ff7744', 1.1);
      pushFeed(att.slot, 'GROUND & POUND', att.char.accent);
    } else if (kind === 'sawgrab') {
      c.maxFrames = CFG.SAW_GRAB_FRAMES + CFG.SAW_TICKS * CFG.SAW_TICK_EVERY + 18;
      att.setState('sawgrab');
      def.setState('sawgrabbed');
      def.x = Math.max(CFG.WALL_L + 60, Math.min(CFG.WALL_R - 60, att.x + att.facing * 74));
      def.y = CFG.FLOOR_Y;
      def.facing = -att.facing;
      playSfx('chainsaw_rev');
      addCallout(def.x, def.y - 190, 'CHAINSAW RIP!!', '#ff5522', 1.2);
      pushFeed(att.slot, 'CHAINSAW RIP!!', '#ff5522');
    } else if (kind === 'flatliner') {
      c.maxFrames = CFG.FLATLINER_END + 4;
      c.dim = 0.72;
      att.setState('cinematic');
      def.setState('cinematic');
      game.flash = CFG.FLATLINER_FLASH;
      playSfx('flatliner_freeze');
      playSfx('overhand_hit');
      spawnElectricBurst(def.x, def.y - 125, 42);
      addCallout(def.x, def.y - 210, 'THE FLATLINER!!', '#5ce1ff', 1.5);
      pushFeed(att.slot, 'THE FLATLINER!!', '#5ce1ff');
      pulseZoom(1.18, def.x, def.y - 125);
    } else if (kind === 'supercombo' || kind === 'magiccombo' || kind === 'tango') {
      c.dim = kind === 'magiccombo' ? 0.35 : 0.62;
      c.totalHits = kind === 'supercombo' ? CFG.COMBO_HITS : kind === 'tango' ? CFG.TANGO_HITS : CFG.MAGIC_COMBO_HITS;
      c.nextBeat = kind === 'supercombo' ? CFG.COMBO_START_DELAY : kind === 'tango' ? CFG.TANGO_DELAY : CFG.MAGIC_COMBO_DELAY;
      c.interval = kind === 'supercombo' ? CFG.COMBO_START_INTERVAL : kind === 'tango' ? CFG.TANGO_INTERVAL : CFG.MAGIC_COMBO_INTERVAL;
      c.minInterval = kind === 'supercombo' ? CFG.COMBO_MIN_INTERVAL : kind === 'tango' ? 4 : CFG.MAGIC_COMBO_MIN_INTERVAL;
      c.accel = kind === 'supercombo' ? CFG.COMBO_ACCEL : kind === 'tango' ? 0.4 : CFG.MAGIC_COMBO_ACCEL;
      c.radius = kind === 'supercombo' ? CFG.COMBO_RADIUS : kind === 'tango' ? CFG.TANGO_RADIUS : CFG.MAGIC_COMBO_RADIUS;
      c.swordPhase = 0;
      c.maxFrames = 260;
      att.setState('supercombo');
      def.setState('cinematic');
      def.y = Math.min(def.y, CFG.FLOOR_Y - 12);
      const lbl = kind === 'tango' ? 'KILLER TANGO!!' : kind === 'supercombo' ? 'SUPER COMBO!!' : (att.charId === 'giiiooo' ? 'COMBINATION!' : 'AUTO-COMBO!');
      addCallout(def.x, def.y - 195, lbl, att.char.accent, 1.25);
      pushFeed(att.slot, lbl, att.char.accent);
    } else if (kind === 'swordcombo') {
      c.maxFrames = CFG.SWORD_COMBO_WINDUP + CFG.SWORD_COMBO_SWIPES * CFG.SWORD_SWIPE_FRAMES + 10;
      c.dim = 0.48;
      att.setState('swordfinish');
      def.setState('cinematic');
      playSfx('swipe');
      addCallout(def.x, def.y - 190, 'SWORD COMBO!!', '#5ce1ff', 1.25);
      pushFeed(att.slot, 'SWORD COMBO!!', '#5ce1ff');
    } else if (kind === 'slashcombo') {
      const hits = o.hits || 3;
      c.totalHits = hits;
      c.maxFrames = hits * 11 + 16;
      c.dim = 0.35;
      att.setState('supercombo');
      def.setState('cinematic');
      playSfx('knife_combo');
      addCallout(def.x, def.y - 190, o.label || 'SLASH COMBO!', att.char.accent, 1.15);
      pushFeed(att.slot, o.label || 'SLASH COMBO', att.char.accent);
    } else if (kind === 'scissor') {
      c.maxFrames = CFG.SCISSOR_FRAMES + CFG.SCISSOR_HANG + 10;
      att.setState('cinematic');
      def.setState('cinematic');
      att.y = CFG.FLOOR_Y - CFG.SCISSOR_AIR_H;
      def.x = att.x + att.facing * 24;
      def.y = att.y + 18;
      playSfx('throw_grab');
      addCallout(def.x, def.y - 120, 'SCISSOR TAKEDOWN!!', '#ef7a5a', 1.2);
      pushFeed(att.slot, 'SCISSOR TAKEDOWN', '#ef7a5a');
    } else if (kind === 'talon' || kind === 'skytalon') {
      const sky = kind === 'skytalon';
      c.maxFrames = (sky ? CFG.SKYTALON_FRAMES + CFG.SKYTALON_HANG : CFG.TALON_FRAMES + CFG.TALON_HANG) + 10;
      att.setState('cinematic');
      def.setState('cinematic');
      playSfx('throw_grab');
      addCallout(def.x, def.y - 180, sky ? 'SKY TALON!!' : 'TALON SNATCH!!', '#ffd24a', 1.25);
      pushFeed(att.slot, sky ? 'SKY TALON!!' : 'TALON SNATCH!!', '#ffd24a');
    } else if (kind === 'execution3') {
      c.maxFrames = CFG.EXEC3_DELAY + CFG.EXEC3_INTERVAL * 3 + 12;
      c.dim = 0.5;
      att.setState('cinematic');
      def.setState('cinematic');
      att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, def.x - att.facing * CFG.EXEC3_STEPBACK));
      playSfx('dash');
      addCallout(def.x, def.y - 190, 'EXECUTION!!', '#ef7a5a', 1.25);
      pushFeed(att.slot, '3-SHOT EXECUTION', '#ef7a5a');
    } else if (kind === 'skeet') {
      c.maxFrames = CFG.SKEET_BLAST_FRAME + 16;
      c.dim = 0.45;
      att.setState('cinematic');
      def.setState('cinematic');
      addCallout(def.x, def.y - 190, 'SKEET!!', '#ef7a5a', 1.25);
      pushFeed(att.slot, 'SKEET!!', '#ef7a5a');
    } else if (kind === 'kickfollow') {
      c.maxFrames = CFG.KICKFOLLOW_WINDUP + 8;
      att.setState('cinematic');
      def.setState('cinematic');
      addCallout(def.x, def.y - 180, o.label || 'HEEL DROP!', '#ef7a5a', 1.05);
    } else if (kind === 'kebab') {
      c.maxFrames = CFG.KEBAB_CARRY_FRAMES + 18;
      c.dim = 0.42;
      att.setState('cinematic');
      def.setState('cinematic');
      playSfx('stab_heavy');
      addCallout(def.x, def.y - 190, o.label || 'SHISH KEBAB!!', att.char.accent, 1.25);
      pushFeed(att.slot, o.label || 'SHISH KEBAB!!', att.char.accent);
    }

    this.active = c;
  },

  update(p1Pad, p2Pad, game) {
    const c = this.active;
    if (!c) return false;
    c.frame++;

    const att = c.att;
    const def = c.def;
    const defPad = def.slot === 0 ? p1Pad : p2Pad;
    const attPad = att.slot === 0 ? p1Pad : p2Pad;

    // Hard safety guard: never allow any cinematic to hang forever
    if (c.frame > c.maxFrames) {
      this.finish(game, true);
      return false;
    }

    // Keep both fighters alive inside cinematic until release
    att.invuln = 4;
    def.invuln = 4;

    if (c.kind === 'execution') {
      if (c.frame === 22 || c.frame === 38 || c.frame === 54) {
        playSfx('exec_punch');
        def.hitFlash = 3;
        def.hitVib = 4;
        spawnHitSpark(def.x, def.y - 115, 'heavy', att.facing > 0 ? 0 : Math.PI);
        spawnBlood(def.x, def.y - 115, 14, att.facing > 0 ? 0 : Math.PI, 1.5);
        shakeCamera(7, att.facing * 5, 0);
      }
      if (c.frame === 72) playSfx('exec_riser');
      if (c.frame === 84) {
        playSfx('exec_blast');
        def.hp = 0;
        spawnExplosion(def.x, def.y - 110, 150, '#ff2c42');
        spawnBlood(def.x, def.y - 110, 34, att.facing > 0 ? 0 : Math.PI, 2.5);
        game.flash = 12;
        shakeCamera(16, att.facing * 14, -4);
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * 26;
        def.vy = -12;
        def.noTech = true;
        Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'counter') {
      if (c.frame === CFG.COUNTER_SLIP) {
        att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, def.x - att.facing * 72));
      }
      if (c.frame === CFG.COUNTER_IMPACT) {
        const baseDmg = (c.opts.move && c.opts.move.damage) || 35;
        const dmg = Math.round((baseDmg * CFG.COUNTER_DMG_MULT + CFG.COUNTER_BONUS) * (att.char.dmgMult || 1));
        Combat.applyDirectDamage(att, def, dmg, game);
        playSfx('counter_hit');
        spawnHitSpark(def.x, def.y - 115, 'heavy', att.facing > 0 ? 0 : Math.PI);
        spawnBlood(def.x, def.y - 115, 18, att.facing > 0 ? 0 : Math.PI, 1.7);
        shakeCamera(11, att.facing * 8, -3);
        game.flash = 6;
      }
      if (c.frame >= CFG.COUNTER_END) {
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * CFG.COUNTER_LAUNCH_VX;
        def.vy = CFG.COUNTER_LAUNCH_VY;
        def.hardSlam = true;
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'suplex') {
      if (c.frame <= CFG.SUPLEX_TECH_WINDOW && defPad && defPad.buffered('punch') && defPad.buffered('kick')) {
        defPad.consume('punch'); defPad.consume('kick');
        this.finish(game, false);
        att.vx = -att.facing * CFG.THROW_TECH_PUSHBACK;
        def.vx = att.facing * CFG.THROW_TECH_PUSHBACK;
        playSfx('tech');
        addCallout((att.x + def.x) / 2, att.y - 180, 'SUPLEX TECH!', '#5ce1ff', 1.1);
        return false;
      }
      const t = Math.min(1, c.frame / CFG.SUPLEX_FRAMES);
      const sx = att.x + att.facing * 56;
      const ex = Math.max(CFG.WALL_L + 36, Math.min(CFG.WALL_R - 36, att.x - att.facing * CFG.SUPLEX_BACK_DIST));
      def.x = sx + (ex - sx) * t;
      def.y = CFG.FLOOR_Y - Math.sin(t * Math.PI) * CFG.SUPLEX_ARC_H;
      if (c.frame >= CFG.SUPLEX_FRAMES) {
        const dmg = Math.round(CFG.SUPLEX_DMG * (att.char.throwDmgMult || 1));
        Combat.applyDirectDamage(att, def, dmg, game);
        playSfx('hard_slam');
        shakeCamera(13, 0, 8);
        spawnBlood(def.x, CFG.FLOOR_Y - 10, 24, -Math.PI / 2, 2.0);
        spawnDust(def.x, CFG.FLOOR_Y, 18);
        addDecal('blood', def.x, CFG.FLOOR_Y, 34);
        att.facing = -att.facing;
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * 4;
        def.vy = -12;
        def.hardSlam = true;
        def.noTech = true;
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'groundpound') {
      // Victim can mash out early!
      if (defPad) {
        const m = defPad.freshMashCount();
        if (m > 0) c.mash += m * CFG.CLINCH_MASH_PER_PRESS;
      }
      if (c.mash >= CFG.GP_ESCAPE_THRESHOLD && c.frame > CFG.GP_MOUNT) {
        this.finish(game, false);
        att.vx = -att.facing * 8;
        def.setState('kipup', { timer: CFG.KIPUP_FRAMES });
        def.invuln = CFG.KIPUP_INVULN;
        playSfx('tech');
        addCallout(def.x, def.y - 160, 'SHOVED OFF!', '#5ce1ff', 1.0);
        return false;
      }
      const flurryStart = CFG.GP_MOUNT;
      const flurryEnd = CFG.GP_MOUNT + CFG.GP_FLURRY;
      if (c.frame >= flurryStart && c.frame < flurryEnd && (c.frame - flurryStart) % CFG.GP_BEAT === 0) {
        Combat.applyDirectDamage(att, def, CFG.GROUNDPOUND_DMG_PER_HIT, game);
        def.stamina = Math.max(0, def.stamina - CFG.GROUNDPOUND_DRAIN_PER_HIT);
        playSfx('body_blow');
        spawnHitSpark(def.x, CFG.FLOOR_Y - 24, 'heavy', -Math.PI / 2);
        spawnBlood(def.x, CFG.FLOOR_Y - 18, 10, -Math.PI / 2, 1.2);
        shakeCamera(7, 0, 4);
        if (def.hp <= 0) {
          this.finish(game, false);
          Combat.triggerKO(att, def, game);
          return false;
        }
      }
      if (c.frame >= flurryEnd + CFG.GP_OUT) {
        this.finish(game, false);
        def.setState('downed', { timer: Math.round(CFG.KNOCKDOWN_FRAMES * 0.75) });
        return false;
      }
      return true;
    }

    if (c.kind === 'sawgrab') {
      if (defPad) {
        const m = defPad.freshMashCount();
        if (m > 0) c.mash += m * CFG.CLINCH_MASH_PER_PRESS;
      }
      if (c.mash >= CFG.SAW_ESCAPE_THRESHOLD && c.frame > CFG.SAW_GRAB_FRAMES) {
        this.finish(game, false);
        att.vx = -att.facing * 8;
        def.vx = att.facing * 8;
        playSfx('clinch_break');
        addCallout(def.x, def.y - 175, 'BROKE FREE!', '#5ce1ff', 1.0);
        return false;
      }
      if (c.frame >= CFG.SAW_GRAB_FRAMES && c.hitsDone < CFG.SAW_TICKS) {
        if ((c.frame - CFG.SAW_GRAB_FRAMES) % CFG.SAW_TICK_EVERY === 0) {
          c.hitsDone++;
          Combat.applyDirectDamage(att, def, Math.round(CFG.SAW_TICK_DMG * (att.char.dmgMult || 1)), game);
          playSfx('stab_heavy');
          spawnBlood(def.x, def.y - 105, 12, att.facing > 0 ? 0 : Math.PI, 1.4);
          spawnHitSpark(def.x, def.y - 105, 'heavy', 0);
          shakeCamera(6);
          if (def.hp <= 0) {
            this.finish(game, false);
            Combat.triggerKO(att, def, game);
            return false;
          }
        }
      }
      if (c.frame >= CFG.SAW_GRAB_FRAMES + CFG.SAW_TICKS * CFG.SAW_TICK_EVERY + 6) {
        const sideSwitch = attPad && attPad.holdingBack(att.facing);
        const throwDir = sideSwitch ? -att.facing : att.facing;
        if (sideSwitch) att.facing = -att.facing;
        this.finish(game, false);
        def.setState('launched');
        def.vx = throwDir * CFG.SAW_HURL_VX;
        def.vy = CFG.SAW_HURL_VY;
        playSfx('throw_slam');
        return false;
      }
      return true;
    }

    if (c.kind === 'flatliner') {
      if (c.frame === CFG.FLATLINER_FREEZE) {
        playSfx('flatliner_hit');
        spawnBlood(def.x, def.y - 125, 32, att.facing > 0 ? 0 : Math.PI, 2.2);
        def.setState('crumple', { timer: CFG.FLATLINER_CRUMPLE + 4 });
        def.crumpleKind = 'kneel';
        shakeCamera(14);
      }
      if (c.frame >= CFG.FLATLINER_END) {
        def.hp = 0;
        game.slowmo = CFG.FLATLINER_SLOWMO;
        playSfx('flatliner_ko');
        this.finish(game, false);
        Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'supercombo' || c.kind === 'magiccombo' || c.kind === 'tango') {
      if (c.hitsDone < c.totalHits) {
        if (c.frame >= c.nextBeat) {
          c.hitsDone++;
          c.interval = Math.max(c.minInterval, c.interval - c.accel);
          c.nextBeat = c.frame + Math.round(c.interval);
          // Teleport orbit around victim!
          const side = (c.hitsDone % 2 === 0) ? 1 : -1;
          att.x = Math.max(CFG.WALL_L + 36, Math.min(CFG.WALL_R - 36, def.x + side * c.radius * 0.72));
          att.facing = def.x >= att.x ? 1 : -1;
          att.y = Math.min(CFG.FLOOR_Y, def.y - (c.hitsDone % 3) * 18);
          const dmg = c.kind === 'magiccombo' ? CFG.MAGIC_COMBO_DMG : (c.kind === 'tango' ? 38 : 22);
          Combat.applyDirectDamage(att, def, dmg, game);
          playSfx(c.kind === 'tango' ? 'slash_combo_1' : 'hit_med');
          spawnHitSpark(def.x, def.y - 110, 'heavy', att.facing > 0 ? 0 : Math.PI);
          spawnSlash(def.x, def.y - 110, att.facing, c.hitsDone % 2 ? 'arc' : 'up', att.char.accent);
          shakeCamera(5);
        }
        return true;
      }

      // Super Combo 3-swipe sword finisher!
      if (c.kind === 'supercombo') {
        if (c.swordPhase === 0) {
          c.swordPhase = 1;
          c.swordStart = c.frame;
          att.setState('swordfinish');
          att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, def.x - att.facing * 84));
          att.y = CFG.FLOOR_Y;
          def.y = CFG.FLOOR_Y;
          playSfx('swipe');
        }
        const sf = c.frame - c.swordStart;
        if (sf === CFG.SWORD_WINDUP || sf === CFG.SWORD_WINDUP + CFG.SWORD_SWIPE_FRAMES || sf === CFG.SWORD_WINDUP + CFG.SWORD_SWIPE_FRAMES * 2) {
          Combat.applyDirectDamage(att, def, 68, game);
          playSfx('stab_heavy');
          spawnSlash(def.x, def.y - 115, att.facing, 'wide', '#5ce1ff');
          spawnBlood(def.x, def.y - 115, 22, att.facing > 0 ? 0 : Math.PI, 2.0);
          shakeCamera(11, att.facing * 8, 0);
          game.flash = 4;
        }
        if (sf >= CFG.SWORD_WINDUP + CFG.SWORD_SWIPE_FRAMES * 3 + 8) {
          this.finish(game, false);
          if (def.hp <= 0) {
            def.headless = true;
            spawnGibHead(def.x, def.y - 145, att.facing * 11, def.charId);
            Combat.triggerKO(att, def, game);
          } else {
            Combat.applySideSpike(att, def, game);
          }
          return false;
        }
        return true;
      }

      // Killer Tango dual-pistol side-spike finisher!
      if (c.kind === 'tango') {
        playSfx('shotgun_blast');
        Combat.applyDirectDamage(att, def, 70, game);
        this.finish(game, false);
        Combat.applySideSpike(att, def, game);
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }

      // Magic Combo / GIIIOOO Combination ends standing + opens followup window!
      this.finish(game, false);
      att.y = CFG.FLOOR_Y;
      def.y = CFG.FLOOR_Y;
      if (def.hp <= 0) {
        Combat.triggerKO(att, def, game);
      } else {
        def.setState('hitstun', { timer: CFG.MAGIC_COMBO_END_HITSTUN });
        if (att.charId === 'brawler') att.swordFollowupTimer = CFG.SWORD_FOLLOWUP_WINDOW;
        if (att.charId === 'giiiooo') att.haymakerFollowupTimer = CFG.SWORD_FOLLOWUP_WINDOW;
      }
      return false;
    }

    if (c.kind === 'swordcombo') {
      if (c.frame === CFG.SWORD_COMBO_WINDUP || c.frame === CFG.SWORD_COMBO_WINDUP + CFG.SWORD_SWIPE_FRAMES) {
        Combat.applyDirectDamage(att, def, CFG.SWORD_COMBO_DMG, game);
        playSfx('slash_combo_2');
        spawnSlash(def.x, def.y - 115, att.facing, 'wide', '#5ce1ff');
        spawnBlood(def.x, def.y - 115, 16, att.facing > 0 ? 0 : Math.PI, 1.5);
        shakeCamera(8);
      }
      if (c.frame >= CFG.SWORD_COMBO_WINDUP + CFG.SWORD_SWIPE_FRAMES * 2) {
        this.finish(game, false);
        Combat.applySideSpike(att, def, game);
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'slashcombo') {
      const hits = c.totalHits || 3;
      if (c.frame % 9 === 5 && c.hitsDone < hits) {
        c.hitsDone++;
        const dmg = Math.round(24 * (att.char.dmgMult || 1));
        Combat.applyDirectDamage(att, def, dmg, game);
        playSfx('slash_combo_' + ((c.hitsDone % 3) + 1));
        spawnSlash(def.x, def.y - 110, att.facing, c.hitsDone === hits ? 'up' : 'arc', '#ef7a5a');
        spawnBlood(def.x, def.y - 110, 10, att.facing > 0 ? 0 : Math.PI, 1.2);
        shakeCamera(5);
      }
      if (c.frame >= hits * 9 + 10) {
        const launchVy = c.opts.launchVy || -14;
        const overhead = !!c.opts.overhead;
        this.finish(game, false);
        def.setState('launched');
        def.vx = overhead ? 0 : att.facing * 4.5;
        def.vy = launchVy;
        if (overhead) def.x = att.x + att.facing * 26;
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'scissor') {
      if (c.frame === CFG.SCISSOR_FRAMES) {
        Combat.applyDirectDamage(att, def, Math.round(CFG.SCISSOR_DMG * (att.char.dmgMult || 1)), game);
        playSfx('spike');
        shakeCamera(10, 0, 7);
        def.setState('launched');
        def.vx = att.facing * 4;
        def.vy = CFG.SCISSOR_SPIKE_VY;
        def.hardSlam = true;
        def.noTech = true;
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
      }
      if (c.frame >= CFG.SCISSOR_FRAMES + CFG.SCISSOR_HANG) {
        this.finish(game, false, true);
        att.setState('air');
        att.vy = -2;
        return false;
      }
      return true;
    }

    if (c.kind === 'talon' || c.kind === 'skytalon') {
      const sky = c.kind === 'skytalon';
      const liftF = sky ? CFG.SKYTALON_FRAMES : CFG.TALON_FRAMES;
      const hangF = sky ? CFG.SKYTALON_HANG : CFG.TALON_HANG;
      const t = Math.min(1, c.frame / liftF);
      const liftH = sky ? CFG.SKYTALON_GRIP_H : CFG.TALON_LIFT_H;
      if (c.frame <= liftF) {
        if (sky) att.y = CFG.FLOOR_Y - CFG.SKYTALON_AIR_H;
        def.x = att.x + att.facing * 38;
        def.y = CFG.FLOOR_Y - t * liftH;
      }
      if (c.frame >= liftF + hangF) {
        const dmg = sky ? CFG.SKYTALON_DMG : CFG.TALON_DMG;
        Combat.applyDirectDamage(att, def, dmg, game);
        playSfx('hard_slam');
        shakeCamera(12, 0, 8);
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * 3;
        def.vy = CFG.TALON_SPIKE_VY;
        def.hardSlam = true;
        def.noTech = true;
        if (sky) { att.setState('air'); att.vy = 0; }
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'execution3') {
      const s1 = CFG.EXEC3_DELAY;
      const s2 = s1 + CFG.EXEC3_INTERVAL;
      const s3 = s2 + CFG.EXEC3_INTERVAL;
      if (c.frame === s1 || c.frame === s2 || c.frame === s3) {
        Combat.applyDirectDamage(att, def, CFG.EXEC3_DMG, game);
        playSfx('pistol_shot');
        spawnHitSpark(def.x, def.y - 115, 'heavy', att.facing > 0 ? 0 : Math.PI);
        spawnBlood(def.x, def.y - 115, 12, att.facing > 0 ? 0 : Math.PI, 1.4);
        shakeCamera(7, att.facing * 4, 0);
        if (c.frame === s3) {
          this.finish(game, false);
          Combat.applySideSpike(att, def, game);
          if (def.hp <= 0) Combat.triggerKO(att, def, game);
          return false;
        }
      }
      return true;
    }

    if (c.kind === 'skeet') {
      if (c.frame === CFG.SKEET_KICK_FRAME) {
        Combat.applyDirectDamage(att, def, CFG.SKEET_KICK_DMG, game);
        playSfx('hit_heavy');
        def.y = CFG.FLOOR_Y - CFG.SKEET_AIR_H0;
      } else if (c.frame > CFG.SKEET_KICK_FRAME && c.frame < CFG.SKEET_BLAST_FRAME) {
        def.y = Math.max(120, def.y - CFG.SKEET_RISE);
        def.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, def.x + att.facing * 4.5));
      } else if (c.frame === CFG.SKEET_BLAST_FRAME) {
        Combat.applyDirectDamage(att, def, CFG.SKEET_BLAST_DMG, game);
        playSfx('shotgun_blast');
        spawnShell(att.x, att.y - 135, att.facing, 'shotgun');
        spawnBlood(def.x, def.y - 100, 26, att.facing > 0 ? 0 : Math.PI, 2.0);
        shakeCamera(11, -att.facing * 6, 0);
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * CFG.SKEET_BLAST_VX;
        def.vy = CFG.SKEET_BLAST_VY;
        if (def.hp <= 0) {
          def.headless = true;
          spawnGibHead(def.x, def.y - 120, att.facing * 12, def.charId);
          Combat.triggerKO(att, def, game);
        }
        return false;
      }
      return true;
    }

    if (c.kind === 'kickfollow') {
      if (c.frame >= CFG.KICKFOLLOW_WINDUP) {
        const dmg = Math.round((c.opts.dmg || 26) * (att.char.dmgMult || 1));
        Combat.applyDirectDamage(att, def, dmg, game);
        playSfx('spike');
        spawnHitSpark(def.x, def.y - 95, 'heavy', 0);
        shakeCamera(8, 0, 5);
        this.finish(game, false);
        def.setState('launched');
        def.vx = att.facing * 3.5;
        def.vy = CFG.AXEKICK_SPIKE_VY;
        def.hardSlam = true;
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    if (c.kind === 'kebab') {
      const targetWall = att.facing > 0 ? CFG.WALL_R - 34 : CFG.WALL_L + 34;
      const t = Math.min(1, c.frame / CFG.KEBAB_CARRY_FRAMES);
      def.x = c.startX + (targetWall - c.startX) * t;
      att.x = Math.max(CFG.WALL_L + 34, Math.min(CFG.WALL_R - 34, def.x - att.facing * CFG.KEBAB_REACH));
      def.y = CFG.FLOOR_Y - 24;
      if (c.frame >= CFG.KEBAB_CARRY_FRAMES) {
        Combat.applyDirectDamage(att, def, CFG.KEBAB_DMG, game);
        playSfx('wall_splat');
        addDecal('wallcrack', targetWall, def.y - 80, 34);
        addDecal('wallblood', targetWall, def.y - 80, 28);
        spawnBlood(def.x, def.y - 100, 22, att.facing > 0 ? 0 : Math.PI, 1.8);
        shakeCamera(11, -att.facing * 8, 0);
        this.finish(game, false);
        def.setState('wallsplat', { timer: CFG.WALLSPLAT_FRAMES });
        if (def.hp <= 0) Combat.triggerKO(att, def, game);
        return false;
      }
      return true;
    }

    return true;
  },

  finish(game, forced, keepDefState) {
    const c = this.active;
    if (!c) return;
    this.active = null;
    if (c.att && (CINEMATIC_STATES.has(c.att.state) || c.att.state === 'cinematic')) {
      c.att.setState('idle');
    }
    if (!keepDefState && c.def && (forced || c.def.state === 'cinematic' || c.def.state === 'suplexed' || c.def.state === 'gppinned' || c.def.state === 'sawgrabbed')) {
      c.def.setState('idle');
    }
  },
};
