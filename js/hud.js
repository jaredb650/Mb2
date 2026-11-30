// ─────────────────────────────────────────────────────────────
// hud.js — the fight HUD and announcer. A read-only view of game state,
// drawn in screen space on top of the (camera-zoomed) world.
//
//   health + damage trail · stamina · round pips · timer · super meter ·
//   combo counter · strike feed · announcer cards · world-anchored callouts
// ─────────────────────────────────────────────────────────────
const HUD = (() => {
  const W = CFG.STAGE_W, H = CFG.STAGE_H;
  const BAR_W = 492, BAR_H = 22, BAR_Y = 34, GAP = 54;     // GAP = half-width reserved for the timer
  const P_COL = ['#4fc3f7', '#ef5350'];
  const INK = '#08080e';
  const THEME = {
    gold:   { grad: ['#fff6c4', '#ffb300', '#ffe27a'], outline: '#3a1c00' },
    red:    { grad: ['#ffe1d6', '#ff3b1f', '#ff8a70'], outline: '#3a0500' },
    ko:     { grad: ['#ffffff', '#ff1f1f', '#ffb0a0'], outline: '#260000' },
    blue:   { grad: ['#e6f8ff', '#3fb6ff', '#a8e2ff'], outline: '#06243a' },
    silver: { grad: ['#ffffff', '#9aa4b8', '#dfe5f0'], outline: '#151821' },
  };

  const st = {
    trail: [0, 0], lastHp: [0, 0], hitFlash: [0, 0],
    combo: [{ n: 0, dmg: 0, pop: 0, hold: 0 }, { n: 0, dmg: 0, pop: 0, hold: 0 }],
    cards: [], meterFull: [false, false], portraits: {},
  };

  function reset() {
    const f = game.fighters;
    for (let i = 0; i < 2; i++) {
      st.trail[i] = f[i].stats.maxHp; st.lastHp[i] = f[i].stats.maxHp; st.hitFlash[i] = 0;
      st.combo[i] = { n: 0, dmg: 0, pop: 0, hold: 0 };
    }
    st.cards.length = 0;
  }

  // An announcer card: big centred text that punches in, holds, and slides out.
  //   opts: life (frames), sub, color (THEME key), scale, delay, punch
  function announce(text, opts) {
    opts = opts || {};
    st.cards.push({ text, sub: opts.sub || '', life: opts.life || 80, t: -(opts.delay || 0), theme: THEME[opts.color] || THEME.gold,
      scale: opts.scale || 8, punch: !!opts.punch });
    if (st.cards.length > 3) st.cards.shift();
  }

  function portrait(id) {
    if (st.portraits[id] === undefined) {
      if (typeof Image === 'undefined') { st.portraits[id] = null; return null; }
      const img = new Image();
      st.portraits[id] = null;
      img.onload = () => { st.portraits[id] = img; };
      img.src = 'assets/portraits/' + id + '.webp';
    }
    return st.portraits[id];
  }

  // per-logic-tick bookkeeping (trails, combo timers, card clocks)
  function tick() {
    const f = game.fighters;
    for (let i = 0; i < 2; i++) {
      const hp = Math.max(0, f[i].hp);
      if (hp < st.lastHp[i] - 0.5) st.hitFlash[i] = 5;
      st.lastHp[i] = hp;
      if (st.hitFlash[i] > 0) st.hitFlash[i]--;
      // the damage trail waits for the combo to end, then drains — "what that combo cost"
      const victimBusy = f[i].inHitState() || game.hitstop > 0;
      if (st.trail[i] < hp) st.trail[i] = hp;
      else if (!victimBusy) st.trail[i] = Math.max(hp, st.trail[i] - Math.max(3, (st.trail[i] - hp) * 0.08));
      // combo shown on the ATTACKER's side: victim i's comboHits belong to attacker 1-i
      const c = st.combo[1 - i], n = f[i].inHitState() || f[i].state === 'fallheavy' ? f[i].comboHits : 0;
      if (n >= 2) {
        if (n > c.n) c.pop = 9;
        c.n = n; c.dmg = f[i].comboDmg | 0; c.hold = 50;
      } else if (c.hold > 0) c.hold--; else c.n = 0;
      if (c.pop > 0) c.pop--;
    }
    for (const card of st.cards) card.t++;
    while (st.cards.length && st.cards[0].t > st.cards[0].life + 12) st.cards.shift();
  }

  function frame(ctx, x, y, w, h) {
    ctx.fillStyle = INK; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#c9ced9'; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = INK; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
  }

  function healthBar(ctx, i, f) {
    const left = i === 0;
    const x = left ? W / 2 - GAP - BAR_W : W / 2 + GAP, y = BAR_Y;
    frame(ctx, x, y, BAR_W, BAR_H);
    ctx.fillStyle = '#2b1216'; ctx.fillRect(x, y, BAR_W, BAR_H);
    const frac = Math.max(0, Math.min(1, f.hp / f.stats.maxHp));
    const tfrac = Math.max(frac, Math.min(1, st.trail[i] / f.stats.maxHp));
    const fw = Math.round(frac * BAR_W), tw = Math.round(tfrac * BAR_W);
    // bars drain from the outside toward the centre (P1 anchored right, P2 anchored left)
    const fx = left ? x + BAR_W - fw : x, tx = left ? x + BAR_W - tw : x;
    ctx.fillStyle = '#d42a1e'; ctx.fillRect(tx, y, tw, BAR_H);
    ctx.fillStyle = '#ff6a50'; ctx.fillRect(tx, y, tw, 3);
    const low = frac <= 0.25, pulse = low && (game.frame % 20 < 10);
    const c = low ? (pulse ? ['#ffb199', '#ff4a30', '#b3220f'] : ['#ff8f7a', '#e8381f', '#96190a']) : ['#fff2a8', '#f5c531', '#c48a12'];
    ctx.fillStyle = c[1]; ctx.fillRect(fx, y, fw, BAR_H);
    ctx.fillStyle = c[0]; ctx.fillRect(fx, y + 2, fw, 4);
    ctx.fillStyle = c[2]; ctx.fillRect(fx, y + BAR_H - 5, fw, 5);
    if (st.hitFlash[i] > 0) { ctx.fillStyle = `rgba(255,255,255,${0.11 * st.hitFlash[i]})`; ctx.fillRect(fx, y, fw, BAR_H); }
    // tick marks every quarter
    ctx.fillStyle = 'rgba(8,8,14,0.45)';
    for (let q = 1; q < 4; q++) ctx.fillRect(x + Math.round(BAR_W * q / 4), y, 2, BAR_H);

    // stamina: the gas tank, tucked under the health bar
    const sw = 300, sx = left ? x + BAR_W - sw : x, sy = y + BAR_H + 7, sh = 7;
    ctx.fillStyle = INK; ctx.fillRect(sx - 2, sy - 2, sw + 4, sh + 4);
    ctx.fillStyle = '#1a2416'; ctx.fillRect(sx, sy, sw, sh);
    const sfrac = Math.max(0, Math.min(1, f.stamina / f.stats.maxStamina));
    const gassed = f.state === 'gassed' || f.staminaLock > 0;
    const sfw = Math.round(sfrac * sw);
    ctx.fillStyle = gassed ? (game.frame % 10 < 5 ? '#ff5252' : '#7a1f1f') : sfrac < 0.3 ? '#e8b339' : '#8fd14f';
    ctx.fillRect(left ? sx + sw - sfw : sx, sy, sfw, sh);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(left ? sx + sw - sfw : sx, sy, sfw, 2);
    if (gassed && game.frame % 20 < 13) Pix.text(ctx, 'GASSED!', left ? sx - 10 : sx + sw + 10, sy - 1, { scale: 1, color: '#ff6b6b', outline: INK, align: left ? 'right' : 'left' });

    // portrait + name plate on the outer end
    const ps = 58, px = left ? x - ps - 12 : x + BAR_W + 12, py = y - 12;
    ctx.fillStyle = INK; ctx.fillRect(px - 3, py - 3, ps + 6, ps + 6);
    ctx.fillStyle = P_COL[i]; ctx.fillRect(px - 2, py - 2, ps + 4, ps + 4);
    ctx.fillStyle = '#14141c'; ctx.fillRect(px, py, ps, ps);
    const img = portrait(f.charType);
    if (img) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if (left) ctx.drawImage(img, px, py, ps, ps);
      else { ctx.translate(px + ps, py); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, ps, ps); }
      ctx.restore();
    }
    if (f.hp <= 0) { ctx.fillStyle = 'rgba(120,0,0,0.55)'; ctx.fillRect(px, py, ps, ps); }
    const nx = left ? x : x + BAR_W, ny = y + BAR_H + 6;
    Pix.text(ctx, f.char.name, nx, ny, { scale: 2, color: '#f4f4fa', outline: INK, align: left ? 'left' : 'right' });
    if (f.tag) Pix.text(ctx, f.tag, left ? px + 2 : px + ps - 2, py + ps + 6, { scale: 1, color: P_COL[i], outline: INK, align: left ? 'left' : 'right' });
  }

  function roundPips(ctx, m) {
    if (!m || m.mode === 'training') return;
    for (let i = 0; i < 2; i++) {
      for (let r = 0; r < m.rounds; r++) {
        const x = i === 0 ? W / 2 - 12 - r * 16 - 6 : W / 2 + 8 + r * 16, y = BAR_Y + 46;   // under the timer, mirrored about the centre
        ctx.fillStyle = INK; ctx.fillRect(x - 2, y - 2, 14, 14);
        const won = r < m.wins[i];
        ctx.fillStyle = won ? '#ffcf3d' : '#3a3d4a'; ctx.fillRect(x, y, 10, 10);
        if (won) { ctx.fillStyle = '#fff6c4'; ctx.fillRect(x + 1, y + 1, 4, 3); }
      }
    }
  }

  function timer(ctx, m) {
    const x = W / 2, y = BAR_Y - 12;
    ctx.fillStyle = INK; ctx.fillRect(x - 44, y - 4, 88, 56);
    ctx.fillStyle = '#c9ced9'; ctx.fillRect(x - 42, y - 2, 84, 52);
    ctx.fillStyle = '#12121a'; ctx.fillRect(x - 40, y, 80, 48);
    if (!m || m.timerSecs <= 0) { Pix.text(ctx, '--', x, y + 10, { scale: 4, grad: THEME.silver.grad, align: 'center' }); return; }
    const secs = Math.max(0, Math.ceil(m.timer / 60));
    const hot = secs <= 10 && m.phase === 'fight';
    const txt = String(secs).padStart(2, '0');
    Pix.text(ctx, txt, x, y + 10, { scale: 4, grad: hot && game.frame % 30 < 15 ? THEME.ko.grad : THEME.gold.grad, align: 'center' });
  }

  function superMeter(ctx, i, f) {
    const left = i === 0, w = 300, h = 14, x = left ? 70 : W - 70 - w, y = H - 40;
    const full = f.meter >= CFG.MAX_METER;
    frame(ctx, x, y, w, h);
    ctx.fillStyle = '#10182a'; ctx.fillRect(x, y, w, h);
    const fw = Math.round(Math.max(0, Math.min(1, f.meter / CFG.MAX_METER)) * w);
    const on = full && game.frame % 16 < 8;
    ctx.fillStyle = full ? (on ? '#fff3b0' : '#ffc233') : '#2f9bff';
    ctx.fillRect(left ? x : x + w - fw, y, fw, h);
    ctx.fillStyle = full ? '#ffffff' : '#9fd6ff'; ctx.fillRect(left ? x : x + w - fw, y + 2, fw, 3);
    ctx.fillStyle = 'rgba(8,8,14,0.5)';
    for (let q = 1; q < 4; q++) ctx.fillRect(x + Math.round(w * q / 4), y, 2, h);
    const lx = left ? x : x + w, al = left ? 'left' : 'right';
    if (f.rampage > 0) Pix.text(ctx, 'MINDLESS RAMPAGE', lx, y - 14, { scale: 1, grad: THEME.red.grad, outline: INK, align: al, italic: true });
    else if (full) Pix.text(ctx, 'SUPER READY', lx, y - 20, { scale: 2, grad: on ? THEME.gold.grad : THEME.silver.grad, outline: INK, align: al, italic: true });
    else Pix.text(ctx, 'SUPER', lx, y - 12, { scale: 1, color: '#7f8aa3', outline: INK, align: al });
  }

  function comboCounter(ctx, i) {
    const c = st.combo[i];
    if (c.n < 2) return;
    const left = i === 0, x = left ? 86 : W - 86, y = 132, al = left ? 'left' : 'right';
    const a = Math.min(1, c.hold / 12);
    const zoom = 1 + c.pop * 0.045;
    const numW = Pix.width(String(c.n), 8);
    const nx = left ? x : x - Pix.width('HITS', 3) - 10;
    Pix.text(ctx, String(c.n), nx, y, { scale: 8, grad: c.n >= 10 ? THEME.red.grad : THEME.gold.grad, outline: INK, shadow: 'rgba(0,0,0,0.45)', italic: true, bold: true, align: al, alpha: a, zoom });
    Pix.text(ctx, 'HITS', left ? x + numW + 22 : x, y + 34, { scale: 3, grad: THEME.silver.grad, outline: INK, italic: true, align: al, alpha: a });
    Pix.text(ctx, c.dmg + ' DMG', x, y + 68, { scale: 2, color: '#ffd9a0', outline: INK, align: al, alpha: a });
  }

  function feed(ctx) {
    for (let i = 0; i < Math.min(4, game.feed.length); i++) {
      const e = game.feed[i];
      const a = Math.min(1, e.life / 24) * (1 - i * 0.22);
      if (a <= 0.02) continue;
      Pix.text(ctx, e.text, W / 2, 96 + i * 20, { scale: 2, color: e.color, outline: INK, align: 'center', alpha: a });
    }
  }

  function cards(ctx) {
    let slot = 0;
    for (const c of st.cards) {
      if (c.t < 0) continue;
      const tIn = Math.min(1, c.t / 7), tOut = Math.max(0, (c.t - c.life) / 12);
      const zoom = c.punch ? 1 + (1 - tIn) * 1.1 : 1 + (1 - tIn) * 0.35;
      const alpha = Math.min(1, tIn * 1.4) * (1 - tOut);
      const y = 250 + slot * 30 - Math.round(tOut * 26);
      // a dark band behind the lettering keeps it legible over any stage
      ctx.fillStyle = `rgba(6,6,12,${0.38 * alpha})`;
      ctx.fillRect(0, y - 18, W, c.scale * 7 + 36 + (c.sub ? 38 : 0));
      ctx.fillStyle = `rgba(255,255,255,${0.16 * alpha})`;
      ctx.fillRect(0, y - 18, W, 2); ctx.fillRect(0, y + c.scale * 7 + 16 + (c.sub ? 38 : 0), W, 2);
      Pix.text(ctx, c.text, W / 2, y, { scale: c.scale, grad: c.theme.grad, outline: c.theme.outline, shadow: 'rgba(0,0,0,0.5)', italic: true, bold: true, align: 'center', alpha, zoom });
      if (c.sub) Pix.text(ctx, c.sub, W / 2, y + c.scale * 7 + 14, { scale: 3, grad: THEME.gold.grad, outline: INK, italic: true, align: 'center', alpha });
      slot++;
    }
  }

  function overheadTags(ctx) {
    const m = game.match;
    if (m && m.mode === 'demo') return;
    for (let i = 0; i < 2; i++) {
      const f = game.fighters[i];
      if (f.hp <= 0 || !f.tag) continue;
      const lying = f.state === 'downed' || f.state === 'fallheavy';
      const hx = Math.round(f.x), hy = Math.round(f.y - (lying ? 80 : CFG.BODY_H * (f.stats.bodyScale || 1) + 40));
      Pix.text(ctx, f.tag, hx, hy, { scale: 1, color: P_COL[i], outline: INK, align: 'center' });
      ctx.fillStyle = INK; ctx.fillRect(hx - 4, hy + 10, 8, 5);
      ctx.fillStyle = P_COL[i]; ctx.fillRect(hx - 3, hy + 10, 6, 2); ctx.fillRect(hx - 2, hy + 12, 4, 1); ctx.fillRect(hx - 1, hy + 13, 2, 1);
    }
  }

  function floatTexts(ctx) {
    for (const t of FloatTexts) {
      Pix.text(ctx, t.text, t.x, t.y - 14, { scale: 2, color: t.color, outline: INK, align: 'center', alpha: Math.min(1, t.life / 18) });
    }
  }

  function executionPrompt(ctx) {
    if (game.execution || inputLocked()) return;
    const [f1, f2] = game.fighters;
    for (const [me, them] of [[f1, f2], [f2, f1]]) {
      if (them.state === 'gassed' && them.hp > 0 && them.hp <= them.stats.maxHp * CFG.EXECUTE_HP_FRAC
          && Math.abs(them.x - me.x) <= CFG.EXECUTE_RANGE * 2 && game.frame % 14 < 9) {
        Pix.text(ctx, 'FINISH THEM!', them.x, CFG.FLOOR_Y - CFG.BODY_H - 96, { scale: 3, grad: THEME.ko.grad, outline: '#260000', italic: true, align: 'center' });
        Pix.text(ctx, 'PUNCH + KICK', them.x, CFG.FLOOR_Y - CFG.BODY_H - 68, { scale: 1, color: '#ffd9d0', outline: INK, align: 'center' });
      }
    }
  }

  function trainingInfo(ctx, m) {
    if (!m || m.mode !== 'training') return;
    const label = ['P2: SECOND PLAYER', 'DUMMY: STANDS', 'DUMMY: BLOCKS', 'DUMMY: CPU'][game.dummyMode] || '';
    Pix.text(ctx, 'TRAINING', W / 2, 84, { scale: 2, grad: THEME.silver.grad, outline: INK, align: 'center', italic: true });
    Pix.text(ctx, `[1] STAND  [2] BLOCK  [3] CPU  [4] 2P    [5] FILL METER  [0] HITBOXES${game.debug ? ' ON' : ''}  [R] RESET    ${label}`, W / 2, H - 14, { scale: 1, color: '#aeb6c8', outline: INK, align: 'center' });
  }

  function debugReadout(ctx) {
    const [f1, f2] = game.fighters;
    for (const f of game.fighters) {
      let phase = '';
      if (f.move && f.state === 'attack') {
        const mv = f.move;
        phase = f.f <= mv.startup ? ` S${f.f}/${mv.startup}` : f.f <= mv.startup + mv.active ? ' ACTIVE' : ` R${f.f - mv.startup - mv.active}/${mv.recovery}`;
      }
      const stun = ['hitstun', 'blockstun', 'crumple', 'parried'].includes(f.state) ? ` STUN ${Math.max(0, f.stunFrames - f.f)}` : '';
      Pix.text(ctx, `${f.state} ${f.f}${f.moveName ? ' ' + f.moveName + phase : ''}${stun}`, f.x, CFG.FLOOR_Y + 22, { scale: 1, color: '#9fd0ff', outline: INK, align: 'center' });
    }
    const adv = framesUntilFree(f2) - framesUntilFree(f1);
    if (adv !== 0) Pix.text(ctx, `ADV ${adv > 0 ? '+' : ''}${adv}`, W / 2, CFG.FLOOR_Y + 40, { scale: 2, color: adv > 0 ? '#9ccc65' : '#ef9a9a', outline: INK, align: 'center' });
    const SYM = { left: '←', right: '→', up: '↑', down: '↓', punch: 'P', kick: 'K', jump: 'J', super: 'S' };
    for (let i = 0; i < 2; i++) {
      const row = game.fighters[i].pad.history.slice(-10).map(e => SYM[e.b] || '?').join(' ');
      Pix.text(ctx, row, i === 0 ? 70 : W - 70, H - 78, { scale: 2, color: '#9fd0ff', outline: INK, align: i === 0 ? 'left' : 'right' });
    }
  }

  function draw(ctx) {
    const m = game.match;
    const [f1, f2] = game.fighters;
    if (game.koFreeze > 0) { cards(ctx); return; }             // the KO silhouette beat is pure
    const cinema = game.execution || (game.superFreeze > 0);
    overheadTags(ctx);
    floatTexts(ctx);
    healthBar(ctx, 0, f1); healthBar(ctx, 1, f2);
    roundPips(ctx, m);
    timer(ctx, m);
    superMeter(ctx, 0, f1); superMeter(ctx, 1, f2);
    if (!cinema) { comboCounter(ctx, 0); comboCounter(ctx, 1); feed(ctx); }
    executionPrompt(ctx);
    trainingInfo(ctx, m);
    if (game.debug) debugReadout(ctx);
    if (m && m.mode === 'demo' && game.frame % 60 < 40) Pix.text(ctx, 'PRESS ANY BUTTON', W / 2, H - 70, { scale: 3, grad: THEME.gold.grad, outline: INK, align: 'center', italic: true });
    cards(ctx);
  }

  return { draw, tick, reset, announce, portrait, THEME, INK, P_COL };
})();

// Frames until this fighter can act again (training frame-advantage readout). 0 = free now.
function framesUntilFree(f) {
  if (f.state === 'attack' && f.move) {
    const m = f.move;
    let total = m.startup + m.active + m.recovery;
    if (f.madeHit && !m.noFlowCancel) total = Math.min(total, m.startup + m.active + CFG.FLOW_CANCEL_RECOVERY);
    return Math.max(0, total - f.f);
  }
  if (['hitstun', 'blockstun', 'crumple', 'parried'].includes(f.state)) return Math.max(0, f.stunFrames - f.f);
  if (f.state === 'land') return Math.max(0, f.landFrames - f.f);
  return 0;
}
