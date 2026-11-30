// Measures js/music.js — nobody can listen in CI, so every track and sting is rendered
// offline (OfflineAudioContext, same instrument / mixer code as the live path) and checked
// for clipping, level, DC, spectrum balance, silence, key, tempo and the loop seam; then the
// realtime scheduler is exercised in the page (play / switch / duck / sting / stop / mute /
// main-thread stall / hidden tab / teardown).
//
//   node tools/dev/music-check.mjs                 full run (exit 1 on any FAIL, ~2.5 min)
//   node tools/dev/music-check.mjs --only fight_street      one track, offline sections only
//   node tools/dev/music-check.mjs --no-rt         skip the realtime section
//   node tools/dev/music-check.mjs --wav <dir>     also write <track>.wav / sting_<name>.wav (so a human CAN listen)
//   node tools/dev/music-check.mjs --spec <dir>    also write <track>.png spectrograms
//   node tools/dev/music-check.mjs --parts <track|all|stings> [--json]
//                                                  mix-balancing aid: each part soloed, its level relative to
//                                                  the kick peak against the house target for its role (Δ dB)
//
// Needs the dev server (PORT=8102 node server.js) — see tools/dev/README.md. If js/music.js is not
// in index.html yet it is injected into the page.
import { openGame } from './browser.mjs';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const flag = n => argv.includes('--' + n);
const opt = n => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : null; };

const fails = [], warns = [];
const check = (ok, label, detail) => { if (!ok) fails.push(label + (detail ? ' — ' + detail : '')); return ok; };
const warn = (ok, label, detail) => { if (!ok) warns.push(label + (detail ? ' — ' + detail : '')); return ok; };
const f = (x, d = 2) => (x == null || Number.isNaN(x) ? '   n/a' : x.toFixed(d));
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
function table(head, rows) {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = r => r.map((c, i) => (i ? lpad(c, w[i]) : pad(c, w[i]))).join('  ');
  console.log(line(head)); console.log(w.map(n => '-'.repeat(n)).join('  '));
  for (const r of rows) console.log(line(r));
}

// ── 0. no-DOM / no-Web-Audio safety: every method must be a silent no-op ──
function safetyCheck() {
  const src = fs.readFileSync(path.join(ROOT, 'js/music.js'), 'utf8');
  for (const [label, sandbox] of [['no DOM', {}], ['window without Web Audio', { window: { addEventListener() {}, removeEventListener() {} } }]]) {
    try {
      const M = vm.runInNewContext(src + '\n;Music', sandbox);
      M.play('title'); M.play('title'); M.play('fight'); M.play('nope'); M.play(null); M.play('select', { restart: true });
      M.stop(); M.stop(0); M.setVolume(0.3); M.volume = 2; M.setIntensity(0.9); M.setIntensity(NaN); M.duck(0.5, 300); M.duck();
      for (const s of ['round', 'ko', 'victory', 'select', 'bogus']) M.sting(s);
      M._tick(); M._stats();
      check(M.volume === 1, `safety (${label}): volume clamps`, String(M.volume));
      check(Array.isArray(M.tracks) && M.tracks.length >= 7, `safety (${label}): Music.tracks`);
      check(M._stats().errors === 0, `safety (${label}): swallowed errors`, String(M._stats().errors));
    } catch (e) { check(false, `safety (${label}): threw`, e.message); }
  }
  console.log('safety      : no DOM / no Web Audio → all methods no-op without throwing');
}

