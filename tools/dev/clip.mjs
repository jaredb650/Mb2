// Record the real game to a video: every logic frame as rendered, encoded at 60 fps.
//
//   node tools/dev/clip.mjs out.mp4 '<json>'
//
// json takes the same fields as sheet.mjs (char, opp, inputs, oppInputs, oppMode, at, mode, dist,
// x, frames, stage) plus:  p1Mode: 'cpu' (the CPU plays P1 too),  size: [w, h] of the video
// (default 1280x720, the whole screen with the HUD).  Needs ffmpeg on the PATH.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { openGame } from './browser.mjs';

const [out, json] = process.argv.slice(2);
const o = Object.assign({ char: 'brawler', opp: 'brawler', dist: 400, x: 420, frames: 300, size: [1280, 720], oppMode: 'idle' }, JSON.parse(json || '{}'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb2clip_'));
const { page, errors, close } = await openGame({});
await page.evaluate(async (o) => {
  await Atlas.loadMany([o.char, o.opp]);
  if (typeof Retro !== 'undefined') Retro.enabled = false;
  const KEY = { l: 'left', r: 'right', u: 'up', d: 'down', p: 'punch', k: 'kick', j: 'jump', s: 'super' };
  const scripted = (list) => {
    const holds = {}; let t = 0;
    return { update() {
      for (const [fr, keys, hold] of (list || [])) if (fr === t) for (const c of keys.replace(/\+/g, '')) holds[KEY[c]] = hold || 2;
      t++;
      const s = {};
      for (const b in holds) if (holds[b] > 0) { s[b] = true; holds[b]--; }
      return s;
    } };
  };
  game.scene = 'fight'; game.dummyMode = 1;
  Game.debugStart(o.char, o.opp, o.stage, o.mode);
  for (let i = 0; i < 200 && (!game.match || game.match.phase === 'load'); i++) await new Promise(r => setTimeout(r, 10));
  game.fade = 0; game.fadeTo = 0;
  const f = game.fighters[0], e = game.fighters[1];
  if (!o.mode) { f.x = o.x; e.x = Math.min(CFG.WALL_R - 40, o.x + o.dist); f.prevX = f.x; e.prevX = e.x; }
  game.ai = [null, null];
  window.__step(12);
  if (o.mode) for (let i = 0; i < 600 && game.match && game.match.phase !== 'fight'; i++) window.__step(1);
  game.ai[0] = o.p1Mode === 'cpu' ? new CPU() : (o.inputs ? scripted(o.inputs) : { update: () => ({}) });
  game.ai[1] = o.oppInputs ? scripted(o.oppInputs) : o.oppMode === 'cpu' ? new CPU() : o.oppMode === 'block' ? { update: () => (e.x > f.x ? { right: true } : { left: true }) } : { update: () => ({}) };
  const cv = document.createElement('canvas'); cv.width = o.size[0]; cv.height = o.size[1];
  const cx = cv.getContext('2d'); cx.imageSmoothingEnabled = false;
  const at = (o.at || []).map(([fr, code]) => [fr, new Function('game', 'f', 'e', code)]);
  let i = 0;
  window.__clipNext = (n) => {
    const outp = [];
    for (let k = 0; k < n && i < o.frames; k++, i++) {
      for (const [fr, fn] of at) if (fr === i) fn(game, f, e);
      window.__step(1);
      const main = document.getElementById('game');
      cx.drawImage(main, 0, 0, main.width, main.height, 0, 0, cv.width, cv.height);
      outp.push(cv.toDataURL('image/jpeg', 0.93));
    }
    return outp;
  };
}, o);
let n = 0;
for (;;) {
  const batch = await page.evaluate(() => window.__clipNext(30));
  if (!batch.length) break;
  for (const url of batch) fs.writeFileSync(path.join(dir, String(n++).padStart(5, '0') + '.jpg'), Buffer.from(url.split(',')[1], 'base64'));
}
await close();
execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '60', '-i', path.join(dir, '%05d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', out]);
fs.rmSync(dir, { recursive: true, force: true });
console.log(out, n, 'frames', (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
if (errors.length) console.log(errors.slice(0, 5).join('\n'));
