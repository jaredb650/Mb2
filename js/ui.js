// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Arcade Pixel HUD, Training Overlay & CRT
// ─────────────────────────────────────────────────────────────
'use strict';

const HUD = {
  draw(ctx, p1, p2, p1Pad, p2Pad, game) {
    ctx.save();

    // 1. Top Arcade Bar (Health, Stamina, Super, Portraits, Round Pips)
    this._drawFighterBar(ctx, p1, true, game);
    this._drawFighterBar(ctx, p2, false, game);

    // 2. Center Round Clock / Mode Badge
    const cx = CFG.STAGE_W / 2;
    ctx.fillStyle = '#090912';
    ctx.fillRect(cx - 46, 14, 92, 52);
    ctx.strokeStyle = '#3a415e';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 46, 14, 92, 52);

    ctx.textAlign = 'center';
    if (game.matchMode === 'training') {
      ctx.font = '900 13px "Courier New", monospace';
      ctx.fillStyle = '#4fc3f7';
      ctx.fillText('TRAINING', cx, 36);
      ctx.font = '700 11px "Courier New", monospace';
      ctx.fillStyle = '#ffd24a';
      ctx.fillText(game.p2Mode.toUpperCase(), cx, 55);
    } else {
      ctx.font = '900 11px "Courier New", monospace';
      ctx.fillStyle = '#9aa6c8';
      ctx.fillText(`ROUND ${game.roundNumber}`, cx, 30);
      ctx.font = '900 24px "Courier New", monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('∞', cx, 56);
    }

    // 3. Combo Counters (left for P1's combo on P2, right for P2's combo on P1)
    if (p1.comboCount >= 2) this._drawCombo(ctx, p1, 130, 178, true);
    if (p2.comboCount >= 2) this._drawCombo(ctx, p2, CFG.STAGE_W - 130, 178, false);

    // 4. Execution Prompt when opponent is gassed & <= 10% HP!
    this._drawExecutionPrompt(ctx, p1, p2, game.tick);
    this._drawExecutionPrompt(ctx, p2, p1, game.tick);

    // 5. Recent Strike Feed (cleanly above the bottom Super Meter bars)
    if (VFX.feed.length > 0) {
      ctx.font = '900 12px "Courier New", monospace';
      for (let i = 0; i < Math.min(3, VFX.feed.length); i++) {
        const it = VFX.feed[i];
        const alpha = Math.min(1, it.life / 25) * (1 - i * 0.25);
        ctx.globalAlpha = alpha;
        ctx.textAlign = it.side === 0 ? 'left' : 'right';
        const x = it.side === 0 ? 28 : CFG.STAGE_W - 28;
        const y = CFG.STAGE_H - 76 - i * 16;
        ctx.fillStyle = '#08080e';
        ctx.fillText(it.label, x + 2, y + 2);
        ctx.fillStyle = it.color;
        ctx.fillText(it.label, x, y);
      }
      ctx.globalAlpha = 1;
    }

    // 6. Round Banner ("ROUND 1", "FIGHT!!", "MEKA WINS!")
    if (game.banner && game.bannerTimer > 0) {
      this._drawBanner(ctx, game.banner, game.bannerSub, game.bannerColor, game.bannerTimer);
    }

    // 7. Training / Debug Hitbox + Frame Data + Input History Overlay (0 key or Training Mode)
    if (game.debugBoxes || game.matchMode === 'training') {
      this._drawTrainingOverlay(ctx, p1, p2, p1Pad, game.debugBoxes);
    }

    ctx.restore();
  },

  _drawFighterBar(ctx, f, isLeft, game) {
    const portSize = 60;
    const barW = 468;
    const hpH = 22;
    const stamH = 9;
    const superH = 11;
    const y0 = 16;

    const portX = isLeft ? 22 : CFG.STAGE_W - 22 - portSize;
    const barX = isLeft ? (portX + portSize + 10) : (portX - 10 - barW);

    // Portrait frame + code-generated pixel portrait!
    ctx.fillStyle = '#090912';
    ctx.fillRect(portX - 2, y0 - 2, portSize + 4, portSize + 4);
    const port = PixelArt.getPortrait(f.charId);
    if (port) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (!isLeft) {
        ctx.translate(portX + portSize, y0);
        ctx.scale(-1, 1);
        ctx.drawImage(port, 0, 0, portSize, portSize);
      } else {
        ctx.drawImage(port, portX, y0, portSize, portSize);
      }
      ctx.restore();
    }
    ctx.strokeStyle = f.char.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(portX - 2, y0 - 2, portSize + 4, portSize + 4);

    // Nameplate & Round Win Pips
    ctx.font = '900 15px "Courier New", monospace';
    ctx.textAlign = isLeft ? 'left' : 'right';
    ctx.fillStyle = '#08080e';
    ctx.fillText(f.char.name, (isLeft ? barX : barX + barW) + 2, y0 + 13);
    ctx.fillStyle = f.char.accent;
    ctx.fillText(f.char.name, isLeft ? barX : barX + barW, y0 + 11);

    // Passive Status Badges (OVERCLOCK / RAMPAGE / IRON WILL / GASSED)
    let badge = '';
    let badgeCol = '#ffd24a';
    if (f.state === 'gassed') { badge = 'GASSED!'; badgeCol = '#ff6633'; }
    else if (f.rampageTimer > 0) { badge = `RAMPAGE ${(f.rampageTimer / 60).toFixed(1)}s`; badgeCol = '#ff3850'; }
    else if (f.isOverclocked()) { badge = 'OVERCLOCK!'; badgeCol = '#5ce1ff'; }
    else if (f.hasIronWill()) { badge = 'IRON WILL!'; badgeCol = '#ff6a33'; }

    if (badge) {
      ctx.font = '900 12px "Courier New", monospace';
      ctx.fillStyle = badgeCol;
      ctx.textAlign = isLeft ? 'left' : 'right';
      ctx.fillText(badge, isLeft ? barX + 125 : barX + barW - 125, y0 + 11);
    }

    // Round win pips (in Versus / Arcade)
    if (game.matchMode !== 'training') {
      for (let i = 0; i < CFG.ROUNDS_TO_WIN; i++) {
        const px = isLeft ? (barX + barW - 12 - i * 18) : (barX + 12 + i * 18);
        const py = y0 + 5;
        ctx.fillStyle = i < f.roundWins ? '#ffd24a' : '#24283b';
        ctx.fillRect(px - 5, py - 5, 10, 10);
        ctx.strokeStyle = '#090912';
        ctx.lineWidth = 2;
        ctx.strokeRect(px - 5, py - 5, 10, 10);
      }
    }

    // Health Bar (fills from center outward or standard outside-in)
    const hpY = y0 + 18;
    const hpFrac = Math.max(0, Math.min(1, f.hp / f.maxHp));
    const trailFrac = Math.max(hpFrac, Math.min(1, f.trailHp / f.maxHp));
    ctx.fillStyle = '#0c0d16';
    ctx.fillRect(barX, hpY, barW, hpH);

    // Delayed damage red trail
    const trailW = Math.round(barW * trailFrac);
    ctx.fillStyle = '#b81f32';
    ctx.fillRect(isLeft ? barX + (barW - trailW) : barX, hpY, trailW, hpH);

    // Active HP fill (shifts gold/crimson at low HP)
    const fillW = Math.round(barW * hpFrac);
    const hpCol = hpFrac <= 0.25 ? '#ff3b4e' : (hpFrac <= 0.5 ? '#ffaa33' : (isLeft ? '#38c8ff' : '#ef7a5a'));
    const hpHi = hpFrac <= 0.25 ? '#ff7c88' : (hpFrac <= 0.5 ? '#ffe07a' : (isLeft ? '#99ebff' : '#ffb499'));
    const fx = isLeft ? barX + (barW - fillW) : barX;
    ctx.fillStyle = hpCol;
    ctx.fillRect(fx, hpY, fillW, hpH);
    ctx.fillStyle = hpHi;
    ctx.fillRect(fx, hpY, fillW, 4);

    ctx.strokeStyle = '#38405c';
    ctx.lineWidth = 2;
    ctx.strokeRect(barX, hpY, barW, hpH);

    // Numeric HP readout
    ctx.font = '700 11px "Courier New", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = isLeft ? 'right' : 'left';
    ctx.fillText(`${Math.ceil(f.hp)}/${f.maxHp}`, isLeft ? barX + barW - 6 : barX + 6, hpY + 15);

    // Stamina Bar
    const stY = hpY + hpH + 5;
    const stFrac = Math.max(0, Math.min(1, f.stamina / f.maxStamina));
    const stW = Math.round(barW * 0.78);
    const stX = isLeft ? barX + (barW - stW) : barX;
    ctx.fillStyle = '#0c0d16';
    ctx.fillRect(stX, stY, stW, stamH);
    const stFill = Math.round(stW * stFrac);
    const gassedPulse = f.state === 'gassed' && ((game.tick & 4) === 0);
    ctx.fillStyle = gassedPulse ? '#ff3b4e' : (stFrac < 0.25 ? '#ff8833' : '#7ee08a');
    ctx.fillRect(isLeft ? stX + (stW - stFill) : stX, stY, stFill, stamH);
    ctx.strokeStyle = '#2d334a';
    ctx.lineWidth = 1;
    ctx.strokeRect(stX, stY, stW, stamH);

    // Super Meter Bar (bottom corners for classic arcade balance)
    const mW = 360;
    const mX = isLeft ? 28 : CFG.STAGE_W - 28 - mW;
    const mY = CFG.STAGE_H - 46;
    const mFrac = Math.max(0, Math.min(1, f.meter / CFG.MAX_METER));
    const full = f.meter >= CFG.SUPER_COST;

    ctx.fillStyle = '#090912';
    ctx.fillRect(mX, mY, mW, superH + 4);
    const mFill = Math.round(mW * mFrac);
    const pulse = full && ((game.tick & 8) === 0);
    ctx.fillStyle = full ? (pulse ? '#ffffff' : f.char.accent) : '#3b5c8c';
    ctx.fillRect(isLeft ? mX : mX + (mW - mFill), mY + 2, mFill, superH);
    ctx.strokeStyle = full ? '#ffd24a' : '#3a425e';
    ctx.lineWidth = 2;
    ctx.strokeRect(mX, mY, mW, superH + 4);

    ctx.font = '900 11px "Courier New", monospace';
    ctx.textAlign = isLeft ? 'left' : 'right';
    ctx.fillStyle = full ? '#ffd24a' : '#8b95b5';
    const superHint = full
      ? (isLeft ? 'SUPER READY! [H / →H / ←H]' : "SUPER READY! [' / →' / ←']")
      : `SUPER ${Math.floor(f.meter)}%`;
    ctx.fillText(superHint, isLeft ? mX : mX + mW, mY - 5);
  },

  _drawCombo(ctx, att, x, y, isLeft) {
    ctx.save();
    ctx.textAlign = isLeft ? 'left' : 'right';
    ctx.font = '900 38px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText(`${att.comboCount} HITS`, x + 3, y + 3);
    ctx.fillStyle = att.comboCount >= 6 ? '#ff4838' : '#ffd24a';
    ctx.fillText(`${att.comboCount} HITS`, x, y);

    ctx.font = '900 15px "Courier New", monospace';
    ctx.fillStyle = '#eef4ff';
    ctx.fillText(`${att.comboDamage} DMG`, x, y + 22);
    ctx.restore();
  },

  _drawExecutionPrompt(ctx, att, def, tick) {
    if (!att || !def || def.state !== 'gassed' || def.hp > def.maxHp * CFG.EXECUTE_HP_FRAC) return;
    if (Math.abs(def.x - att.x) > CFG.EXECUTE_RANGE + 50) return;
    const pulse = (tick & 8) === 0;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '900 16px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText('PRESS P+K TO EXECUTE!!', def.x + 2, def.y - 208);
    ctx.fillStyle = pulse ? '#ffffff' : '#ff2c42';
    ctx.fillText('PRESS P+K TO EXECUTE!!', def.x, def.y - 210);
    ctx.restore();
  },

  _drawBanner(ctx, text, sub, color, timer) {
    const cx = CFG.STAGE_W / 2;
    const cy = 285;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 7, 14, 0.78)';
    ctx.fillRect(0, cy - 58, CFG.STAGE_W, 110);
    ctx.fillStyle = color || '#ffd24a';
    ctx.fillRect(0, cy - 58, CFG.STAGE_W, 4);
    ctx.fillRect(0, cy + 48, CFG.STAGE_W, 4);

    ctx.textAlign = 'center';
    ctx.font = '900 54px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText(text, cx + 4, cy + 14);
    ctx.fillStyle = color || '#ffd24a';
    ctx.fillText(text, cx, cy + 10);

    if (sub) {
      ctx.font = '900 16px "Courier New", monospace';
      ctx.fillStyle = '#d8e0f5';
      ctx.fillText(sub, cx, cy + 38);
    }
    ctx.restore();
  },

  _drawTrainingOverlay(ctx, p1, p2, p1Pad, showBoxes) {
    ctx.save();
    // Hitboxes / Hurtboxes / Pushboxes
    if (showBoxes) {
      for (const f of [p1, p2]) {
        const pb = f.pushbox();
        ctx.strokeStyle = 'rgba(255, 224, 90, 0.65)';
        ctx.lineWidth = 2;
        ctx.strokeRect(pb.x, pb.y, pb.w, pb.h);

        const hurt = f.hurtbox();
        ctx.strokeStyle = 'rgba(79, 195, 247, 0.85)';
        ctx.fillStyle = 'rgba(79, 195, 247, 0.12)';
        ctx.fillRect(hurt.x, hurt.y, hurt.w, hurt.h);
        ctx.strokeRect(hurt.x, hurt.y, hurt.w, hurt.h);

        const hit = f.activeHitbox();
        if (hit) {
          ctx.strokeStyle = 'rgba(255, 58, 72, 0.95)';
          ctx.fillStyle = 'rgba(255, 58, 72, 0.25)';
          ctx.fillRect(hit.x, hit.y, hit.w, hit.h);
          ctx.strokeRect(hit.x, hit.y, hit.w, hit.h);
        }
      }
    }

    // Frame Data Strip (top-left under P1 bar)
    const fd = p1.lastFrameData;
    if (fd && fd.name) {
      ctx.fillStyle = 'rgba(9, 10, 18, 0.84)';
      ctx.fillRect(22, 92, 340, 26);
      ctx.strokeStyle = '#333b56';
      ctx.lineWidth = 1;
      ctx.strokeRect(22, 92, 340, 26);
      ctx.font = '700 12px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#4fc3f7';
      ctx.fillText(`${fd.name}  S:${fd.startup} A:${fd.active} R:${fd.recovery}  ADV:${fd.adv >= 0 ? '+' : ''}${fd.adv}`, 30, 109);
    }

    // Scrolling P1 Input History
    if (p1Pad && p1Pad.history.length > 0) {
      ctx.font = '900 12px "Courier New", monospace';
      ctx.textAlign = 'left';
      for (let i = 0; i < Math.min(8, p1Pad.history.length); i++) {
        const h = p1Pad.history[i];
        const y = 140 + i * 19;
        ctx.fillStyle = 'rgba(9, 10, 18, 0.72)';
        ctx.fillRect(22, y - 13, 86, 17);
        ctx.fillStyle = '#ffd24a';
        ctx.fillText(`${h.dir || '·'} ${h.btn}`, 28, y);
      }
    }
    ctx.restore();
  },

  // CRT / Retro Scanlines & Vignette pass (toggle with V)
  drawRetroPost(ctx) {
    if (!CFG.RETRO.enabled) return;
    ctx.save();
    if (CFG.RETRO.scanlines) {
      ctx.fillStyle = `rgba(0, 0, 0, ${CFG.RETRO.scanlineAlpha})`;
      for (let y = 0; y < CFG.STAGE_H; y += CFG.RETRO.scanlineGap) {
        ctx.fillRect(0, y, CFG.STAGE_W, 1);
      }
    }
    if (CFG.RETRO.vignette) {
      const grad = ctx.createRadialGradient(CFG.STAGE_W / 2, CFG.STAGE_H / 2, 320, CFG.STAGE_W / 2, CFG.STAGE_H / 2, 740);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.42)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    }
    ctx.restore();
  },
};