// ── analysis helpers, installed in the page as window.__mc ──
function pageLib() {
  const db = x => 20 * Math.log10(Math.max(x, 1e-10));
  const mono = buf => {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, m = new Float32Array(L.length);
    for (let i = 0; i < m.length; i++) m[i] = 0.5 * (L[i] + R[i]);
    return m;
  };
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  // averaged (Welch) power spectrum of x[from..to)
  function spectrum(x, from, to, N) {
    const pw = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N), win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let count = 0;
    for (let s = from; s + N <= to; s += N / 2) {
      for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (let i = 0; i < N / 2; i++) pw[i] += re[i] * re[i] + im[i] * im[i];
      count++;
    }
    if (count) for (let i = 0; i < pw.length; i++) pw[i] /= count;
    return pw;
  }
  const BANDS = [['sub', 20, 60], ['bass', 60, 250], ['mid', 250, 2000], ['pres', 2000, 6000], ['high', 6000, 20000]];
  function envelope(m, sr, hopMs) {
    const hop = Math.round(sr * hopMs / 1000), n = Math.floor(m.length / hop), e = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop, end = j + hop; j < end; j++) s += m[j] * m[j]; e[i] = Math.sqrt(s / hop); }
    return e;
  }
  function pearson(a, b) {
    const n = Math.min(a.length, b.length);
    let sa = 0, sb = 0;
    for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
    sa /= n; sb /= n;
    let num = 0, da = 0, dbb = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - sa, y = b[i] - sb; num += x * y; da += x * x; dbb += y * y; }
    return num / Math.sqrt(da * dbb + 1e-30);
  }
  function level(buf, t0, t1) {
    const sr = buf.sampleRate, a = Math.max(0, Math.floor((t0 || 0) * sr)), b = Math.min(buf.length, Math.floor((t1 == null ? buf.duration : t1) * sr));
    let peak = 0, sq = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = a; i < b; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sq += d[i] * d[i]; }
    }
    const rms = Math.sqrt(sq / Math.max(1, (b - a) * buf.numberOfChannels));
    return { peak, rms, rmsDb: db(rms) };
  }
  // whole-buffer measurements
  function measure(buf) {
    const sr = buf.sampleRate, m = mono(buf), lv = level(buf);
    const dc = [];
    let stereoDiff = 0, stereoSum = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); let s = 0; for (let i = 0; i < d.length; i++) s += d[i]; dc.push(s / d.length); }
    if (buf.numberOfChannels > 1) { const L = buf.getChannelData(0), R = buf.getChannelData(1); for (let i = 0; i < L.length; i += 4) { const s = L[i] - R[i]; stereoDiff += s * s; stereoSum += (L[i] + R[i]) * (L[i] + R[i]); } }
    const N = 8192, pw = spectrum(m, 0, m.length, N), binHz = sr / N;
    let total = 0;
    const bands = {};
    for (const [name, lo, hi] of BANDS) { let s = 0; for (let i = Math.max(1, Math.round(lo / binHz)); i < Math.min(pw.length, Math.round(hi / binHz)); i++) s += pw[i]; bands[name] = s; total += s; }
    for (const k in bands) bands[k] = 100 * bands[k] / (total || 1);
    // third-octave-ish log spectrum (dB, mean removed) — a fingerprint for "are these tracks different"
    const fp = [];
    for (let fc = 40; fc < 12000; fc *= Math.pow(2, 1 / 3)) { let s = 0; for (let i = Math.max(1, Math.round(fc / 1.122 / binHz)); i <= Math.min(pw.length - 1, Math.round(fc * 1.122 / binHz)); i++) s += pw[i]; fp.push(10 * Math.log10(s + 1e-12)); }
    const mean = fp.reduce((a, b) => a + b, 0) / fp.length;
    for (let i = 0; i < fp.length; i++) fp[i] -= mean;
    // silence: 50 ms windows under -60 dBFS (ignoring the first 200 ms)
    const e = envelope(m, sr, 50);
    let run = 0, longest = 0, silent = 0;
    for (let i = 4; i < e.length; i++) { if (e[i] < 0.001) { run++; silent++; if (run > longest) longest = run; } else run = 0; }
    return { seconds: buf.duration, peak: lv.peak, rmsDb: lv.rmsDb, crestDb: db(lv.peak) - lv.rmsDb, dc: Math.max(...dc.map(Math.abs)), bands, fp,
      width: buf.numberOfChannels > 1 ? Math.sqrt(stereoDiff / (stereoSum + 1e-20)) : 0,
      longestSilenceMs: longest * 50, silentPct: 100 * silent / Math.max(1, e.length - 4), first: Math.abs(m[0]) };
  }
  // tempo from the onset envelope: comb-summed autocorrelation over candidate BPMs
  function tempo(buf, t0, t1) {
    const sr = buf.sampleRate, m = mono(buf).subarray(Math.floor(t0 * sr), Math.floor(Math.min(t1, buf.duration) * sr));
    const hopMs = Math.round(sr * 0.005) / sr * 1000, e = envelope(m, sr, 5), o = new Float32Array(e.length);
    for (let i = 1; i < e.length; i++) o[i] = Math.max(0, Math.log(e[i] + 1e-4) - Math.log(e[i - 1] + 1e-4));
    const ac = lag => { const i0 = Math.floor(lag), fr = lag - i0; let s = 0; for (let i = 0; i + i0 + 1 < o.length; i++) s += o[i] * (o[i + i0] * (1 - fr) + o[i + i0 + 1] * fr); return s / (o.length - i0); };
    let best = 0, bestBpm = 0;
    for (let bpm = 70; bpm <= 190; bpm += 0.25) { const lag = 60000 / bpm / hopMs; const s = ac(lag) + ac(lag * 2) + ac(lag * 4) + 0.5 * ac(lag / 2); if (s > best) { best = s; bestBpm = bpm; } }
    return bestBpm;
  }
  // strongest low-frequency component → pitch class (is the bass really in the declared key?)
  function lowPitch(buf, t0, t1) {
    const sr = buf.sampleRate, m = mono(buf), a = Math.floor(t0 * sr), b = Math.floor(Math.min(t1, buf.duration) * sr);
    let N = 32768; while (N > b - a) N >>= 1;
    const pw = spectrum(m, a, b, N), binHz = sr / N;
    let bi = 0, bv = 0;
    const chroma = new Float64Array(12);
    for (let i = Math.round(36 / binHz); i < Math.round(260 / binHz); i++) {
      if (pw[i] > bv) { bv = pw[i]; bi = i; }
      chroma[((Math.round(69 + 12 * Math.log2(i * binHz / 440)) % 12) + 12) % 12] += pw[i];
    }
    let pc = 0, tot = 0;
    for (let k = 0; k < 12; k++) { tot += chroma[k]; if (chroma[k] > chroma[pc]) pc = k; }
    return { hz: bi * binHz, pc, share: 100 * chroma[pc] / (tot || 1) };
  }
  // largest sample-to-sample step within ±4 ms of the loop point, against the same at every other bar line
  function seamStep(buf, loopStart, loopLen, barLen) {
    const sr = buf.sampleRate, m = mono(buf);
    const jump = t => { const c = Math.round(t * sr), w = Math.round(sr * 0.004); let j = 0; for (let i = Math.max(1, c - w); i < Math.min(m.length, c + w); i++) { const d = Math.abs(m[i] - m[i - 1]); if (d > j) j = d; } return j; };
    const bars = [];
    for (let t = loopStart + barLen; t < loopStart + loopLen - barLen / 2; t += barLen) bars.push(jump(t));
    bars.sort((a, b) => a - b);
    const j = jump(loopStart + loopLen);
    return { jump: j, bars, ratio: j / (bars[bars.length - 1] || 1e-9) };
  }
  // loop seam: is the join at loopStart+loopLen any different from an ordinary bar line?
  function seam(buf, loopStart, loopLen, barLen) {
    const sr = buf.sampleRate, m = mono(buf);
    const { jump: j, bars } = seamStep(buf, loopStart, loopLen, barLen);
    const T = loopStart + loopLen;
    let gap = 1;
    for (let k = -8; k < 8; k++) { const a = Math.round((T + k * 0.01) * sr), n = Math.round(sr * 0.01); let s = 0; for (let i = a; i < a + n && i < m.length; i++) s += m[i] * m[i]; gap = Math.min(gap, Math.sqrt(s / n)); }
    const hop = 10, e = envelope(m, sr, hop), span = Math.floor(Math.min(8, buf.duration - T - 0.05) * 1000 / hop);
    const i1 = Math.round(loopStart * 1000 / hop), i2 = Math.round(T * 1000 / hop);
    const before = level(buf, T - 0.25, T), after = level(buf, T, T + 0.25), ref = level(buf, loopStart, loopStart + 0.25);
    // slide the second pass against the first: the best match must be at lag 0 (= the loop is exactly loopLen long)
    let bestLag = 0, bestR = -2;
    for (let lag = -12; lag <= 12; lag++) { const r = pearson(e.subarray(i1 + 12, i1 + span - 12), e.subarray(i2 + 12 + lag, i2 + span - 12 + lag)); if (r > bestR) { bestR = r; bestLag = lag; } }
    return { jump: j, barMedian: bars[bars.length >> 1], barMax: bars[bars.length - 1], ratio: j / (bars[bars.length - 1] || 1e-9), gapDb: db(gap),
      envCorr: pearson(e.subarray(i1, i1 + span), e.subarray(i2, i2 + span)), lagMs: bestLag * hop, beforeDb: before.rmsDb, afterDb: after.rmsDb, firstPassDb: ref.rmsDb };
  }
  function maxJump(buf, t0, t1) {
    const sr = buf.sampleRate, m = mono(buf);
    let j = 0;
    for (let i = Math.max(1, Math.floor(t0 * sr)); i < Math.min(m.length, Math.floor(t1 * sr)); i++) { const d = Math.abs(m[i] - m[i - 1]); if (d > j) j = d; }
    return j;
  }
  function wavBase64(buf) {
    const n = buf.length, ch = buf.numberOfChannels, bytes = new Uint8Array(44 + n * ch * 2), v = new DataView(bytes.buffer);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * ch * 2, true);
    const d = []; for (let c = 0; c < ch; c++) d.push(buf.getChannelData(c));
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(d[c][i] * 32767))), true);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function spectrogramPng(buf, width, height) {
    const sr = buf.sampleRate, m = mono(buf), N = 4096, cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    const g = cv.getContext('2d'), img = g.createImageData(width, height), re = new Float64Array(N), im = new Float64Array(N);
    const fLo = 30, fHi = 16000;
    for (let x = 0; x < width; x++) {
      const s = Math.floor(x / width * (m.length - N));
      for (let i = 0; i < N; i++) { re[i] = m[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im);
      for (let y = 0; y < height; y++) {
        const fq = fLo * Math.pow(fHi / fLo, 1 - y / height), bin = Math.min(N / 2 - 1, Math.max(1, Math.round(fq * N / sr)));
        const d = 10 * Math.log10((re[bin] * re[bin] + im[bin] * im[bin]) / (N * N / 16) + 1e-12), u = Math.max(0, Math.min(1, (d + 90) / 80)), o = (y * width + x) * 4;
        img.data[o] = 255 * Math.min(1, u * 2.2); img.data[o + 1] = 255 * Math.max(0, u * 1.8 - 0.5); img.data[o + 2] = 255 * Math.max(0, Math.min(1, 0.35 + u * 0.3 - u * u * 0.6)) * (u > 0.02 ? 1 : 0); img.data[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return cv.toDataURL('image/png').split(',')[1];
  }
  window.__mc = { db, mono, measure, level, tempo, lowPitch, seam, seamStep, maxJump, envelope, pearson, wavBase64, spectrogramPng, buf: {} };
}

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const ROOT_PC = { title: 2, select: 7, fight_foundry: 4, fight_rooftop: 6, fight_street: 0, fight_scrapyard: 11, fight_cathedral: 9 };

async function main() {
  safetyCheck();

  const { page, errors, close } = await openGame({});
  const t0 = Date.now();
  try {
    if (!(await page.evaluate(() => typeof Music !== 'undefined'))) {
      await page.addScriptTag({ url: 'js/music.js?v=' + Date.now() });
      console.log('page        : js/music.js injected (not in index.html yet)');
    } else console.log('page        : Music already loaded by index.html');
    await page.evaluate(pageLib);

    const meta = await page.evaluate(() => ({ tracks: Music.tracks.slice(), stings: Music.stings.slice(), problems: Music._problems.slice(), info: Object.fromEntries(Music.tracks.concat(Music.stings.map(s => 'sting:' + s)).map(n => [n, Music._info(n)])) }));
    check(meta.problems.length === 0, 'pattern notation', meta.problems.join(' | '));
    console.log(`notation    : ${meta.problems.length ? meta.problems.join('\n              ') : 'clean (every bar adds up, every note/part resolves)'}`);
    for (const need of ['title', 'select', 'fight_foundry', 'fight_rooftop', 'fight_street', 'fight_scrapyard', 'fight_cathedral']) check(meta.tracks.includes(need), `track "${need}" exists`);
    check(await page.evaluate(() => Music._info('fight') && Music._info('fight').name === 'fight_foundry'), "alias 'fight' → fight_foundry");

    const only = opt('only');
    const tracks = only ? meta.tracks.filter(t => t === only) : meta.tracks;

    // ── per-part solo levels (mix balancing aid) ──
    //   level of each part relative to the KICK PEAK, against a house target for its role:
    //   drums / one-shots by peak, sustained parts by "active" RMS (only the 50 ms windows where it sounds).
    if (opt('parts')) {
      const TARGET = [   // [name pattern, 'peak' | 'rms', dB relative to the kick peak]
        [/^kick$/, 'peak', 0], [/^snare$/, 'peak', -1], [/^clap$/, 'peak', -6], [/^hat$/, 'peak', -8], [/^ohat$/, 'peak', -10],
        [/^(shaker|chain)$/, 'peak', -15], [/^crash$/, 'peak', -9], [/^tom$/, 'peak', -4], [/^(clang|junk)$/, 'peak', -10], [/^(tick|rim)$/, 'peak', -15],
        [/^boom$/, 'peak', -1], [/^bell$/, 'peak', -10], [/^rise$/, 'peak', -11],
        [/^(bass|sub)$/, 'rms', -14], [/^lead$/, 'rms', -16], [/^(pad|organ|choir|drone)$/, 'rms', -20], [/^(arp|pluck|pipes)$/, 'rms', -20.5],
        [/^(keys|stab)$/, 'peak', -4.5], [/^chug$/, 'rms', -17.5], [/^siren$/, 'rms', -26],
      ];
      const names = opt('parts') === 'all' ? meta.tracks : opt('parts') === 'stings' ? meta.stings.map(q => 'sting:' + q) : [opt('parts')];
      for (const name of names) {
        const info = meta.info[name], secs = info.seconds + (info.tail || 0);
        console.log(`\nSOLO LEVELS — ${name} (raw mix bus: no limiter; intensity 1; whole form ${secs.toFixed(0)} s)`);
        const res = await page.evaluate(async ([n, parts, secs]) => {
          const one = async solo => { const b = await Music._renderOffline(n, secs, { raw: true, solo }), m = __mc.measure(b), eL = __mc.envelope(b.getChannelData(0), b.sampleRate, 50), eR = __mc.envelope(b.getChannelData(1), b.sampleRate, 50), e = eL.map((v, i) => Math.sqrt((v * v + eR[i] * eR[i]) / 2)); let s = 0, c = 0; for (const v of e) if (v > 0.001) { s += v * v; c++; } return { peak: m.peak, rmsDb: m.rmsDb, act: c ? 10 * Math.log10(s / c) : -200, duty: 100 * c / e.length, bands: m.bands }; };
          const out = {}; for (const p of parts) out[p] = await one([p]); out['(all)'] = await one(null); return out;
        }, [name, info.parts, secs]);
        const kp = res.kick ? 20 * Math.log10(res.kick.peak) : 0, rows = [];
        for (const [part, r] of Object.entries(res)) {
          const t = TARGET.find(q => q[0].test(part)), have = t ? (t[1] === 'peak' ? 20 * Math.log10(Math.max(r.peak, 1e-9)) : r.act) - kp : null;
          rows.push([part, f(r.peak, 3), f(r.rmsDb, 1), f(r.act, 1), f(r.duty, 0) + '%', t ? `${t[1]} ${f(have, 1)}` : '', t ? f(t[2], 1) : '', t && r.peak > 0 ? (t[2] - have >= 0 ? '+' : '') + f(t[2] - have, 1) : '',
            f(r.bands.sub, 0), f(r.bands.bass, 0), f(r.bands.mid, 0), f(r.bands.pres, 0), f(r.bands.high, 0)]);
        }
        table(['part', 'peak', 'rms dB', 'active', 'duty', 'vs kick peak', 'target', 'Δ dB', 'sub%', 'bass%', 'mid%', 'pres%', 'high%'], rows);
        if (flag('json')) console.log('JSON:' + JSON.stringify({ track: name, kickPeak: res.kick ? res.kick.peak : null, all: res['(all)'], delta: Object.fromEntries(rows.filter(r => r[7] !== '').map(r => [r[0], parseFloat(r[7])])) }));
      }
      return;
    }

    // ── 1. offline render of every track: level, spectrum, silence, seam ──
    console.log('\nTRACKS — offline render, volume 1.0, intensity 1.0 (worst case), full loop + 8 s into the second pass');
    const rows = [], fps = {}, envs = {};
    for (const name of tracks) {
      const info = meta.info[name], secs = info.introSeconds + info.loopSeconds + 8.2, barLen = 240 / info.bpm;
      const r = await page.evaluate(async ([n, secs, intro, loop, barLen]) => {
        const t = performance.now(), buf = await Music._renderOffline(n, secs, {}), cost = 100 * (performance.now() - t) / (secs * 1000);
        __mc.buf[n] = buf;
        const m = __mc.measure(buf), s = __mc.seam(buf, intro, loop, barLen);
        s.raw = __mc.seamStep(await Music._renderOffline(n, intro + loop + 0.3, { raw: true }), intro, loop, barLen).ratio;
        const env = Array.from(__mc.envelope(__mc.mono(buf).subarray(Math.floor(intro * buf.sampleRate), Math.floor((intro + 20) * buf.sampleRate)), buf.sampleRate, 10));
        return { m, s, env, bpm: __mc.tempo(buf, intro, intro + 30), start: __mc.level(buf, 0, 0.02), cost };
      }, [name, secs, info.introSeconds, info.loopSeconds, barLen]);
      const { m, s } = r;
      fps[name] = m.fp; envs[name] = r.env;
      const b = m.bands, T = `[${name}]`;
      check(m.peak < 0.99, `${T} peak < 0.99`, f(m.peak, 3));
      check(m.dc < 0.003, `${T} DC offset`, f(m.dc, 5));
      check(m.rmsDb > -21 && m.rmsDb < -17, `${T} RMS -21…-17 dBFS at volume 1.0 (≈ -24 at the default 0.55)`, f(m.rmsDb, 1));
      check(m.peak < 0.75, `${T} leaves headroom for the sfx`, 'peak ' + f(m.peak, 3));
      check(m.crestDb > 7 && m.crestDb < 22, `${T} crest factor 7…22 dB`, f(m.crestDb, 1));
      check(b.sub + b.bass > 30 && b.sub + b.bass < 90, `${T} low end (sub+bass) 30…90 % of energy`, f(b.sub + b.bass, 1));
      check(b.sub < 50, `${T} sub (<60 Hz) under half the energy`, f(b.sub, 1));
      check(b.mid + b.pres > 6, `${T} mids present (>6 %)`, f(b.mid + b.pres, 1));
      check(b.high < 8, `${T} highs (>6 kHz) not harsh (<8 %)`, f(b.high, 1));
      check(m.longestSilenceMs < 300, `${T} no dropouts`, m.longestSilenceMs + ' ms silent');
      // judged on the raw mix: after the limiter a downbeat that follows a kick drop-out (the build before the loop) comes through hotter, which is dynamics, not a seam
      check(s.raw < 1.25, `${T} loop seam: no step beyond a normal bar line (raw mix)`, `×${f(s.raw)} of the largest bar-line step`);
      check(s.ratio < 2, `${T} loop seam after the limiter within 6 dB of the hardest bar line`, `×${f(s.ratio)}`);
      check(s.gapDb > -50, `${T} no gap at the loop point`, f(s.gapDb, 1) + ' dB');
      check(s.lagMs === 0 && s.envCorr > 0.6, `${T} second pass lines up with the first (loop length + timing)`, `best lag ${s.lagMs} ms, envelope r=${f(s.envCorr, 3)}`);
      check(m.first < 0.02 && r.start.peak < 0.6, `${T} clean start (no DC thump)`, `first sample ${f(m.first, 4)}`);
      check(r.cost < 25, `${T} renders at least 4× faster than realtime`, f(r.cost, 1) + ' % of a core');
      const k = r.bpm / info.bpm;
      // the onset autocorrelation may lock to the half/double tempo or to a dotted (3-against-4) figure — but only ever to an exact simple ratio
      check([0.5, 1, 2, 2 / 3, 4 / 3, 0.75, 1.5].some(q => Math.abs(k / q - 1) < 0.008), `${T} measured tempo is the declared one (or an exact simple ratio of it)`, `${f(r.bpm, 1)} vs declared ${info.bpm} (×${f(k, 3)})`);
      rows.push([name, info.bpm, f(r.bpm, 1), f(info.loopSeconds, 1) + 's', f(m.peak, 3), f(m.rmsDb, 1), f(m.crestDb, 1), f(m.dc, 5),
        f(b.sub, 0), f(b.bass, 0), f(b.mid, 0), f(b.pres, 0), f(b.high, 1), f(m.width, 2), m.longestSilenceMs, `×${f(s.raw)}/×${f(s.ratio)}`, f(s.gapDb, 0), `${f(s.envCorr, 2)}@${s.lagMs}ms`, f(r.cost, 1) + '%']);

      if (opt('wav')) { fs.mkdirSync(opt('wav'), { recursive: true }); fs.writeFileSync(path.join(opt('wav'), name + '.wav'), Buffer.from(await page.evaluate(n => __mc.wavBase64(__mc.buf[n]), name), 'base64')); }
      if (opt('spec')) { fs.mkdirSync(opt('spec'), { recursive: true }); fs.writeFileSync(path.join(opt('spec'), name + '.png'), Buffer.from(await page.evaluate(n => __mc.spectrogramPng(__mc.buf[n], 1400, 420), name), 'base64')); }
      await page.evaluate(n => { delete __mc.buf[n]; }, name);
    }
    table(['track', 'bpm', 'est', 'loop', 'peak', 'rms dB', 'crest', 'DC', 'sub%', 'bass%', 'mid%', 'pres%', 'high%', 'width', 'sil ms', 'seam', 'gap dB', 'pass r', 'cpu'], rows);
    console.log('  seam = sample step at the loop point ÷ the largest step at any other bar line (raw mix / after the limiter) · pass r = envelope match of 2nd vs 1st pass @ best lag');
    console.log('  cpu  = offline render time ÷ audio length (≈ share of one core the audio thread needs at full intensity)');

    // ── 2. bass really in key ──
    console.log('\nKEY — pitch-class energy (36–260 Hz) of the soloed bass, first two bars of the loop');
    const krows = [];
    for (const name of tracks) {
      const info = meta.info[name], bars2 = 480 / info.bpm, part = info.parts.includes('bass') ? 'bass' : 'sub';
      const r = await page.evaluate(async ([n, p, a, b]) => __mc.lowPitch(await Music._renderOffline(n, b + 0.1, { raw: true, solo: [p] }), a, b), [name, part, info.introSeconds, info.introSeconds + bars2]);
      check(r.pc === ROOT_PC[name], `[${name}] bass sits on the key's root`, `${NOTE[r.pc]} (${f(r.share, 0)} % of low energy), expected ${NOTE[ROOT_PC[name]]}`);
      krows.push([name, info.key, f(r.hz, 1) + ' Hz', NOTE[r.pc], f(r.share, 0) + '%']);
    }
    table(['track', 'declared key', 'strongest partial', 'dominant pitch class', 'share'], krows);

    // ── 3. intensity layers ──
    console.log('\nINTENSITY — 24 s renders, RMS dBFS at volume 1.0 (0 = drums+bass … 1 = everything)');
    const irows = [];
    for (const name of tracks) {
      const info = meta.info[name];
      if (!info.layers.length) { irows.push([name, '(no layers)', '', '', '', '']); continue; }
      const r = await page.evaluate(async ([n, a]) => { const out = []; for (const x of [0, 0.35, 0.6, 1]) { const b = await Music._renderOffline(n, a + 24, { intensity: x }); const l = __mc.level(b, a, a + 24); out.push({ x, rmsDb: l.rmsDb, peak: l.peak, hi: __mc.measure(b).bands }); } return out; }, [name, info.introSeconds]);
      check(r[3].rmsDb > r[0].rmsDb + 0.3, `[${name}] intensity 1 is fuller than intensity 0`, `${f(r[0].rmsDb, 1)} → ${f(r[3].rmsDb, 1)} dB`);
      check(r[3].rmsDb - r[0].rmsDb < 7, `[${name}] intensity range is a build, not a jump`, f(r[3].rmsDb - r[0].rmsDb, 1) + ' dB');
      check(r[0].hi.mid + r[0].hi.pres < r[3].hi.mid + r[3].hi.pres, `[${name}] layers add mid/presence content`);
      for (const q of r) check(q.peak < 0.99, `[${name}] peak at intensity ${q.x}`, f(q.peak, 3));
      irows.push([name, ...r.map(q => f(q.rmsDb, 1)), `mid+pres ${f(r[0].hi.mid + r[0].hi.pres, 0)}% → ${f(r[3].hi.mid + r[3].hi.pres, 0)}%`]);
    }
    table(['track', 'x=0', 'x=0.35', 'x=0.6', 'x=1', 'layers add'], irows);

    // ── 4. tracks are really different pieces ──
    if (tracks.length > 1) {
      console.log('\nDIFFERENCE — every pair: spectral-shape distance (dB RMS over 1/3-octave bands) / envelope correlation of the first 20 s');
      let minDist = 1e9, maxCorr = -1, minPair = '', maxPair = '';
      const drows = [];
      for (let i = 0; i < tracks.length; i++) {
        const row = [tracks[i]];
        for (let j = 0; j < tracks.length; j++) {
          if (j <= i) { row.push(''); continue; }
          const a = fps[tracks[i]], b = fps[tracks[j]];
          let d = 0; for (let k = 0; k < a.length; k++) d += (a[k] - b[k]) ** 2;
          d = Math.sqrt(d / a.length);
          const ea = envs[tracks[i]], eb = envs[tracks[j]], n = Math.min(ea.length, eb.length);
          let sa = 0, sb = 0; for (let k = 0; k < n; k++) { sa += ea[k]; sb += eb[k]; } sa /= n; sb /= n;
          let num = 0, da = 0, dbb = 0; for (let k = 0; k < n; k++) { const x = ea[k] - sa, y = eb[k] - sb; num += x * y; da += x * x; dbb += y * y; }
          const c = num / Math.sqrt(da * dbb + 1e-30);
          if (d < minDist) { minDist = d; minPair = tracks[i] + ' / ' + tracks[j]; }
          if (c > maxCorr) { maxCorr = c; maxPair = tracks[i] + ' / ' + tracks[j]; }
          check(c < 0.6, `[${tracks[i]} vs ${tracks[j]}] different rhythm/envelope`, 'r=' + f(c, 2));
          check(d > 1.0, `[${tracks[i]} vs ${tracks[j]}] different spectral shape`, f(d, 2) + ' dB');
          row.push(`${f(d, 1)}/${f(c, 2)}`);
        }
        drows.push(row);
      }
      table(['', ...tracks.map(t => t.replace('fight_', ''))], drows);
      console.log(`closest spectra: ${minPair} (${f(minDist, 2)} dB)   most similar envelope: ${maxPair} (r=${f(maxCorr, 2)})`);
      const bpms = tracks.map(t => meta.info[t].bpm);
      check(new Set(bpms).size === bpms.length, 'every track has its own tempo', bpms.join(','));
    }

    if (!only) {
      // ── 5. stings ──
      console.log('\nSTINGS — standalone render at volume 1.0');
      const srows = [];
      for (const s of meta.stings) {
        const info = meta.info['sting:' + s], secs = info.seconds + info.tail + 2.5;
        const r = await page.evaluate(async ([n, secs]) => {
          const buf = await Music._renderOffline('sting:' + n, secs, {}), m = __mc.measure(buf), e = __mc.envelope(__mc.mono(buf), buf.sampleRate, 10);
          let last = 0; for (let i = 0; i < e.length; i++) if (e[i] > 0.003) last = i;
          return { m, audible: last * 0.01, tail: __mc.level(buf, secs - 0.3, secs).rmsDb, body: __mc.level(buf, 0, Math.max(0.3, last * 0.01)).rmsDb };
        }, [s, secs]);
        const T = `[sting:${s}]`;
        check(r.m.peak < 0.99, `${T} peak < 0.99`, f(r.m.peak, 3));
        check(r.m.peak > 0.08, `${T} audible`, f(r.m.peak, 3));
        check(r.m.dc < 0.004, `${T} DC offset`, f(r.m.dc, 5));
        check(r.tail < -60, `${T} decays to silence`, f(r.tail, 1) + ' dB at the end');
        if (s === 'victory') check(r.audible >= 3 && r.audible <= 5.6, `${T} is a 3–5 s jingle`, f(r.audible, 2) + ' s above -50 dB');
        if (s === 'select') check(r.audible < 1.6, `${T} is tiny`, f(r.audible, 2) + ' s');
        if (s === 'round') check(r.audible < 2.6, `${T} is short`, f(r.audible, 2) + ' s');
        srows.push([s, f(r.m.peak, 3), f(r.body, 1), f(r.m.dc, 5), f(r.audible, 2) + 's', f(r.tail, 0), f(r.m.bands.sub + r.m.bands.bass, 0), f(r.m.bands.high, 1)]);
        if (opt('wav')) fs.writeFileSync(path.join(opt('wav'), 'sting_' + s + '.wav'), Buffer.from(await page.evaluate(async ([n, secs]) => __mc.wavBase64(await Music._renderOffline('sting:' + n, secs, {})), [s, secs]), 'base64'));
      }
      table(['sting', 'peak', 'rms dB', 'DC', 'audible', 'end dB', 'low%', 'high%'], srows);

      // ── 6. scripted scenarios through the offline path ──
      console.log('\nSCENARIOS — offline, fight_foundry at volume 1.0 / intensity 1.0');
      const sc = await page.evaluate(async () => {
        const L = __mc.level, out = {};
        let b = await Music._renderOffline('fight_foundry', 13, { script: [{ at: 4, sting: 'round' }, { at: 6.5, sting: 'ko' }, { at: 9.5, sting: 'select' }] });
        out.stingsOver = { peak: L(b).peak, ducked: L(b, 7.0, 8.0).rmsDb, normal: L(b, 2, 4).rmsDb };
        b = await Music._renderOffline('fight_foundry', 13, { script: [{ at: 4, sting: 'victory' }] });
        out.victory = { peak: L(b).peak, jingle: L(b, 4.1, 7.5).rmsDb, after: L(b, 11.5, 13).rmsDb };
        b = await Music._renderOffline('fight_foundry', 11, { script: [{ at: 5, play: 'fight_rooftop' }] });
        const e = __mc.envelope(__mc.mono(b).subarray(Math.floor(4.5 * b.sampleRate), Math.floor(7 * b.sampleRate)), b.sampleRate, 50);
        out.xfade = { peak: L(b).peak, minDb: __mc.db(Math.min(...e)), before: L(b, 3, 5).rmsDb, after: L(b, 7, 11).rmsDb, jump: __mc.maxJump(b, 4.9, 6), ref: __mc.maxJump(b, 1, 4.9) };
        b = await Music._renderOffline('fight_foundry', 9, { script: [{ at: 4, duck: [0.8, 800] }] });
        out.duck = { pre: L(b, 2, 4).rmsDb, during: L(b, 4.2, 4.8).rmsDb, post: L(b, 6.5, 9).rmsDb, jump: __mc.maxJump(b, 3.95, 4.3), ref: __mc.maxJump(b, 1, 3.9) };
        b = await Music._renderOffline('fight_foundry', 9, { script: [{ at: 4, duck: [0.85, 2600] }, { at: 4, sting: 'ko' }] });
        out.koDuck = { during: L(b, 5.9, 6.5).rmsDb, post: L(b, 8, 9).rmsDb };
        b = await Music._renderOffline('fight_foundry', 7, { script: [{ at: 4, stop: 400 }] });
        out.stop = { tail: L(b, 4.45, 4.9).rmsDb, after: L(b, 6, 7).rmsDb, jump: __mc.maxJump(b, 4, 4.6), ref: __mc.maxJump(b, 1, 4) };
        b = await Music._renderOffline('fight_foundry', 12, { intensity: 0, script: [{ at: 4, intensity: 1 }] });
        out.ramp = { lo: L(b, 1, 4).rmsDb, hi: L(b, 7, 12).rmsDb, jump: __mc.maxJump(b, 3.95, 5), ref: __mc.maxJump(b, 1, 3.9) };
        // repeatability: the raw mix must come out the same every time (a mono↔stereo layout flip anywhere in the
        // graph shows up here as a short glitch on a 128-frame boundary); the limiter only amplifies float noise.
        const worst = async (name, opts, n) => {
          const grab = async () => { const b = await Music._renderOffline(name, 8, opts); return [b.getChannelData(0).slice(), b.getChannelData(1).slice()]; };
          const first = await grab(); let d = 0;
          for (let k = 1; k < n; k++) { const y = await grab(); for (let c = 0; c < 2; c++) for (let i = 0; i < y[c].length; i++) { const q = Math.abs(first[c][i] - y[c][i]); if (q > d) d = q; } }
          return d;
        };
        out.detRaw = Math.max(await worst('fight_street', { raw: true }, 6), await worst('fight_rooftop', { raw: true }, 5));
        out.detKick = await worst('fight_street', { raw: true, solo: ['kick'] }, 12);
        out.detMaster = await worst('fight_street', {}, 3);
        return out;
      });
      check(sc.stingsOver.peak < 0.99, 'round+ko+select stings over the loop: peak < 0.99', f(sc.stingsOver.peak, 3));
      check(sc.stingsOver.ducked < sc.stingsOver.normal + 1, 'ko sting does not make the mix louder than the loop alone (its duck makes room)', `${f(sc.stingsOver.normal, 1)} → ${f(sc.stingsOver.ducked, 1)} dB`);
      check(sc.victory.peak < 0.99 && sc.victory.jingle > -30, 'victory jingle plays', f(sc.victory.jingle, 1) + ' dB');
      check(sc.victory.after < -60, 'loop stays silent after the victory jingle', f(sc.victory.after, 1) + ' dB');
      check(sc.xfade.peak < 0.99, 'crossfade peak < 0.99', f(sc.xfade.peak, 3));
      check(sc.xfade.minDb > -35, 'crossfade has no hole', f(sc.xfade.minDb, 1) + ' dB floor');
      check(sc.xfade.jump < sc.xfade.ref * 1.3, 'crossfade has no click', `×${f(sc.xfade.jump / sc.xfade.ref)}`);
      check(sc.duck.during < sc.duck.pre - 6, 'duck(0.8) dips the loop ≥ 6 dB', `${f(sc.duck.pre, 1)} → ${f(sc.duck.during, 1)} dB`);
      check(Math.abs(sc.duck.post - sc.duck.pre) < 1.5, 'duck auto-recovers', `${f(sc.duck.pre, 1)} → ${f(sc.duck.post, 1)} dB`);
      check(sc.duck.jump < sc.duck.ref * 1.2, 'duck has no click', `×${f(sc.duck.jump / sc.duck.ref)}`);
      check(sc.koDuck.during < sc.duck.pre - 4, "duck(0.85, 2600) then sting('ko') keeps the longer duck", f(sc.koDuck.during, 1) + ' dB at +2 s');
      check(sc.stop.after < -80 && sc.stop.jump < sc.stop.ref * 1.2, 'stop(400) fades to digital silence without a click', `${f(sc.stop.after, 0)} dB, ×${f(sc.stop.jump / sc.stop.ref)}`);
      check(sc.ramp.hi > sc.ramp.lo && sc.ramp.jump < sc.ramp.ref * 1.3, 'setIntensity ramps smoothly', `${f(sc.ramp.lo, 1)} → ${f(sc.ramp.hi, 1)} dB, ×${f(sc.ramp.jump / sc.ramp.ref)}`);
      check(sc.detRaw < 1e-5 && sc.detKick < 1e-5, 'raw mix renders identically every time (no graph-reconfiguration glitches)', `max diff ${sc.detRaw.toExponential(1)} / kick ${sc.detKick.toExponential(1)}`);
      check(sc.detMaster < 5e-3, 'mastered render repeatable to better than -46 dB', 'max diff ' + sc.detMaster.toExponential(1));
      table(['scenario', 'result'], [
        ['round+ko+select over loop', `peak ${f(sc.stingsOver.peak, 3)}; loop ${f(sc.stingsOver.normal, 1)} dB, during ko ${f(sc.stingsOver.ducked, 1)} dB`],
        ['victory', `peak ${f(sc.victory.peak, 3)}; jingle ${f(sc.victory.jingle, 1)} dB; 7.5 s later ${f(sc.victory.after, 0)} dB`],
        ['crossfade → rooftop', `peak ${f(sc.xfade.peak, 3)}; before ${f(sc.xfade.before, 1)} dB, floor ${f(sc.xfade.minDb, 1)} dB, after ${f(sc.xfade.after, 1)} dB; step ×${f(sc.xfade.jump / sc.xfade.ref)}`],
        ['duck(0.8, 800)', `${f(sc.duck.pre, 1)} → ${f(sc.duck.during, 1)} → ${f(sc.duck.post, 1)} dB; step ×${f(sc.duck.jump / sc.duck.ref)}`],
        ['duck(0.85,2600)+ko', `loop+sting ${f(sc.koDuck.during, 1)} dB at +2 s, ${f(sc.koDuck.post, 1)} dB at +4.5 s`],
        ['stop(400)', `tail ${f(sc.stop.tail, 1)} dB → ${f(sc.stop.after, 0)} dB; step ×${f(sc.stop.jump / sc.stop.ref)}`],
        ['intensity 0 → 1', `${f(sc.ramp.lo, 1)} → ${f(sc.ramp.hi, 1)} dB; step ×${f(sc.ramp.jump / sc.ramp.ref)}`],
        ['repeatability', `raw mix (street ×6, rooftop ×5, both channels) within ${sc.detRaw.toExponential(1)}; kick solo ×12 within ${sc.detKick.toExponential(1)}; through the limiter within ${sc.detMaster.toExponential(1)}`],
      ]);
    }

    // ── 7. realtime path ──
    if (!flag('no-rt') && !only) {
      console.log('\nREALTIME — live AudioContext in the page (shared with sfx.js)');
      const pre = await page.evaluate(() => { Music.stop(0); Music.play('title'); Music.play('title'); return { st: Music._stats(), sfxCtx: typeof SFX !== 'undefined' && !!SFX.ctx }; });
      // (with --autoplay-policy=no-user-gesture-required a context that already exists is running, so only assert the locked case)
      if (!pre.sfxCtx) check(pre.st.playing === null && pre.st.armed, 'play() before the first gesture just waits', JSON.stringify(pre.st));
      await page.mouse.click(20, 20);                // synthetic gesture → sfx.js unlockAudio() + our own listener
      await page.waitForTimeout(400);
      const rt = await page.evaluate(async (tracks) => {
        const sleep = ms => new Promise(r => setTimeout(r, ms)), st = () => Music._stats(), out = { tracks: [], log: [] };
        out.unlocked = st();
        const rig = Music._rig(), ac = rig.ac;
        const tap = ac.createAnalyser(); tap.fftSize = 2048; rig.vol.connect(tap);
        const post = ac.createAnalyser(); post.fftSize = 2048;
        const sharesSfx = typeof SFX !== 'undefined' && SFX.ctx === ac && !!SFX.masterGain;
        if (sharesSfx) SFX.masterGain.connect(post);
        const buf = new Float32Array(2048);
        const rms = an => { an.getFloatTimeDomainData(buf); let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.sqrt(s / buf.length); };
        out.sharesSfx = sharesSfx; out.sampleRate = ac.sampleRate;
        Music.setVolume(0.55);
        Music.stop(0); await sleep(700);
        for (const name of tracks) {
          const s0 = st(), t0 = ac.currentTime;
          let maxLive = 0, maxRms = 0, maxDecks = 0, minHead = 9, maxHead = -9, gr = 0;
          for (let i = 0; i < 30; i++) {
            Music.play(name);                        // per-frame style: must not restart
            Music.setIntensity(i / 29);
            if (i === 10) Music.duck(0.7, 250);
            if (i === 16) Music.sting('select');
            await sleep(100);
            const s = st();
            maxLive = Math.max(maxLive, s.live); maxDecks = Math.max(maxDecks, s.decks); maxRms = Math.max(maxRms, rms(tap));
            if (i > 2 && s.head != null) { minHead = Math.min(minHead, s.head); maxHead = Math.max(maxHead, s.head); }
            if (rig.comp) gr = Math.min(gr, rig.comp.reduction);
          }
          const s1 = st();
          out.tracks.push({ name, starts: s1.starts - s0.starts, playing: s1.playing, maxLive, maxDecks, maxRms, gr, elapsed: ac.currentTime - t0, minHead, maxHead, resyncs: s1.resyncs - s0.resyncs, dropped: s1.dropped, errors: s1.errors });
        }
        // main-thread stall → the scheduler must skip, not pile up
        Music.play('fight_foundry'); await sleep(600);
        let a = st(); const until = performance.now() + 900; while (performance.now() < until) { /* block timers */ }
        Music._tick(); let b = st();
        out.stall = { resyncs: b.resyncs - a.resyncs, steps: b.steps - a.steps, live: b.live };
        // hidden tab → long look-ahead, still bounded
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Music.setIntensity(1); await sleep(2500); a = st();
        out.hidden = { live: a.live, peakLive: a.peakLive, dropped: a.dropped };
        delete document.hidden;
        await sleep(400);
        // mute / master volume are sfx.js's master gain
        if (sharesSfx) {
          const before = rms(post);
          let loud = 0; for (let i = 0; i < 8; i++) { await sleep(60); loud = Math.max(loud, rms(post)); }
          toggleMute(); await sleep(250);
          let muted = 0; for (let i = 0; i < 6; i++) { await sleep(50); muted = Math.max(muted, rms(post)); }
          toggleMute(); await sleep(250);
          let back = 0; for (let i = 0; i < 8; i++) { await sleep(60); back = Math.max(back, rms(post)); }
          out.mute = { loud: Math.max(loud, before), muted, back };
        }
        // stings + victory hold with a per-frame caller
        Music.sting('round'); Music.sting('ko'); await sleep(300);
        Music.sting('victory');
        for (let i = 0; i < 20; i++) { Music.play('fight_foundry'); await sleep(100); }
        out.victory = st();
        Music.sting('round');                        // next round → the held loop comes back
        await sleep(400);
        out.afterRound = st();
        // victory then a DIFFERENT track: it waits for the jingle
        Music.sting('victory'); await sleep(50);
        Music.play('title'); await sleep(1500); out.deferred = st();
        for (let i = 0; i < 40; i++) { Music.play('title'); await sleep(100); }
        out.afterJingle = st();
        // frantic switching
        for (let i = 0; i < 24; i++) { Music.play(tracks[i % tracks.length]); await sleep(40); }
        out.frantic = st();
        Music.play('nope');                          // unknown → stop
        out.unknown = st();
        await sleep(400);
        Music.play('select'); await sleep(500); Music.stop(300); await sleep(4500);
        out.final = st();
        let quiet = 0; for (let i = 0; i < 5; i++) { await sleep(40); quiet = Math.max(quiet, rms(tap)); }
        out.finalRms = quiet;
        try { rig.vol.disconnect(tap); if (sharesSfx) SFX.masterGain.disconnect(post); } catch (e) { /* ignore */ }
        return out;
      }, meta.tracks);

      check(rt.unlocked.playing === 'title', 'the pending play() starts once audio unlocks', JSON.stringify({ playing: rt.unlocked.playing, ctx: rt.unlocked.ctx }));
      check(rt.sharesSfx, 'shares sfx.js AudioContext and routes into SFX.masterGain');
      const rrows = [];
      for (const t of rt.tracks) {
        const T = `[rt ${t.name}]`;
        check(t.starts === 1 && t.playing === t.name, `${T} 30 play() calls = one start`, 'starts ' + t.starts);
        check(t.maxRms > 0.005, `${T} produces signal`, f(t.maxRms, 4));
        check(t.maxLive < 100 && t.dropped === 0, `${T} voices bounded`, `max ${t.maxLive}, dropped ${t.dropped}`);
        check(t.minHead > 0.02 && t.maxHead < 0.4 && t.resyncs === 0, `${T} scheduler stays just ahead of the clock (no starvation, no pile-up)`, `scheduled ${f(t.minHead * 1000, 0)}…${f(t.maxHead * 1000, 0)} ms ahead, resyncs ${t.resyncs}`);
        check(t.errors === 0, `${T} no swallowed errors`, String(t.errors));
        rrows.push([t.name, t.starts, f(t.maxRms, 3), f(t.gr, 1) + ' dB', t.maxLive, t.maxDecks, `${f(t.minHead * 1000, 0)}…${f(t.maxHead * 1000, 0)} ms`, t.resyncs]);
      }
      table(['track', 'starts', 'max rms @0.55', 'limiter GR (sampled)', 'max live srcs', 'max decks', 'scheduled ahead', 'resyncs'], rrows);
      check(rt.stall.resyncs >= 1 && rt.stall.steps <= 4, 'after a 900 ms stall the scheduler resyncs instead of piling up', JSON.stringify(rt.stall));
      check(rt.hidden.dropped === 0 && rt.hidden.peakLive < 128, 'hidden-tab look-ahead (1.6 s) stays inside the polyphony budget', JSON.stringify(rt.hidden));
      if (rt.mute) check(rt.mute.loud > 0.003 && rt.mute.muted < rt.mute.loud * 0.02 && rt.mute.back > rt.mute.loud * 0.2, 'toggleMute() (sfx.js master) silences and restores music', JSON.stringify(rt.mute));
      check(rt.victory.held && rt.victory.loops === 0 && rt.victory.playing === null, "after sting('victory') a per-frame play() stays silent", JSON.stringify({ held: rt.victory.held, loops: rt.victory.loops }));
      check(rt.afterRound.playing === 'fight_foundry' && !rt.afterRound.held, "sting('round') brings the held loop back", JSON.stringify({ playing: rt.afterRound.playing }));
      check(rt.deferred.playing === null && rt.afterJingle.playing === 'title', 'a new track requested during the win jingle starts after it', JSON.stringify({ during: rt.deferred.playing, after: rt.afterJingle.playing }));
      check(rt.frantic.decks <= 12 && rt.frantic.loops <= 3 && rt.frantic.errors === 0, 'frantic track switching (25 switches/s) stays bounded', JSON.stringify({ decks: rt.frantic.decks, loops: rt.frantic.loops, live: rt.frantic.live }));
      check(rt.unknown.want === null, 'unknown track name = stop');
      check(rt.final.decks === 0 && rt.final.live === 0 && !rt.final.timer && rt.finalRms < 1e-4, 'after stop(): no decks, no live voices, timer off, silence', JSON.stringify({ decks: rt.final.decks, live: rt.final.live, timer: rt.final.timer, rms: rt.finalRms }));
      check(rt.final.errors === 0, 'no swallowed errors in the realtime run', String(rt.final.errors));
      console.log(`stall 900 ms : resyncs +${rt.stall.resyncs}, steps scheduled by the catch-up tick ${rt.stall.steps}`);
      console.log(`hidden tab   : live sources ${rt.hidden.live}, peak ${rt.hidden.peakLive}, dropped ${rt.hidden.dropped}`);
      if (rt.mute) console.log(`mute         : rms ${f(rt.mute.loud, 4)} → muted ${f(rt.mute.muted, 6)} → unmuted ${f(rt.mute.back, 4)}   (context ${rt.sampleRate} Hz)`);
      console.log(`victory hold : held=${rt.victory.held} loops=${rt.victory.loops}; after sting('round') playing=${rt.afterRound.playing}`);
      console.log(`jingle defer : during=${rt.deferred.playing} → after=${rt.afterJingle.playing}`);
      console.log(`teardown     : decks ${rt.final.decks}, live ${rt.final.live}, timer ${rt.final.timer}, rms ${rt.finalRms.toExponential(1)}, ${rt.final.born} sources created in total, peak live ${rt.final.peakLive}`);
    }
    check(errors.filter(e => /music|Music/.test(e)).length === 0, 'no page errors mentioning music', errors.filter(e => /music|Music/.test(e)).join(' | '));
    const other = errors.filter(e => !/music|Music/.test(e));
    if (other.length) console.log(`\n(note: ${other.length} unrelated page error(s) from the game itself, e.g. ${other[0].slice(0, 140)})`);
  } finally { await close(); }

  console.log(`\n${warns.length ? 'WARN:\n  ' + warns.join('\n  ') + '\n' : ''}${fails.length ? 'FAIL (' + fails.length + '):\n  ' + fails.join('\n  ') : 'ALL CHECKS PASSED'}   (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exit(fails.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
