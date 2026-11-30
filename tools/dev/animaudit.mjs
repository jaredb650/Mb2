// Which animations look static in play? For every move and timed state of a character, run it
// in the real game and count the DISTINCT sprite frames the animation controller shows.
//
//   node tools/dev/animaudit.mjs <char> [--all] [--timeline]
//
// Prints one line per move/state: ticks it ran, distinct frames shown, the animation key it
// resolved to (a `!` marks a fallback: the key the move asked for has no art of its own), and
// the longest run of ticks spent on one frame. Without --all only the suspicious ones are listed.
// --timeline adds the frame-by-frame schedule: `s2x7` = frame 2 for 7 ticks of (s)tartup / (A)ctive / (r)ecovery.
import { openGame } from './browser.mjs';
const cid = process.argv[2] || 'brawler', all = process.argv.includes('--all');
const { page, errors, close } = await openGame({});
const rows = await page.evaluate(async (cid) => {
  await Atlas.loadMany([cid, 'brawler']);
  game.scene = 'fight'; game.dummyMode = 1;
  const boot = async () => {
    Game.debugStart(cid, 'brawler');
    for (let i = 0; i < 200 && (!game.match || game.match.phase === 'load'); i++) await new Promise(r => setTimeout(r, 10));
    game.fade = 0; game.fadeTo = 0; game.ai = [{ update: () => ({}) }, { update: () => ({}) }];
    const f = game.fighters[0], e = game.fighters[1];
    f.x = 300; e.x = 1100; f.prevX = f.x; e.prevX = e.x;
    window.__step(12);
    return f;
  };
  const C = CHARACTERS[cid], out = [];
  const used = new Set();
  const add = v => { if (typeof v === 'string') used.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(add); };
  [C.neutralMap, C.airMap, C.dashMap, C.superMap, C.rekka, C.comboChain, C.otgKickForward].forEach(add);
  for (let grew = true; grew;) {           // everything reachable by a cancel
    grew = false;
    for (const n of [...used]) { const m = C.moves[n]; if (!m) continue;
      for (const k of ['cancels', 'rampageCancels']) for (const c of (m[k] || [])) if (C.moves[c] && !used.has(c)) { used.add(c); grew = true; } }
  }
  used.add('slidetackle');
  const run = async (label, start, isOn, max) => {
    const f = await boot();
    try { start(f); } catch (err) { out.push({ label, err: String(err) }); return; }
    const seen = [], keys = new Set(), ph = []; let asked = null, on = false;
    for (let i = 0; i < max; i++) {
      window.__step(1);
      if (!isOn(f)) { if (on) break; continue; }
      on = true;
      const r = Anim.resolve(f, game); if (!r) continue;
      asked = asked || f.animKey();
      seen.push(r.idx); keys.add(r.key);
      const m = f.move; ph.push(!m ? '' : f.f <= m.startup ? 's' : f.f <= m.startup + m.active ? 'A' : 'r');
    }
    let longest = 0, cur = 0, tl = [];
    for (let i = 0; i < seen.length; i++) {
      const same = i && seen[i] === seen[i - 1] && ph[i] === ph[i - 1];
      cur = (i && seen[i] === seen[i - 1]) ? cur + 1 : 1; longest = Math.max(longest, cur);
      if (same) tl[tl.length - 1][2]++; else tl.push([ph[i], seen[i], 1]);
    }
    const timeline = tl.map(t => `${t[0]}${t[1]}x${t[2]}`).join(' ');
    const A = Atlas.get(cid);
    out.push({ label, ticks: seen.length, distinct: new Set(seen).size, key: [...keys].join('+'), asked, fallback: !keys.has(asked),
      have: [...keys].map(k => A.anims[k] ? A.anims[k].f.length : 0).join('+'), longest, timeline });
  };
  for (const n of [...used].sort()) {
    const m = C.moves[n]; if (!m) continue;
    let air = null;                        // air moves go through the real input path: jump, then direction + button
    for (const [btn, dirs] of Object.entries(C.airMap || {})) for (const [dir, mv] of Object.entries(dirs)) if (mv === n) air = [btn, dir];
    if (air) await run('air:' + n, f => {
      let t = 0; const d = { up: 'up', down: 'down', forward: 'right', back: 'left' }[air[1]];
      game.ai[0] = { update() { t++; const o = {}; if (t === 1) o.jump = true; if (t >= 16 && t <= 19) { if (d) o[d] = true; if (t >= 17) o[air[0]] = true; } return o; } };
    }, f => ['airattack', 'flyattack'].includes(f.state) && f.moveName === n, 120);
    else await run('move:' + n, f => f.startMove(n), f => ['attack', 'airattack', 'flyattack'].includes(f.state) && f.moveName === n, 140);
  }
  for (const s of ['hitstun', 'blockstun', 'launched', 'fallheavy', 'downed', 'getup', 'kipup', 'backroll', 'wakeuproll', 'parried', 'gassed', 'crumple',
    'wallsplat', 'electrified', 'throwgrab', 'clinchgrab', 'throwanim', 'backdash', 'run', 'walk', 'idle', 'crouch', 'superstart', 'prejump', 'air'])
    await run('state:' + s, f => {
      if (s === 'air' || s === 'launched') { f.y = CFG.FLOOR_Y - 200; f.vy = -6; }
      if (s === 'hitstun') f.receiveHitstun(22); else if (s === 'blockstun') f.receiveBlockstun(14); else if (s === 'parried') f.receiveParriedStagger();
      else if (s === 'crumple') { f.setState(s); f.stunFrames = 50; f.crumpleKind = 'stand'; }
      else if (s === 'crouch') game.ai[0] = { update: () => ({ down: true }) };
      else f.setState(s);
      if (s === 'walk') game.ai[0] = { update: () => ({ right: true }) };
    }, f => f.state === s, 60);
  return out;
}, cid);
for (const r of rows) {
  if (r.err) { console.log(`${r.label.padEnd(24)} ERROR ${r.err}`); continue; }
  const sus = r.ticks >= 8 && (r.distinct <= 2 || r.longest > Math.max(14, r.ticks * 0.6));
  if (all || sus || r.fallback)
    console.log(`${r.label.padEnd(24)} ${String(r.ticks).padStart(3)} ticks  ${String(r.distinct).padStart(2)} frames shown (of ${r.have})  longest hold ${String(r.longest).padStart(3)}  ${r.fallback ? '!' : ' '}${r.key}${r.fallback ? '  ← wanted ' + r.asked : ''}${sus ? '   <<< static' : ''}${process.argv.includes('--timeline') ? '\n      ' + r.timeline : ''}`);
}
if (errors.length) console.log(errors.slice(0, 5).join('\n'));
await close();
