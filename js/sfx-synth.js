// ─────────────────────────────────────────────────────────────
// sfx-synth.js — synthesized stand-ins for sounds that have no file.
//
// The engine fires sounds by logical name. A handful of names never got a
// recording (UI back, the round bell, the execution and flatliner stingers,
// the chainsaw rev, breaking glass). Rather than leave those moments silent,
// each is rendered ONCE into an AudioBuffer from a few lines of DSP and then
// plays through the normal SFX path (volume, pitch variance, mute).
// ─────────────────────────────────────────────────────────────
const SYNTH_SFX = (() => {
  const TAU = Math.PI * 2;
  const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
  const noise = () => Math.random() * 2 - 1;
  // one-pole low-pass state helper
  const lp = (k) => { let y = 0; return x => (y += (x - y) * k); };
  return {
    // short falling blip
    ui_back: { dur: 0.12, fn: (t) => Math.sin(TAU * (520 - 1900 * t) * t) * env(t, 0.004, 0.035) * 0.5 },
    // the round bell: inharmonic partials with a long ring
    fight_start: { dur: 1.3, fn: (t) => {
      const p = [1, 2.76, 5.4, 8.93], g = [1, 0.6, 0.35, 0.2];
      let s = 0; for (let i = 0; i < 4; i++) s += Math.sin(TAU * 610 * p[i] * t) * g[i] * Math.exp(-t * (2.2 + i * 1.6));
      return (s * 0.3 + noise() * 0.25 * Math.exp(-t * 90)) * Math.min(1, t * 400);
    } },
    exec_grab: { dur: 0.3, fn: (() => { const f = lp(0.08); return (t) => (Math.sin(TAU * (120 - 180 * t) * t) * 0.8 + f(noise()) * 1.4) * env(t, 0.005, 0.07); })() },
    exec_punch: { dur: 0.16, fn: (() => { const f = lp(0.3); return (t) => (f(noise()) * 1.1 + Math.sin(TAU * (190 - 700 * t) * t) * 0.7) * env(t, 0.002, 0.03); })() },
    // tension riser into the finishing blow
    exec_riser: { dur: 0.55, fn: (t) => {
      const f = 90 + 900 * t * t, ph = TAU * (90 * t + 300 * t * t * t);
      return ((Math.sin(ph) > 0 ? 0.4 : -0.4) + Math.sin(ph * 2.01) * 0.25 + noise() * 0.12 * t * 2) * Math.min(1, t * 6) * (t > 0.5 ? (0.55 - t) * 20 : 1) * (f > 0 ? 1 : 0) * 0.7;
    } },
    exec_blast: { dur: 0.9, fn: (() => { const f = lp(0.12); return (t) => (f(noise()) * 2.2 * Math.exp(-t * 5) + Math.sin(TAU * (70 - 55 * t) * t) * Math.exp(-t * 4) * 0.9) * Math.min(1, t * 500) * 0.85; })() },
    // the flatliner: a heart monitor that stops
    flatliner_freeze: { dur: 0.35, fn: (t) => Math.sin(TAU * 1760 * t) * (t < 0.09 || (t > 0.16 && t < 0.25) ? 1 : 0) * 0.28 },
    flatliner_hit: { dur: 0.4, fn: (() => { const f = lp(0.2); return (t) => (Math.sin(TAU * (95 - 110 * t) * t) * 1.0 + f(noise()) * 0.9 * Math.exp(-t * 30)) * env(t, 0.003, 0.09); })() },
    flatliner_drop: { dur: 0.6, fn: (t) => Math.sin(TAU * (240 - 260 * t) * t) * env(t, 0.01, 0.18) * 0.5 },
    flatliner_ko: { dur: 1.5, fn: (t) => Math.sin(TAU * 880 * t) * 0.24 * Math.min(1, t * 200) * Math.min(1, (1.5 - t) * 8) },
    // two-stroke buzz with a throttle wobble
    chainsaw_rev: { dur: 0.42, fn: (() => { const f = lp(0.35); return (t) => {
      const rpm = 58 + 46 * Math.min(1, t * 5) + Math.sin(t * 60) * 4;
      const saw = ((t * rpm) % 1) * 2 - 1;
      return f(saw * 0.7 + noise() * 0.5 * (saw > 0.5 ? 1 : 0.2)) * Math.min(1, t * 40) * Math.min(1, (0.42 - t) * 12) * 0.9;
    }; })() },
    glass_break: { dur: 0.5, fn: (t) => {
      let s = noise() * Math.exp(-t * 26) * 0.9;
      for (const [f0, d, at] of [[3100, 18, 0.01], [4300, 22, 0.04], [5200, 26, 0.07], [3700, 20, 0.11], [6100, 30, 0.15]]) if (t > at) s += Math.sin(TAU * f0 * (t - at)) * Math.exp(-(t - at) * d) * 0.16;
      return s * 0.7;
    } },
  };
})();

// → AudioBuffer for a synthesized sound name, or null if there is no recipe.
function synthSfx(ctx, name) {
  const r = SYNTH_SFX[name];
  if (!r || !ctx || !ctx.createBuffer) return null;
  const sr = ctx.sampleRate, n = Math.floor(r.dur * sr);
  const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) { const v = r.fn(i / sr); d[i] = v > 1 ? 1 : v < -1 ? -1 : v; }
  const fade = Math.min(n, Math.floor(sr * 0.006));               // de-click the tail
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return buf;
}
