// Walk the front end with real key presses and screenshot each screen into one contact sheet.
//   node tools/dev/tour.mjs out-prefix
import { openGame } from './browser.mjs';
const prefix = process.argv[2] || '/tmp/tour';
const { page, step, errors, close } = await openGame({});
const key = async (code, n = 3) => { await page.evaluate(c => KeyQueue.push(c), code); await step(n); };
const shot = async (name) => { await page.locator('#game').screenshot({ path: `${prefix}_${name}.png` }); };
const settle = async (ms = 60) => { await page.waitForTimeout(ms); };
await step(30); await shot('01_title');
await key('Enter', 20); await shot('02_menu');
for (let i = 0; i < 5; i++) await key('KeyS');
await key('Enter', 10); await shot('03_options');
await key('Escape', 5);
await key('KeyW'); await key('Enter', 10); await shot('04_movelist');
await key('Escape', 5);
for (let i = 0; i < 4; i++) await key('KeyW');
await key('Enter', 20);                     // ARCADE select
await settle(400); await step(20); await shot('05_select_arcade');
await key('KeyD', 4); await key('KeyD', 4); await key('KeyD', 10);
await key('Enter', 30); await settle(600); await step(40); await shot('06_vs');
await step(120); await settle(600); await step(60); await shot('07_intro');
await step(120); await shot('08_fight');
await key('Escape', 10); await shot('09_pause');
const info = await page.evaluate(() => JSON.stringify({ scene: game.scene, phase: game.match && game.match.phase, chars: game.match && game.match.chars, ladder: game.match && game.match.ladder && game.match.ladder.list }));
console.log(info);
if (errors.length) console.log([...new Set(errors)].slice(0, 12).join('\n'));
await close();
