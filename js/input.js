// ─────────────────────────────────────────────────────────────
// Input: keyboard + gamepads → per-player virtual pads.
// Pads expose held/pressed per logical button plus double-tap dashes,
// so Fighter never touches key codes or gamepad APIs.
//
// Presses are BUFFERED for a few frames (and the buffer doesn't tick
// during hitstop/super-freeze), so a chain input pressed during the
// freeze beat of the previous hit still comes out. Actions that fire
// must call pad.consume(btn) so one press can't trigger twice.
// ─────────────────────────────────────────────────────────────
const RawKeys = {};
const KeyQueue = [];       // one-shot key presses (menus / system keys), drained by whoever owns the frame
const INPUT_BUFFER = 10;   // frames a press stays live

const GAME_CODES = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Quote', 'Semicolon', 'Enter', 'Escape', 'Backspace', 'Tab']);

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('keydown', e => {
    if (GAME_CODES.has(e.code)) e.preventDefault();
    if (typeof unlockAudio === 'function') unlockAudio();   // resume + pre-decode SFX on the first gesture (sfx.js)
    if (!e.repeat) KeyQueue.push(e.code);
    RawKeys[e.code] = true;
  });
  window.addEventListener('keyup', e => { RawKeys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in RawKeys) RawKeys[k] = false; });
  window.addEventListener('pointerdown', () => { if (typeof unlockAudio === 'function') unlockAudio(); });
}

// ── gamepads ───────────────────────────────────────────────────
// Standard mapping. Fight:  X/□ punch · A/✕ kick · B/○ jump · Y/△ super · RB/R1 punch+kick (grab)
//                    d-pad or left stick = directions (UP is the up-modifier, not jump).
// Menus: d-pad/stick navigate · A confirm · B back · START pause.
// Each connected pad drives one player (first pad = P1, second = P2). Menu actions are pushed
// into KeyQueue as synthetic codes (PadUp/PadConfirm/…) so every screen handles them like keys.
const Input = (() => {
  const state = [{}, {}];          // per-player held states from a gamepad
  const prev = [{}, {}];
  const MENU = { up: 'PadUp', down: 'PadDown', left: 'PadLeft', right: 'PadRight', kick: 'PadConfirm', jump: 'PadBack', start: 'PadStart', punch: 'PadAlt', super: 'PadAlt2' };
  let any = false;
  function read(gp) {
    const b = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const ax = gp.axes || [];
    const dz = 0.45;
    const s = {
      left: b(14) || ax[0] < -dz, right: b(15) || ax[0] > dz, up: b(12) || ax[1] < -dz, down: b(13) || ax[1] > dz,
      punch: b(2) || b(5), kick: b(0) || b(5), jump: b(1) || b(4), super: b(3) || b(7), start: b(9),
    };
    return s;
  }
  function poll() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    let pads;
    try { pads = navigator.getGamepads(); } catch (e) { return; }
    let slot = 0;
    for (let i = 0; i < 2; i++) state[i] = {};
    for (const gp of pads) {
      if (!gp || !gp.connected || slot > 1) continue;
      const s = read(gp);
      state[slot] = s;
      for (const k in MENU) if (s[k] && !prev[slot][k]) { KeyQueue.push(MENU[k]); if (typeof unlockAudio === 'function') unlockAudio(); }
      prev[slot] = s;
      slot++;
    }
    any = slot > 0;
  }
  return { poll, state, connected: () => any };
})();

const P1_MAP = { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', punch: 'KeyF', kick: 'KeyG', jump: 'Space', super: 'KeyH' };
const P2_MAP = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', punch: 'KeyK', kick: 'KeyL', jump: 'Semicolon', super: 'Quote' };

class Pad {
  constructor(map, index) {
    this.map = map;
    this.index = index || 0;   // which gamepad slot also feeds this pad
    this.held = {};
    this.pressed = {};   // buffered edge: true while the press is still "live"
    this.snap = {};      // direction state captured at each button's press edge —
                         // buffered presses resolve against THIS, not current held
    this._prev = {};
    this._buf = {};      // frames of buffer left per button
    this.tapDir = 0;     // ±1 on the frame a double-tap completes (dash trigger)
    this._lastTapDir = 0;
    this._tapTimer = 0;
    this.history = [];   // last N press edges {b, t} — drawn by the debug overlay (training aid)
    this._t = 0;         // monotonic update counter timestamping history entries
  }

  // `synth` (optional) replaces the keyboard as the down-state source — dummy AI uses this.
  // `frozen` = hitstop/super-freeze: edges still register, but buffers don't tick down.
  update(synth, frozen) {
    this.tapDir = 0;
    this._t++;
    if (!frozen && this._tapTimer > 0) this._tapTimer--;
    for (const btn in this.map) {
      const down = synth ? !!synth[btn] : (!!RawKeys[this.map[btn]] || !!Input.state[this.index][btn]);
      const edge = down && !this._prev[btn];
      if (edge) {
        this._buf[btn] = INPUT_BUFFER;
        // direction keys come first in the map, so held.* is current-frame here
        this.snap[btn] = { up: this.held.up, down: this.held.down, left: this.held.left, right: this.held.right };
        this.history.push({ b: btn, t: this._t });   // training-mode input strip (debug overlay)
        if (this.history.length > 12) this.history.shift();
      } else if (!frozen && this._buf[btn] > 0) this._buf[btn]--;
      this.held[btn] = down;
      this._prev[btn] = down;
      this.pressed[btn] = this._buf[btn] > 0;

      // double-tap dash detection uses true edges, not buffered presses
      if (edge && (btn === 'left' || btn === 'right')) {
        const dir = btn === 'left' ? -1 : 1;
        if (this._lastTapDir === dir && this._tapTimer > 0) {
          this.tapDir = dir;
          this._tapTimer = 0;
          this._lastTapDir = 0;
        } else {
          this._lastTapDir = dir;
          this._tapTimer = CFG.DOUBLE_TAP_WINDOW;
        }
      }
    }
  }

  consume(btn) {
    this._buf[btn] = 0;
    this.pressed[btn] = false;
  }
}
