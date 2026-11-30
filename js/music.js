// ─────────────────────────────────────────────────────────────
// MUSIC — fully procedural soundtrack (Web Audio only: no files, no libraries).
//
//   Music.play('fight_foundry')    idempotent — safe to call every frame; a new name crossfades (~600 ms)
//   Music.play(name, {restart:1})  force the track back to the top
//   Music.stop(fadeMs)             unknown / empty name passed to play() also stops
//   Music.setVolume(v) / Music.volume          0..1 (music sits UNDER the sfx by design)
//   Music.setIntensity(x)          0 = drums+bass … 1 = full arrangement (fight tracks), smoothed
//   Music.duck(amount, ms)         dip + low-pass the loop (super freeze / KO slow-mo), auto-recovers
//   Music.sting('round'|'ko'|'victory'|'select')   one-shots, transposed into the loop's key.
//                                  'victory' silences the loop (see play()); 'round' brings it back.
//   Music.tracks                   ['title','select','fight_foundry',…]   ('fight' = alias)
//
// ARCHITECTURE (top to bottom in this file)
//
//   1 INSTRUMENTS  INST.*      tiny synths built from oscillators / noise / filters / envelopes.
//                              Each is { setup?(deck, part), play(deck, part, time, event, dur) }.
//                              "mono" synths (bass, leads, arps) are ONE persistent voice driven by
//                              AudioParam automation (no node churn); drums / chords are one-shots
//                              that stop themselves and are disconnected when they end.
//   2 PATTERNS     parse()     music is DATA. Two tiny text notations, 16 steps (16ths) per bar:
//                                drums    'x---X--o----r---'   x hit · X accent · o ghost · r roll · - rest
//                                pitched  'e2 e2 . g2:2 c3+e3+g3:4! .:6'   note[:steps] · chord a+b+c
//                                         · rest "."  · accent "!" · soft "?"  · "|" = bar line (checked)
//   3 SONGS        SONG_DEFS   { bpm, root, parts:{name: instrument+mix}, sections:{A:{bars, part: pattern}},
//                                form:['A','B',…], loopFrom }.  A pattern shorter than its section repeats.
//                              STING_DEFS are the same thing, played once.
//   4 MIXER        makeRig()   one per AudioContext:
//                                loop bus → duck (low-pass + gain) ┐
//                                reverb send → generated impulse ──┼→ 28 Hz HP → air shelf → limiter → soft clip → volume → out
//                                sting bus (never ducked) ─────────┘
//                  makeDeck()  one per playing song: parts → buses (drums / bass / music / lead) with a
//                              kick-keyed sidechain pump, a tempo-synced ping-pong delay, and per-part
//                              intensity gains. Two decks overlap during a crossfade.
//                              Every mixer node is pinned to a fixed stereo layout — see stereo().
//   5 SCHEDULER    tick()      setInterval look-ahead: every 25 ms schedule the steps that start in the
//                              next ~150 ms against AudioContext.currentTime (1.6 s when the tab is hidden).
//                              If it ever falls behind it SKIPS the missed steps instead of piling them up.
//   6 API          Music.*     shares sfx.js's AudioContext + master gain (mute / master volume just work);
//                              waits for the first user gesture; every call is a no-op without Web Audio.
//
//   The same instrument / pattern / mixer code renders into an OfflineAudioContext
//   (Music._renderOffline) — that is what tools/dev/music-check.mjs measures.
//
// ADDING A TRACK
//   1. Add an entry to SONG_DEFS: pick bpm + root, build `parts` from the instrument library `I`
//      with part(I.bass, {mix overrides}, {tone overrides}), write sections as pattern strings,
//      list them in `form`. Give fight-track layers `lvl: L1 | L2 | L3` (harmony / lead / extras).
//   2. `node tools/dev/music-check.mjs` reports notation mistakes (bars that do not add up to 16 steps,
//      unknown notes / parts), clipping, level, spectrum balance and the loop seam.
//   3. `node tools/dev/music-check.mjs --parts <track>` lists every part's solo level against the house
//      target for its role (relative to the kick peak) — set each part's `gain` from the Δ column,
//      then trim the song's own `gain` until its RMS matches the other tracks.
// ─────────────────────────────────────────────────────────────

