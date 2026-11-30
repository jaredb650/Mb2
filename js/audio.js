// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — Hybrid Audio Engine
// 1. Pre-decodes all 62 real SFX files from assets/sfx/
// 2. Seamlessly synthesizes punchy Web Audio fallbacks for any
//    missing file or file:// play (zero silent hits ever)
// 3. Toggleable 16-bit industrial arcade BGM (toggle with N, mute all with M)
// ─────────────────────────────────────────────────────────────
'use strict';

const SFX_EXTS = ['m4a', 'mp3', 'ogg', 'wav'];

const SFX = {
  enabled: true,
  muted: false,
  bgmEnabled: true,
  master: 0.85,
  sfxVol: 1.0,
  musicVol: 0.28,
  pitchVary: 0.06,
  throttleMs: 30,
  throttle: { gunshot: 0, uzi_burst: 24, stab_light: 24 },
  gain: { hit_heavy: 0.82, beam_fire: 0.78, swipe: 0.62, char_select: 0.5 },
  ctx: null,
  masterGain: null,
  bgmGain: null,
  buffers: {},
  last: {},
  _preloaded: false,
  _noiseBuf: null,
  bgm: { track: null, timer: null, step: 0 },
};

const SOUND_MANIFEST = [
  'hit_light', 'hit_med', 'hit_heavy', 'hit_heavy2', 'body_blow', 'block', 'parry',
  'bounce', 'body_slam', 'hard_slam', 'meteor_crush', 'ground_pop', 'wall_splat',
  'spike', 'sidespike', 'overhand_hit', 'gunshot', 'wall_spike',
  'pistol_shot', 'shotgun_blast', 'rifle_shot', 'uzi_burst',
  'stab_light', 'stab_heavy', 'slash_combo_1', 'slash_combo_2', 'slash_combo_3', 'knife_combo',
  'grunt_1', 'grunt_2', 'fgrunt_1', 'fgrunt_2', 'fgrunt_3',
  'whoosh_light', 'whoosh_heavy', 'fly_takeoff',
  'jump', 'dash', 'getup', 'tech', 'swipe',
  'throw_grab', 'throw_slam', 'clinch_break', 'chainsaw_rev',
  'glass_break', 'grenade_launcher', 'rocket_fire',
  'gassed', 'crumple', 'buckle',
  'super_freeze', 'explosion', 'meter_ready', 'beam_activate', 'beam_fire', 'electrocute',
  'counter_slip', 'counter_hit',
  'exec_grab', 'exec_punch', 'exec_riser', 'exec_blast',
  'flatliner_freeze', 'flatliner_hit', 'flatliner_drop', 'flatliner_ko',
  'fight_start', 'ko', 'ko_freeze',
  'ui_move', 'ui_confirm', 'ui_back', 'char_select',
];

function _audioNow() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function _audioCtx() {
  if (SFX.ctx) return SFX.ctx;
  const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  try {
    const c = new AC();
    SFX.ctx = c;
    SFX.masterGain = c.createGain();
    SFX.masterGain.gain.value = SFX.muted ? 0 : SFX.master;
    SFX.masterGain.connect(c.destination);
    SFX.bgmGain = c.createGain();
    SFX.bgmGain.gain.value = SFX.bgmEnabled ? SFX.musicVol : 0;
    SFX.bgmGain.connect(SFX.masterGain);
    return c;
  } catch (e) {
    return null;
  }
}

function _noiseBuffer(c) {
  if (SFX._noiseBuf) return SFX._noiseBuf;
  const len = c.sampleRate * 0.5;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  SFX._noiseBuf = buf;
  return buf;
}

function _loadBuffer(name) {
  const have = SFX.buffers[name];
  if (have !== undefined) return have;
  const c = _audioCtx();
  if (!c || typeof fetch === 'undefined') {
    SFX.buffers[name] = null;
    return null;
  }
  const p = (async () => {
    for (const ext of SFX_EXTS) {
      try {
        const res = await fetch('assets/sfx/' + name + '.' + ext);
        if (!res.ok) continue;
        const data = await res.arrayBuffer();
        const buf = await c.decodeAudioData(data);
        SFX.buffers[name] = buf;
        return buf;
      } catch (e) {
        // try next extension
      }
    }
    SFX.buffers[name] = null;
    return null;
  })();
  SFX.buffers[name] = p;
  return p;
}

