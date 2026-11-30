// ─────────────────────────────────────────────────────────────
// sfx.js — the sound-effect engine.
//
// The game fires sounds by LOGICAL NAME (playSfx('hit_heavy')). A name maps to
// a file in assets/sfx/ (SFX_FILES is the manifest of what ships) or, if no
// recording exists, to a synthesized stand-in (sfx-synth.js). Unknown names
// are silent. The full list of names the code uses is assets/SOUND-LIST.md.
//
// Every sound is fetched + DECODED into memory on the first user gesture, then
// played from a BufferSource with near-zero latency — no per-play load hitch,
// no "first hit is silent". Features: master + sfx volume, mute (M), a little
// random pitch on every play (variety from one file), rapid-repeat throttling.
//
// Music is a separate, fully procedural engine (music.js) that shares this
// file's AudioContext and master gain, so mute and master volume cover both.
// ─────────────────────────────────────────────────────────────

const SFX_EXTS = ['m4a', 'mp3', 'ogg', 'wav'];
// Every sound file that actually ships (name → extension). Names not listed here are
// synthesized (sfx-synth.js) instead of being probed for over the network.
// Regenerate after adding files:  ls assets/sfx
const SFX_FILES = {
  beam_activate: 'm4a', beam_fire: 'm4a', block: 'm4a', body_blow: 'm4a', body_slam: 'm4a', bounce: 'm4a',
  buckle: 'm4a', char_select: 'mp3', clinch_break: 'm4a', counter_hit: 'm4a', counter_slip: 'm4a', crumple: 'm4a',
  dash: 'm4a', electrocute: 'm4a', explosion: 'm4a', fgrunt_1: 'm4a', fgrunt_2: 'm4a', fgrunt_3: 'm4a',
  fly_takeoff: 'm4a', gassed: 'm4a', getup: 'm4a', grenade_launcher: 'mp3', ground_pop: 'm4a', grunt_1: 'm4a',
  grunt_2: 'm4a', gunshot: 'm4a', hard_slam: 'mp3', hit_heavy: 'm4a', hit_heavy2: 'm4a', hit_light: 'm4a',
  hit_med: 'm4a', jump: 'm4a', knife_combo: 'm4a', ko: 'm4a', ko_freeze: 'm4a', meteor_crush: 'mp3',
  meter_ready: 'm4a', overhand_hit: 'm4a', parry: 'm4a', pistol_shot: 'm4a', rifle_shot: 'm4a', rocket_fire: 'mp3',
  shotgun_blast: 'm4a', sidespike: 'm4a', slash_combo_1: 'm4a', slash_combo_2: 'm4a', slash_combo_3: 'm4a', spike: 'm4a',
  stab_heavy: 'm4a', stab_light: 'm4a', super_freeze: 'm4a', swipe: 'mp3', tech: 'm4a', throw_grab: 'm4a',
  throw_slam: 'm4a', ui_confirm: 'mp3', ui_move: 'mp3', uzi_burst: 'm4a', wall_spike: 'm4a', wall_splat: 'm4a',
  whoosh_heavy: 'm4a', whoosh_light: 'm4a',
};

const SFX = {
  enabled: true,
  muted: false,
  master: 0.9,          // master gain (0..1)
  sfxVol: 1.0,          // sound-effects bus
  pitchVary: 0.06,      // ±6% random playbackRate on every sfx → no two hits sound identical
  throttleMs: 32,       // don't re-stack the SAME sound faster than this
  throttle: { gunshot: 0 },   // per-sound throttle override (ms): gunshot fires EVERY machine-gun blow (no throttle)
  gain: { hit_heavy: 0.8, beam_fire: 0.8, swipe: 0.6, char_select: 0.45 },   // per-sound volume trim (tune by ear): hit_heavy -20%; beam_fire -20%; swipe -40%; char_select (epic spell impact) -55% — it's loud
  ctx: null,            // AudioContext (lazy)
  masterGain: null,     // master GainNode → destination
  buffers: {},          // name → AudioBuffer | null (missing) | Promise (decoding)
  last: {},             // name → last-play timestamp (throttle)
  _preloaded: false,
};

const SOUND_MANIFEST = {
  impacts:   ['hit_light', 'hit_med', 'hit_heavy', 'hit_heavy2', 'body_blow', 'block', 'parry', 'bounce', 'body_slam', 'hard_slam', 'meteor_crush', 'ground_pop', 'wall_splat', 'spike', 'sidespike', 'overhand_hit', 'gunshot', 'wall_spike'],
  guns:      ['pistol_shot', 'shotgun_blast', 'rifle_shot', 'uzi_burst'],
  knife:     ['stab_light', 'stab_heavy', 'slash_combo_1', 'slash_combo_2', 'slash_combo_3', 'knife_combo'],
  voice:     ['grunt_1', 'grunt_2', 'fgrunt_1', 'fgrunt_2', 'fgrunt_3'],
  swings:    ['whoosh_light', 'whoosh_heavy', 'fly_takeoff'],
  movement:  ['jump', 'dash', 'getup', 'tech', 'swipe'],
  grapples:  ['throw_grab', 'throw_slam', 'clinch_break', 'chainsaw_rev'],
  arsenal:   ['glass_break', 'grenade_launcher', 'rocket_fire'],
  stamina:   ['gassed'],
  crumple:   ['crumple', 'buckle'],
  super:     ['super_freeze', 'explosion', 'meter_ready', 'beam_activate', 'beam_fire', 'electrocute'],
  counter:   ['counter_slip', 'counter_hit'],
  execution: ['exec_grab', 'exec_punch', 'exec_riser', 'exec_blast'],
  flatliner: ['flatliner_freeze', 'flatliner_hit', 'flatliner_drop', 'flatliner_ko'],
  match:     ['fight_start', 'ko', 'ko_freeze'],
  ui:        ['ui_move', 'ui_confirm', 'ui_back', 'char_select'],
};

