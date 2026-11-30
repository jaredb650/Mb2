// Does every hitbox sit on the art? One cell per melee move of a character: the real game at the
// move's first active frame (and its last), hitbox overlay on. Air moves go through real jump +
// button input. A box hanging in empty air, or a drawn weapon poking far past its box, shows at a glance.
//
//   node tools/dev/hitgallery.mjs <char> out.png [move,move,...]
import fs from 'fs';
import { openGame } from './browser.mjs';
const [cid, out, only] = process.argv.slice(2);
const { page, errors, close } = await openGame({});
const res = await page.evaluate(async ({ cid, only }) => {
  await Atlas.loadMany([cid, 'brawler']);
  const C = CHARACTERS[cid];
  const used = new Set();
  const add = v => { if (typeof v === 'string') used.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(add); };
  [C.neutralMap, C.airMap, C.dashMap, C.rekka, C.comboChain].forEach(add);
  for (let grew = true; grew;) { grew = false;
    for (const n of [...used]) { const m = C.moves[n]; if (!m) continue;
      for (const c of (m.cancels || [])) if (C.moves[c] && !used.has(c)) { used.add(c); grew = true; } } }
  used.add('slidetackle');
  let names = [...used].filter(n => C.moves[n] && C.moves[n].hitbox && (Array.isArray(C.moves[n].hitbox) || C.moves[n].hitbox.w > 0)).sort();
  if (only) names = names.filter(n => only.split(',').includes(n));
  const CW = 520, CH = 420, cols = 4;
  const sheet = document.createElement('canvas'); sheet.width = cols * CW; sheet.height = Math.ceil(names.length * 2 / cols) * CH;
  const sx = sheet.getContext('2d'); sx.imageSmoothingEnabled = false;
  const main = document.getElementById('game'), k = main.width / 1280;
  let cell = 0;
  const snap = (f, label) => {
    const x0 = Math.max(0, Math.min(1280 - CW, f.x - CW * 0.3)), y0 = Math.max(0, Math.min(720 - CH, f.y + 60 - CH));
    const cx = (cell % cols) * CW, cy = Math.floor(cell / cols) * CH; cell++;
    sx.drawImage(main, x0 * k, y0 * k, CW * k, CH * k, cx, cy, CW, CH);
    sx.fillStyle = '#000'; sx.fillRect(cx, cy, CW, 16); sx.fillStyle = '#ff6'; sx.font = '12px monospace'; sx.fillText(label, cx + 4, cy + 12);
    sx.strokeStyle = '#555'; sx.strokeRect(cx + .5, cy + .5, CW - 1, CH - 1);
  };
  for (const n of names) {
    game.scene = 'fight'; game.dummyMode = 1; Game.debugStart(cid, 'brawler');
    for (let i = 0; i < 200 && (!game.match || game.match.phase === 'load'); i++) await new Promise(r => setTimeout(r, 10));
    game.fade = 0; game.fadeTo = 0; game.debug = true;
    const f = game.fighters[0], e = game.fighters[1];
    f.x = 330; e.x = 1180; f.prevX = f.x; e.prevX = e.x; game.ai = [{ update: () => ({}) }, { update: () => ({}) }];
    window.__step(12);
    const m = C.moves[n];
    let air = null;
    for (const [btn, dirs] of Object.entries(C.airMap || {})) for (const [dir, mv] of Object.entries(dirs)) if (mv === n) air = [btn, dir];
    if (air) { let t = 0; const d = { up: 'up', down: 'down', forward: 'right', back: 'left' }[air[1]];
      game.ai[0] = { update() { t++; const o = {}; if (t === 1) o.jump = true; if (t >= 16 && t <= 19) { if (d) o[d] = true; if (t >= 17) o[air[0]] = true; } return o; } };
    } else f.startMove(n);
    let first = false, lastShot = null, guard = 0;
    while (guard++ < 160) {
      window.__step(1);
      const on = f.moveName === n && f.activeHitbox && f.activeHitbox();
      if (on && !first) { first = true; snap(f, `${n}  first active (f${f.f})  S${m.startup} A${m.active} R${m.recovery}`); }
      if (first && (!on || (m.active >= 900 && f.f > m.startup + 14))) { snap(f, `${n}  ${on ? 'active +14' : 'first frame after active'} (f${f.f})`); break; }
      if (first && on && m.active < 900 && f.f === m.startup + m.active) { snap(f, `${n}  last active (f${f.f})`); break; }
    }
  }
  return { url: sheet.toDataURL('image/png'), n: names.length, size: [sheet.width, sheet.height] };
}, { cid, only });
fs.writeFileSync(out, Buffer.from(res.url.split(',')[1], 'base64'));
console.log(out, res.n, 'moves', res.size.join('x'));
if (errors.length) console.log(errors.slice(0, 5).join('\n'));
await close();
