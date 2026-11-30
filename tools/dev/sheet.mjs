// Frame-by-frame contact sheet of the real game: every cell is one logic frame as rendered.
//
//   node tools/dev/sheet.mjs out.png '<json>'
//
// json fields (all optional):
//   char, opp        character ids (default brawler / brawler)
//   action           'idle' | 'move:NAME' (P1 starts a move) | 'state:NAME'
//   inputs           [[frame, "f+r", hold], ...] scripted P1 pad input (real input path).
//                    keys: l r u d = directions (absolute), p k j s = punch kick jump super
//   oppInputs        same for P2;  oppMode: 'idle' (default) | 'block' | 'cpu'
//   dist             starting distance between fighters (default 600 = out of range)
//   x                P1 start x (default 420)
//   frames, every    how many frames to run, capture every Nth (default 40 / 1)
//   cell             [w,h] world px cropped around the action (default [300,270])
//   follow           'p1' | 'p2' | 'mid' (default p1)
//   zoom             output scale of each cell (default 1)
//   cols             cells per row (default 10)
//   debug            true → hitbox overlay
//   stage            stage id
//   mode             'versus' | 'cpu' | 'arcade' — a real match (rounds, KO, win poses); default is training
//   at               [[frame, "js"], ...] run a snippet before that frame (game, f = P1, e = P2 in scope) —
//                    for set-ups the pads cannot reach (teleport the dummy, set hp, end the round)
import fs from 'fs';
import { openGame } from './browser.mjs';

const [out, json] = process.argv.slice(2);
const o = Object.assign({ char: 'brawler', opp: 'brawler', action: 'idle', dist: 600, x: 420, frames: 40, every: 1,
  cell: [300, 270], follow: 'p1', zoom: 1, cols: 10, oppMode: 'idle' }, JSON.parse(json || '{}'));
const { page, errors, close } = await openGame({});
const res = await page.evaluate(async (o) => {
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
  // the match starts once its atlases resolve (a promise) — yield until the round is live
  for (let i = 0; i < 200 && (!game.match || game.match.phase === 'load'); i++) await new Promise(r => setTimeout(r, 10));
  game.fade = 0; game.fadeTo = 0;
  if (o.stage && typeof Stage !== 'undefined' && Stage.set) Stage.set(o.stage);
  if (o.debug) game.debug = true;
  const f = game.fighters[0], e = game.fighters[1];
  f.x = o.x; e.x = Math.min(CFG.WALL_R - 40, o.x + o.dist); f.prevX = f.x; e.prevX = e.x;
  game.ai = [null, null];
  window.__step(12);
  if (o.mode) for (let i = 0; i < 600 && game.match && game.match.phase !== 'fight'; i++) window.__step(1);   // a real match: sit through the intro
  game.ai[0] = o.inputs ? scripted(o.inputs) : { update: () => ({}) };
  if (o.oppInputs) game.ai[1] = scripted(o.oppInputs);
  else if (o.oppMode === 'block') game.ai[1] = { update: () => (e.x > f.x ? { right: true } : { left: true }) };
  else if (o.oppMode === 'cpu') game.ai[1] = new CPU();
  else game.ai[1] = { update: () => ({}) };
  if (o.action.startsWith('move:')) f.startMove(o.action.slice(5));
  else if (o.action.startsWith('state:')) f.setState(o.action.slice(6));
  const [CW, CH] = o.cell, cw = Math.round(CW * o.zoom), ch = Math.round(CH * o.zoom);
  const n = Math.ceil(o.frames / o.every), cols = Math.min(n, o.cols), rows = Math.ceil(n / cols);
  const sheet = document.createElement('canvas'); sheet.width = cols * cw; sheet.height = rows * ch;
  const sx = sheet.getContext('2d'); sx.imageSmoothingEnabled = false;
  const main = document.getElementById('game'), k = main.width / 1280;
  const log = [];
  const at = (o.at || []).map(([fr, code]) => [fr, new Function('game', 'f', 'e', code)]);
  for (let i = 0, c = 0; i < o.frames; i++) {
    for (const [fr, fn] of at) if (fr === i) fn(game, f, e);
    window.__step(1);
    log.push(`${f.state}${f.moveName ? '(' + f.moveName + ')' : ''}:${f.f}`);
    if (i % o.every) continue;
    const fx = o.follow === 'p2' ? e.x : o.follow === 'mid' ? (f.x + e.x) / 2 : f.x;
    const x0 = Math.max(0, Math.min(1280 - CW, fx - CW / 2 + (o.follow === 'p1' ? f.facing * CW * 0.12 : 0)));
    const y0 = Math.min(720 - CH, CFG.FLOOR_Y + 26 - CH);
    const cx = (c % cols) * cw, cy = Math.floor(c / cols) * ch; c++;
    sx.drawImage(main, x0 * k, y0 * k, CW * k, CH * k, cx, cy, cw, ch);
    sx.strokeStyle = '#444'; sx.strokeRect(cx + .5, cy + .5, cw - 1, ch - 1);
    sx.font = '11px monospace'; sx.fillStyle = '#000'; sx.fillRect(cx + 1, cy + 1, cw - 2, 13);
    sx.fillStyle = f.activeHitbox && f.activeHitbox() ? '#ff6' : '#9f9';
    sx.fillText(`${i} ${f.state}${f.moveName ? ':' + f.moveName : ''} f${f.f}${f.activeHitbox && f.activeHitbox() ? ' HIT' : ''} | ${e.state} hs${game.hitstop | 0}`, cx + 3, cy + 11);
  }
  return { url: sheet.toDataURL('image/png'), log: log.join(' '), size: [sheet.width, sheet.height] };
}, o);
fs.writeFileSync(out, Buffer.from(res.url.split(',')[1], 'base64'));
console.log(out, res.size.join('x'));
if (process.env.VERBOSE) console.log(res.log);
if (errors.length) console.log(errors.slice(0, 8).join('\n'));
await close();
