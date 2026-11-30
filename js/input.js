// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Input System & Freeze-Safe Buffer
// Exact original P1 & P2 bindings + Gamepad support + Input History
// ─────────────────────────────────────────────────────────────
'use strict';

const BINDINGS = {
  p1: {
    left: 'KeyA', right: 'KeyD', down: 'KeyS', up: 'KeyW',
    punch: 'KeyF', kick: 'KeyG', jump: 'Space', superBtn: 'KeyH',
  },
  p2: {
    left: 'ArrowLeft', right: 'ArrowRight', down: 'ArrowDown', up: 'ArrowUp',
    punch: 'KeyK', kick: 'KeyL', jump: 'Semicolon', superBtn: 'Quote',
  },
};

const ACTIONS = ['left', 'right', 'down', 'up', 'punch', 'kick', 'jump', 'superBtn'];
const BUFFER_FRAMES = 10;

const RawKeys = new Set();
const KeyQueue = [];

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (typeof unlockAudio === 'function') unlockAudio();
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Semicolon', 'Quote'].includes(e.code)) {
      e.preventDefault();
    }
    if (!e.repeat) KeyQueue.push(e.code);
    RawKeys.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    RawKeys.delete(e.code);
  });
  window.addEventListener('blur', () => {
    RawKeys.clear();
  });
}

class Pad {
  constructor(map, gpIndex) {
    this.map = map;
    this.gpIndex = gpIndex != null ? gpIndex : -1;
    this.held = {};
    this.prev = {};
    this.pressed = {};
    this.buffer = {};
    this.snap = {};
    this.tap = { left: 999, right: 999 };
    this.doubleTap = { left: false, right: false };
    this.history = [];
    this.reset();
  }

  reset() {
    for (const a of ACTIONS) {
      this.held[a] = false;
      this.prev[a] = false;
      this.pressed[a] = false;
      this.buffer[a] = 0;
      this.snap[a] = null;
    }
    this.tap = { left: 999, right: 999 };
    this.doubleTap = { left: false, right: false };
    this.history = [];
  }

  _readGamepad() {
    if (this.gpIndex < 0 || typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    const gp = pads && pads[this.gpIndex];
    if (!gp || !gp.connected) return null;
    const axX = gp.axes[0] || 0;
    const axY = gp.axes[1] || 0;
    const btn = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    return {
      left: axX < -0.45 || btn(14),
      right: axX > 0.45 || btn(15),
      up: axY < -0.5 || btn(12),
      down: axY > 0.5 || btn(13),
      punch: btn(2) || btn(0),
      kick: btn(3) || btn(1),
      jump: btn(4) || btn(5) || btn(6),
      superBtn: btn(7),
    };
  }

  poll(source, frozen) {
    const gp = source ? null : this._readGamepad();
    this.doubleTap.left = false;
    this.doubleTap.right = false;

    for (const a of ACTIONS) {
      this.prev[a] = this.held[a];
      let down = false;
      if (source) {
        down = !!source[a];
      } else {
        down = RawKeys.has(this.map[a]) || (gp ? gp[a] : false);
      }
      this.held[a] = down;
      this.pressed[a] = down && !this.prev[a];

      if (this.pressed[a]) {
        this.buffer[a] = BUFFER_FRAMES;
      } else if (!frozen && this.buffer[a] > 0) {
        this.buffer[a]--;
      }
    }

    // Snapshot direction held at press time so directional moves never misfire
    const dirSnap = {
      left: this.held.left,
      right: this.held.right,
      up: this.held.up,
      down: this.held.down,
    };
    for (const a of ACTIONS) {
      if (this.pressed[a]) this.snap[a] = { ...dirSnap };
    }

    // Double-tap detection for left & right (run / backdash / air-dash)
    for (const d of ['left', 'right']) {
      if (this.pressed[d]) {
        if (this.tap[d] <= CFG.DOUBLE_TAP_WINDOW) {
          this.doubleTap[d] = true;
          this.tap[d] = 999;
        } else {
          this.tap[d] = 0;
        }
      } else if (!frozen && this.tap[d] < 999) {
        this.tap[d]++;
      }
    }

    // Record compact input history for Training overlay
    if (this.pressed.punch || this.pressed.kick || this.pressed.jump || this.pressed.superBtn) {
      let dir = '';
      if (this.held.up) dir += '↑';
      else if (this.held.down) dir += '↓';
      if (this.held.left) dir += '←';
      else if (this.held.right) dir += '→';
      const btns = [];
      if (this.pressed.punch) btns.push('P');
      if (this.pressed.kick) btns.push('K');
      if (this.pressed.jump) btns.push('J');
      if (this.pressed.superBtn) btns.push('S');
      this.history.unshift({ dir, btn: btns.join('+'), age: 0 });
      if (this.history.length > 12) this.history.pop();
    }
    for (const h of this.history) h.age++;
  }

  buffered(action) {
    return (this.buffer[action] || 0) > 0;
  }

  bufferedWithin(action, frames) {
    return (this.buffer[action] || 0) > (BUFFER_FRAMES - frames);
  }

  consume(action) {
    if (this.buffer[action] > 0) {
      this.buffer[action] = 0;
      return true;
    }
    return false;
  }

  clearBuffers() {
    for (const a of ACTIONS) this.buffer[a] = 0;
  }

  dirCategory(facing, snapObj) {
    const s = snapObj || this.held;
    if (s.up) return 'up';
    if (s.down) return 'down';
    const fwd = facing > 0 ? s.right : s.left;
    const back = facing > 0 ? s.left : s.right;
    if (fwd && !back) return 'forward';
    if (back && !fwd) return 'back';
    return 'neutral';
  }

  holdingForward(facing) {
    return facing > 0 ? (this.held.right && !this.held.left) : (this.held.left && !this.held.right);
  }

  holdingBack(facing) {
    return facing > 0 ? (this.held.left && !this.held.right) : (this.held.right && !this.held.left);
  }

  doubleTapForward(facing) {
    return facing > 0 ? this.doubleTap.right : this.doubleTap.left;
  }

  doubleTapBack(facing) {
    return facing > 0 ? this.doubleTap.left : this.doubleTap.right;
  }

  freshMashCount() {
    let n = 0;
    for (const a of ACTIONS) {
      if (this.pressed[a]) n++;
    }
    return n;
  }
}
