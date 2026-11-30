// Soak test in the real browser build: CPU-vs-CPU matches for every character pairing, with
// rendering, watching for exceptions, NaNs, stuck matches and animation lookups that fell back.
//   node tools/dev/soak.mjs [framesPerMatch=5400]
import { openGame } from './browser.mjs';
const FRAMES = +(process.argv[2] || 5400);
const { page, errors, close } = await openGame({});
const res = await page.evaluate(async (FRAMES) => {
  await Atlas.loadMany(CHAR_ROSTER);
  const out = [];
  const ids = CHAR_ROSTER;
  for (let a = 0; a < ids.length; a++) for (let b = a; b < ids.length; b++) {
    beginMatch({ mode: 'vscpu', chars: [ids[a], ids[b]], cpu: [3, 3], stage: stageList()[(a + b) % stageList().length].id, rounds: 2, timer: 60 });
    for (let i = 0; i < 200 && game.match.phase === 'load'; i++) await new Promise(r => setTimeout(r, 5));
    let bad = null, ended = false, frames = 0;
    const states = new Set();
    for (; frames < FRAMES; frames += 30) {
      window.__step(30);
      for (const f of game.fighters) {
        states.add(f.state);
        if (![f.x, f.y, f.hp, f.stamina, f.meter].every(Number.isFinite)) bad = `NaN ${f.charType} ${f.state}`;
        if (f.x < CFG.WALL_L - 5 || f.x > CFG.WALL_R + 5) bad = `OOB ${f.charType} x=${f.x}`;
      }
      if (bad) break;
      if (game.match.phase === 'matchEnd') { ended = true; break; }
    }
    out.push(`${ids[a]} v ${ids[b]}: ${ended ? 'ended ' + game.match.wins.join('-') : 'RUNNING phase=' + game.match.phase} @${frames}f ${bad || ''}`);
  }
  return out;
}, FRAMES);
console.log(res.join('\n'));
console.log(errors.length ? 'ERRORS:\n' + [...new Set(errors)].slice(0, 20).join('\n') : 'no page errors');
await close();
