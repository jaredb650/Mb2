// Stage perf probe: build time per stage + steady-state cost of drawBack + drawFront.
// Usage: node tools/dev/stage/perf.mjs [--thumbs out.png]
import { openGame } from '../browser.mjs';
import fs from 'fs';

const args = process.argv.slice(2);
const thumbsOut = args.includes('--thumbs') ? args[args.indexOf('--thumbs') + 1] : null;
const { page, close, errors } = await openGame();
const res = await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d');
  const out = [];
  for (const s of Stage.list) {
    Stage.set(s.id);
    const fake = { frame: 0, camPan: 0, hitstop: 0, superFreeze: 0 };
    const t0 = performance.now();
    Stage.drawBack(g, fake); Stage.drawFront(g, fake);          // first call builds the layers
    const build = performance.now() - t0;
    const N = 300, t1 = performance.now();
    for (let i = 0; i < N; i++) { fake.frame = i + 1; fake.camPan = Math.sin(i * 0.05); Stage.drawBack(g, fake); Stage.drawFront(g, fake); }
    g.getImageData(0, 0, 1, 1);                                 // force the queued raster work to finish
    const per = (performance.now() - t1) / N;
    // determinism: two builds of the same stage must produce the same pixels
    const a = g.getImageData(0, 0, 1280, 720).data; let h1 = 0; for (let i = 0; i < a.length; i += 97) h1 = (h1 * 31 + a[i]) | 0;
    Stage.set(Stage.list.find(o => o.id !== s.id).id); Stage.set(s.id);
    fake.frame = 0; Stage.drawBack(g, fake); Stage.drawFront(g, fake);
    for (let i = 0; i < N; i++) { fake.frame = i + 1; fake.camPan = Math.sin(i * 0.05); Stage.drawBack(g, fake); Stage.drawFront(g, fake); }
    const b = g.getImageData(0, 0, 1280, 720).data; let h2 = 0; for (let i = 0; i < b.length; i += 97) h2 = (h2 * 31 + b[i]) | 0;
    out.push({ id: s.id, buildMs: +build.toFixed(1), msPerFrame: +per.toFixed(3), deterministic: h1 === h2 });
  }
  return out;
});
console.table(res);
if (thumbsOut) {
  const url = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 5 * 330 + 10; c.height = 200;
    const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    const t0 = performance.now();
    Stage.list.forEach((s, i) => g.drawImage(Stage.thumb(s.id), 10 + i * 330, 10));
    console.log('thumbs ms', performance.now() - t0);
    return c.toDataURL('image/png');
  });
  fs.writeFileSync(thumbsOut, Buffer.from(url.split(',')[1], 'base64'));
  console.log('wrote', thumbsOut);
}
if (errors.length) console.log('ERRORS:\n' + errors.filter(e => !/404/.test(e)).slice(0, 10).join('\n'));
await close();
