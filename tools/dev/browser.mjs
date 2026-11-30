// Headless-browser helper for dev/QA scripts (screenshots, frame-stepped captures).
// Not needed to play the game. Requires playwright-core + a Chromium build:
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core  CHROME=/path/to/chrome
// (falls back to common local install locations).
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require = createRequire(import.meta.url);

function findPlaywright() {
  const cands = [process.env.PLAYWRIGHT_CORE, 'playwright-core', 'playwright',
    path.join(os.homedir(), '.t3/runtime/versions/0.1.9/node_modules/playwright-core')].filter(Boolean);
  for (const c of cands) { try { return require(c); } catch (e) { /* next */ } }
  throw new Error('playwright-core not found — set PLAYWRIGHT_CORE');
}
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base).filter(n => n.startsWith('chromium-')).sort().reverse()) {
      const exe = path.join(base, d, 'chrome-linux64/chrome');
      if (fs.existsSync(exe)) return exe;
      const exe2 = path.join(base, d, 'chrome-linux/chrome');
      if (fs.existsSync(exe2)) return exe2;
    }
  }
  return undefined;   // let playwright decide
}

// Opens the game with requestAnimationFrame captured, so the caller can advance the
// simulation ONE logic frame at a time (deterministic captures, no real-time flake).
//   const { page, step, close } = await openGame({ url })
//   await step(n)   → run n frames
export async function openGame({ url = process.env.GAME_URL || 'http://localhost:8102/', width = 1280, height = 720, manual = true } = {}) {
  const { chromium } = findPlaywright();
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  if (manual) {
    await page.addInitScript(() => {
      window.__raf = null; window.__t = 0;
      window.requestAnimationFrame = cb => { window.__raf = cb; return 1; };
      window.__step = (n = 1) => { for (let i = 0; i < n; i++) { const cb = window.__raf; if (!cb) return; window.__raf = null; window.__t = (window.__t || performance.now()) + 1000 / 60; cb(window.__t); } };
    });
  }
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const step = (n = 1) => page.evaluate(k => window.__step(k), n);
  return { browser, page, step, errors, close: () => browser.close() };
}
