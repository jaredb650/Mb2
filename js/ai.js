// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Character-Aware CPU AI & Dummy Drivers
// Supports modes: 'human' | 'idle' | 'block' | 'cpu'
// 3 difficulty levels: 'STREET' | 'BRUTAL' | 'MINDLESS'
// ─────────────────────────────────────────────────────────────
'use strict';

class AIController {
  constructor() {
    this.level = 1; // 0 = STREET, 1 = BRUTAL, 2 = MINDLESS
    this.plan = null;
    this.planTimer = 0;
    this.thinkCooldown = 0;
    this.blockTimer = 0;
    this.crouchBlock = false;
    this.tapToggle = false;
  }

  reset() {
    this.plan = null;
    this.planTimer = 0;
    this.thinkCooldown = 0;
    this.blockTimer = 0;
    this.crouchBlock = false;
  }

  sample(me, opp, mode) {
    const out = { left: false, right: false, down: false, up: false, punch: false, kick: false, jump: false, superBtn: false };
    if (mode === 'idle' || !me || !opp) return out;

    const fwdKey = me.facing > 0 ? 'right' : 'left';
    const backKey = me.facing > 0 ? 'left' : 'right';

    // Auto-block dummy mode
    if (mode === 'block') {
      out[backKey] = true;
      if (opp.move && opp.move.guard === 'low') out.down = true;
      return out;
    }

    if (mode !== 'cpu') return out;

    const dist = Math.abs(opp.x - me.x);
    const aggro = [0.45, 0.72, 0.94][this.level] || 0.72;
    const reactBlock = [0.35, 0.65, 0.86][this.level] || 0.65;

    // 1. Mash out of clinch / ground & pound / chainsaw rip
    if (me.state === 'clinched' || me.state === 'gppinned' || me.state === 'sawgrabbed') {
      this.tapToggle = !this.tapToggle;
      if (this.tapToggle && Math.random() < aggro) {
        out.punch = true;
        out.kick = true;
      }
      return out;
    }

    // 2. Tech knockdown landings on higher difficulty
    if (me.state === 'launched' && me.vy > 4 && me.y > CFG.FLOOR_Y - 30 && Math.random() < aggro * 0.45) {
      out.jump = true;
      return out;
    }

    // 3. Reactive defense when opponent is attacking nearby
    if (this.blockTimer > 0) {
      this.blockTimer--;
      out[backKey] = true;
      if (this.crouchBlock) out.down = true;
      return out;
    }
    if (opp.state === 'attack' && opp.move && dist < 240 && me.isActionable() && Math.random() < reactBlock * 0.25) {
      this.blockTimer = 10 + Math.floor(Math.random() * 10);
      this.crouchBlock = opp.move.guard === 'low';
      out[backKey] = true;
      if (this.crouchBlock) out.down = true;
      return out;
    }

    // 4. Execute active multi-step combo / action plan
    if (this.plan && this.plan.length > 0) {
      if (this.planTimer > 0) {
        this.planTimer--;
        return out;
      }
      const step = this.plan.shift();
      this.planTimer = step.wait || 6;
      if (step.dir === 'fwd') out[fwdKey] = true;
      else if (step.dir === 'back') out[backKey] = true;
      else if (step.dir === 'up') out.up = true;
      else if (step.dir === 'down') out.down = true;
      if (step.btn === 'P') out.punch = true;
      else if (step.btn === 'K') out.kick = true;
      else if (step.btn === 'PK') { out.punch = true; out.kick = true; }
      else if (step.btn === 'J') out.jump = true;
      else if (step.btn === 'S') out.superBtn = true;
      return out;
    }

    // 5. Mid-air combat
    if (me.state === 'air') {
      out[fwdKey] = dist > 90;
      if (dist < 130 && me.y > CFG.FLOOR_Y - 170) {
        if (Math.random() < 0.5) out.punch = true;
        else { out.down = true; out.kick = true; }
      }
      return out;
    }

    // 6. Clinch offense
    if (me.state === 'clinch') {
      if (Math.random() < 0.2) { out.up = true; out.punch = true; out.kick = true; }
      else if (Math.random() < 0.5) out.punch = true;
      else out.kick = true;
      return out;
    }

    // 7. Wait for think timer (walk toward optimal range in the meantime)
    if (this.thinkCooldown > 0) {
      this.thinkCooldown--;
      const ideal = me.charId === 'xamora' ? 210 : (me.charId === 'blackwill' ? 140 : 105);
      if (dist > ideal + 25) out[fwdKey] = true;
      else if (dist < ideal - 45 && Math.random() < 0.5) out[backKey] = true;
      return out;
    }

    this.thinkCooldown = Math.round((16 - this.level * 5) + Math.random() * 14);

    // 8. Opportunistic Execution / Ground & Pound / OTG!
    if (opp.state === 'gassed' && opp.hp <= opp.maxHp * CFG.EXECUTE_HP_FRAC && dist <= CFG.EXECUTE_RANGE) {
      out.punch = true; out.kick = true;
      return out;
    }
    if (opp.state === 'downed' && dist <= 130) {
      if (Math.random() < 0.55) { out.punch = true; out.kick = true; }
      else { out[fwdKey] = true; out.kick = true; }
      return out;
    }

    // 9. Pop Super when meter is full!
    if (me.meter >= CFG.SUPER_COST && Math.random() < 0.35 * aggro) {
      const r = Math.random();
      if (me.charId === 'brawler') {
        this.plan = [{ dir: dist < 170 ? 'back' : (r < 0.5 ? 'fwd' : ''), btn: 'S', wait: 8 }];
      } else if (me.charId === 'vesper') {
        this.plan = [{ dir: dist < 190 ? 'fwd' : '', btn: 'S', wait: 8 }];
      } else {
        this.plan = [{ dir: '', btn: 'S', wait: 8 }];
      }
      return out;
    }

    // 10. Anti-air if opponent jumps in
    if (!opp.isGrounded() && dist < 160 && Math.random() < aggro * 0.7) {
      out.up = true;
      out.punch = me.charId !== 'xamora';
      out.kick = me.charId === 'xamora';
      return out;
    }

    // 11. Character-Specific Offense Plans!
    const cid = me.charId;
    const roll = Math.random();

    if (cid === 'brawler') {
      if (dist < 125) {
        if (roll < 0.28) this.plan = [{ btn: 'P', wait: 4 }, { btn: 'P', wait: 4 }, { btn: 'P', wait: 4 }, { btn: 'P', wait: 10 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else if (roll < 0.52) this.plan = [{ btn: 'P', wait: 4 }, { dir: 'fwd', btn: 'P', wait: 6 }, { dir: 'up', btn: 'P', wait: 7 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else if (roll < 0.72) this.plan = [{ dir: 'down', btn: 'P', wait: 5 }, { dir: 'down', btn: 'P', wait: 8 }, { dir: 'down', btn: 'K', wait: 8 }];
        else if (roll < 0.88) this.plan = [{ btn: 'K', wait: 6 }, { btn: 'K', wait: 8 }, { dir: 'up', btn: 'K', wait: 8 }];
        else this.plan = [{ btn: 'PK', wait: 8 }];
      } else if (dist < 250) {
        if (roll < 0.45) this.plan = [{ dir: 'fwd', btn: 'K', wait: 7 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else this.plan = [{ dir: 'back', btn: 'P', wait: 10 }, { dir: 'fwd', btn: 'P', wait: 10 }];
      } else {
        out[fwdKey] = true;
      }
    } else if (cid === 'vesper') {
      if (dist < 135) {
        if (roll < 0.34) this.plan = [{ btn: 'P', wait: 4 }, { btn: 'P', wait: 6 }, { dir: 'fwd', btn: 'P', wait: 8 }];
        else if (roll < 0.65) this.plan = [{ btn: 'P', wait: 4 }, { dir: 'fwd', btn: 'P', wait: 6 }, { dir: 'up', btn: 'P', wait: 9 }];
        else if (roll < 0.85) this.plan = [{ dir: 'fwd', btn: 'P', wait: 6 }, { dir: 'down', btn: 'P', wait: 6 }, { dir: 'back', btn: 'P', wait: 10 }];
        else this.plan = [{ btn: 'K', wait: 6 }, { dir: 'down', btn: 'K', wait: 10 }];
      } else if (dist < 290) {
        if (roll < 0.45) this.plan = [{ dir: 'back', btn: 'P', wait: 10 }];
        else if (roll < 0.75) this.plan = [{ dir: 'back', btn: 'K', wait: 12 }];
        else this.plan = [{ dir: 'down', btn: 'K', wait: 12 }];
      } else {
        this.plan = [{ dir: 'fwd', btn: 'J', wait: 8 }, { dir: 'fwd', btn: 'P', wait: 8 }];
      }
    } else if (cid === 'xamora') {
      if (dist < 175) {
        if (roll < 0.32) this.plan = [{ btn: 'PK', wait: 10 }];
        else if (roll < 0.64) this.plan = [{ btn: 'P', wait: 8 }, { btn: 'P', wait: 9 }, { btn: 'P', wait: 12 }];
        else if (roll < 0.84) this.plan = [{ dir: 'back', btn: 'P', wait: 14 }];
        else this.plan = [{ dir: 'up', btn: 'P', wait: 10 }];
      } else if (dist < 330) {
        if (roll < 0.35) this.plan = [{ dir: 'fwd', btn: 'P', wait: 12 }];
        else if (roll < 0.65) this.plan = [{ btn: 'K', wait: 12 }];
        else if (roll < 0.85) this.plan = [{ dir: 'down', btn: 'K', wait: 12 }];
        else this.plan = [{ dir: 'fwd', btn: 'K', wait: 12 }];
      } else {
        this.plan = [{ btn: 'K', wait: 12 }];
      }
    } else if (cid === 'giiiooo') {
      if (dist < 115) {
        if (roll < 0.32) this.plan = [{ btn: 'P', wait: 3 }, { btn: 'P', wait: 3 }, { dir: 'fwd', btn: 'P', wait: 6 }, { dir: 'fwd', btn: 'P', wait: 8 }];
        else if (roll < 0.62) this.plan = [{ dir: 'down', btn: 'P', wait: 5 }, { dir: 'fwd', btn: 'P', wait: 18 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else if (roll < 0.85) this.plan = [{ btn: 'K', wait: 4 }, { btn: 'K', wait: 5 }, { btn: 'K', wait: 9 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else this.plan = [{ dir: 'fwd', btn: 'K', wait: 5 }, { dir: 'fwd', btn: 'P', wait: 8 }];
      } else {
        out[fwdKey] = true;
        if (Math.random() < 0.25) out.jump = true;
      }
    } else if (cid === 'blackwill') {
      if (dist < 165) {
        if (roll < 0.3) this.plan = [{ btn: 'PK', wait: 10 }];
        else if (roll < 0.56) this.plan = [{ btn: 'P', wait: 8 }, { dir: 'down', btn: 'P', wait: 7 }, { dir: 'fwd', btn: 'P', wait: 10 }];
        else if (roll < 0.78) this.plan = [{ dir: 'up', btn: 'K', wait: 16 }, { dir: 'fwd', btn: 'K', wait: 10 }];
        else this.plan = [{ dir: 'back', btn: 'P', wait: 12 }];
      } else if (dist < 360) {
        if (roll < 0.45) this.plan = [{ dir: 'back', btn: 'K', wait: 14 }];
        else if (roll < 0.8) this.plan = [{ dir: 'down', btn: 'K', wait: 14 }];
        else out[fwdKey] = true;
      } else {
        this.plan = [{ dir: 'back', btn: 'K', wait: 14 }];
      }
    }

    return out;
  }
}