const Music = (() => {
  'use strict';

  // ── tuning ──
  const TICK_MS = 25;            // scheduler period
  const AHEAD = 0.15;            // seconds scheduled ahead (visible tab)
  const AHEAD_HIDDEN = 1.6;      // … when the tab is hidden (timers are throttled to ~1 Hz)
  const XFADE_MS = 600;          // track-switch crossfade
  const MAX_SOURCES = 128;       // polyphony cap (live + queued one-shot sources)
  const OPEN_HZ = 18000;         // duck low-pass when fully open
  const PRE_GAIN = 0.52;         // mix trim into the limiter (raw peaks land around 0.7)
  const OUT_GAIN = 0.6;          // after the limiter: full volume sits at ≈ -19 dBFS RMS, peaks ≈ 0.5 — room for the sfx on top
  const REV_RETURN = 1.5;        // reverb return level
  const AIR_DB = 4.5;            // master high-shelf (3.2 kHz) — the synths are dark by nature
  const DEFAULT_VOLUME = 0.55;
  const DEFAULT_INTENSITY = 0.6;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
  const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  function rng(seed) { let s = (seed >>> 0) || 1; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
  function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; }

  // ═════════════════════════════════════════════════════════════
  // 1. INSTRUMENTS
  // ═════════════════════════════════════════════════════════════

  // Lifetime bookkeeping for a one-shot voice: count its sources, and when the last one has
  // ended disconnect the nodes behind it so nothing lingers in the graph. The deck remembers its
  // live sources so killDeck() can stop them: a source that is cut off from the destination is
  // never processed again, never "ends", and would otherwise be kept alive forever.
  function own(deck, srcs, nodes) {
    const rig = deck.rig;
    rig.born += srcs.length;
    if (rig.offline) return;
    rig.live += srcs.length;
    if (rig.live > rig.peak) rig.peak = rig.live;
    let left = srcs.length;
    const voices = deck.voices;
    const done = e => {
      rig.live--;
      voices.delete(e.target);
      if (--left > 0) return;
      for (let i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e2) { /* already gone */ } }
    };
    for (let i = 0; i < srcs.length; i++) { voices.add(srcs[i]); srcs[i].onended = done; }
  }
  // Polyphony guard: droppable voices (hats, chords, bells) are skipped when the graph is saturated.
  function room(deck, k) {
    const rig = deck.rig;
    if (rig.offline || rig.live + k <= MAX_SOURCES) return true;
    rig.dropped++;
    return false;
  }
  function noiseSrc(deck, loop) {
    const s = deck.ac.createBufferSource();
    s.buffer = deck.rig.noise;
    s.loop = !!loop;
    return s;
  }
  const pitch = (deck, part, midi) => mtof(midi + deck.tr + (part.def.tr || 0));
  // Evaluate a param once per 128-frame block (2.9 ms) instead of per sample. Used ONLY for oscillator
  // pitch (note changes, glide, vibrato): with automation always pending, an a-rate frequency keeps the
  // oscillators on the browser's per-sample path. Filter sweeps and amp envelopes stay a-rate (smooth).
  const krate = param => { try { param.automationRate = 'k-rate'; } catch (e) { /* older engines: stays a-rate */ } return param; };

  const INST = {};

  // Kick: sine with a fast pitch drop (the first few ms start 3× high = the beater click).
  INST.kick = {
    play(deck, part, t, ev) {
      const p = part.p, ac = deck.ac, o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(p.f0 * p.snap, t);
      o.frequency.exponentialRampToValueAtTime(p.f0, t + 0.006);
      o.frequency.exponentialRampToValueAtTime(p.f1, t + p.sweep);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(ev.vel, t + 0.002);
      g.gain.setTargetAtTime(0, t + p.hold, p.decay / 5);
      o.connect(g); g.connect(part.in);
      o.start(t); o.stop(t + p.hold + p.decay * 1.4);
      own(deck, [o], [g]);
    },
  };

  // Snare: pitched triangle body + filtered noise rattle.
  INST.snare = {
    setup(deck, part) {
      const ac = deck.ac, p = part.p, hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = p.hp; hp.Q.value = 0.6;
      lp.type = 'lowpass'; lp.frequency.value = p.lp; lp.Q.value = 0.5;
      hp.connect(lp); lp.connect(part.in);
      part.nz = hp;
    },
    play(deck, part, t, ev) {
      const p = part.p, ac = deck.ac, v = ev.vel;
      const o = ac.createOscillator(), og = ac.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(p.tone * 1.7, t);
      o.frequency.exponentialRampToValueAtTime(p.tone, t + 0.028);
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(v * p.body, t + 0.0015);
      og.gain.setTargetAtTime(0, t + 0.01, p.bodyDecay / 5);
      o.connect(og); og.connect(part.in);
      o.start(t); o.stop(t + 0.01 + p.bodyDecay * 1.4);
      const n = noiseSrc(deck), ng = ac.createGain();
      ng.gain.setValueAtTime(0, t);
      ng.gain.linearRampToValueAtTime(v * p.noise, t + 0.001);
      ng.gain.setTargetAtTime(0, t + 0.012, p.decay / 5);
      n.connect(ng); ng.connect(part.nz);
      n.start(t, deck.rand() * 1.2); n.stop(t + 0.012 + p.decay * 1.4);
      own(deck, [o, n], [og, ng]);
    },
  };

  // Noise hit through a static filter chain: hats, open hats, shakers, crashes, claps (burst > 1).
  INST.noise = {
    setup(deck, part) {
      const ac = deck.ac, p = part.p;
      let head = null, tail = null;
      const add = (type, f, q) => {
        const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
        if (tail) tail.connect(b); else head = b;
        tail = b;
      };
      if (p.bp) add('bandpass', p.bp, p.q || 1);
      if (p.hp) add('highpass', p.hp, 0.7);
      if (p.lp) add('lowpass', p.lp, 0.6);
      if (tail) { tail.connect(part.in); part.nz = head; } else part.nz = part.in;
    },
    play(deck, part, t, ev) {
      if (!room(deck, 1)) return;
      const p = part.p, ac = deck.ac, a = p.a || 0.001;
      let v = ev.vel;
      if (p.human) v *= 1 - p.human * deck.rand();
      const n = noiseSrc(deck, p.decay > 0.6), g = ac.createGain();
      let t1 = t;
      g.gain.setValueAtTime(0, t);
      for (let i = 1; i < (p.burst || 1); i++) {            // clap: a few quick slaps before the tail
        g.gain.setValueAtTime(v * 0.85, t1);
        g.gain.setTargetAtTime(0, t1, 0.004);
        t1 += 0.011;
      }
      if (t1 > t) g.gain.setValueAtTime(v, t1); else g.gain.linearRampToValueAtTime(v, t1 + a);
      g.gain.setTargetAtTime(0, t1 + a, p.decay / 5);
      n.connect(g); g.connect(part.nz);
      n.start(t, deck.rand() * 1.2); n.stop(t1 + a + p.decay * 1.4);
      own(deck, [n], [g]);
    },
  };

  // Metal: 2-operator FM clang (anvils, pipes, ticks). Pitched when the pattern gives a note.
  INST.metal = {
    play(deck, part, t, ev) {
      if (!room(deck, 2)) return;
      const p = part.p, ac = deck.ac, f = ev.n ? pitch(deck, part, ev.n[0]) : p.freq;
      const car = ac.createOscillator(), mod = ac.createOscillator(), mg = ac.createGain(), g = ac.createGain();
      car.type = p.wave || 'sine';
      car.frequency.value = f;
      mod.frequency.value = f * p.ratio;
      mg.gain.setValueAtTime(f * p.index, t);
      mg.gain.setTargetAtTime(f * p.index * 0.12, t, p.decay / 6);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(ev.vel, t + 0.001);
      g.gain.setTargetAtTime(0, t + 0.004, p.decay / 5);
      mod.connect(mg); mg.connect(car.frequency); car.connect(g); g.connect(part.in);
      const end = t + 0.004 + p.decay * 1.4;
      car.start(t); mod.start(t); car.stop(end); mod.stop(end);
      own(deck, [car, mod], [mg, g]);
    },
  };

  // Tom / timpani: pitched sine with a drop.
  INST.tom = {
    play(deck, part, t, ev) {
      const p = part.p, ac = deck.ac, f = pitch(deck, part, ev.n[0]);
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(f * 1.9, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
      o.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.06 + p.decay);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(ev.vel, t + 0.002);
      g.gain.setTargetAtTime(0, t + 0.02, p.decay / 5);
      o.connect(g); g.connect(part.in);
      o.start(t); o.stop(t + 0.02 + p.decay * 1.4);
      own(deck, [o], [g]);
    },
  };

  // Boom: long sub drop + dull noise thud (title hits, stings).
  INST.boom = {
    setup(deck, part) {
      const lp = deck.ac.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 0.5;
      lp.connect(part.in);
      part.nz = lp;
    },
    play(deck, part, t, ev) {
      const p = part.p, ac = deck.ac, v = ev.vel;
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(p.f0, t);
      o.frequency.exponentialRampToValueAtTime(p.f1, t + 0.5);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.004);
      g.gain.setTargetAtTime(0, t + 0.06, p.decay / 5);
      o.connect(g); g.connect(part.in);
      o.start(t); o.stop(t + 0.06 + p.decay * 1.4);
      const n = noiseSrc(deck), ng = ac.createGain();
      ng.gain.setValueAtTime(0, t);
      ng.gain.linearRampToValueAtTime(v * 0.9, t + 0.003);
      ng.gain.setTargetAtTime(0, t + 0.01, 0.09);
      n.connect(ng); ng.connect(part.nz);
      n.start(t, deck.rand() * 1.2); n.stop(t + 0.7);
      own(deck, [o, n], [g, ng]);
    },
  };

  // Rise: band-passed noise sweeping up for the length of the note (build-ups).
  INST.rise = {
    play(deck, part, t, ev, dur) {
      if (!room(deck, 1)) return;
      const p = part.p, ac = deck.ac;
      const n = noiseSrc(deck, true), f = ac.createBiquadFilter(), g = ac.createGain();
      f.type = 'bandpass'; f.Q.value = p.q || 1.3;
      f.frequency.setValueAtTime(p.from, t);
      f.frequency.exponentialRampToValueAtTime(p.to, t + dur);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.exponentialRampToValueAtTime(ev.vel, t + dur);
      g.gain.setTargetAtTime(0, t + dur, 0.015);
      n.connect(f); f.connect(g); g.connect(part.in);
      n.start(t, deck.rand() * 1.2); n.stop(t + dur + 0.12);
      own(deck, [n], [f, g]);
    },
  };

  // Mono synth: ONE persistent voice (oscillator stack → drive → resonant low-pass → amp) played by
  // scheduling AudioParam automation — bass lines, leads, arps. Retriggers never click (every
  // change is a setTarget from the current value) and nothing is allocated per note.
  //   p.osc   [[type, detuneCents, octaveOffset, gain], …]   (octaveOffset may be fractional: 7/12 = a fifth)
  //   p.cut / p.env / p.fdec / p.q   filter base Hz, envelope depth in octaves, decay s, resonance
  //   p.a/d/s/r   amp envelope      p.glide  portamento s      p.vib {rate, depth(cents), delay}
  INST.mono = {
    setup(deck, part) {
      const ac = deck.ac, p = part.p, st = part.st = { oscs: [], ratios: [], on: false };
      const mix = ac.createGain();
      for (const w of p.osc) {
        const o = ac.createOscillator(), og = ac.createGain();
        o.type = w[0]; o.detune.value = w[1]; og.gain.value = w[3];
        o.frequency.value = 110;
        krate(o.frequency); krate(o.detune);
        o.connect(og); og.connect(mix);
        o.start(Math.max(0, deck.t0 - 0.02));
        deck.persist.push(o);
        st.oscs.push(o); st.ratios.push(Math.pow(2, w[2]));
      }
      let node = mix;
      if (p.drive) { const sh = ac.createWaveShaper(); sh.curve = driveCurve(p.drive); node.connect(sh); node = sh; }
      st.filter = ac.createBiquadFilter();
      st.filter.type = 'lowpass'; st.filter.Q.value = p.q; st.filter.frequency.value = p.cut;
      st.amp = ac.createGain(); st.amp.gain.value = 0;
      node.connect(st.filter); st.filter.connect(st.amp); st.amp.connect(part.in);
      if (p.vib) {
        const lfo = ac.createOscillator();
        st.lfoGain = ac.createGain(); st.lfoGain.gain.value = 0;
        lfo.frequency.value = p.vib.rate;
        lfo.connect(st.lfoGain);
        for (const o of st.oscs) st.lfoGain.connect(o.detune);
        lfo.start(Math.max(0, deck.t0 - 0.02));
        deck.persist.push(lfo);
      }
    },
    play(deck, part, t, ev, dur) {
      const p = part.p, st = part.st, v = ev.vel, f = pitch(deck, part, ev.n[0]);
      const a = Math.max(p.a, 0.002);
      // note-off stays inside the note so the release can never land after the next note-on
      const tOff = Math.min(Math.max(t + dur * part.gate, t + a + 0.004), t + dur - 0.002);
      for (let i = 0; i < st.oscs.length; i++) {
        const fq = st.oscs[i].frequency, target = f * st.ratios[i];
        if (p.glide && st.on) fq.setTargetAtTime(target, t, p.glide); else fq.setValueAtTime(target, t);
      }
      st.on = true;
      const base = Math.min(p.cut * (p.kt ? Math.pow(f / 110, p.kt) : 1), 14000);
      const top = Math.min(base * Math.pow(2, p.env * (0.45 + 0.55 * v)), 15000);
      st.filter.frequency.setTargetAtTime(top, t, 0.002);
      st.filter.frequency.setTargetAtTime(base, t + 0.012, p.fdec / 3);
      st.amp.gain.setTargetAtTime(v, t, a / 3);
      if (t + a < tOff) st.amp.gain.setTargetAtTime(v * p.s, t + a, p.d / 3);
      st.amp.gain.setTargetAtTime(0, tOff, p.r / 3);
      if (st.lfoGain) {
        st.lfoGain.gain.setTargetAtTime(0, t, 0.012);
        if (dur > p.vib.delay + 0.1) st.lfoGain.gain.setTargetAtTime(p.vib.depth, t + p.vib.delay, 0.09);
      }
    },
  };

  // Poly synth: one voice per chord (detuned oscillators → low-pass with optional envelope → ADSR):
  // pads, stabs, electric-piano chords, pipe organ (wave 'organ' = drawbar PeriodicWave).
  //   p.wide (0..1) spreads the detuned oscillators: flat ones lean left, sharp ones right, so the
  //   chord is wide in stereo and still sums cleanly to mono.
  INST.poly = {
    setup(deck, part) {
      const ac = deck.ac, w = part.p.wide;
      part.sides = [part.in];
      if (!w || !ac.createStereoPanner) return;
      part.sides = [-w, w].map(x => { const pn = ac.createStereoPanner(); pn.pan.value = x; pn.connect(part.in); return pn; });
    },
    play(deck, part, t, ev, dur) {
      const p = part.p, ac = deck.ac, notes = ev.n, count = notes.length * p.det.length;
      if (!room(deck, count)) return;
      const lv = ev.vel / Math.sqrt(count), srcs = [], nodes = [];
      const tOff = Math.max(t + dur * part.gate, t + p.a + 0.01), end = tOff + p.r * 2.2;
      const chains = part.sides.map(side => {                 // one filter + amp per side
        const filt = ac.createBiquadFilter(), amp = ac.createGain();
        filt.type = 'lowpass'; filt.Q.value = p.q;
        if (p.env) {
          filt.frequency.setValueAtTime(Math.min(p.cut * Math.pow(2, p.env * (0.45 + 0.55 * ev.vel)), 15000), t);
          filt.frequency.setTargetAtTime(p.cut, t + 0.005, p.fdec / 3);
        } else filt.frequency.value = p.cut;
        amp.gain.setValueAtTime(0, t);
        amp.gain.linearRampToValueAtTime(lv, t + p.a);
        amp.gain.setTargetAtTime(lv * p.s, t + p.a, p.d / 3);
        amp.gain.setTargetAtTime(0, tOff, p.r / 3);
        filt.connect(amp); amp.connect(side);
        nodes.push(filt, amp);
        return filt;
      });
      for (const m of notes) {
        const f = pitch(deck, part, m);
        for (const det of p.det) {
          const o = ac.createOscillator();
          if (p.wave === 'organ') o.setPeriodicWave(deck.rig.wave('organ')); else o.type = p.wave;
          o.frequency.value = f; o.detune.value = det;
          if (chains.length === 1 || det < 0) o.connect(chains[0]);
          if (chains.length > 1 && det >= 0) o.connect(chains[1]);
          if (chains.length > 1 && det === 0) o.connect(chains[0]);
          o.start(t); o.stop(end);
          srcs.push(o);
        }
      }
      own(deck, srcs, nodes);
    },
  };

  // Choir: detuned saws through a static "aah" formant bank (shared by the whole part) + slow vibrato.
  INST.choir = {
    setup(deck, part) {
      const ac = deck.ac, bank = ac.createGain();
      for (const [f, q, lvl] of part.p.formants) {
        const bp = ac.createBiquadFilter(), g = ac.createGain();
        bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q; g.gain.value = lvl;
        bank.connect(bp); bp.connect(g); g.connect(part.in);
      }
      const lp = ac.createBiquadFilter(), body = ac.createGain();   // a little chest under the formants
      lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.5; body.gain.value = 0.35;
      bank.connect(lp); lp.connect(body); body.connect(part.in);
      part.nz = bank;
    },
    play(deck, part, t, ev, dur) {
      const p = part.p, ac = deck.ac, notes = ev.n, count = notes.length * 2 + 1;
      if (!room(deck, count)) return;
      const amp = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain(), srcs = [lfo];
      const lv = ev.vel / Math.sqrt(notes.length * 2);
      const tOff = Math.max(t + dur * part.gate, t + p.a + 0.01), end = tOff + p.r * 2.2;
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(lv, t + p.a);
      amp.gain.setTargetAtTime(0, tOff, p.r / 3);
      lfo.frequency.value = 5.1; lg.gain.value = 9;
      lfo.connect(lg); lfo.start(t); lfo.stop(end);
      for (const m of notes) {
        const f = pitch(deck, part, m);
        for (const det of [-8, 8]) {
          const o = ac.createOscillator();
          o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
          krate(o.detune);
          lg.connect(o.detune);
          o.connect(amp); o.start(t); o.stop(end);
          srcs.push(o);
        }
      }
      amp.connect(part.nz);
      own(deck, srcs, [amp, lg]);
    },
  };

  // Bell: 2-operator FM with a decaying index (tubular bells, sparkles, UI flourishes).
  INST.bell = {
    play(deck, part, t, ev) {
      const p = part.p, ac = deck.ac, notes = ev.n;
      if (!room(deck, notes.length * 2)) return;
      const g = ac.createGain(), srcs = [], nodes = [g];
      const lv = ev.vel / Math.sqrt(notes.length), end = t + 0.004 + p.decay * 1.4;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(lv, t + 0.002);
      g.gain.setTargetAtTime(0, t + 0.004, p.decay / 5);
      for (const m of notes) {
        const f = pitch(deck, part, m);
        const car = ac.createOscillator(), mod = ac.createOscillator(), mg = ac.createGain();
        car.frequency.value = f; mod.frequency.value = f * p.ratio;
        mg.gain.setValueAtTime(f * p.index * ev.vel, t);
        mg.gain.setTargetAtTime(f * p.index * 0.06, t, p.decay / 7);
        mod.connect(mg); mg.connect(car.frequency); car.connect(g);
        car.start(t); mod.start(t); car.stop(end); mod.stop(end);
        srcs.push(car, mod); nodes.push(mg);
      }
      g.connect(part.in);
      own(deck, srcs, nodes);
    },
  };

  // ═════════════════════════════════════════════════════════════
  // 2. PATTERN NOTATION
  // ═════════════════════════════════════════════════════════════

  const NOTE_IX = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  function noteNum(s) {                       // 'c4' → 60, 'f#2' → 42, 'bb1' → 34
    const m = /^([a-g])([#b]?)(-?\d)$/.exec(s);
    if (!m) return null;
    return NOTE_IX[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (parseInt(m[3], 10) + 1) * 12;
  }

  // Pattern text → { len (steps), ev:[{ at, len, vel, n:[midi…]|null }] }.  Mistakes go to `problems`.
  function parse(src, where, problems) {
    const str = String(src).trim(), ev = [];
    let pos = 0;
    if (/^[xXor\-|\s]+$/.test(str)) {                      // drum grid
      const bars = str.replace(/\s+/g, '').split('|');
      bars.forEach((bar, bi) => {
        if (bar.length !== 16) problems.push(`${where}: drum bar ${bi + 1} has ${bar.length} steps (want 16)`);
        for (let i = 0; i < bar.length; i++) {
          const c = bar[i], at = pos + i;
          if (c === 'x') ev.push({ at, len: 1, vel: 0.8, n: null });
          else if (c === 'X') ev.push({ at, len: 1, vel: 1, n: null });
          else if (c === 'o') ev.push({ at, len: 1, vel: 0.42, n: null });
          else if (c === 'r') { ev.push({ at, len: 0.5, vel: 0.6, n: null }); ev.push({ at: at + 0.5, len: 0.5, vel: 0.74, n: null }); }
        }
        pos += bar.length;
      });
      return { len: pos, ev };
    }
    for (const tok of str.split(/\s+/)) {                  // pitched line
      if (tok === '|') { if (pos % 16) problems.push(`${where}: bar line at step ${pos} (bar ${Math.floor(pos / 16) + 1} is ${pos % 16} steps)`); continue; }
      const m = /^([^:!?]+)(?::(\d+(?:\.\d+)?))?([!?]?)$/.exec(tok);
      if (!m) { problems.push(`${where}: bad token "${tok}"`); continue; }
      const len = m[2] ? parseFloat(m[2]) : 1;
      if (m[1] !== '.') {
        const n = m[1].split('+').map(noteNum);
        if (n.some(x => x == null)) problems.push(`${where}: bad note "${tok}"`);
        else ev.push({ at: pos, len, vel: m[3] === '!' ? 1 : m[3] === '?' ? 0.5 : 0.8, n });
      }
      pos += len;
    }
    if (pos % 16) problems.push(`${where}: pattern is ${pos} steps — not whole bars`);
    return { len: pos, ev };
  }

  // Song definition → flat per-step timeline the scheduler walks.
  function compile(name, def, problems) {
    const names = Object.keys(def.parts);
    const song = {
      name, bpm: def.bpm, key: def.key || '', stepDur: 60 / def.bpm / 4, swing: def.swing || 0,
      root: noteNum(def.root + '0') % 12, gain: def.gain == null ? 1 : def.gain,
      parts: names.map(n => ({ name: n, def: def.parts[n] })),
      delaySteps: def.delay || 3, pump: def.pump || {}, loop: def.loop !== false,
      tail: def.tail || 0, long: !!def.long, duck: def.duck || null, seed: hash(name),
      timeline: [], introSteps: 0, loopSteps: 0, totalSteps: 0, bars: 0,
    };
    const loopFrom = def.loopFrom || 0;
    def.form.forEach((secName, fi) => {
      const sec = def.sections[secName];
      if (!sec) { problems.push(`${name}: form names unknown section "${secName}"`); return; }
      const base = song.timeline.length, len = sec.bars * 16;
      for (let i = 0; i < len; i++) song.timeline.push(null);
      if (fi < loopFrom) song.introSteps += len;
      for (const key of Object.keys(sec)) {
        if (key === 'bars') continue;
        const pi = names.indexOf(key);
        if (pi < 0) { problems.push(`${name}/${secName}: no part named "${key}"`); continue; }
        const pat = parse(sec[key], `${name}/${secName}/${key}`, problems);
        if (!pat.len) continue;
        for (let off = 0; off < len; off += pat.len) {
          for (const e of pat.ev) {
            const at = off + e.at;
            if (at >= len) continue;
            const i = base + Math.floor(at);
            (song.timeline[i] || (song.timeline[i] = [])).push({ pi, pos: at - Math.floor(at), len: e.len, vel: e.vel, n: e.n });
          }
        }
      }
    });
    song.totalSteps = song.timeline.length;
    song.loopSteps = song.totalSteps - song.introSteps;
    song.bars = song.totalSteps / 16;
    return song;
  }

  // ═════════════════════════════════════════════════════════════
  // 3. SONGS (data)
  // ═════════════════════════════════════════════════════════════

  // ── instrument library: tone (p) + default mix. Songs override either with part(). ──
  //   bus   drums | bass | music | lead        gain  mix level        pan  -1..1
  //   rev / dly   send levels                   lvl   [a, b] → fades in between intensity a and b
  //   gate  note length factor                  tr    transpose (semitones)   drive  part saturation
  //   pump  true → this part keys the sidechain (kick)
  const I = {
    kick:   { inst: 'kick',  bus: 'drums', gain: 0.9, pump: true, p: { f0: 155, f1: 46, sweep: 0.075, hold: 0.025, decay: 0.28, snap: 3 } },
    snare:  { inst: 'snare', bus: 'drums', gain: 0.5, rev: 0.14, p: { tone: 190, body: 0.55, bodyDecay: 0.11, noise: 0.9, decay: 0.2, hp: 1300, lp: 10500 } },
    clap:   { inst: 'noise', bus: 'drums', gain: 0.38, rev: 0.18, p: { bp: 1250, q: 1.1, lp: 9000, decay: 0.16, burst: 3 } },
    hat:    { inst: 'noise', bus: 'drums', gain: 0.13, pan: 0.18, p: { hp: 6800, lp: 12500, decay: 0.05, human: 0.2 } },
    ohat:   { inst: 'noise', bus: 'drums', gain: 0.11, pan: 0.18, p: { hp: 6500, lp: 11500, decay: 0.24 } },
    shaker: { inst: 'noise', bus: 'drums', gain: 0.07, pan: -0.3, p: { hp: 5000, lp: 10000, decay: 0.05, a: 0.006, human: 0.3 } },
    crash:  { inst: 'noise', bus: 'drums', gain: 0.15, rev: 0.3, p: { hp: 3800, lp: 10500, decay: 1.5 } },
    tom:    { inst: 'tom',   bus: 'drums', gain: 0.5, rev: 0.15, p: { decay: 0.28 } },
    metal:  { inst: 'metal', bus: 'drums', gain: 0.2, rev: 0.2, p: { freq: 520, ratio: 2.76, index: 3.5, decay: 0.25 } },
    boom:   { inst: 'boom',  bus: 'drums', gain: 0.8, rev: 0.35, p: { f0: 95, f1: 30, decay: 1.6 } },
    rise:   { inst: 'rise',  bus: 'music', gain: 0.16, rev: 0.3, p: { from: 300, to: 7000 } },
    bass:   { inst: 'mono',  bus: 'bass',  gain: 0.4, gate: 0.85, p: { osc: [['sawtooth', 0, 0, 0.6], ['square', -6, 0, 0.3]], cut: 380, env: 2.4, fdec: 0.15, q: 4, a: 0.004, d: 0.14, s: 0.7, r: 0.05 } },
    lead:   { inst: 'mono',  bus: 'lead',  gain: 0.2, gate: 0.92, rev: 0.18, dly: 0.22, p: { osc: [['sawtooth', -9, 0, 0.5], ['sawtooth', 9, 0, 0.5]], cut: 3800, env: 1.1, fdec: 0.25, q: 1.3, a: 0.008, d: 0.2, s: 0.8, r: 0.1, vib: { rate: 5.5, depth: 13, delay: 0.18 } } },
    pluck:  { inst: 'mono',  bus: 'music', gain: 0.16, gate: 0.7, rev: 0.15, dly: 0.3, p: { osc: [['square', 0, 0, 0.45], ['sawtooth', 7, 0, 0.35]], cut: 850, env: 3.1, fdec: 0.11, q: 2.5, a: 0.003, d: 0.1, s: 0.25, r: 0.06 } },
    pad:    { inst: 'poly',  bus: 'music', gain: 0.2, rev: 0.4, p: { wave: 'sawtooth', det: [-10, 10], wide: 0.6, cut: 2000, q: 0.8, a: 0.12, d: 0.4, s: 0.85, r: 0.35 } },
    stab:   { inst: 'poly',  bus: 'music', gain: 0.25, rev: 0.25, p: { wave: 'sawtooth', det: [-12, 12], wide: 0.45, cut: 900, env: 2.5, fdec: 0.25, q: 1.2, a: 0.004, d: 0.3, s: 0.5, r: 0.15 } },
    keys:   { inst: 'poly',  bus: 'music', gain: 0.26, rev: 0.25, dly: 0.12, p: { wave: 'triangle', det: [-5, 6], wide: 0.4, cut: 1900, env: 1.4, fdec: 0.18, q: 0.8, a: 0.004, d: 0.25, s: 0.35, r: 0.18 } },
    organ:  { inst: 'poly',  bus: 'music', gain: 0.2, rev: 0.4, p: { wave: 'organ', det: [-4, 5], wide: 0.5, cut: 5200, q: 0.5, a: 0.02, d: 0.1, s: 1, r: 0.12 } },
    choir:  { inst: 'choir', bus: 'music', gain: 0.3, rev: 0.5, p: { a: 0.22, r: 0.45, formants: [[620, 5, 1], [1060, 6, 0.55], [2500, 8, 0.2]] } },
    bell:   { inst: 'bell',  bus: 'music', gain: 0.18, rev: 0.45, dly: 0.2, p: { ratio: 3.5, index: 2.2, decay: 1.6 } },
  };
  const part = (base, mix, p) => Object.assign({}, base, mix, { p: Object.assign({}, base.p, p) });
  // intensity layers for the fight tracks (a part with `lvl` fades in between the two values):
  const L1 = [0.05, 0.3];     // harmony — pads, arps, organ, extra hats
  const L2 = [0.25, 0.5];     // the lead hook
  const L3 = [0.65, 0.95];    // last-stretch extras — counter lines, extra percussion

  // ── pattern helpers (they only build pattern text) ──
  const cat = (...bars) => bars.join(' | ');
  const rep = (bar, n) => Array(n).fill(bar).join(' | ');
  const cyc = (...cells) => Array.from({ length: 16 }, (_, i) => cells[i % cells.length]).join(' ');   // 16ths cycling a cell
  const arp6 = (a, b, c, d) => cyc(a, b, c, d, c, b);                 // 6-note up/down cell over 16 steps (3-against-4 roll)
  const roll = (r, R) => cyc(r, r, r, r, r, r, R, r);                 // rolling 16ths with an octave pop
  const gallop = (r, R) => `${r}:2 ${r} ${r} ${r}:2 ${r} ${r} ${r}:2 ${r} ${r} ${r}:2 ${R} ${r}`;
  const pulse = r => Array(8).fill(r + ':2').join(' ');               // straight 8ths
  const hold = (...chords) => chords.map(c => c + ':16').join(' | '); // one chord per bar
  const Z = '----------------';                                       // empty drum bar
  const R = '.:16';                                                   // empty pitched bar
  const once = (bar, bars) => cat(bar, ...Array(bars - 1).fill(/^[xXor-]+$/.test(bar) ? Z : R));
  const K4 = 'x---x---x---x---';     // four on the floor
  const S24 = '----X-------X---';    // backbeat
  const S3 = '--------X-------';     // half-time snare
  const H8 = 'x-x-x-x-x-x-x-x-';
  const H16 = 'xoxoxoxoxoxoxoxo';
  const OFF = '--x---x---x---x-';    // off-beats
  const HIT = 'X---------------';

  const SONG_DEFS = {

    // ── TITLE — D minor, 88 BPM. Drone + tolling bell motif → heartbeat → half-time drums and a slow lead. ──
    title: (() => {
      const motif = 'a4:3 d5:3 f5:2 e5:6 .:2 | d5:3 a4:3 bb4:2 a4:8';
      return {
        key: 'D minor', bpm: 88, root: 'd', gain: 1.2, loopFrom: 1, form: ['I', 'A', 'B'],
        parts: {
          boom:  part(I.boom, { gain: 0.535 }),
          kick:  part(I.kick, { gain: 0.75 }, { f0: 120, f1: 42, decay: 0.36 }),
          snare: part(I.snare, { gain: 0.353, rev: 0.45 }, { tone: 170, decay: 0.3 }),
          hat:   part(I.hat, { gain: 0.202 }),
          tom:   part(I.tom, { gain: 0.471, rev: 0.3 }),
          drone: part(I.pad, { gain: 0.214, rev: 0.3 }, { det: [-14, 0, 14], cut: 320, q: 1.6, a: 1.6, r: 1.4, s: 1 }),
          sub:   part(I.bass, { gain: 0.626, gate: 0.7 }, { cut: 260, env: 2.0, fdec: 0.22, q: 3 }),
          bell:  part(I.bell, { gain: 0.168 }),
          choir: part(I.choir, { gain: 0.46 }),
          arp:   part(I.pluck, { gain: 0.366, pan: -0.25 }),
          lead:  part(I.lead, { gain: 0.445, rev: 0.3, dly: 0.3 }),
          rise:  part(I.rise, { gain: 0.282 }),
        },
        sections: {
          I: { bars: 4,
            boom:  cat(HIT, Z, HIT, Z),
            drone: 'd2+a2+d3:64',
            bell:  cat(motif, 'a4:3 d5:3 f5:2 e5:6 .:2 | g5:3 f5:3 e5:2 d5:8'),
            hat:   cat(Z, Z, OFF, OFF),
          },
          A: { bars: 8,
            boom:  once(HIT, 8),
            kick:  cat('x--x------------', 'x--x------x-----'),
            hat:   OFF,
            drone: 'd2+a2+d3:32 | bb1+f2+bb2:32 | g1+d2+g2:32 | a1+e2+a2:32',
            sub:   cat(pulse('d2'), pulse('d2'), pulse('bb1'), pulse('bb1'), pulse('g1'), pulse('g1'), pulse('a1'), 'a1:2 a1:2 a1:2 a1:2 a1:2 a1:2 c#2:2 e2:2'),
            choir: 'a3+d4+f4:32 | bb3+d4+f4:32 | g3+bb3+d4:32 | a3+c#4+e4:32',
            bell:  cat(motif, 'bb4:3 d5:3 f5:2 e5:6 .:2 | d5:3 bb4:3 d5:2 f5:8', 'g4:3 bb4:3 d5:2 c5:6 .:2 | bb4:3 g4:3 a4:2 bb4:8', 'a4:3 c#5:3 e5:2 g5:6 .:2 | f5:3 e5:3 c#5:2 a4:8'),
            tom:   cat(rep(R, 7), '.:8 d3:2 a2:2 f2:2 d2:2'),
            rise:  cat(rep(R, 7), 'c4:16'),
          },
          B: { bars: 8,
            boom:  once(HIT, 8),
            kick:  cat('x-----x---x-----', 'x-----x--xx-----'),
            snare: cat(S3, S3, S3, S3, S3, S3, S3, '--------X---x-xx'),
            hat:   cat(H8, H8, H8, 'x-x-x-x-x-x-xoxo'),
            sub:   cat(roll('d2', 'd3'), roll('f2', 'f3'), roll('bb1', 'bb2'), roll('a1', 'a2'), roll('d2', 'd3'), roll('f2', 'f3'), roll('g1', 'g2'), roll('a1', 'a2')),
            choir: hold('a3+d4+f4', 'a3+c4+f4', 'bb3+d4+f4', 'a3+c#4+e4', 'a3+d4+f4', 'a3+c4+f4', 'bb3+d4+g4', 'a3+c#4+e4'),
            arp:   cat(arp6('d4', 'f4', 'a4', 'e5'), arp6('c4', 'f4', 'a4', 'e5'), arp6('d4', 'f4', 'bb4', 'c5'), arp6('c#4', 'e4', 'a4', 'e5'),
                       arp6('d4', 'f4', 'a4', 'e5'), arp6('c4', 'f4', 'a4', 'e5'), arp6('d4', 'g4', 'bb4', 'd5'), arp6('c#4', 'e4', 'a4', 'g5')),
            lead:  cat('d5:8 f5:4 e5:4', 'c5:8 a4:8', 'd5:6 c5:2 bb4:8', 'a4:4 c#5:4 e5:8', 'd5:8 f5:4 a5:4', 'g5:6 f5:2 c5:8', 'bb4:4 d5:4 g5:6 f5:2', 'e5:8 c#5:4 a4:4'),
            bell:  cat('d6:16', R, R, R, 'a5:16', R, R, R),
            tom:   cat(rep(R, 7), '.:10 f3 d3 a2 a2 f2 d2'),
            rise:  cat(rep(R, 7), 'c4:16'),
          },
        },
      };
    })(),

    // ── SELECT — G minor, 108 BPM. Head-nod electro groove, tick-tock pluck motif, call/response lead. ──
    select: (() => {
      const bG = 'g1:2 . g2 . g1 bb1:2 c2:2 . d2 . f2 d2 bb1', bG2 = 'g1:2 . g2 . g1 bb1:2 c2:2 . db2 . c2 bb1 f2';
      const bEb = 'eb2:2 . eb3 . eb2 g2:2 bb2:2 . g2 . eb2 f2 g2', bD = 'd2:2 . d3 . d2 f#2:2 a2:2 . c3 . a2 f#2 d2';
      const bC = 'c2:2 . c3 . c2 eb2:2 f2:2 . g2 . bb2 g2 eb2';
      const pG = 'g4 . d5 . bb4 . d5 g4 . d5 . bb4 . d5 . f5', pG2 = 'g4 . d5 . bb4 . d5 g4 . d5 . c5 . bb4 . a4';
      const pEb = 'g4 . eb5 . bb4 . eb5 g4 . eb5 . bb4 . eb5 . d5', pD = 'f#4 . d5 . a4 . d5 f#4 . d5 . c5 . a4 . f#4';
      const pC = 'g4 . eb5 . c5 . eb5 g4 . eb5 . c5 . eb5 . g5', pC2 = 'g4 . eb5 . c5 . eb5 g4 . eb5 . d5 . c5 . bb4';
      const st = c => `.:6 ${c}:2 .:6 ${c}:2`;
      return {
        key: 'G minor', bpm: 108, root: 'g', gain: 1.18, form: ['A', 'B'],
        parts: {
          kick:  part(I.kick, { gain: 0.85 }, { f0: 150, f1: 48, decay: 0.24 }),
          clap:  part(I.clap, { gain: 0.638 }),
          snare: part(I.snare, { gain: 0.333 }, { decay: 0.14 }),
          hat:   part(I.hat, { gain: 0.186 }),
          ohat:  part(I.ohat, { gain: 0.133 }),
          rim:   part(I.metal, { gain: 0.098, pan: -0.35, rev: 0.25 }, { freq: 1700, ratio: 1.41, index: 1.2, decay: 0.05 }),
          tom:   part(I.tom, { gain: 0.456 }),
          crash: part(I.crash, { gain: 0.174 }),
          bass:  part(I.bass, { gain: 0.615, gate: 0.75 }, { cut: 300, env: 3.0, fdec: 0.11, q: 6 }),
          pluck: part(I.pluck, { gain: 0.576, pan: 0.25 }, { osc: [['triangle', 0, 0, 0.6], ['square', 0, 1, 0.14]], cut: 1100, env: 2.2, fdec: 0.08, s: 0.15 }),
          keys:  part(I.keys, { gain: 0.327, pan: -0.2 }),
          pad:   part(I.pad, { gain: 0.286 }, { cut: 1200 }),
          lead:  part(I.lead, { gain: 0.412, dly: 0.3 }, { osc: [['square', -6, 0, 0.4], ['sawtooth', 7, 0, 0.4]], cut: 2200 }),
        },
        sections: {
          A: { bars: 8,
            kick:  cat('x-----x---x-----', 'x--x--x---x-x---'),
            clap:  S24,
            snare: cat(Z, Z, Z, '--------------oo', Z, Z, Z, '----------x-x-xx'),
            hat:   'x-xxx-xxx-xxx-xx',
            ohat:  cat(Z, '--------------x-'),
            rim:   '--x----x--x--x--',
            crash: once(HIT, 8),
            bass:  cat(bG, bG2, bEb, bD),
            pluck: cat(pG, pG2, pEb, pD),
            keys:  cat(R, R, R, R, st('bb3+d4+f4+a4'), st('bb3+d4+f4+a4'), st('g3+bb3+d4'), st('f#3+c4+eb4')),
            lead:  cat(R, R, R, R, '.:8 d5:2 f5:2 g5:3 f5', 'bb5:3 a5:3 g5:2 d5:8', '.:8 eb5:2 g5:2 bb5:3 g5', 'a5:3 f#5:3 d5:2 c5:4 a4:4'),
            tom:   cat(rep(R, 7), '.:12 d3 d3 a2 f#2'),
          },
          B: { bars: 8,
            kick:  cat('x--x--x---x-----', 'x--x--x---x--x--'),
            clap:  S24,
            snare: cat(Z, Z, Z, '--------------oo', Z, Z, Z, '--------x-x-xxXX'),
            hat:   H16,
            ohat:  OFF,
            rim:   '--x----x--x--x--',
            crash: once(HIT, 8),
            bass:  cat(bC, bC, bEb, bD),
            pluck: cat(pC, pC2, pEb, pD),
            pad:   hold('c3+eb3+g3+bb3', 'c3+eb3+g3+bb3', 'eb3+g3+bb3+d4', 'd3+f#3+a3+c4'),
            keys:  cat(st('g3+bb3+eb4'), st('g3+bb3+eb4'), st('g3+bb3+d4'), st('f#3+c4+eb4')),
            lead:  cat('g5:6 f5:2 eb5:4 c5:4', 'd5:3 eb5:3 f5:2 g5:8', 'bb5:6 g5:2 eb5:4 g5:4', 'a5:6 f#5:2 d5:4 c5:4',
                       'g5:6 f5:2 eb5:4 c5:4', 'd5:3 eb5:3 g5:2 c6:8', 'bb5:4 g5:4 eb5:4 d5:4', 'd5:3 f#5:3 a5:2 c6:3 a5:3 f#5:2'),
            tom:   cat(rep(R, 7), '.:9 g3 .:2 d3 .:3'),
          },
        },
      };
    })(),

    // ── FOUNDRY — E phrygian riff, 140 BPM. Four-on-the-floor, distorted 16th bass, anvils, hemiola hook. ──
    fight_foundry: (() => {
      const r1 = 'e2 e2 . e2 e2 . e2 . e2 e2 . e2 g2:2 f2:2', r2 = 'e2 e2 . e2 e2 . e2 . e2 e2 . e2 bb2:2 a2:2';
      const r3 = 'e2 e2 . e2 e2 . g2:2 f2:2 e2:2 d2:2 d#2:2';
      const o1 = 'e2 e2 e3 e2 e2 e3 e2 e3 e2 e2 e3 e2 g2:2 f2:2', o2 = 'e2 e2 e3 e2 e2 e3 e2 e3 e2 e2 e3 e2 bb2:2 a2:2';
      const h1 = 'e4:2 e4 g4:2 e4 a4:2 e4 b4:2 a4 g4:2 .:2', h2 = 'e4:2 e4 g4:2 e4 a4:2 g4 f4:2 d4 e4:4';
      const h3 = 'b4:2 b4 d5:2 b4 e5:2 b4 d5:2 b4 a4:2 .:2', h4 = 'g4:2 g4 a4:2 g4 f4:2 e4 d4:2 f4 e4:4';
      const h4x = 'g4:2 g4 a4:2 g4 f4:2 e4 d4 e4 g4 b4 e5 g5 b5';
      const Em = arp6('e4', 'g4', 'b4', 'd5'), Cc = arp6('c4', 'e4', 'g4', 'c5'), Dd = arp6('d4', 'f#4', 'a4', 'd5');
      const A = { bars: 8,
        kick:  cat(K4, 'x---x---x---x-x-', K4, 'x---x---x---x-x-', K4, 'x---x---x---x-x-', K4, 'x---x---x-x-----'),
        snare: cat(S24, S24, S24, '----X-------X-oo', S24, S24, S24, '----X---x-xx-xXX'),
        hat:   'x-xox-xox-xox-xo',
        ohat:  OFF,
        crash: once(HIT, 8),
        tom:   cat(rep(R, 7), '.:9 e3 .:2 b2 .:3'),
        clang: '----x--x----x---',
        tick:  'x--x--x--x--x-x-',
        bass:  cat(r1, r2, r1, r3),
        lead:  cat(h1, h2, h3, h4, h1, h2, h3, h4x),
        arp:   cat(Em, Em, Em, arp6('e4', 'g4', 'b4', 'e5')),
      };
      return {
        key: 'E minor (phrygian)', bpm: 140, root: 'e', gain: 0.92, form: ['A', 'B', 'A2', 'C'],
        pump: { bass: 0.45, music: 0.5 },
        parts: {
          kick:  part(I.kick, { gain: 0.86, drive: 0.25 }, { f0: 165, f1: 48, decay: 0.24 }),
          snare: part(I.snare, { gain: 0.377, rev: 0.16 }, { tone: 200, noise: 0.95 }),
          hat:   part(I.hat, { gain: 0.167 }),
          ohat:  part(I.ohat, { gain: 0.17, lvl: L1 }),
          crash: part(I.crash, { gain: 0.219 }),
          tom:   part(I.tom, { gain: 0.659 }),
          clang: part(I.metal, { gain: 0.207, pan: -0.3, lvl: L1 }, { freq: 415, ratio: 2.76, index: 4, decay: 0.32 }),
          tick:  part(I.metal, { gain: 0.116, pan: 0.4, lvl: L3 }, { freq: 1480, ratio: 1.48, index: 2.4, decay: 0.06 }),
          bass:  part(I.bass, { gain: 0.382 }, { osc: [['sawtooth', 0, 0, 0.5], ['square', -8, 0, 0.25], ['sawtooth', 10, 0, 0.25]], drive: 0.6, cut: 430, env: 2.6, fdec: 0.13, q: 5 }),
          pad:   part(I.pad, { gain: 0.359, lvl: L1 }),
          lead:  part(I.lead, { gain: 0.625, lvl: L2 }, { osc: [['sawtooth', -9, 0, 0.4], ['sawtooth', 9, 0, 0.4], ['square', 0, -1, 0.2]] }),
          arp:   part(I.pluck, { gain: 0.375, pan: -0.25, lvl: L3 }),
          rise:  part(I.rise, { gain: 0.342 }),
        },
        sections: {
          A,
          B: { bars: 8,
            kick:  K4,
            snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---X---XXXX'),
            hat:   H16,
            ohat:  OFF,
            crash: once(HIT, 8),
            clang: S24.toLowerCase(),
            tick:  'x--x--x--x--x-x-',
            bass:  cat(cyc('c2', 'c2', 'c3'), cyc('c2', 'c2', 'c3'), cyc('d2', 'd2', 'd3'), cyc('d2', 'd2', 'd3'),
                       cyc('c2', 'c2', 'c3'), cyc('c2', 'c2', 'c3'), cyc('d2', 'd2', 'd3'), 'b1 b1 b2 b1 b1 b2 b1 b1 b2 b1 b1 b2 d#2 d#2 f#2 f#2'),
            pad:   hold('c3+g3+c4+e4', 'c3+g3+b3+e4', 'd3+a3+d4+f#4', 'd3+a3+c4+f#4', 'c3+g3+c4+e4', 'c3+g3+b3+e4', 'd3+a3+d4+f#4', 'b2+f#3+b3+d#4'),
            lead:  cat('g4:6 e4:2 g4:4 c5:4', 'b4:6 g4:2 e4:8', 'a4:6 f#4:2 a4:4 d5:4', 'c5:6 a4:2 f#4:8',
                       'g4:6 e4:2 g4:4 c5:4', 'e5:6 d5:2 c5:8', 'd5:6 c5:2 a4:4 d5:4', 'd#5:8 b4:4 f#4:2 b4:2'),
            arp:   cat(Cc, Cc, Dd, Dd, Cc, Cc, Dd, arp6('b3', 'd#4', 'f#4', 'b4')),
          },
          A2: Object.assign({}, A, {
            bass: cat(o1, o2, o1, r3),
            hat:  'XoxoXoxoXoxoXoxo',
            kick: cat('x---x---x---x-x-', 'x---x--xx---x---', 'x---x---x---x-x-', 'x---x--xx---x---', 'x---x---x---x-x-', 'x---x--xx---x---', K4, 'x---x---x-x-----'),
          }),
          C: { bars: 8,
            kick:  cat('x-----x---x-----', 'x-----x---x--x--', 'x-----x---x-----', 'x-----x---x-xx--', K4, K4, H8, Z),
            snare: cat(S3, S3, S3, S3, K4, K4, H8, 'xxxxxxxxxxxxXXXX'),
            hat:   cat(K4, K4, K4, K4, H8, H8, H16, H16),
            crash: once(HIT, 8),
            clang: cat(rep('x--x--x---x-x---', 4), rep('----x-------x---', 4)),
            bass:  cat('e2:6 e2:2 .:2 e2:2 g2:2 f2:2', 'e2:6 e2:2 .:2 e2:2 bb2:2 a2:2', 'e2:6 e2:2 .:2 e2:2 g2:2 f2:2', 'e2:6 e2:2 .:2 e2:2 bb2:2 a2:2',
                       pulse('e2'), pulse('e2'), cyc('e2'), 'e2 e2 e2 e2 f2 f2 f2 f2 g2 g2 g2 g2 a2 a2 b2 b2'),
            lead:  cat('.:8 b4:2 d5:2 e5:4', R, '.:8 b4:2 d5:2 f5:4', 'e5:8 .:8', 'e4:8 g4:8', 'a4:8 b4:8', 'd5:8 e5:8', 'g5:4 a5:4 b5:8'),
            arp:   cat(Em, Em, Em, Em, Em, Em, arp6('e4', 'g4', 'b4', 'e5'), arp6('e4', 'g4', 'b4', 'e5')),
            rise:  cat(rep(R, 6), 'c4:32'),
          },
        },
      };
    })(),

    // ── ROOFTOP — F# minor, 132 BPM. Dark synthwave: rolling bass, 3-against-4 add9 arps, soaring lead. ──
    fight_rooftop: (() => {
      const aF = arp6('f#4', 'a4', 'c#5', 'g#5'), aD = arp6('d4', 'f#4', 'a4', 'e5'), aE = arp6('e4', 'g#4', 'b4', 'f#5');
      const aB = arp6('b3', 'd4', 'f#4', 'c#5'), aC = arp6('c#4', 'e4', 'g#4', 'd#5'), aC7 = arp6('c#4', 'f4', 'g#4', 'b4');
      const bF = roll('f#2', 'f#3'), bD = roll('d2', 'd3'), bE = roll('e2', 'e3'), bB = roll('b1', 'b2'), bC = roll('c#2', 'c#3');
      const bounce = (r, o) => cyc(r, r, o, r, r, o, r, o);
      const eRun = 'e2 e2 e2 e2 e2 e2 e3 e2 e2 e2 g#2 g#2 b2 b2 e3 e3';
      const pF = 'f#3+a3+c#4+e4', pD = 'd3+f#3+a3+c#4', pE = 'e3+g#3+b3+e4', pB = 'b2+d3+f#3+a3', pC = 'c#3+e3+g#3+b3', pC7 = 'c#3+f3+g#3+b3';
      const fill = '.:8 f#3 f#3 . c#3 c#3 . a2 a2';
      const A = { bars: 8,
        kick:  cat(K4, K4, K4, K4, K4, K4, K4, 'x---x---x-------'),
        snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X-------X-xx'),
        hat:   OFF,
        shaker: H16,
        crash: once(HIT, 8),
        tom:   cat(rep(R, 7), fill),
        bass:  cat(bF, bF, bD, bE, bF, bF, bD, eRun),
        arp:   cat(aF, aF, aD, aE),
        pad:   hold(pF, pF, pD, pE),
        lead:  cat('c#5:6 b4:2 a4:4 b4:4', 'c#5:4 e5:4 c#5:8', 'd5:6 c#5:2 a4:4 f#4:4', 'g#4:4 b4:4 e5:6 d5:2',
                   'c#5:6 b4:2 a4:4 b4:4', 'c#5:4 f#5:4 e5:8', 'd5:6 e5:2 f#5:4 a5:4', 'g#5:8 e5:4 b4:4'),
        bell:  cat('c#6:16', R, R, R),
      };
      return {
        key: 'F# minor', bpm: 132, root: 'f#', gain: 1.26, form: ['A', 'B', 'A2'],
        pump: { bass: 0.5, music: 0.55 },
        parts: {
          kick:  part(I.kick, { gain: 0.86 }, { f0: 150, f1: 47, decay: 0.26 }),
          snare: part(I.snare, { gain: 0.358, rev: 0.3 }, { tone: 180, decay: 0.24, hp: 1100 }),
          clap:  part(I.clap, { gain: 0.861, lvl: L1 }),
          hat:   part(I.hat, { gain: 0.202 }, { decay: 0.07 }),
          shaker: part(I.shaker, { gain: 0.085, lvl: L3 }),
          crash: part(I.crash, { gain: 0.181 }),
          tom:   part(I.tom, { gain: 0.441, rev: 0.3 }, { decay: 0.32 }),
          bass:  part(I.bass, { gain: 0.6, gate: 0.72 }, { cut: 420, env: 2.3, fdec: 0.12, q: 4 }),
          arp:   part(I.pluck, { gain: 0.339, pan: 0.2, dly: 0.36, lvl: L1 }),
          pad:   part(I.pad, { gain: 0.289, lvl: L1 }, { cut: 1300 }),
          lead:  part(I.lead, { gain: 0.458, rev: 0.25, dly: 0.3, lvl: L2 }),
          bell:  part(I.bell, { gain: 0.231, lvl: L3 }),
        },
        sections: {
          A,
          B: { bars: 8,
            kick:  cat(K4, K4, K4, 'x---x---x---x-x-', K4, K4, K4, 'x---x---x-------'),
            snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---x-x-xxXX'),
            clap:  S24.toLowerCase(),
            hat:   H8,
            shaker: H16,
            crash: once(HIT, 8),
            tom:   cat(rep(R, 7), '.:9 c#3 . g#2 .:4'),
            bass:  cat(bB, bC, bD, bE, bB, bC, bD, bC),
            arp:   cat(aB, aC, aD, aE, aB, aC, aD, aC7),
            pad:   hold(pB, pC, pD, pE, pB, pC, pD, pC7),
            lead:  cat('b4:3 d5:3 f#5:2 e5:3 d5:3 b4:2', 'c#5:3 e5:3 g#5:2 f#5:3 e5:3 c#5:2', 'd5:3 f#5:3 a5:2 g#5:3 f#5:3 d5:2', 'e5:3 g#5:3 b5:2 a5:4 g#5:4',
                       'b5:6 a5:2 f#5:8', 'g#5:6 f#5:2 e5:8', 'f#5:6 e5:2 d5:4 a4:4', 'f5:8 c#5:4 g#4:4'),
            bell:  cat('b5:16', R, R, R, 'b5:16', R, R, 'c#6:16'),
          },
          A2: Object.assign({}, A, {
            bass: cat(bounce('f#2', 'f#3'), bounce('f#2', 'f#3'), bounce('d2', 'd3'), bounce('e2', 'e3'), bounce('f#2', 'f#3'), bounce('f#2', 'f#3'), bounce('d2', 'd3'), eRun),
            hat:  H8,
            clap: S24.toLowerCase(),
            lead: cat('f#5:6 e5:2 c#5:4 e5:4', 'f#5:4 a5:4 g#5:8', 'f#5:6 e5:2 d5:4 a4:4', 'b4:4 e5:4 g#5:6 f#5:2',
                      'f#5:6 e5:2 c#5:4 e5:4', 'f#5:4 a5:4 c#6:8', 'a5:6 f#5:2 d5:4 f#5:4', 'e5:4 g#5:4 b5:4 e5:2 g#5:2'),
            snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---x-x-xxXX'),
          }),
        },
      };
    })(),

    // ── STREET — C minor, 98 BPM, swung. Boom-bap: fat kick/snare, gritty syncopated bass, blues-lick whine lead. ──
    fight_street: (() => {
      const b1 = 'c2:3 .:4 c2 .:2 eb2:2 f2:2 g2 bb1', b2 = 'c2:3 .:3 c3 c2 .:2 bb1:2 c2:2 .:2', b4 = 'c2:3 .:4 c2 .:2 ab1:2 g1:2 g1 b1';
      const l1 = '.:2 g4 bb4 c5:2 . bb4 g4:2 f4 eb4:2 . c4:2', l2 = '.:2 eb4 f4 gb4 g4:2 bb4 . g4:2 f4 eb4 c4:3';
      const l3 = '.:2 g4 bb4 c5:2 . eb5 c5:2 bb4 g4:2 . bb4:2', l4 = 'c5:3 bb4 g4:2 f4 eb4 f4:2 g4:2 .:4';
      const st = (a, b) => `.:3 ${a}:2 .:5 ${b}:2 .:4`;
      const kCm = st('eb4+g4+bb4', 'eb4+g4+bb4+d5');
      return {
        key: 'C minor', bpm: 98, root: 'c', swing: 0.18, gain: 0.93, form: ['A', 'B', 'C'], delay: 4,
        pump: { bass: 0.35, music: 0.4 },
        parts: {
          kick:  part(I.kick, { gain: 0.95, drive: 0.18 }, { f0: 135, f1: 43, sweep: 0.09, decay: 0.34 }),
          snare: part(I.snare, { gain: 0.43, rev: 0.2 }, { tone: 175, body: 0.7, noise: 0.9, decay: 0.24, hp: 1000 }),
          clap:  part(I.clap, { gain: 0.989 }),
          hat:   part(I.hat, { gain: 0.227 }, { decay: 0.05 }),
          ohat:  part(I.ohat, { gain: 0.217, lvl: L1 }),
          shaker: part(I.shaker, { gain: 0.112, lvl: L3 }),
          tom:   part(I.tom, { gain: 0.683 }),
          crash: part(I.crash, { gain: 0.221 }),
          bass:  part(I.bass, { gain: 0.419, gate: 0.9 }, { osc: [['sawtooth', 0, 0, 0.5], ['square', -5, 0, 0.35], ['sine', 0, 0, 0.15]], drive: 0.5, cut: 340, env: 2.2, fdec: 0.2, q: 4, s: 0.8 }),
          keys:  part(I.keys, { gain: 0.512, lvl: L1 }),
          lead:  part(I.lead, { gain: 0.706, lvl: L2 }, { osc: [['sawtooth', 0, 0, 0.5], ['square', 6, 0, 0.3]], cut: 2300, glide: 0.022, vib: { rate: 5.8, depth: 16, delay: 0.14 } }),
          stab:  part(I.stab, { gain: 0.672, lvl: L3 }, { cut: 800, env: 2.8 }),
        },
        sections: {
          A: { bars: 8,
            kick:  cat('x------x--x-----', 'x--x-----xx-----', 'x------x--x-----', 'x--x-----xx--x--'),
            snare: cat(S24, '----X--o-o--X---', S24, '----X--o-o--X--o', S24, '----X--o-o--X---', S24, '----X--o-o--X-xx'),
            clap:  S24.toLowerCase(),
            hat:   cat(H8, 'x-xox-x-x-xox-x-'),
            ohat:  cat(Z, Z, Z, '--------------x-'),
            shaker: H16,
            crash: once(HIT, 8),
            bass:  cat(b1, b2, b1, b4),
            keys:  cat(kCm, kCm, kCm, st('eb4+g4+bb4', 'd4+f4+b4')),
            lead:  cat(l1, l2, l3, l4),
            stab:  cat('c4+eb4+g4+c5:2 .:14', R, 'c4+eb4+g4+c5:2 .:14', R),
          },
          B: { bars: 4,
            kick:  cat('x------x--x-----', 'x--x-----xx-----', 'x------x--x-----', 'x--x--x---x--x--'),
            snare: cat(S24, '----X--o-o--X---', S24, '----X--o-o--XxXX'),
            clap:  S24.toLowerCase(),
            hat:   'x-xox-x-x-xox-x-',
            ohat:  '--------------x-',
            shaker: H16,
            crash: once(HIT, 4),
            bass:  cat('ab1:3 .:4 ab1 .:2 ab2:2 g2:2 eb2 c2', 'ab1:3 .:3 ab2 ab1 .:2 c2:2 eb2:2 .:2', 'f2:3 .:4 f2 .:2 ab2:2 f2:2 eb2 f2', 'g1:3 .:3 g2 g1 .:2 b1:2 d2:2 g1 b1'),
            keys:  cat(st('c4+eb4+g4', 'c4+eb4+ab4'), st('c4+eb4+g4', 'c4+eb4+ab4'), st('ab3+c4+eb4', 'ab3+c4+f4'), st('b3+d4+f4', 'b3+d4+g4')),
            lead:  cat('c5:4 .:2 eb5:2 c5:3 ab4:3 .:2', 'c5:4 .:2 eb5:2 f5:3 eb5:3 c5:2', 'ab4:4 .:2 c5:2 ab4:3 f4:3 .:2', 'g4:3 b4:3 d5:2 f5:3 d5:3 b4:2'),
            stab:  cat('ab3+c4+eb4+ab4:2 .:14', R, 'f3+ab3+c4+f4:2 .:14', 'g3+b3+d4+g4:2 .:14'),
          },
          C: { bars: 4,
            kick:  cat('x-----x---x--x--', 'x--x--x---x-----', 'x------x--x-----', 'x------x--xx-xx-'),
            snare: cat(Z, '------------X--o', '----X--o-o--X---', '----X--o-o--XxXX'),
            clap:  cat(Z, Z, S24.toLowerCase(), S24.toLowerCase()),
            hat:   'XoxoXoxoXoxoXoxo',
            shaker: H16,
            crash: once(HIT, 4),
            tom:   cat(R, '.:8 g3 . eb3 . c3:2 .:2', R, R),
            bass:  cat(b1, b2, b1, b4),
            keys:  cat(kCm, kCm, kCm, st('eb4+g4+bb4', 'd4+f4+b4')),
            lead:  cat(R, R, l3, l4),
            stab:  cat('c4+eb4+g4+c5:2 .:6 c4+eb4+g4+c5:2 .:6', R, R, R),
          },
        },
      };
    })(),

    // ── SCRAPYARD — B phrygian/locrian riff, 120 BPM half-time. Sludge: detuned saw chug, junk percussion, siren. ──
    fight_scrapyard: (() => {
      const r1 = 'b1:3 b1 .:2 b1:2 d2:3 c2:3 b1:2', r2 = 'b1:3 b1 .:2 b1:2 f2:4 e2:2 d2:2', r4 = 'b1:3 b1 .:2 b1:2 g2:2 f#2:2 f2:2 c2:2';
      const riff = cat(r1, r2, r1, r4);
      const hook = cat('b4:6 c5:2 b4:4 f#4:4', 'd5:6 c5:2 b4:8', 'b4:6 c5:2 d5:4 f5:4', 'e5:6 d5:2 c5:4 a#4:4',
                       'b4:6 c5:2 b4:4 f#4:4', 'd5:6 e5:2 f#5:8', 'g5:6 f#5:2 d5:4 b4:4', 'c5:8 a#4:8');
      const junk = '.:3 a4 .:6 e5 .:2 a4 .:2';
      const A = { bars: 8,
        kick:  cat('x--x------x-----', 'x--x------x--x--', 'x--x------x-----', 'x--x------x-xx--'),
        snare: cat(S3, S3, S3, S3, S3, S3, S3, '--------X---x-xx'),
        hat:   H8,
        ohat:  cat(Z, '--------------x-'),
        crash: once(HIT, 8),
        junk:  cat(junk, '.:3 a4 .:6 e5 .:2 d5 a4 .'),
        chain: 'x-xxx-xxx-xxx-xx',
        bass:  riff,
        chug:  riff,
        lead:  hook,
        siren: cat('b4:16', 'f5:16', 'b4:16', 'c5:16'),
      };
      return {
        key: 'B minor (phrygian/locrian)', bpm: 120, root: 'b', gain: 0.73, form: ['A', 'B', 'A2'],
        pump: { bass: 0.4, music: 0.5 },
        parts: {
          kick:  part(I.kick, { gain: 0.95, drive: 0.3 }, { f0: 140, f1: 42, sweep: 0.09, decay: 0.34 }),
          snare: part(I.snare, { gain: 0.44, rev: 0.32 }, { tone: 165, body: 0.65, noise: 1.0, decay: 0.3, hp: 900, lp: 8000 }),
          hat:   part(I.hat, { gain: 0.29 }, { hp: 6000, lp: 9500, decay: 0.06 }),
          ohat:  part(I.ohat, { gain: 0.204 }, { hp: 5000, lp: 9000, decay: 0.3 }),
          crash: part(I.crash, { gain: 0.232 }, { hp: 3000, lp: 9000, decay: 1.8 }),
          tom:   part(I.tom, { gain: 0.644, rev: 0.25 }, { decay: 0.34 }),
          junk:  part(I.metal, { gain: 0.207, pan: 0.35, rev: 0.3, lvl: L1 }, { ratio: 3.37, index: 4.5, decay: 0.2 }),
          chain: part(I.shaker, { gain: 0.108, lvl: L3 }, { hp: 3500, lp: 8000, decay: 0.06 }),
          bass:  part(I.bass, { gain: 0.397, gate: 0.9 }, { osc: [['sawtooth', 0, 0, 0.6], ['square', -7, 0, 0.3]], drive: 0.4, cut: 300, env: 2.0, fdec: 0.24, q: 3, s: 0.85 }),
          chug:  part(I.bass, { bus: 'music', gain: 0.303, gate: 0.82, tr: 12, rev: 0.1, lvl: L1 },
                      { osc: [['sawtooth', -15, 0, 0.36], ['sawtooth', 15, 0, 0.36], ['sawtooth', 0, 7 / 12, 0.26]], drive: 0.8, cut: 1300, env: 1.3, fdec: 0.2, q: 1.2, a: 0.005, d: 0.2, s: 0.75, r: 0.06 }),
          pad:   part(I.pad, { gain: 0.339, lvl: L1 }, { det: [-16, 16], cut: 1100 }),
          lead:  part(I.lead, { gain: 0.636, rev: 0.28, dly: 0.26, lvl: L2 }, { osc: [['sawtooth', -16, 0, 0.45], ['sawtooth', 16, 0, 0.45], ['sawtooth', 0, -1, 0.2]], cut: 2000, glide: 0.035, vib: { rate: 4.6, depth: 18, delay: 0.25 } }),
          siren: part(I.lead, { gain: 0.088, pan: -0.4, rev: 0.5, dly: 0.2, gate: 1, lvl: L3 }, { osc: [['triangle', 0, 0, 0.7], ['sawtooth', 5, 0, 0.2]], cut: 3000, env: 0, glide: 0.5, a: 0.3, s: 1, r: 0.3, vib: { rate: 6.5, depth: 30, delay: 0.5 } }),
        },
        sections: {
          A,
          B: { bars: 8,
            kick:  cat('x--x--x---x--x--', 'x--x--x---x-----'),
            snare: cat(S3, S3, S3, S3, S3, S3, S3, '--------X-x-xxXX'),
            hat:   H8,
            ohat:  OFF,
            crash: once(HIT, 8),
            junk:  '.:6 e5 .:5 a4 .:3',
            chain: 'x-xxx-xxx-xxx-xx',
            tom:   cat(rep(R, 7), '.:9 f#3 . d3 .:4'),
            bass:  cat(pulse('g1'), 'g1:2 g1:2 g2:2 g1:2 g1:2 g1:2 g2:2 g1:2', pulse('e2'), 'f#2:2 f#2:2 f#3:2 f#2:2 f#2:2 f#2:2 f#3:2 f#2:2',
                       pulse('g1'), 'g1:2 g1:2 g2:2 g1:2 g1:2 g1:2 g2:2 g1:2', pulse('e2'), 'f#2:2 f#2:2 f#3:2 f#2:2 a#2:2 a#2:2 c#3:2 c#3:2'),
            chug:  cat('g1:16', 'g1:16', 'e2:16', 'f#2:16'),
            pad:   hold('g3+b3+d4', 'g3+b3+d4', 'e3+g3+b3', 'f#3+a#3+c#4', 'g3+b3+d4', 'g3+b3+d4', 'e3+g3+b3', 'f#3+a#3+c#4+e4'),
            lead:  cat('d5:8 b4:4 g4:4', 'd5:6 e5:2 d5:8', 'e5:8 b4:4 g4:4', 'f#5:6 e5:2 c#5:4 a#4:4',
                       'd5:8 g5:4 d5:4', 'b5:6 a5:2 g5:8', 'e5:4 g5:4 b5:8', 'a#5:8 f#5:4 c#5:4'),
            siren: cat('d5:16', 'g5:16', 'e5:16', 'f#5:16'),
          },
          A2: Object.assign({}, A, {            // same riff, but the drums switch from half-time to a straight backbeat
            kick:  cat('x-----x-x-----x-', 'x--x--x-x-------', 'x-----x-x-----x-', 'x--x--x-x---x-x-'),
            snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---x-x-xxXX'),
            hat:   'x-xox-xox-xox-xo',
            ohat:  OFF,
            tom:   cat(rep(R, 7), '.:9 f#3 .:2 b2 .:3'),
          }),
        },
      };
    })(),

    // ── CATHEDRAL — A harmonic minor, 144 BPM. Pipe organ + choir over a galloping rhythm section, baroque pedal-point arps. ──
    fight_cathedral: (() => {
      const g = (r, o) => gallop(r, o);
      const brk = (a, b, c, d) => cyc(a, b, c, b, d, c, b, c);
      const oA = 'a2+e3+a3+c4+e4', oF = 'f2+c3+f3+a3+c4', oE = 'e2+b2+e3+g#3+b3', oG = 'g2+d3+g3+b3+d4', oD = 'd3+a3+d4+f4', oC = 'c3+g3+c4+e4';
      const cA = 'a3+c4+e4', cF = 'a3+c4+f4', cE = 'g#3+b3+e4', cG = 'g3+b3+d4', cD = 'a3+d4+f4', cC = 'g3+c4+e4';
      const pA1 = 'a5 e5 b5 e5 c6 e5 b5 e5 a5 e5 g#5 e5 a5 e5 c5 e5', pA2 = 'c6 e5 d6 e5 e6 e5 d6 e5 c6 e5 b5 e5 a5 e5 b5 e5';
      const pF = 'a5 f5 c6 f5 d6 f5 c6 f5 a5 f5 c6 f5 a5 f5 g5 f5', pE = 'g#5 e5 b5 e5 d6 e5 b5 e5 g#5 e5 b5 e5 e6 e5 d6 b5';
      const pG = 'b5 g5 d6 g5 e6 g5 d6 g5 b5 g5 d6 g5 b5 g5 a5 g5';
      const kA = cat('x-----x-x-x-----', 'x--x--x-x-----x-');
      const A = { bars: 8,
        kick:  kA,
        snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---x-x-xxXX'),
        hat:   H8,
        ohat:  cat(Z, '--------------x-'),
        crash: once(HIT, 8),
        tom:   cat(rep(R, 7), '.:9 e3 .:2 b2 .:3'),
        bass:  cat(g('a1', 'a2'), g('a1', 'a2'), g('f2', 'f3'), g('e2', 'e3'), g('a2', 'a3'), g('g2', 'g3'), g('f2', 'f3'), g('e2', 'e3')),
        organ: hold(oA, oA, oF, oE, oA, oG, oF, oE),
        choir: hold(cA, cA, cF, cE, cA, cG, cF, cE),
        lead:  cat('e5:8 c5:4 a4:4', 'e5:6 d5:2 c5:4 b4:4', 'a4:8 c5:4 f5:4', 'e5:8 g#4:4 b4:4', 'e5:8 c5:4 a4:4', 'd5:6 e5:2 d5:4 b4:4', 'c5:8 a4:4 f4:4', 'e4:4 g#4:4 b4:4 e5:4'),
        pipes: cat(pA1, pA2, pF, pE, pA1, pG, pF, pE),
        bell:  cat('a4:16', R, R, R, 'e5:16', R, R, R),
      };
      return {
        key: 'A minor (harmonic)', bpm: 144, root: 'a', gain: 0.88, form: ['A', 'B', 'A2', 'B'],
        pump: { bass: 0.4, music: 0.45 },
        parts: {
          kick:  part(I.kick, { gain: 0.86, drive: 0.12 }, { f0: 160, f1: 50, decay: 0.22 }),
          snare: part(I.snare, { gain: 0.385, rev: 0.28 }, { tone: 195, decay: 0.22 }),
          hat:   part(I.hat, { gain: 0.226 }, { decay: 0.055 }),
          ohat:  part(I.ohat, { gain: 0.205 }),
          crash: part(I.crash, { gain: 0.217, rev: 0.4 }),
          tom:   part(I.tom, { gain: 0.536, rev: 0.3 }, { decay: 0.3 }),
          bass:  part(I.bass, { gain: 0.465, gate: 0.8 }, { osc: [['sawtooth', 0, 0, 0.5], ['square', -6, 1, 0.22], ['sawtooth', 8, 0, 0.2]], drive: 0.3, cut: 450, env: 2.2, fdec: 0.12, q: 3.5 }),
          organ: part(I.organ, { gain: 0.212, lvl: L1 }),
          choir: part(I.choir, { gain: 0.531, lvl: L1 }),
          lead:  part(I.lead, { gain: 0.625, rev: 0.3, dly: 0.24, lvl: L2 }, { osc: [['sawtooth', -8, 0, 0.42], ['sawtooth', 8, 0, 0.42], ['square', 0, 1, 0.12]], cut: 2800 }),
          pipes: part(I.pluck, { gain: 0.238, pan: 0.25, rev: 0.4, dly: 0.14, gate: 0.85, lvl: L3 }, { osc: [['square', 0, 0, 0.4], ['triangle', 0, 1, 0.3], ['square', 4, -1, 0.15]], cut: 2400, env: 0.8, fdec: 0.1, q: 0.8, a: 0.006, d: 0.1, s: 0.7, r: 0.07 }),
          bell:  part(I.bell, { gain: 0.268, lvl: L1 }, { decay: 2.2 }),
        },
        sections: {
          A,
          B: { bars: 8,
            kick:  cat('x--xx---x--xx---', 'x--xx---x--xx-x-'),
            snare: cat(S24, S24, S24, S24, S24, S24, S24, '----X---X-x-XXXX'),
            hat:   'x-xox-xox-xox-xo',
            ohat:  OFF,
            crash: once(HIT, 8),
            tom:   cat(rep(R, 7), '.:9 e3 . b2 .:4'),
            bass:  cat(g('d2', 'd3'), g('g2', 'g3'), g('c2', 'c3'), g('f2', 'f3'), g('d2', 'd3'), g('e2', 'e3'), g('a1', 'a2'), 'e2:2 e2 e2 e2:2 e2 e2 e2:2 e2 e2 g#2 g#2 b2 b2'),
            organ: hold(oD, oG, oC, oF, oD, oE, oA, oE),
            choir: hold(cD, cG, cC, cF, cD, cE, cA, cE),
            lead:  cat('f5:6 e5:2 d5:8', 'd5:6 c5:2 b4:8', 'e5:6 d5:2 c5:8', 'c5:6 b4:2 a4:8', 'd5:4 f5:4 a5:8', 'g#5:6 f5:2 e5:8', 'a5:8 e5:4 c5:4', 'b4:4 d5:4 e5:4 g#5:4'),
            pipes: cat(brk('d5', 'f5', 'a5', 'd6'), brk('d5', 'g5', 'b5', 'd6'), brk('c5', 'e5', 'g5', 'c6'), brk('c5', 'f5', 'a5', 'c6'),
                       brk('d5', 'f5', 'a5', 'd6'), brk('b4', 'e5', 'g#5', 'b5'), brk('c5', 'e5', 'a5', 'c6'), 'e5 g#5 b5 e6 d6 b5 g#5 b5 e5 g#5 b5 d6 e6 d6 b5 g#5'),
            bell:  cat('d5:16', R, R, R, 'd5:16', R, 'a4:16', R),
          },
          A2: Object.assign({}, A, {            // organ + choir carry the first half over a stripped beat; the lead returns up top
            kick:  cat('x-------x-------', 'x-------x-----x-', 'x-------x-------', 'x-----x-x-x-x-x-', 'x-----x-x-x-----', 'x--x--x-x-----x-', 'x-----x-x-x-----', 'x--x--x-x-------'),
            snare: cat(Z, Z, Z, '--------x-x-xxXX', S24, S24, S24, '----X---x-x-xxXX'),
            hat:   cat(K4, K4, K4, H8, H8, H8, H8, H8),
            tom:   cat('.:12 a2:2 e2:2', R, '.:12 f2:2 c3:2', R, R, R, R, '.:9 e3 .:2 b2 .:3'),
            lead:  cat(R, R, R, R, 'a5:8 e5:4 c5:4', 'b5:6 a5:2 g5:4 d5:4', 'a5:8 f5:4 c5:4', 'b5:4 g#5:4 e5:4 b4:4'),
          }),
        },
      };
    })(),
  };

  // ── stingers: one-shot mini-songs written in E, transposed into the key of the loop that is playing ──
  const STING_DEFS = {
    round: {        // "da-da-DUM": two grace hits into a big minor stab
      bpm: 150, root: 'e', tail: 1.6, form: ['S'],
      parts: {
        kick:  part(I.kick, { gain: 0.8 }),
        snare: part(I.snare, { gain: 0.5 }),
        crash: part(I.crash, { gain: 0.22 }),
        boom:  part(I.boom, { gain: 0.5 }, { decay: 1.1 }),
        stab:  part(I.stab, { gain: 0.85, rev: 0.35 }, { det: [-14, 0, 14], cut: 800, env: 3, fdec: 0.35, r: 0.3 }),
      },
      sections: { S: { bars: 1,
        snare: 'xx--------------', kick: 'x-X-------------', crash: '--X-------------', boom: '--X-------------',
        stab:  'd4+a4+d5 . e3+b3+e4+g4+b4:10! .:4',
      } },
    },
    ko: {           // sub drop, tritone stab closing its filter, a falling "doom" tone and a bell toll
      bpm: 100, root: 'e', tail: 2.4, long: true, duck: [0.8, 1700], form: ['S'],
      parts: {
        boom:  part(I.boom, { gain: 0.8 }, { f0: 110, f1: 27, decay: 2.2 }),
        crash: part(I.crash, { gain: 0.2 }, { lp: 8000, decay: 2.4 }),
        stab:  part(I.stab, { gain: 0.8, rev: 0.5 }, { det: [-16, 0, 16], cut: 380, env: 3.2, fdec: 0.9, d: 1.2, s: 0.4, r: 0.8 }),
        fall:  part(I.lead, { gain: 0.4, rev: 0.4, dly: 0.3, gate: 1 }, { glide: 0.2, vib: null }),
        bell:  part(I.bell, { gain: 0.45 }, { decay: 2.6 }),
      },
      sections: { S: { bars: 1,
        boom: HIT, crash: HIT,
        stab: 'e2+b2+e3+g3+bb3:12! .:4',
        fall: 'e5:2 e4:10 .:4',
        bell: 'e4+b4:16',
      } },
    },
    victory: {      // bVI – bVII – I(major): rising fanfare that lands on a held major chord
      bpm: 132, root: 'e', tail: 1.6, long: true, form: ['S'],
      parts: {
        kick:  part(I.kick, { gain: 0.8 }),
        snare: part(I.snare, { gain: 0.42, rev: 0.25 }),
        crash: part(I.crash, { gain: 0.23 }),
        tom:   part(I.tom, { gain: 0.5, rev: 0.25 }),
        bass:  part(I.bass, { gain: 0.6, gate: 0.95 }, { cut: 420, s: 0.85 }),
        stab:  part(I.stab, { gain: 0.36, rev: 0.35 }, { det: [-12, 0, 12], cut: 1100, env: 2.0, fdec: 0.3, s: 0.7, r: 0.35 }),
        lead:  part(I.lead, { gain: 0.58, rev: 0.3, dly: 0.2 }),
        bell:  part(I.bell, { gain: 0.22 }, { decay: 2.0 }),
      },
      sections: { S: { bars: 2,
        kick:  'x-------x------- | X---------------',
        snare: '------x-------xx | X---------------',
        crash: 'x-------x------- | X---------------',
        tom:   '.:12 e3 b2 g2 e2 | .:16',
        bass:  'c2:8 d2:8 | e2:14 .:2',
        stab:  'c4+e4+g4:7 . d4+f#4+a4:7 . | e4+g#4+b4+e5:14! .:2',
        lead:  'c5:2 e5 g5 c6:4 d5:2 f#5 a5 d6:4 | e5:2 g#5 b5 e6:10 .:2',
        bell:  '.:16 | e6+b6:16',
      } },
    },
    select: {       // tiny rising confirm flourish
      bpm: 170, root: 'e', tail: 0.9, form: ['S'],
      parts: {
        bell:  part(I.bell, { gain: 0.45, rev: 0.3, dly: 0 }, { index: 1.6, decay: 0.7 }),
        pluck: part(I.pluck, { gain: 0.45, dly: 0 }),
        tick:  part(I.hat, { gain: 0.12 }),
      },
      sections: { S: { bars: 1, bell: 'e5 b5 e6:3 .:11', pluck: 'e4 b4 e5:2 .:12', tick: 'x---------------' } },
    },
  };

  const ALIAS = { fight: 'fight_foundry' };
  const problems = [];
  const SONGS = {}, STINGS = {};
  for (const name of Object.keys(SONG_DEFS)) {
    try { SONGS[name] = compile(name, SONG_DEFS[name], problems); } catch (e) { problems.push(`${name}: ${e && e.message}`); }
  }
  for (const name of Object.keys(STING_DEFS)) {
    try { STINGS[name] = compile('sting:' + name, Object.assign({ loop: false }, STING_DEFS[name]), problems); } catch (e) { problems.push(`sting:${name}: ${e && e.message}`); }
  }
  const TRACKS = Object.keys(SONGS);
  const resolve = name => (typeof name !== 'string' ? null : SONGS[name] ? name : (ALIAS[name] && SONGS[ALIAS[name]]) ? ALIAS[name] : null);

  // ═════════════════════════════════════════════════════════════
  // 4. MIXER
  // ═════════════════════════════════════════════════════════════

  function makeNoise(ac) {                       // 2 s of seeded white noise, shared by every noise voice
    const len = Math.floor(ac.sampleRate * 2), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0), r = rng(0xC0FFEE);
    for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
    return buf;
  }
  function makeImpulse(ac, seconds) {            // generated stereo reverb impulse: decaying noise that darkens over time
    const sr = ac.sampleRate, len = Math.floor(sr * seconds), buf = ac.createBuffer(2, len, sr), pre = Math.floor(sr * 0.012);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch), r = rng(0xBEEF + ch * 7919);
      let lp = 0, sum = 0;
      for (let i = pre; i < len; i++) {
        const x = (i - pre) / (len - pre);
        lp += (r() * 2 - 1 - lp) * (0.55 - 0.42 * x);
        d[i] = lp * Math.exp(-6.2 * x) * Math.min(1, (1 - x) * 12);
        sum += d[i];
      }
      const mean = sum / (len - pre);
      for (let i = pre; i < len; i++) d[i] -= mean;       // no DC through the convolver
    }
    return buf;
  }
  function driveCurve(amount) {                  // tanh saturation, normalised to ±1
    const k = 1 + amount * 5, n = 1025, c = new Float32Array(n), norm = Math.tanh(k);
    for (let i = 0; i < n; i++) c[i] = Math.tanh(k * (i / (n - 1) * 2 - 1)) / norm;
    return c;
  }
  function clipCurve() {                         // master safety: linear to 0.72, then eases into a 0.97 ceiling (input pre-scaled ×0.5)
    const n = 4097, c = new Float32Array(n), K = 0.72, L = 0.97;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) * 2 - 1) * 2, a = Math.abs(x);
      c[i] = a <= K ? x : Math.sign(x) * (K + (L - K) * Math.tanh((a - K) / (L - K)));
    }
    return c;
  }
  function organWave(ac) {                       // drawbar-ish pipe organ spectrum
    const h = { 1: 1, 2: 0.8, 3: 0.5, 4: 0.6, 5: 0.12, 6: 0.3, 8: 0.35, 10: 0.1, 12: 0.12, 16: 0.14 };
    const re = new Float32Array(17), im = new Float32Array(17);
    for (const k in h) im[k] = h[k];
    return ac.createPeriodicWave(re, im);
  }
  // Pin a mixer node to a fixed stereo layout. Left on the default ('max') a node's channel count
  // follows whatever happens to be connected, so it flips mono↔stereo as panned voices come and go —
  // and every flip makes the browser re-initialise the filters / delay / reverb downstream (a click).
  function stereo(node) {
    try { node.channelCount = 2; node.channelCountMode = 'explicit'; node.channelInterpretation = 'speakers'; } catch (e) { /* fixed-layout node */ }
    return node;
  }
  // Freeze an AudioParam at its current automated value from `at` on (so a new ramp can start there).
  function holdParam(param, at) {
    if (param.cancelAndHoldAtTime) { param.cancelAndHoldAtTime(at); return; }
    const v = param.value;
    param.cancelScheduledValues(at);
    param.setValueAtTime(v, at);
  }

  // One per AudioContext: the master chain everything plays through.
  function makeRig(ac, out, volume, o) {
    o = o || {};
    const rig = { ac, out, offline: !!o.offline, live: 0, peak: 0, born: 0, dropped: 0, waves: {}, duckAmount: 0, duckUntil: -1 };
    const G = v => { const g = stereo(ac.createGain()); g.gain.value = v; return g; };
    rig.wave = name => rig.waves[name] || (rig.waves[name] = organWave(ac));
    rig.noise = makeNoise(ac);
    rig.loopBus = G(1); rig.revIn = G(1); rig.stingBus = G(1); rig.stingRev = G(1);
    rig.duckLP = stereo(ac.createBiquadFilter()); rig.duckLP.type = 'lowpass'; rig.duckLP.frequency.value = OPEN_HZ; rig.duckLP.Q.value = 0.5;
    rig.duckGain = G(1);
    rig.reverb = stereo(ac.createConvolver()); rig.reverb.buffer = makeImpulse(ac, 2.3);
    rig.revOut = G(REV_RETURN);
    rig.sum = G(PRE_GAIN);
    rig.vol = G(volume * OUT_GAIN);
    rig.loopBus.connect(rig.duckLP); rig.duckLP.connect(rig.duckGain); rig.duckGain.connect(rig.sum);
    const revHP = stereo(ac.createBiquadFilter()); revHP.type = 'highpass'; revHP.frequency.value = 220; revHP.Q.value = 0.6;   // keep the tail out of the low end
    rig.revIn.connect(rig.reverb); rig.stingRev.connect(rig.reverb); rig.reverb.connect(revHP); revHP.connect(rig.revOut); rig.revOut.connect(rig.sum);
    rig.stingBus.connect(rig.sum);
    if (o.raw) rig.sum.connect(rig.vol);         // measurement only: bypass the master dynamics
    else {
      const hp = stereo(ac.createBiquadFilter()); hp.type = 'highpass'; hp.frequency.value = 28; hp.Q.value = 0.7;   // rumble / DC guard
      const air = stereo(ac.createBiquadFilter()); air.type = 'highshelf'; air.frequency.value = 3200; air.gain.value = AIR_DB;   // tonal tilt: lift presence a touch
      const comp = stereo(ac.createDynamicsCompressor());
      comp.threshold.value = -7; comp.knee.value = 5; comp.ratio.value = 10; comp.attack.value = 0.004; comp.release.value = 0.15;
      const pre = G(0.5), clip = stereo(ac.createWaveShaper());
      clip.curve = clipCurve();
      rig.sum.connect(hp); hp.connect(air); air.connect(comp); comp.connect(pre); pre.connect(clip); clip.connect(rig.vol);
      rig.comp = comp;
    }
    rig.vol.connect(out);
    return rig;
  }

  // Dip + low-pass the loop for `ms`, then recover.
  function duckRig(rig, amount, ms, at) {
    let a = clamp(+amount || 0, 0, 1), until = at + Math.max(0, +ms || 0) / 1000;
    if (at < rig.duckUntil) { a = Math.max(a, rig.duckAmount); until = Math.max(until, rig.duckUntil); }   // overlapping ducks extend, never shorten
    rig.duckAmount = a; rig.duckUntil = until;
    const g = 1 - 0.85 * a, hz = OPEN_HZ * Math.pow(0.02, a);
    holdParam(rig.duckGain.gain, at); rig.duckGain.gain.setTargetAtTime(g, at, 0.025); rig.duckGain.gain.setTargetAtTime(1, until, 0.2);
    holdParam(rig.revIn.gain, at); rig.revIn.gain.setTargetAtTime(g, at, 0.025); rig.revIn.gain.setTargetAtTime(1, until, 0.2);
    holdParam(rig.duckLP.frequency, at); rig.duckLP.frequency.setTargetAtTime(hz, at, 0.03); rig.duckLP.frequency.setTargetAtTime(OPEN_HZ, until, 0.2);
  }

  const BUS = { drums: 0, bass: 0.45, music: 0.45, lead: 0.12 };      // bus → default sidechain depth
  const levelFor = (lvl, x) => { if (!lvl) return 1; const u = lvl[1] > lvl[0] ? clamp((x - lvl[0]) / (lvl[1] - lvl[0]), 0, 1) : (x >= lvl[0] ? 1 : 0); return u * u * (3 - 2 * u); };

  // One per playing song (or sting): its instruments, buses, delay and fades.
  //   o: { t0, now, dest, revDest, fadeIn, intensity, tr, kind, solo, mute }
  function makeDeck(rig, song, o) {
    const ac = rig.ac, G = v => { const g = stereo(ac.createGain()); g.gain.value = v; return g; };
    const deck = { rig, ac, song, kind: o.kind || 'loop', t0: o.t0, n: 0, tr: o.tr | 0, rand: rng(song.seed), parts: [], pumps: [], persist: [], voices: new Set(), stopAt: Infinity, endAt: Infinity, dead: false, fading: false, inFrom: -Infinity, inTo: -Infinity };
    deck.time = x => { const i = Math.floor(x + 1e-9); return deck.t0 + (x + ((i & 1) ? song.swing : 0)) * song.stepDur; };
    deck.mix = G(song.gain);
    deck.out = G(1); deck.rev = G(1); deck.revBus = G(1);
    deck.mix.connect(deck.out); deck.out.connect(o.dest);
    deck.revBus.connect(deck.rev); deck.rev.connect(o.revDest);
    if (o.fadeIn > 0) {                          // ramp up from silence, finishing `fadeIn` after the first downbeat
      const from = Math.max(0, o.now == null ? o.t0 - 0.05 : o.now), to = Math.max(from + 0.01, o.t0 + o.fadeIn - 0.05);
      deck.inFrom = from; deck.inTo = to;
      for (const g of [deck.out.gain, deck.rev.gain]) { g.setValueAtTime(0, from); g.linearRampToValueAtTime(1, to); }
    }
    // Tempo-synced ping-pong delay: echoes alternate left / right.
    // ONE feedback loop (sum → delay 2T → low-pass → feedback → sum) with a single exit; the left tap (T) and
    // right tap (2T) hang off that exit. Two delays feeding each other would be pulled from two sides, and
    // which side the browser visits first decides where the loop's one-block latency lands — it varies per run.
    const mono = n => { n.channelCount = 1; n.channelCountMode = 'explicit'; return n; };
    const dT = Math.min(1.2, song.delaySteps * song.stepDur);
    const sum = mono(G(1)), loopD = mono(ac.createDelay(3)), loopLP = mono(ac.createBiquadFilter()), fb = mono(G(0.36));
    const dlp = mono(ac.createBiquadFilter()), dhp = mono(ac.createBiquadFilter()), tapL = mono(ac.createDelay(3)), tapR = mono(ac.createDelay(3)), gR = mono(G(0.6)), toRev = G(0.25);
    loopD.delayTime.value = Math.max(0.01, 2 * dT - 128 / ac.sampleRate);          // minus the block the cycle itself adds
    loopLP.type = 'lowpass'; loopLP.frequency.value = 4200;
    dlp.type = 'lowpass'; dlp.frequency.value = 3400; dhp.type = 'highpass'; dhp.frequency.value = 350;
    tapL.delayTime.value = dT; tapR.delayTime.value = 2 * dT;
    deck.dlyIn = G(1);
    deck.dlyIn.connect(sum); sum.connect(loopD); loopD.connect(loopLP); loopLP.connect(fb); fb.connect(sum);
    sum.connect(dlp); dlp.connect(dhp); dhp.connect(tapL); dhp.connect(tapR); tapR.connect(gR);
    if (ac.createStereoPanner) {
      const pL = ac.createStereoPanner(), pR = ac.createStereoPanner();
      pL.pan.value = -0.65; pR.pan.value = 0.65;
      tapL.connect(pL); pL.connect(deck.mix); gR.connect(pR); pR.connect(deck.mix);
    } else { tapL.connect(deck.mix); gR.connect(deck.mix); }
    tapL.connect(toRev); toRev.connect(deck.revBus);
    // buses (+ sidechain gain where the song pumps)
    const buses = {};
    for (const name of Object.keys(BUS)) {
      const depth = song.pump[name] != null ? song.pump[name] : BUS[name], input = G(1);
      if (depth > 0) { const sc = G(1); input.connect(sc); sc.connect(deck.mix); deck.pumps.push({ gain: sc.gain, depth }); } else input.connect(deck.mix);
      buses[name] = input;
    }
    deck.pump = (t, vel) => {
      for (const s of deck.pumps) { s.gain.setTargetAtTime(1 - s.depth * vel, t, 0.006); s.gain.setTargetAtTime(1, t + 0.07, 0.085); }
    };
    // parts
    const x = o.intensity == null ? 1 : o.intensity;
    for (const sp of song.parts) {
      const def = sp.def, inst = INST[def.inst];
      const part = { name: sp.name, def, p: def.p, gate: def.gate == null ? (def.inst === 'mono' ? 0.9 : 1) : def.gate, pump: !!def.pump, play: inst.play, st: null, nz: null, lvl: null, target: 1, quietAt: Infinity, off: false };
      if ((o.solo && o.solo.indexOf(sp.name) < 0) || (o.mute && o.mute.indexOf(sp.name) >= 0)) part.off = true;
      let tail = part.in = G(def.drive ? 1 : def.gain);
      if (def.drive) { const sh = stereo(ac.createWaveShaper()), pg = G(def.gain); sh.curve = driveCurve(def.drive); tail.connect(sh); sh.connect(pg); tail = pg; }
      if (def.pan && ac.createStereoPanner) { const pn = ac.createStereoPanner(); pn.pan.value = def.pan; tail.connect(pn); tail = pn; }
      if (def.lvl) {
        part.lvl = G(levelFor(def.lvl, x)); part.target = part.lvl.gain.value;
        if (part.target <= 0) part.quietAt = -Infinity;
        tail.connect(part.lvl); tail = part.lvl;
      }
      tail.connect(buses[def.bus] || buses.music);
      if (def.rev) { const s = G(def.rev); tail.connect(s); s.connect(deck.revBus); }
      if (def.dly) { const s = G(def.dly); tail.connect(s); s.connect(deck.dlyIn); }
      if (inst.setup) inst.setup(deck, part);
      deck.parts.push(part);
    }
    return deck;
  }

  function setDeckIntensity(deck, x, at, tau) {
    for (const part of deck.parts) {
      if (!part.lvl) continue;
      const g = levelFor(part.def.lvl, x);
      if (g === part.target) continue;
      part.target = g;
      part.lvl.gain.setTargetAtTime(g, at, tau);
      part.quietAt = g <= 0 ? at + tau * 7 : Infinity;        // once it has faded out, stop spending voices on it
    }
  }
  function fadeDeck(deck, at, ms) {              // fade to silence; the scheduler retires it afterwards
    if (deck.fading) return;
    deck.fading = true;
    const end = at + Math.max(0.02, ms / 1000);
    const v = at >= deck.inTo ? 1 : clamp((at - deck.inFrom) / (deck.inTo - deck.inFrom), 0, 1);   // where its own fade-in has got to
    for (const g of [deck.out.gain, deck.rev.gain]) { g.cancelScheduledValues(at); g.setValueAtTime(v, at); g.linearRampToValueAtTime(0, end); }
    deck.stopAt = Math.min(deck.stopAt, end);
    deck.endAt = Math.min(deck.endAt, end + 0.05);
  }
  function killDeck(deck, at) {                  // stop every source it still owns, then (0.2 s later) detach it from the rig
    if (deck.dead) return;
    deck.dead = true;
    for (const s of deck.persist) { try { s.stop(at); } catch (e) { /* never started */ } }
    for (const s of deck.voices) { try { s.stop(at); } catch (e) { /* already ended */ } }
    deck.cleanAt = at + 0.2;
  }
  function detachDeck(deck) {
    try { deck.out.disconnect(); deck.rev.disconnect(); } catch (e) { /* ignore */ }
  }

  // ═════════════════════════════════════════════════════════════
  // 5. SCHEDULER
  // ═════════════════════════════════════════════════════════════

  function scheduleStep(deck, n) {
    const song = deck.song;
    let i = n;
    if (i >= song.totalSteps) {
      if (!song.loop) return false;
      i = song.introSteps + (i - song.introSteps) % song.loopSteps;
    }
    const evs = song.timeline[i];
    if (!evs) return true;
    for (let k = 0; k < evs.length; k++) {
      const ev = evs[k], part = deck.parts[ev.pi];
      if (part.off) continue;
      const t = deck.time(n + ev.pos);
      if (t >= part.quietAt) continue;
      part.play(deck, part, t, ev, deck.time(n + ev.pos + ev.len) - t);
      if (part.pump) deck.pump(t, ev.vel);
    }
    return true;
  }

  // Schedule every step of `deck` that starts before `horizon`. `now` = null when rendering offline.
  function advance(deck, now, horizon) {
    const dur = deck.song.stepDur, end = Math.min(horizon, deck.stopAt);
    if (now != null && end > now) {
      const late = now + 0.01 - (deck.t0 + deck.n * dur);
      if (late > 0) {                            // fell behind (throttled / hidden tab): skip, never pile up
        deck.n += Math.ceil(late / dur);
        S.resyncs++;
      }
    }
    let guard = 0;
    while (deck.t0 + deck.n * dur < end && guard++ < 4096) {
      if (!scheduleStep(deck, deck.n)) {         // a one-shot ran out of steps
        deck.endAt = Math.min(deck.endAt, deck.t0 + deck.song.totalSteps * dur + deck.song.tail);
        deck.stopAt = -Infinity;
        break;
      }
      deck.n++;
      S.steps++;
    }
  }

  // ═════════════════════════════════════════════════════════════
  // 6. LIVE STATE + PUBLIC API
  // ═════════════════════════════════════════════════════════════

  const S = {
    volume: DEFAULT_VOLUME, intensity: DEFAULT_INTENSITY,
    want: null,          // track the game asked for
    playing: null,       // track actually sounding
    cur: null,           // its deck
    held: false,         // silenced by the victory sting (see play())
    heldAt: 0, heldSeen: false,
    jingle: null, jingleEnd: 0,   // the victory sting while it plays: a newly requested loop waits for it
    decks: [], rig: null, own: null, timer: null, armed: false, disarm: null, watched: null,
    lastRoot: 4, lastSting: {},
    starts: 0, steps: 0, resyncs: 0, ticks: 0, errors: 0,
  };

  // The AudioContext to use. sfx.js owns it when present (it is created on the first user gesture);
  // without sfx.js we make our own. `create` is only passed from inside a gesture.
  function ctx(create) {
    if (typeof window === 'undefined') return null;
    try {
      if (typeof SFX !== 'undefined' && SFX && typeof _ctx === 'function') {
        if (!SFX.ctx && create) _ctx();
        return SFX.ctx || null;
      }
      if (!S.own && create) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) S.own = new AC(); }
      return S.own || null;
    } catch (e) { return null; }
  }
  function liveRig(ac) {
    if (S.rig && S.rig.ac === ac) return S.rig;
    S.decks.length = 0; S.cur = null; S.playing = null;
    const out = (typeof SFX !== 'undefined' && SFX && SFX.ctx === ac && SFX.masterGain) ? SFX.masterGain : ac.destination;
    S.rig = makeRig(ac, out, S.volume);
    return S.rig;
  }
  const hidden = () => typeof document !== 'undefined' && !!document.hidden;

  function tick() {
    try {
      S.ticks++;
      const rig = S.rig;
      if (!rig) return;
      const now = rig.ac.currentTime, horizon = now + (hidden() ? AHEAD_HIDDEN : AHEAD);
      for (let i = S.decks.length - 1; i >= 0; i--) {
        const deck = S.decks[i];
        if (deck.dead) { if (now >= deck.cleanAt) { detachDeck(deck); S.decks.splice(i, 1); } continue; }
        if (now >= deck.endAt) { killDeck(deck, now); continue; }
        advance(deck, now, horizon);
      }
      if (S.want && !S.held && S.playing !== S.want) sync();      // a start that was waiting (win jingle) goes now
      if (!S.decks.length && S.timer != null) { clearInterval(S.timer); S.timer = null; }
    } catch (e) { S.errors++; }
  }
  function ensureTimer() {
    if (S.timer == null && typeof setInterval === 'function') S.timer = setInterval(tick, TICK_MS);
  }
  function fadeLoops(now, ms) {
    let any = false;
    for (const d of S.decks) if (d.kind === 'loop' && !d.dead && !d.fading) { fadeDeck(d, now, ms); any = true; }
    return any;
  }

  function startLoop(name) {
    const ac = ctx(false);
    if (!ac || ac.state !== 'running') return false;
    const rig = liveRig(ac), now = ac.currentTime, song = SONGS[name];
    const had = fadeLoops(now, XFADE_MS);
    for (const d of S.decks) if (d.kind === 'sting' && d.song.long && !d.dead) fadeDeck(d, now, 350);   // a new loop cuts a ringing KO / victory tail
    for (let i = S.decks.length - 1, loops = 0; i >= 0; i--) {        // frantic switching: only the two newest fade-outs survive
      const d = S.decks[i];
      if (d.kind === 'loop' && !d.dead && ++loops > 2) killDeck(d, now + 0.03);
    }
    const deck = makeDeck(rig, song, { t0: now + (had ? 0.2 : 0.06), now, dest: rig.loopBus, revDest: rig.revIn, fadeIn: had ? 0.17 : 0.05, intensity: S.intensity });
    S.decks.push(deck);
    S.cur = deck; S.playing = name; S.lastRoot = song.root; S.starts++;
    ensureTimer();
    tick();
    return true;
  }

  // Bring "what is sounding" in line with "what the game wants" (called from play() and when audio unlocks).
  function sync() {
    try {
      if (!S.want || S.held || S.playing === S.want) return;
      const ac = ctx(false);
      if (!ac || ac.state !== 'running') { arm(); return; }
      if (S.disarm) S.disarm();
      if (S.jingle && !S.jingle.dead && !S.jingle.fading && ac.currentTime < S.jingleEnd) return;   // let the win jingle land; tick() retries
      startLoop(S.want);
    } catch (e) { S.errors++; }
  }
  // Audio is still locked: wait for the first user gesture, then resume the context and start.
  function arm() {
    if (S.armed || typeof window === 'undefined' || !window.addEventListener) return;
    S.armed = true;
    const types = ['keydown', 'pointerdown', 'mousedown', 'touchstart'];
    const go = () => {
      try {
        const ac = ctx(true);
        if (!ac) return;
        if (S.watched !== ac && ac.addEventListener) { S.watched = ac; ac.addEventListener('statechange', sync); }
        if (ac.state === 'suspended' && ac.resume) { const p = ac.resume(); if (p && p.then) p.then(sync, () => {}); }
        sync();
      } catch (e) { S.errors++; }
    };
    for (const t of types) window.addEventListener(t, go, true);
    S.disarm = () => { for (const t of types) window.removeEventListener(t, go, true); S.armed = false; S.disarm = null; };
  }

  function cutJingle() {                         // a new round / forced restart does not wait for the win jingle
    const j = S.jingle;
    S.jingle = null;
    if (j && !j.dead && S.rig) fadeDeck(j, S.rig.ac.currentTime, 300);
  }

  function startSting(rig, def, at, songRoot, o) {
    const tr = ((songRoot - def.root + 6) % 12 + 12) % 12 - 6;      // nearest transposition into the loop's key
    const deck = makeDeck(rig, def, Object.assign({ t0: at, dest: rig.stingBus, revDest: rig.stingRev, fadeIn: 0, intensity: 1, tr, kind: 'sting' }, o));
    if (def.duck) duckRig(rig, def.duck[0], def.duck[1], at);
    return deck;
  }

  const api = {
    tracks: TRACKS,
    aliases: ALIAS,
    stings: Object.keys(STINGS),

    // Start (or keep playing) a loop. Idempotent per name; a different name crossfades; unknown = stop.
    //   After sting('victory') the loop is held silent: a per-frame caller (one that keeps calling
    //   play() with the same name) stays silent until play(name, {restart:true}) / sting('round') /
    //   stop() / another track; a caller that only calls play() on transitions restarts on its next call.
    //   A different track requested while the win jingle is still playing starts when the jingle ends.
    play(name, opts) {
      try {
        const id = resolve(name);
        if (!id) { api.stop(); return; }
        if (id === S.want && !(opts && opts.restart)) {
          if (S.held) {
            if (!S.heldSeen && nowMs() - S.heldAt > 1000) { S.held = false; sync(); }
            else S.heldSeen = true;
          } else if (S.playing !== id) sync();
          return;
        }
        if (opts && opts.restart) { cutJingle(); if (S.playing === id) S.playing = null; }
        S.want = id; S.held = false;
        sync();
      } catch (e) { S.errors++; }
    },

    stop(fadeMs) {
      try {
        S.want = null; S.held = false; S.playing = null; S.cur = null;
        if (S.rig) fadeLoops(S.rig.ac.currentTime, fadeMs == null ? 400 : Math.max(0, +fadeMs || 0));
      } catch (e) { S.errors++; }
    },

    setVolume(v) {
      try {
        S.volume = clamp(+v || 0, 0, 1);
        if (S.rig) S.rig.vol.gain.setTargetAtTime(S.volume * OUT_GAIN, S.rig.ac.currentTime, 0.03);
      } catch (e) { S.errors++; }
    },
    get volume() { return S.volume; },
    set volume(v) { api.setVolume(v); },

    // 0 = drums + bass, 1 = everything. Smoothed; safe to call every frame.
    setIntensity(x) {
      try {
        x = clamp(+x || 0, 0, 1);
        if (Math.abs(x - S.intensity) < 0.004) return;
        S.intensity = x;
        if (S.cur && !S.cur.dead) setDeckIntensity(S.cur, x, S.rig.ac.currentTime, 0.35);
      } catch (e) { S.errors++; }
    },
    get intensity() { return S.intensity; },

    // Dip + muffle the loop (amount 0..1) for `ms`, then recover. Stings are not ducked.
    duck(amount, ms) {
      try {
        if (!S.rig || S.rig.ac.state !== 'running') return;
        duckRig(S.rig, amount == null ? 0.6 : amount, ms == null ? 500 : ms, S.rig.ac.currentTime);
      } catch (e) { S.errors++; }
    },

    // One-shot stinger over the loop: 'round' | 'ko' | 'victory' | 'select'.
    sting(name) {
      try {
        const def = STINGS[name];
        if (!def) return;
        const ac = ctx(false), live = !!ac && ac.state === 'running';
        if (name === 'victory') {                // the jingle replaces the loop
          S.held = !!S.want; S.heldAt = nowMs(); S.heldSeen = false; S.playing = null; S.cur = null;
          if (live && S.rig) fadeLoops(ac.currentTime, 260);
        } else if (name === 'round') {           // new round: cut a ringing win jingle, bring a held / waiting loop in now
          cutJingle();
          S.held = false;
          sync();
        }
        if (!live) return;
        const t = nowMs();
        if (S.lastSting[name] && t - S.lastSting[name] < 90) return;   // de-bounce double triggers
        S.lastSting[name] = t;
        const rig = liveRig(ac);
        let stings = 0;
        for (const d of S.decks) if (d.kind === 'sting' && !d.dead) stings++;
        if (stings >= 4) return;
        if (name === 'victory') for (const d of S.decks) if (d.kind === 'sting' && d.song.long && !d.dead) fadeDeck(d, ac.currentTime, 250);   // not over a KO tail
        const deck = startSting(rig, def, ac.currentTime + 0.03, S.lastRoot);
        S.decks.push(deck);
        if (name === 'victory') { S.jingle = deck; S.jingleEnd = deck.t0 + def.totalSteps * def.stepDur + 0.5; }
        ensureTimer();
        tick();
      } catch (e) { S.errors++; }
    },

    // ── dev / test hooks (tools/dev/music-check.mjs) ──

    // Render a track (or 'sting:<name>') through the same instruments/mixer into an AudioBuffer.
    //   opts: { sampleRate, volume, intensity, raw (bypass limiter), solo:[parts], mute:[parts], root,
    //           script:[{ at, sting | play | stop:ms | intensity | duck:[amount, ms] }] }
    _renderOffline(name, seconds, opts) {
      try {
        opts = opts || {};
        const OAC = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
        if (!OAC) return Promise.resolve(null);
        const sr = opts.sampleRate || 44100, ac = new OAC(2, Math.max(1, Math.ceil(seconds * sr)), sr);
        const rig = makeRig(ac, ac.destination, opts.volume == null ? 1 : opts.volume, { offline: true, raw: !!opts.raw });
        const decks = [];
        let cur = null, root = opts.root == null ? 4 : opts.root;
        const x = opts.intensity == null ? 1 : opts.intensity;
        const loop = (id, at, fadeIn) => {
          const song = SONGS[id];
          cur = makeDeck(rig, song, { t0: at, now: Math.max(0, at - 0.2), dest: rig.loopBus, revDest: rig.revIn, fadeIn, intensity: x, solo: opts.solo, mute: opts.mute });
          root = song.root;
          decks.push(cur);
        };
        const sting = (id, at) => {
          const d = startSting(rig, STINGS[id], at, root, { solo: opts.solo, mute: opts.mute });
          if (id === 'victory' && cur) { fadeDeck(cur, at, 260); cur = null; }
          decks.push(d);
        };
        const id = resolve(name), m = /^sting:(\w+)$/.exec(name || '');
        if (id) loop(id, 0, 0);
        else if (m && STINGS[m[1]]) sting(m[1], 0.02);
        for (const e of (opts.script || []).slice().sort((a, b) => a.at - b.at)) {
          if (e.sting && STINGS[e.sting]) sting(e.sting, e.at);
          else if (e.play && resolve(e.play)) { if (cur) fadeDeck(cur, e.at, XFADE_MS); loop(resolve(e.play), e.at + 0.2, 0.17); }
          else if (e.stop != null && cur) { fadeDeck(cur, e.at, e.stop); cur = null; }
          else if (e.intensity != null && cur) setDeckIntensity(cur, e.intensity, e.at, 0.35);
          else if (e.duck) duckRig(rig, e.duck[0], e.duck[1], e.at);
        }
        const steps0 = S.steps;
        for (const d of decks) advance(d, null, seconds);
        S.steps = steps0;
        const p = ac.startRendering();
        if (p && p.then) return p;
        return new Promise(res => { ac.oncomplete = ev => res(ev.renderedBuffer); });
      } catch (e) { return Promise.reject(e); }
    },
    _info(name) {
      const id = resolve(name), m = /^sting:(\w+)$/.exec(name || ''), s = id ? SONGS[id] : (m ? STINGS[m[1]] : null);
      if (!s) return null;
      return {
        name: s.name, key: s.key, bpm: s.bpm, swing: s.swing, bars: s.bars, parts: s.parts.map(p => p.name),
        layers: s.parts.filter(p => p.def.lvl).map(p => ({ part: p.name, lvl: p.def.lvl })),
        introSeconds: s.introSteps * s.stepDur, loopSeconds: s.loopSteps * s.stepDur, seconds: s.totalSteps * s.stepDur, tail: s.tail,
      };
    },
    _stats() {
      const rig = S.rig;
      return {
        want: S.want, playing: S.playing, held: S.held, armed: S.armed, timer: S.timer != null,
        ctx: rig ? rig.ac.state : (ctx(false) ? ctx(false).state : 'none'), time: rig ? rig.ac.currentTime : 0,
        head: (rig && S.cur && !S.cur.dead) ? S.cur.t0 + S.cur.n * S.cur.song.stepDur - rig.ac.currentTime : null,   // seconds scheduled ahead
        decks: S.decks.length, loops: S.decks.filter(d => d.kind === 'loop' && !d.dead).length,
        live: rig ? rig.live : 0, peakLive: rig ? rig.peak : 0, born: rig ? rig.born : 0, dropped: rig ? rig.dropped : 0,
        starts: S.starts, steps: S.steps, resyncs: S.resyncs, ticks: S.ticks, errors: S.errors,
        volume: S.volume, intensity: S.intensity,
      };
    },
    _tick: tick,
    _problems: problems,
    _rig: () => S.rig,
  };
  return api;
})();
