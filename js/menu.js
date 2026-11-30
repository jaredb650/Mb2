// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Arcade Menus, Character & Arena Select,
// Tabbed Move List, Pause Menu & Post-Match Screen
// ─────────────────────────────────────────────────────────────
'use strict';

const Menu = {
  screen: 'title', // 'title' | 'select' | 'movelist' | 'playing' | 'pause' | 'matchover'
  cursor: 0,
  p1Idx: 0,
  p2Idx: 1,
  arenaIdx: 0,
  p1Locked: false,
  p2Locked: false,
  aiLevel: 1, // 0=STREET, 1=BRUTAL, 2=MINDLESS
  moveCharIdx: 0,
  returnScreen: 'title',
  previewP1: null,
  previewP2: null,

  MAIN_ITEMS: [
    { id: 'arcade',   label: '1P VS CPU  (ARCADE)',   sub: 'BEST OF 3 · SMART CHARACTER AI' },
    { id: 'versus',   label: '2P LOCAL VERSUS',       sub: 'BEST OF 3 · SAME KEYBOARD OR GAMEPAD' },
    { id: 'training', label: 'TRAINING LAB',          sub: 'HITBOXES · FRAME DATA · DUMMY MODES (1-4)' },
    { id: 'movelist', label: 'FIGHTER MOVE LISTS',    sub: 'ALL 5 CHARACTERS · CHAINS · SUPERS' },
  ],

  PAUSE_ITEMS: [
    { id: 'resume',   label: 'RESUME FIGHT' },
    { id: 'rematch',  label: 'RESTART MATCH' },
    { id: 'movelist', label: 'MOVE LIST' },
    { id: 'select',   label: 'CHARACTER SELECT' },
    { id: 'title',    label: 'MAIN MENU' },
  ],

  OVER_ITEMS: [
    { id: 'rematch', label: 'REMATCH' },
    { id: 'select',  label: 'CHARACTER SELECT' },
    { id: 'title',   label: 'MAIN MENU' },
  ],

  _ensurePreviews() {
    const id1 = CHAR_ROSTER[this.p1Idx];
    const id2 = CHAR_ROSTER[this.p2Idx];
    if (!this.previewP1 || this.previewP1.charId !== id1) {
      this.previewP1 = new Fighter(0, 290, 1, id1);
    }
    if (!this.previewP2 || this.previewP2.charId !== id2) {
      this.previewP2 = new Fighter(1, CFG.STAGE_W - 290, -1, id2);
    }
  },

  handleKey(code, game) {
    const up = code === 'KeyW' || code === 'ArrowUp';
    const down = code === 'KeyS' || code === 'ArrowDown';
    const left = code === 'KeyA' || code === 'ArrowLeft';
    const right = code === 'KeyD' || code === 'ArrowRight';
    const confirm = code === 'Enter' || code === 'Space' || code === 'KeyF' || code === 'KeyK';
    const back = code === 'Escape' || code === 'Backspace' || code === 'KeyG';

    if (this.screen === 'title') {
      if (up) { this.cursor = (this.cursor + this.MAIN_ITEMS.length - 1) % this.MAIN_ITEMS.length; playSfx('ui_move'); }
      else if (down) { this.cursor = (this.cursor + 1) % this.MAIN_ITEMS.length; playSfx('ui_move'); }
      else if (confirm) {
        playSfx('ui_confirm');
        const choice = this.MAIN_ITEMS[this.cursor].id;
        if (choice === 'movelist') {
          this.returnScreen = 'title';
          this.screen = 'movelist';
        } else {
          game.matchMode = choice;
          game.p2Mode = choice === 'versus' ? 'human' : (choice === 'training' ? 'idle' : 'cpu');
          this.p1Locked = false;
          this.p2Locked = false;
          this.screen = 'select';
        }
      }
      return;
    }

    if (this.screen === 'select') {
      // P1 controls (A/D + F/Space/Enter) & P2 controls (←/→ + K/Enter)
      if (!this.p1Locked) {
        if (code === 'KeyA' || (game.matchMode !== 'versus' && code === 'ArrowLeft')) {
          this.p1Idx = (this.p1Idx + CHAR_ROSTER.length - 1) % CHAR_ROSTER.length;
          playSfx('ui_move');
        } else if (code === 'KeyD' || (game.matchMode !== 'versus' && code === 'ArrowRight')) {
          this.p1Idx = (this.p1Idx + 1) % CHAR_ROSTER.length;
          playSfx('ui_move');
        } else if (code === 'KeyF' || code === 'Space' || code === 'Enter') {
          this.p1Locked = true;
          playSfx('char_select');
        }
      } else if (!this.p2Locked) {
        if (left) {
          this.p2Idx = (this.p2Idx + CHAR_ROSTER.length - 1) % CHAR_ROSTER.length;
          playSfx('ui_move');
        } else if (right) {
          this.p2Idx = (this.p2Idx + 1) % CHAR_ROSTER.length;
          playSfx('ui_move');
        } else if (confirm) {
          this.p2Locked = true;
          playSfx('char_select');
          this._launchMatch(game);
        }
      }

      // In 2P Versus allow P2 to pick concurrently with arrow keys + K
      if (game.matchMode === 'versus' && !this.p2Locked) {
        if (code === 'ArrowLeft') { this.p2Idx = (this.p2Idx + CHAR_ROSTER.length - 1) % CHAR_ROSTER.length; playSfx('ui_move'); }
        else if (code === 'ArrowRight') { this.p2Idx = (this.p2Idx + 1) % CHAR_ROSTER.length; playSfx('ui_move'); }
        else if (code === 'KeyK') {
          this.p2Locked = true;
          playSfx('char_select');
          if (this.p1Locked) this._launchMatch(game);
        }
      }

      // Arena & AI difficulty cycle with W/S or ↑/↓
      if (up) { this.arenaIdx = (this.arenaIdx + ARENAS.length - 1) % ARENAS.length; playSfx('ui_move'); }
      else if (down) { this.arenaIdx = (this.arenaIdx + 1) % ARENAS.length; playSfx('ui_move'); }
      else if (code === 'KeyH' || code === 'Tab') {
        this.aiLevel = (this.aiLevel + 1) % 3;
        game.ai.level = this.aiLevel;
        playSfx('ui_move');
      }

      if (back) {
        playSfx('ui_back');
        if (this.p1Locked) this.p1Locked = false;
        else this.screen = 'title';
      }
      return;
    }

    if (this.screen === 'movelist') {
      if (left) { this.moveCharIdx = (this.moveCharIdx + CHAR_ROSTER.length - 1) % CHAR_ROSTER.length; playSfx('ui_move'); }
      else if (right) { this.moveCharIdx = (this.moveCharIdx + 1) % CHAR_ROSTER.length; playSfx('ui_move'); }
      else if (back || confirm) {
        playSfx('ui_back');
        this.screen = this.returnScreen;
      }
      return;
    }

    if (this.screen === 'pause') {
      if (up) { this.cursor = (this.cursor + this.PAUSE_ITEMS.length - 1) % this.PAUSE_ITEMS.length; playSfx('ui_move'); }
      else if (down) { this.cursor = (this.cursor + 1) % this.PAUSE_ITEMS.length; playSfx('ui_move'); }
      else if (back) { this.screen = 'playing'; playSfx('ui_back'); }
      else if (confirm) {
        playSfx('ui_confirm');
        const id = this.PAUSE_ITEMS[this.cursor].id;
        if (id === 'resume') this.screen = 'playing';
        else if (id === 'rematch') { game.startMatch(CHAR_ROSTER[this.p1Idx], CHAR_ROSTER[this.p2Idx], ARENAS[this.arenaIdx].id); this.screen = 'playing'; }
        else if (id === 'movelist') { this.returnScreen = 'pause'; this.moveCharIdx = this.p1Idx; this.screen = 'movelist'; }
        else if (id === 'select') { this.p1Locked = false; this.p2Locked = false; this.screen = 'select'; playMusic('menu'); }
        else if (id === 'title') { this.cursor = 0; this.screen = 'title'; playMusic('menu'); }
      }
      return;
    }

    if (this.screen === 'matchover') {
      if (up) { this.cursor = (this.cursor + this.OVER_ITEMS.length - 1) % this.OVER_ITEMS.length; playSfx('ui_move'); }
      else if (down) { this.cursor = (this.cursor + 1) % this.OVER_ITEMS.length; playSfx('ui_move'); }
      else if (confirm) {
        playSfx('ui_confirm');
        const id = this.OVER_ITEMS[this.cursor].id;
        if (id === 'rematch') { game.startMatch(CHAR_ROSTER[this.p1Idx], CHAR_ROSTER[this.p2Idx], ARENAS[this.arenaIdx].id); this.screen = 'playing'; }
        else if (id === 'select') { this.p1Locked = false; this.p2Locked = false; this.screen = 'select'; playMusic('menu'); }
        else if (id === 'title') { this.cursor = 0; this.screen = 'title'; playMusic('menu'); }
      }
    }
  },

  _launchMatch(game) {
    game.ai.level = this.aiLevel;
    game.startMatch(CHAR_ROSTER[this.p1Idx], CHAR_ROSTER[this.p2Idx], ARENAS[this.arenaIdx].id);
    this.screen = 'playing';
  },

  draw(ctx, game) {
    const tick = game.tick;
    if (this.screen === 'title') this._drawTitle(ctx, tick);
    else if (this.screen === 'select') this._drawSelect(ctx, game, tick);
    else if (this.screen === 'movelist') this._drawMoveList(ctx, tick);
    else if (this.screen === 'pause') this._drawOverlayMenu(ctx, 'PAUSED', this.PAUSE_ITEMS, '#4fc3f7');
    else if (this.screen === 'matchover') {
      const winName = game.matchWinner ? `${game.matchWinner.char.name} WINS THE MATCH!` : 'MATCH COMPLETE';
      const winCol = game.matchWinner ? game.matchWinner.char.accent : '#ffd24a';
      this._drawOverlayMenu(ctx, winName, this.OVER_ITEMS, winCol);
    }
  },

  _drawTitle(ctx, tick) {
    ArenaRenderer.draw(ctx, 'alley', tick);
    ctx.fillStyle = 'rgba(6, 6, 14, 0.72)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);

    // Live pixel-art fighter showcase on sides (cached, zero per-frame alloc)
    const idxA = Math.floor(tick / 180) % CHAR_ROSTER.length;
    const idxB = (idxA + 1) % CHAR_ROSTER.length;
    if (!this._demoA || this._demoA.charId !== CHAR_ROSTER[idxA]) this._demoA = new Fighter(0, 210, 1, CHAR_ROSTER[idxA]);
    if (!this._demoB || this._demoB.charId !== CHAR_ROSTER[idxB]) this._demoB = new Fighter(1, CFG.STAGE_W - 210, -1, CHAR_ROSTER[idxB]);
    PixelArt.drawFighter(ctx, this._demoA, tick);
    PixelArt.drawFighter(ctx, this._demoB, tick);

    const cx = CFG.STAGE_W / 2;

    // Badass Retro Arcade Logo
    ctx.textAlign = 'center';
    ctx.font = '900 18px "Courier New", monospace';
    ctx.fillStyle = '#4fc3f7';
    ctx.fillText('ARCADE PHONE-BOOTH MMA · REMASTERED', cx, 118);

    ctx.font = '900 72px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText('MINDLESS BRAWLER', cx + 5, 194);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('MINDLESS BRAWLER', cx, 189);

    ctx.font = '900 66px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText('II', cx + 4, 256);
    ctx.fillStyle = '#ff3b4e';
    ctx.fillText('II', cx, 252);

    ctx.font = '700 14px "Courier New", monospace';
    ctx.fillStyle = '#ffd24a';
    ctx.fillText('PHONE-BOOTH MMA · ZERO GLITCHES · ALL 5 FIGHTERS REBORN', cx, 286);

    // Main Menu Options
    for (let i = 0; i < this.MAIN_ITEMS.length; i++) {
      const it = this.MAIN_ITEMS[i];
      const y = 352 + i * 74;
      const sel = i === this.cursor;
      ctx.fillStyle = sel ? 'rgba(79, 195, 247, 0.2)' : 'rgba(12, 13, 24, 0.82)';
      ctx.fillRect(cx - 250, y - 30, 500, 58);
      ctx.strokeStyle = sel ? '#4fc3f7' : '#2c324a';
      ctx.lineWidth = sel ? 3 : 2;
      ctx.strokeRect(cx - 250, y - 30, 500, 58);

      ctx.font = '900 22px "Courier New", monospace';
      ctx.fillStyle = sel ? '#ffffff' : '#9aa6c8';
      ctx.fillText((sel ? '▶ ' : '') + it.label + (sel ? ' ◀' : ''), cx, y - 2);
      ctx.font = '700 12px "Courier New", monospace';
      ctx.fillStyle = sel ? '#ffd24a' : '#656e8c';
      ctx.fillText(it.sub, cx, y + 18);
    }

    ctx.font = '700 13px "Courier New", monospace';
    ctx.fillStyle = '#8d97b8';
    ctx.fillText('W/S OR ↑/↓ NAVIGATE   ·   ENTER / SPACE / F CONFIRM   ·   V CRT FILTER', cx, CFG.STAGE_H - 28);
  },

  _drawSelect(ctx, game, tick) {
    const arena = ARENAS[this.arenaIdx];
    ArenaRenderer.draw(ctx, arena.id, tick);
    ctx.fillStyle = 'rgba(6, 7, 14, 0.78)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);

    this._ensurePreviews();
    const c1 = CHARACTERS[CHAR_ROSTER[this.p1Idx]];
    const c2 = CHARACTERS[CHAR_ROSTER[this.p2Idx]];
    const cx = CFG.STAGE_W / 2;

    // Header
    ctx.textAlign = 'center';
    ctx.font = '900 32px "Courier New", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('SELECT YOUR FIGHTER', cx, 50);

    // Arena & AI Bar
    const diffNames = ['STREET', 'BRUTAL', 'MINDLESS'];
    ctx.font = '900 14px "Courier New", monospace';
    ctx.fillStyle = arena.accent;
    ctx.fillText(`STAGE (W/S): ◀ ${arena.name} ▶  —  ${arena.sub}`, cx, 80);
    if (game.matchMode === 'arcade') {
      ctx.fillStyle = '#ffd24a';
      ctx.fillText(`CPU DIFFICULTY (H): ${diffNames[this.aiLevel]}`, cx, 102);
    }

    // Character info cards
    this._drawCharCard(ctx, c1, 36, 126, true, this.p1Locked);
    this._drawCharCard(ctx, c2, CFG.STAGE_W - 386, 126, false, this.p2Locked);

    // Live animated code-generated pixel fighters facing off in center stage!
    PixelArt.drawFighter(ctx, this.previewP1, tick, 495, 486);
    PixelArt.drawFighter(ctx, this.previewP2, tick, CFG.STAGE_W - 495, 486);

    // Center VS badge
    ctx.textAlign = 'center';
    ctx.font = '900 50px "Courier New", monospace';
    ctx.fillStyle = '#08080e';
    ctx.fillText('VS', cx + 3, 255);
    ctx.fillStyle = '#ff3b4e';
    ctx.fillText('VS', cx, 252);

    // Bottom 5-portrait roster strip
    const tile = 96;
    const gap = 16;
    const totalW = CHAR_ROSTER.length * tile + (CHAR_ROSTER.length - 1) * gap;
    const startX = Math.round((CFG.STAGE_W - totalW) / 2);
    const tileY = 532;

    for (let i = 0; i < CHAR_ROSTER.length; i++) {
      const cid = CHAR_ROSTER[i];
      const ch = CHARACTERS[cid];
      const tx = startX + i * (tile + gap);
      const isP1 = i === this.p1Idx;
      const isP2 = i === this.p2Idx;

      ctx.fillStyle = '#0d0e18';
      ctx.fillRect(tx, tileY, tile, tile);
      const port = PixelArt.getPortrait(cid);
      if (port) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(port, tx + 4, tileY + 4, tile - 8, tile - 8);
        ctx.restore();
      }
      ctx.strokeStyle = isP1 && isP2 ? '#ffd24a' : isP1 ? '#4fc3f7' : isP2 ? '#ef7a5a' : '#2e344e';
      ctx.lineWidth = (isP1 || isP2) ? 4 : 2;
      ctx.strokeRect(tx, tileY, tile, tile);

      ctx.font = '900 12px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ch.name, tx + tile / 2, tileY + tile + 16);

      if (isP1) {
        ctx.fillStyle = this.p1Locked ? '#7ee08a' : '#4fc3f7';
        ctx.fillText(this.p1Locked ? 'P1 LOCKED' : 'P1', tx + tile / 2, tileY - 8);
      }
      if (isP2) {
        ctx.fillStyle = this.p2Locked ? '#7ee08a' : '#ef7a5a';
        ctx.fillText(this.p2Locked ? 'P2 LOCKED' : (game.matchMode === 'versus' ? 'P2' : 'CPU'), tx + tile / 2, tileY + tile + 32);
      }
    }

    ctx.textAlign = 'center';
    ctx.font = '700 13px "Courier New", monospace';
    ctx.fillStyle = '#9aa6c8';
    const prompt = !this.p1Locked
      ? 'P1: A/D CHOOSE · F / ENTER LOCK IN · ESC BACK'
      : 'SELECT OPPONENT: A/D OR ←/→ CHOOSE · F / ENTER START FIGHT!';
    ctx.fillText(prompt, cx, CFG.STAGE_H - 18);
  },

  _drawCharCard(ctx, ch, x, y, isLeft, locked) {
    const w = 350, h = 196;
    ctx.fillStyle = 'rgba(10, 11, 20, 0.88)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = locked ? '#7ee08a' : ch.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    ctx.textAlign = 'left';
    ctx.font = '900 26px "Courier New", monospace';
    ctx.fillStyle = ch.accent;
    ctx.fillText(ch.name, x + 14, y + 32);

    ctx.font = '700 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd24a';
    ctx.fillText(`${ch.title}  ·  ${ch.stats.maxHp} HP`, x + 14, y + 50);

    // Wrapped blurb
    ctx.fillStyle = '#c8d0e8';
    const words = ch.blurb.split(' ');
    let line = '', ly = y + 72;
    for (const word of words) {
      if ((line + word).length > 42) {
        ctx.fillText(line, x + 14, ly);
        line = word + ' ';
        ly += 15;
      } else line += word + ' ';
    }
    if (line) ctx.fillText(line, x + 14, ly);

    // Stat Bars
    const stats = [
      ['PWR', ch.ratings.power],
      ['SPD', ch.ratings.speed],
      ['RNG', ch.ratings.range],
      ['DEF', ch.ratings.durability],
    ];
    for (let i = 0; i < stats.length; i++) {
      const sy = y + 126 + i * 16;
      ctx.fillStyle = '#8b95b5';
      ctx.fillText(stats[i][0], x + 14, sy + 9);
      for (let b = 0; b < 5; b++) {
        ctx.fillStyle = b < stats[i][1] ? ch.accent : '#24283c';
        ctx.fillRect(x + 54 + b * 24, sy, 20, 10);
      }
    }
  },

  _drawMoveList(ctx, tick) {
    ctx.fillStyle = '#080912';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);

    const cid = CHAR_ROSTER[this.moveCharIdx];
    const ch = CHARACTERS[cid];
    const cx = CFG.STAGE_W / 2;

    ctx.textAlign = 'center';
    ctx.font = '900 28px "Courier New", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('FIGHTER MOVE LISTS', cx, 46);

    // Character Tabs
    const tabW = 190;
    const startX = cx - (CHAR_ROSTER.length * tabW) / 2;
    for (let i = 0; i < CHAR_ROSTER.length; i++) {
      const tc = CHARACTERS[CHAR_ROSTER[i]];
      const sel = i === this.moveCharIdx;
      const tx = startX + i * tabW;
      ctx.fillStyle = sel ? 'rgba(79, 195, 247, 0.22)' : '#121424';
      ctx.fillRect(tx + 4, 62, tabW - 8, 34);
      ctx.strokeStyle = sel ? tc.accent : '#2a3048';
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeRect(tx + 4, 62, tabW - 8, 34);
      ctx.font = '900 15px "Courier New", monospace';
      ctx.fillStyle = sel ? tc.accent : '#848eac';
      ctx.fillText(tc.name, tx + tabW / 2, 84);
    }

    // Portrait & Universal Mechanics Box
    const port = PixelArt.getPortrait(cid);
    if (port) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(port, 48, 114, 84, 84);
      ctx.restore();
    }
    ctx.textAlign = 'left';
    ctx.font = '900 26px "Courier New", monospace';
    ctx.fillStyle = ch.accent;
    ctx.fillText(`${ch.name} — ${ch.title}`, 148, 146);
    ctx.font = '700 13px "Courier New", monospace';
    ctx.fillStyle = '#d0d8f0';
    ctx.fillText(ch.blurb, 148, 170);
    ctx.fillStyle = '#ffd24a';
    ctx.fillText('UNIVERSAL: P+K Clinch/Throw/G&P/Execute · Block≤7f Parry · Block+P+K Pushblock · Heavy Startup+J Feint · Land+J/← Tech', 148, 192);

    // Move Categories
    let y = 228;
    for (const sec of ch.moveList || []) {
      ctx.fillStyle = ch.accent;
      ctx.font = '900 15px "Courier New", monospace';
      ctx.fillText(`■ ${sec.cat}`, 52, y);
      y += 22;
      for (const [inp, desc] of sec.items) {
        ctx.fillStyle = '#121524';
        ctx.fillRect(52, y - 15, CFG.STAGE_W - 104, 22);
        ctx.font = '900 13px "Courier New", monospace';
        ctx.fillStyle = '#ffd24a';
        ctx.fillText(inp, 62, y);
        ctx.font = '700 13px "Courier New", monospace';
        ctx.fillStyle = '#e0e6f8';
        ctx.fillText(desc, 345, y);
        y += 25;
      }
      y += 10;
    }

    ctx.textAlign = 'center';
    ctx.font = '700 13px "Courier New", monospace';
    ctx.fillStyle = '#8b95b5';
    ctx.fillText('A/D OR ←/→ SWITCH CHARACTER   ·   ESC / ENTER RETURN', cx, CFG.STAGE_H - 20);
  },

  _drawOverlayMenu(ctx, title, items, accent) {
    ctx.fillStyle = 'rgba(5, 6, 12, 0.78)';
    ctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H);
    const cx = CFG.STAGE_W / 2;
    ctx.fillStyle = '#0d0f1c';
    ctx.fillRect(cx - 240, 170, 480, 100 + items.length * 56);
    ctx.strokeStyle = accent || '#4fc3f7';
    ctx.lineWidth = 3;
    ctx.strokeRect(cx - 240, 170, 480, 100 + items.length * 56);

    ctx.textAlign = 'center';
    ctx.font = '900 30px "Courier New", monospace';
    ctx.fillStyle = accent || '#4fc3f7';
    ctx.fillText(title, cx, 224);

    for (let i = 0; i < items.length; i++) {
      const y = 280 + i * 54;
      const sel = i === this.cursor;
      if (sel) {
        ctx.fillStyle = 'rgba(79, 195, 247, 0.2)';
        ctx.fillRect(cx - 190, y - 24, 380, 38);
      }
      ctx.font = '900 20px "Courier New", monospace';
      ctx.fillStyle = sel ? '#ffffff' : '#8b95b5';
      ctx.fillText((sel ? '▶ ' : '') + items[i].label + (sel ? ' ◀' : ''), cx, y + 2);
    }
  },
};
