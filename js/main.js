// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Main Game Loop, Round Flow & Hotkeys
// Deterministic 60Hz logic accumulator + interpolated pixel render.
// ─────────────────────────────────────────────────────────────
'use strict';

const Game = {
  canvas: null,
  ctx: null,
  p1: null,
  p2: null,
  p1Pad: new Pad(BINDINGS.p1, 0),
  p2Pad: new Pad(BINDINGS.p2, 1),
  ai: new AIController(),

  matchMode: 'arcade', // 'arcade' | 'versus' | 'training'
  p2Mode: 'cpu',       // 'human' | 'idle' | 'block' | 'cpu'
  arenaId: 'alley',
  debugBoxes: false,

  tick: 0,
  roundNumber: 1,
  roundState: 'intro', // 'intro' | 'fight' | 'ko'
  roundTimer: 0,
  koTriggered: false,
  winner: null,
  matchWinner: null,

  hitstop: 0,
  superFreeze: 0,
  superOwner: null,
  koFreeze: 0,
  slowmo: 0,
  flash: 0,
  impactDim: 0,

  banner: '',
  bannerSub: '',
  bannerColor: '#ffd24a',
  bannerTimer: 0,

  init() {
    if (typeof document !== 'undefined') {
      this.canvas = document.getElementById('game');
      if (this.canvas) {
        this.ctx = this.canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;
      }
    }
    this.p1 = new Fighter(0, 390, 1, 'brawler');
    this.p2 = new Fighter(1, CFG.STAGE_W - 390, -1, 'vesper');
  },

  startMatch(p1Char, p2Char, arenaId) {
    this.arenaId = arenaId || 'alley';
    ArenaRenderer.currentId = this.arenaId;
    if (typeof SpriteBank !== 'undefined') {
      SpriteBank.preloadCharacter(p1Char || 'brawler');
      SpriteBank.preloadCharacter(p2Char || 'vesper');
    }
    this.p1 = new Fighter(0, 390, 1, p1Char || 'brawler');
    this.p2 = new Fighter(1, CFG.STAGE_W - 390, -1, p2Char || 'vesper');
    this.p1.roundWins = 0;
    this.p2.roundWins = 0;
    this.roundNumber = 1;
    this.matchWinner = null;
    VFX.reset();
    this.startRound();
    playMusic('fight');
  },

  startRound() {
    this.p1.reset(390, 1);
    this.p2.reset(CFG.STAGE_W - 390, -1);
    this.p1Pad.reset();
    this.p2Pad.reset();
    this.ai.reset();
    Combat.reset();
    Cinematics.reset();
    VFX.clearRound();

    this.koTriggered = false;
    this.winner = null;
    this.hitstop = 0;
    this.superFreeze = 0;
    this.superOwner = null;
    this.koFreeze = 0;
    this.slowmo = 0;
    this.flash = 0;
    this.impactDim = 0;

    if (this.matchMode === 'training') {
      this.roundState = 'fight';
      this.roundTimer = 0;
      this.setBanner('TRAINING LAB', 'KEYS 1-4 DUMMY · 5 FULL METER · 0 HITBOXES', '#4fc3f7', 90);
    } else {
      this.roundState = 'intro';
      this.roundTimer = 76;
      this.setBanner(`ROUND ${this.roundNumber}`, `${this.p1.char.name}  VS  ${this.p2.char.name}`, '#ffd24a', 55);
    }
  },

  setBanner(text, sub, color, duration) {
    this.banner = text;
    this.bannerSub = sub || '';
    this.bannerColor = color || '#ffd24a';
    this.bannerTimer = duration || 60;
  },

  processSystemKeys() {
    while (KeyQueue.length > 0) {
      const code = KeyQueue.shift();

      // Universal audio & visual hotkeys work anywhere
      if (code === 'KeyM') {
        const muted = toggleMute();
        addCallout(CFG.STAGE_W / 2, 130, muted ? 'AUDIO MUTED' : 'AUDIO ON', '#ffd24a', 0.9);
        continue;
      }
      if (code === 'KeyN') {
        const bgm = toggleBgm();
        addCallout(CFG.STAGE_W / 2, 130, bgm ? 'BGM ON' : 'BGM OFF', '#4fc3f7', 0.9);
        continue;
      }
      if (code === 'KeyV') {
        CFG.RETRO.enabled = !CFG.RETRO.enabled;
        addCallout(CFG.STAGE_W / 2, 130, CFG.RETRO.enabled ? 'CRT FILTER ON' : 'CRT FILTER OFF', '#7ee08a', 0.9);
        continue;
      }

      // Route to active menu screen if not playing
      if (Menu.screen !== 'playing') {
        Menu.handleKey(code, this);
        continue;
      }

      // Pause toggle
      if (code === 'Escape' || code === 'KeyP') {
        Menu.cursor = 0;
        Menu.screen = 'pause';
        playSfx('ui_move');
        continue;
      }

      // Original System Hotkeys (1-5, 0, R)
      if (code === 'Digit1') { this.p2Mode = 'human'; addCallout(CFG.STAGE_W / 2, 140, 'P2: HUMAN', '#ef7a5a', 1.0); }
      else if (code === 'Digit2') { this.p2Mode = 'idle'; addCallout(CFG.STAGE_W / 2, 140, 'P2: IDLE DUMMY', '#4fc3f7', 1.0); }
      else if (code === 'Digit3') { this.p2Mode = 'block'; addCallout(CFG.STAGE_W / 2, 140, 'P2: AUTO-BLOCK', '#ffd24a', 1.0); }
      else if (code === 'Digit4') { this.p2Mode = 'cpu'; addCallout(CFG.STAGE_W / 2, 140, 'P2: CPU', '#7ee08a', 1.0); }
      else if (code === 'Digit5') {
        this.p1.meter = CFG.MAX_METER;
        this.p2.meter = CFG.MAX_METER;
        playSfx('meter_ready');
        addCallout(CFG.STAGE_W / 2, 140, 'METERS FULL!', '#ffd24a', 1.0);
      } else if (code === 'Digit0') {
        this.debugBoxes = !this.debugBoxes;
        addCallout(CFG.STAGE_W / 2, 140, this.debugBoxes ? 'HITBOXES ON' : 'HITBOXES OFF', '#4fc3f7', 0.95);
      } else if (code === 'KeyR' && this.matchMode === 'training') {
        this.startRound();
      }
    }
  },

  stepLogic() {
    this.tick++;
    this.processSystemKeys();
    if (Menu.screen !== 'playing') return;

    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.flash > 0) this.flash--;
    if (this.impactDim > 0) this.impactDim--;

    // Always update VFX softly even during slowmo/KO
    updateVfx();

    // Freeze frames (KO blackout, Super freeze, Hitstop) — still poll pads so inputs buffer cleanly!
    const frozen = this.koFreeze > 0 || this.superFreeze > 0 || this.hitstop > 0;
    const p2Src = this.p2Mode === 'human' ? null : this.ai.sample(this.p2, this.p1, this.p2Mode);
    this.p1Pad.poll(null, frozen);
    this.p2Pad.poll(p2Src, frozen);

    if (this.koFreeze > 0) { this.koFreeze--; return; }
    if (this.superFreeze > 0) { this.superFreeze--; return; }
    if (this.hitstop > 0) { this.hitstop--; return; }

    // KO Slow-motion cadence (update sim every 3rd tick)
    if (this.slowmo > 0) {
      this.slowmo--;
      if (this.slowmo % 3 !== 0) return;
    }

    // Round Intro Lockout
    if (this.roundState === 'intro') {
      this.roundTimer--;
      if (this.roundTimer === 20) {
        this.setBanner('FIGHT!!', '', '#ff3b4e', 30);
        playSfx('fight_start');
      }
      if (this.roundTimer <= 0) {
        this.roundState = 'fight';
      }
      return;
    }

    // Active Cinematics Sequencer
    if (Cinematics.isRunning()) {
      Cinematics.update(this.p1Pad, this.p2Pad, this);
      this.p1.clampToStage();
      this.p2.clampToStage();
    } else {
      // Witch Time slows the affected fighter by 50% (skip every other update tick)
      const p1SlowSkip = this.p1.witchSlowTimer > 0 && ((this.tick & 1) === 1);
      const p2SlowSkip = this.p2.witchSlowTimer > 0 && ((this.tick & 1) === 1);
      if (this.p1.witchSlowTimer > 0) this.p1.witchSlowTimer--;
      if (this.p2.witchSlowTimer > 0) this.p2.witchSlowTimer--;

      if (!p1SlowSkip) this.p1.update(this.p1Pad, this.p2, this);
      if (!p2SlowSkip) this.p2.update(this.p2Pad, this.p1, this);

      // Pushbox separation, melee collision & projectile updates
      Combat.resolvePushboxes(this.p1, this.p2);
      Combat.resolveMelee(this.p1, this.p2, this.p1Pad, this.p2Pad, this);
      Combat.updateProjectiles(this.p1, this.p2, this.p1Pad, this.p2Pad, this);
    }

    // Training mode auto-heal after returning to neutral!
    if (this.matchMode === 'training' && !this.koTriggered) {
      for (const f of [this.p1, this.p2]) {
        if (f.isActionable() && f.hp < f.maxHp && f.stateFrame > 45) {
          f.hp = Math.min(f.maxHp, f.hp + 12);
        }
      }
    }

    // KO & Round / Match Progression
    if (this.koTriggered && this.roundState !== 'ko') {
      this.roundState = 'ko';
      this.roundTimer = 115;
    }
    if (this.roundState === 'ko') {
      this.roundTimer--;
      if (this.roundTimer <= 0) {
        if (this.matchMode === 'training') {
          this.startRound();
        } else {
          if (this.winner) this.winner.roundWins++;
          if (this.p1.roundWins >= CFG.ROUNDS_TO_WIN || this.p2.roundWins >= CFG.ROUNDS_TO_WIN) {
            this.matchWinner = this.p1.roundWins >= CFG.ROUNDS_TO_WIN ? this.p1 : this.p2;
            Menu.cursor = 0;
            Menu.screen = 'matchover';
          } else {
            this.roundNumber++;
            this.startRound();
          }
        }
      }
    }
  },

  render(alpha) {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#080912';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);

    if (Menu.screen === 'title' || Menu.screen === 'select' || Menu.screen === 'movelist') {
      Menu.draw(ctx, this);
      HUD.drawRetroPost(ctx);
      ctx.restore();
      return;
    }

    // Camera Shake, Wall-Kick & Dynamic Zoom Transform
    const cam = VFX.camera;
    const sx = (cam.shake ? (Math.random() - 0.5) * cam.shake * 2 : 0) + cam.kickX;
    const sy = (cam.shake ? (Math.random() - 0.5) * cam.shake * 2 : 0) + cam.kickY;

    ctx.save();
    if (cam.zoom > 1.002) {
      ctx.translate(CFG.STAGE_W / 2, CFG.STAGE_H / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-CFG.STAGE_W / 2 + (CFG.STAGE_W / 2 - cam.focusX) * (cam.zoom - 1), -CFG.STAGE_H / 2 + (CFG.STAGE_H / 2 - cam.focusY) * (cam.zoom - 1));
    }
    ctx.translate(Math.round(sx), Math.round(sy));

    // 1. KO Silhouette Blackout OR Pixel-Art Arena
    const koSil = this.koFreeze > 0;
    if (koSil) {
      ctx.fillStyle = '#06060b';
      ctx.fillRect(-40, -40, CFG.STAGE_W + 80, CFG.STAGE_H + 80);
    } else {
      ArenaRenderer.draw(ctx, this.arenaId, this.tick);
      drawVfxDecals(ctx);
    }

    // Cinematic / Super / Impact Dimming Layer
    const dimAlpha = koSil ? 0 : Math.max(
      this.superFreeze > 0 ? 0.58 : 0,
      this.impactDim > 0 ? 0.45 : 0,
      (Cinematics.active && Cinematics.active.dim) || 0
    );
    if (dimAlpha > 0) {
      ctx.fillStyle = `rgba(5, 5, 14, ${dimAlpha})`;
      ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    }

    // 2. Render Interpolated Code-Generated Pixel-Art Fighters
    const interp = (f) => {
      if (!CFG.RENDER_INTERP || Math.hypot(f.x - f.prevX, f.y - f.prevY) > CFG.INTERP_SNAP) {
        return { x: f.x, y: f.y };
      }
      return {
        x: f.prevX + (f.x - f.prevX) * alpha,
        y: f.prevY + (f.y - f.prevY) * alpha,
      };
    };
    const r1 = interp(this.p1);
    const r2 = interp(this.p2);

    // Draw attacker on top for clean visual readability
    const p1Front = MOVE_STATES.has(this.p1.state) || this.p1.state === 'gpmount';
    if (p1Front) {
      PixelArt.drawFighter(ctx, this.p2, this.tick, r2.x, r2.y, { silhouette: koSil });
      PixelArt.drawFighter(ctx, this.p1, this.tick, r1.x, r1.y, { silhouette: koSil });
    } else {
      PixelArt.drawFighter(ctx, this.p1, this.tick, r1.x, r1.y, { silhouette: koSil });
      PixelArt.drawFighter(ctx, this.p2, this.tick, r2.x, r2.y, { silhouette: koSil });
    }

    // 3. Projectiles, Beams, Fire Pools & Front VFX
    if (!koSil) {
      Combat.drawProjectiles(ctx, this.p1, this.p2, this.tick);
      drawVfxFront(ctx);
    }

    ctx.restore(); // end camera transform

    // 4. Screen White Flash
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, this.flash * 0.08)})`;
      ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    }

    // 5. Arcade HUD
    HUD.draw(ctx, this.p1, this.p2, this.p1Pad, this.p2Pad, this);

    // 6. Pause / Post-Match Overlays
    if (Menu.screen === 'pause' || Menu.screen === 'matchover') {
      Menu.draw(ctx, this);
    }

    // 7. Optional CRT Post-Process
    HUD.drawRetroPost(ctx);
    ctx.restore();
  },

  startLoop() {
    if (typeof requestAnimationFrame === 'undefined') return;
    const STEP = 1000 / 60;
    let last = performance.now();
    let acc = 0;

    const frame = (now) => {
      const dt = Math.min(100, Math.max(0, now - last));
      last = now;
      acc += dt;
      while (acc >= STEP) {
        this.stepLogic();
        acc -= STEP;
      }
      this.render(acc / STEP);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    Game.init();
    playMusic('menu');
    Game.startLoop();
  });
}