function _now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
function _clamp01(v) { return Math.max(0, Math.min(1, v)); }

// Lazily create the AudioContext + master gain. Returns null where Web Audio
// isn't available (e.g. headless test harness) so everything no-ops safely.
function _ctx() {
  if (SFX.ctx) return SFX.ctx;
  const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  const c = new AC();
  SFX.ctx = c;
  SFX.masterGain = c.createGain();
  SFX.masterGain.gain.value = SFX.muted ? 0 : SFX.master;
  SFX.masterGain.connect(c.destination);
  return c;
}

// Fetch + decode one sound into an AudioBuffer (first extension that works).
function _loadBuffer(name) {
  const have = SFX.buffers[name];
  if (have !== undefined) return have;     // AudioBuffer | null | Promise
  const c = _ctx();
  if (!c || typeof fetch === 'undefined') { SFX.buffers[name] = null; return null; }
  const ext = SFX_FILES[name];
  if (!ext) {                               // no file ships for this name → a synthesized stand-in, if one exists
    const made = (typeof synthSfx === 'function') ? synthSfx(c, name) : null;
    SFX.buffers[name] = made || null;
    return SFX.buffers[name];
  }
  const p = (async () => {
    try {
      const res = await fetch('assets/sfx/' + name + '.' + ext);
      if (res.ok) {
        const buf = await c.decodeAudioData(await res.arrayBuffer());
        SFX.buffers[name] = buf;
        return buf;
      }
    } catch (e) { /* fall through */ }
    SFX.buffers[name] = null;               // undecodable → silent
    return null;
  })();
  SFX.buffers[name] = p;                     // mark "decoding"
  return p;
}

function _spawn(name, buf, opts) {
  const c = SFX.ctx;
  const src = c.createBufferSource();
  src.buffer = buf;
  const pv = (opts && opts.pitch != null) ? opts.pitch : SFX.pitchVary;
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 2 * pv;
  const sg = (SFX.gain[name] != null) ? SFX.gain[name] : 1;   // per-sound trim (tune by ear in SFX.gain)
  const g = c.createGain();
  g.gain.value = Math.max(0, (opts && opts.vol != null ? opts.vol : 1) * SFX.sfxVol * sg);
  src.connect(g); g.connect(SFX.masterGain);
  src.start();
}

// Fire a one-shot SFX. opts: { vol, pitch } (optional). Instant if preloaded.
function playSfx(name, opts) {
  if (!SFX.enabled || SFX.muted || !name) return;
  const c = _ctx();
  if (!c) return;                            // no Web Audio (headless) → silent
  if (c.state === 'suspended') { c.resume(); return; }   // not unlocked by a gesture yet
  const now = _now();
  const th = (SFX.throttle && SFX.throttle[name] != null) ? SFX.throttle[name] : SFX.throttleMs;
  if (SFX.last[name] && now - SFX.last[name] < th) return;   // throttle identical rapid plays (per-sound override)
  const buf = SFX.buffers[name];
  if (buf && !buf.then) {                     // a decoded AudioBuffer (not a Promise, not null)
    SFX.last[name] = now;
    _spawn(name, buf, opts);
  } else if (buf === undefined) {
    _loadBuffer(name);                        // kick a decode for next time (don't play late)
  }
  // a Promise (still decoding) or null (missing) → skip this play
}

// Call on the first user gesture (wired in input.js): resumes the context and
// PRE-DECODES every sound so the first real play is instant + audible.
function unlockAudio() {
  const c = _ctx();
  if (c && c.state === 'suspended') c.resume();
  if (!SFX._preloaded) { SFX._preloaded = true; preloadSounds(); }
}

function preloadSounds() {
  for (const cat in SOUND_MANIFEST) {
    for (const name of SOUND_MANIFEST[cat]) _loadBuffer(name);
  }
}

function setMasterVolume(v) { SFX.master = _clamp01(v); if (SFX.masterGain && !SFX.muted) SFX.masterGain.gain.value = SFX.master; }

// M key toggles this (wired in main.js). Returns the new muted state.
function toggleMute() {
  SFX.muted = !SFX.muted;
  if (SFX.masterGain) SFX.masterGain.gain.value = SFX.muted ? 0 : SFX.master;
  return SFX.muted;
}
