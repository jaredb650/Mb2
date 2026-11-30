// Stage art review shots: for every stage, capture the fight scene at three moments
//   <id>_a.png  fighters mid-screen, frame ~90
//   <id>_b.png  same, ~40 frames later (confirms the ambient animation moves)
//   <id>_wall.png  fighters pressed against both walls (judges the wall art)
// Usage: node tools/dev/stage/shots.mjs [stageId ...] [--out dir] [--chars a,b] [--bare] [--quick] [--at x0,x1]
import { openGame } from '../browser.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let outDir = path.join(here, 'out'), chars = ['brawler', 'vesper'], bare = false, quick = false, at = [420, 860], ids = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') outDir = path.resolve(args[++i]);
  else if (args[i] === '--chars') chars = args[++i].split(',');
  else if (args[i] === '--bare') bare = true;          // no fighters / HUD: the stage alone
  else if (args[i] === '--quick') quick = true;        // only the first shot per stage
  else if (args[i] === '--at') at = args[++i].split(',').map(Number);   // fighter x positions for the first shot (off-centre = parallax check)
  else ids.push(args[i]);
}
fs.mkdirSync(outDir, { recursive: true });

const { page, step, errors, close } = await openGame();
await page.evaluate(async () => { await Atlas.loadMany(CHAR_ROSTER); });
if (!ids.length) ids = await page.evaluate(() => (typeof Stage !== 'undefined' && Stage.list ? Stage.list.map(s => s.id) : ['default']));

if (bare) await page.evaluate(() => { window.drawFighter = () => {}; window.drawFighterTrail = () => {}; if (window.HUD && HUD.draw) HUD.draw = () => {}; window.drawUI = () => {}; });

// Start an immediate training match on stage `id`, then park the fighters at x0 / x1.
async function setup(id, x0, x1) {
  await page.evaluate(({ id, chars }) => {
    if (typeof Stage !== 'undefined' && Stage.set) Stage.set(id);
    game.scene = 'fight'; game.dummyMode = 1;
    game.fighters[0].setCharacter(chars[0]); game.fighters[1].setCharacter(chars[1]);
    resetMatch();
    if (game.banner) game.banner.timer = 0;
  }, { id, chars });
  await page.waitForTimeout(60);                 // resetMatch re-spawns once the atlases resolve
  await page.evaluate(({ id, x0, x1 }) => {
    if (typeof Stage !== 'undefined' && Stage.set) Stage.set(id);
    game.dummyMode = 1;
    const [a, b] = game.fighters;
    a.x = a.prevX = x0; b.x = b.prevX = x1;
    game.camPan = ((x0 + x1) / 2 - CFG.STAGE_W / 2) / (CFG.STAGE_W / 2 - 80);
  }, { id, x0, x1 });
}
const shot = name => page.locator('#game').screenshot({ path: path.join(outDir, name) });

for (const id of ids) {
  await setup(id, at[0], at[1]);
  await step(90); await shot(`${id}_a.png`);
  if (quick) { console.log('shot', id); continue; }
  await step(40); await shot(`${id}_b.png`);
  await setup(id, 80, 1200);
  await step(60); await shot(`${id}_wall.png`);
  console.log('shot', id);
}
if (errors.length) console.log('ERRORS:\n' + errors.slice(0, 12).join('\n'));
await close();