// Procedural Web Audio synth fallback — punchy arcade SFX for missing files / file:// mode
function _synthSfx(name, vol) {
  const c = _audioCtx();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime;
  const v = Math.max(0.05, (vol != null ? vol : 1) * SFX.sfxVol * 0.45);

  const tone = (type, f0, f1, dur, gainMul) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(v * (gainMul || 1), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(SFX.masterGain);
    o.start(t); o.stop(t + dur + 0.01);
  };

  const noise = (dur, filterFreq, q, gainMul) => {
    const src = c.createBufferSource();
    src.buffer = _noiseBuffer(c);
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(filterFreq, t);
    f.Q.value = q || 1.2;
    const g = c.createGain();
    g.gain.setValueAtTime(v * (gainMul || 1), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(SFX.masterGain);
    src.start(t); src.stop(t + dur + 0.01);
  };

  if (name === 'chainsaw_rev') {
    tone('sawtooth', 72, 165, 0.22, 0.8);
    tone('square', 110, 210, 0.22, 0.4);
    noise(0.22, 1100, 1.8, 0.5);
  } else if (name === 'glass_break') {
    noise(0.18, 3600, 0.9, 1.1);
    tone('triangle', 2200, 900, 0.12, 0.6);
    tone('sine', 3100, 1400, 0.14, 0.4);
  } else if (name === 'fight_start') {
    tone('sawtooth', 220, 440, 0.18, 0.7);
    tone('square', 330, 660, 0.24, 0.5);
  } else if (name === 'ui_back') {
    tone('square', 420, 220, 0.09, 0.45);
  } else if (name === 'ui_move') {
    tone('square', 520, 620, 0.045, 0.35);
  } else if (name === 'ui_confirm' || name === 'char_select') {
    tone('square', 440, 880, 0.11, 0.5);
  } else if (name.startsWith('flatliner') || name.startsWith('exec_')) {
    tone('sawtooth', 180, 42, 0.32, 1.0);
    noise(0.25, 900, 0.8, 1.0);
  } else if (name === 'parry') {
    tone('triangle', 1200, 2400, 0.14, 0.9);
    tone('sine', 1800, 900, 0.18, 0.6);
  } else if (name === 'block') {
    noise(0.07, 1400, 1.5, 0.8);
    tone('square', 240, 110, 0.07, 0.5);
  } else if (name === 'electrocute') {
    tone('sawtooth', 620, 180, 0.18, 0.7);
    noise(0.18, 2800, 2.0, 0.8);
  } else if (name.includes('shot') || name.includes('blast') || name.includes('uzi') || name.includes('explosion') || name.includes('rocket') || name.includes('grenade')) {
    noise(0.20, 850, 0.7, 1.2);
    tone('sawtooth', 160, 38, 0.18, 0.9);
  } else if (name.includes('stab') || name.includes('slash') || name.includes('knife') || name.includes('swipe')) {
    noise(0.09, 2600, 1.8, 0.9);
    tone('sawtooth', 740, 240, 0.08, 0.5);
  } else if (name.includes('heavy') || name.includes('slam') || name.includes('spike') || name.includes('crush') || name.includes('ko')) {
    tone('sine', 150, 36, 0.22, 1.2);
    noise(0.15, 700, 0.8, 1.0);
  } else if (name.includes('whoosh') || name === 'dash' || name === 'jump') {
    noise(0.08, 1200, 1.0, 0.5);
    tone('sine', 260, 420, 0.07, 0.3);
  } else {
    tone('triangle', 220, 75, 0.09, 0.8);
    noise(0.06, 1200, 1.2, 0.6);
  }
}

function playSfx(name, opts) {
  if (!SFX.enabled || SFX.muted || !name) return;
  const c = _audioCtx();
  if (!c) return;
  if (c.state === 'suspended') {
    c.resume().catch(() => {});
    return;
  }
  const now = _audioNow();
  const th = (SFX.throttle[name] != null) ? SFX.throttle[name] : SFX.throttleMs;
  if (SFX.last[name] && now - SFX.last[name] < th) return;
  SFX.last[name] = now;

  const buf = SFX.buffers[name];
  if (buf && !buf.then) {
    try {
      const src = c.createBufferSource();
      src.buffer = buf;
      const pv = (opts && opts.pitch != null) ? opts.pitch : SFX.pitchVary;
      src.playbackRate.value = Math.max(0.5, 1 + (Math.random() - 0.5) * 2 * pv);
      const sg = (SFX.gain[name] != null) ? SFX.gain[name] : 1;
      const g = c.createGain();
      g.gain.value = Math.max(0, (opts && opts.vol != null ? opts.vol : 1) * SFX.sfxVol * sg);
      src.connect(g);
      g.connect(SFX.masterGain);
      src.start();
    } catch (e) {
      _synthSfx(name, opts && opts.vol);
    }
  } else {
    if (buf === undefined) _loadBuffer(name);
    _synthSfx(name, opts && opts.vol);
  }
}

function unlockAudio() {
  const c = _audioCtx();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
  if (!SFX._preloaded) {
    SFX._preloaded = true;
    for (const name of SOUND_MANIFEST) _loadBuffer(name);
  }
}

// ── Procedural 16-bit Arcade BGM Sequencer ──────────────────
const BGM_PATTERNS = {
  menu: {
    bpm: 112,
    bass: [55, 0, 55, 65.4, 73.4, 0, 65.4, 49, 55, 0, 55, 65.4, 82.4, 0, 73.4, 65.4],
    lead: [220, 0, 261.6, 0, 293.7, 329.6, 293.7, 0, 220, 0, 329.6, 0, 392, 329.6, 293.7, 261.6],
  },
  fight: {
    bpm: 144,
    bass: [73.4, 73.4, 0, 73.4, 87.3, 0, 98, 87.3, 73.4, 73.4, 0, 110, 98, 87.3, 82.4, 65.4],
    lead: [293.7, 0, 349.2, 440, 0, 392, 349.2, 329.6, 293.7, 440, 0, 523.3, 440, 392, 349.2, 329.6],
  },
};

function _bgmTick() {
  if (!SFX.bgmEnabled || SFX.muted || !SFX.bgm.track) return;
  const c = _audioCtx();
  if (!c || c.state !== 'running') return;
  const pat = BGM_PATTERNS[SFX.bgm.track] || BGM_PATTERNS.fight;
  const step = SFX.bgm.step % 16;
  SFX.bgm.step++;
  const t = c.currentTime;
  const stepSec = 60 / pat.bpm / 4;

  // Kick drum on 0, 4, 8, 12 (and syncopated 10 in fight)
  if (step % 4 === 0 || (SFX.bgm.track === 'fight' && step === 10)) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(125, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.09);
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    o.connect(g); g.connect(SFX.bgmGain);
    o.start(t); o.stop(t + 0.12);
  }
  // Snare on 4, 12
  if (step === 4 || step === 12) {
    const src = c.createBufferSource();
    src.buffer = _noiseBuffer(c);
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 1400;
    const g = c.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(f); f.connect(g); g.connect(SFX.bgmGain);
    src.start(t); src.stop(t + 0.1);
  }
  // Bassline
  const bf = pat.bass[step];
  if (bf > 0) {
    const o = c.createOscillator();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(bf, t);
    f.type = 'lowpass';
    f.frequency.setValueAtTime(480, t);
    g.gain.setValueAtTime(0.19, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + stepSec * 0.9);
    o.connect(f); f.connect(g); g.connect(SFX.bgmGain);
    o.start(t); o.stop(t + stepSec);
  }
  // Lead riff every other bar or in fight
  const lf = pat.lead[step];
  if (lf > 0 && (SFX.bgm.track === 'fight' || (SFX.bgm.step & 16))) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(lf, t);
    g.gain.setValueAtTime(0.075, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + stepSec * 0.82);
    o.connect(g); g.connect(SFX.bgmGain);
    o.start(t); o.stop(t + stepSec * 0.88);
  }
}

function playMusic(track) {
  if (!track || typeof setInterval === 'undefined') return;
  if (SFX.bgm.track === track && SFX.bgm.timer) return;
  stopMusic();
  SFX.bgm.track = track;
  SFX.bgm.step = 0;
  const pat = BGM_PATTERNS[track] || BGM_PATTERNS.fight;
  const ms = Math.round((60 / pat.bpm / 4) * 1000);
  SFX.bgm.timer = setInterval(_bgmTick, ms);
}

function stopMusic() {
  if (SFX.bgm.timer) clearInterval(SFX.bgm.timer);
  SFX.bgm.timer = null;
  SFX.bgm.track = null;
}

function toggleMute() {
  SFX.muted = !SFX.muted;
  if (SFX.masterGain) SFX.masterGain.gain.value = SFX.muted ? 0 : SFX.master;
  return SFX.muted;
}

function toggleBgm() {
  SFX.bgmEnabled = !SFX.bgmEnabled;
  if (SFX.bgmGain) SFX.bgmGain.gain.value = SFX.bgmEnabled ? SFX.musicVol : 0;
  return SFX.bgmEnabled;
}
