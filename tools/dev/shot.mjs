// Screenshot the game after running a small script in the page.
//   node tools/dev/shot.mjs out.png '<js run in page>' [frames-after] [more.png:frames ...]
// The script runs with the game loaded and requestAnimationFrame captured; use window.__step(n)
// inside it to advance frames. Extra "file:frames" args take further shots after more frames.
import { openGame } from './browser.mjs';
const [out, script, after, ...more] = process.argv.slice(2);
const { page, step, errors, close } = await openGame({});
await step(3);
if (script) await page.evaluate(`(async () => { ${script} })()`);
await step(+(after || 1));
await page.locator('#game').screenshot({ path: out });
for (const m of more) { const [file, n] = m.split(':'); await step(+n || 1); await page.locator('#game').screenshot({ path: file }); }
const info = await page.evaluate(() => JSON.stringify({ scene: game.scene, phase: game.match && game.match.phase, frame: game.frame, K: DISPLAY.K, states: game.fighters.map(f => f.charType + ':' + f.state) }));
console.log(out, info);
if (errors.length) console.log([...new Set(errors)].slice(0, 10).join('\n'));
await close();
