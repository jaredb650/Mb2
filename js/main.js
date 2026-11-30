// ─────────────────────────────────────────────────────────────
// main.js — boot, display pipeline, and the frame loop.
//
// DISPLAY. The fight is rendered into a fixed 1280×720 "world" buffer where
// one sprite pixel is exactly one buffer pixel. That buffer is then blitted to
// the screen canvas at a whole-number scale K with nearest-neighbour sampling
// (the camera — zoom punches + screen shake — is just the source rectangle of
// that blit), and the HUD / menus are drawn on top in screen space. The browser
// scales the K× canvas down to fit the window, so pixels stay evenly sized at
// any window size instead of the uneven rows a fractional nearest-neighbour
// upscale produces.
//
// TIME. Logic is a fixed 60Hz step (game.js: logicStep); rendering interpolates
// body positions between steps for displays faster than 60Hz.
// ─────────────────────────────────────────────────────────────
const screenCanvas = document.getElementById('game');
const sctx = screenCanvas.getContext('2d');
const worldCanvas = document.createElement('canvas');
worldCanvas.width = CFG.STAGE_W; worldCanvas.height = CFG.STAGE_H;
const wctx = worldCanvas.getContext('2d');
const DISPLAY = { K: 2, env: { world: worldCanvas, wctx } };

function fitDisplay() {
  const dpr = window.devicePixelRatio || 1;
  const fit = Math.min(window.innerWidth / CFG.STAGE_W, window.innerHeight / CFG.STAGE_H);
  const K = Math.max(1, Math.min(3, Math.ceil(fit * dpr - 0.02)));
  if (K !== DISPLAY.K || screenCanvas.width !== CFG.STAGE_W * K) {
    DISPLAY.K = K;
    screenCanvas.width = CFG.STAGE_W * K; screenCanvas.height = CFG.STAGE_H * K;
    DISPLAY.scan = null;
  }
}
window.addEventListener('resize', fitDisplay);
fitDisplay();

// World → screen, through the camera: zoom about the focus point + shake, clamped so the
// source rectangle never leaves the buffer (no black edges, ever).
function blitWorld() {
  const K = DISPLAY.K, W = CFG.STAGE_W, H = CFG.STAGE_H, cam = game.cam;
  const shakeOn = Options.get('shake') !== false;
  const sh = shakeOn ? game.shake : 0;
  let zoom = cam.zoom + cam.kick + (sh > 0 ? Math.min(0.05, sh * 0.0022) + 0.012 : 0);
  if (zoom < 1.0005) zoom = 1;
  const sw = W / zoom, shh = H / zoom;
  let sx = cam.x - sw / 2, sy = cam.y - shh / 2;
  if (sh > 0) {
    sx += (Math.random() - 0.5) * sh * 2 + (game.shakeDir || 0) * sh;
    sy += (Math.random() - 0.5) * sh * 2;
  }
  sx = Math.max(0, Math.min(W - sw, sx)); sy = Math.max(0, Math.min(H - shh, sy));
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.imageSmoothingEnabled = zoom !== 1;      // exact 1:1 → hard pixels; mid-zoom → smooth (no shimmering rows)
  sctx.drawImage(worldCanvas, sx, sy, sw, shh, 0, 0, W * K, H * K);
  DISPLAY.view = { sx, sy, zoom };
}

// Optional CRT pass: scanlines + a soft vignette (toggle V / options).
function drawCRT() {
  const K = DISPLAY.K, W = CFG.STAGE_W * K, H = CFG.STAGE_H * K;
  if (!DISPLAY.scan) {
    const c = document.createElement('canvas'); c.width = 4; c.height = Math.max(2, K * 2);
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, c.height / 2, 4, c.height / 2);
    DISPLAY.scan = sctx.createPattern(c, 'repeat');
    const g = sctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.42)');
    DISPLAY.vignette = g;
  }
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.fillStyle = DISPLAY.scan; sctx.fillRect(0, 0, W, H);
  sctx.fillStyle = DISPLAY.vignette; sctx.fillRect(0, 0, W, H);
}

function sceneMusic() {
  const m = game.match;
  if (game.scene === 'title' || game.scene === 'ending') return 'title';
  if (game.scene === 'fight' || game.scene === 'paused') {
    if (!m || m.phase === 'load') return null;
    const info = (typeof stageInfo === 'function') ? stageInfo(m.stage) : null;
    return (info && info.music) || 'fight';
  }
  if (game.scene === 'paused' || (game.scene === 'movelist' && game.menu.returnTo === 'paused')) {
    const info = m && (typeof stageInfo === 'function') ? stageInfo(m.stage) : null;
    return (info && info.music) || 'fight';
  }
  return 'select';
}

function drawFrame(alpha) {
  const K = DISPLAY.K;
  const menuScene = game.scene !== 'fight' && game.scene !== 'paused' && !(game.scene === 'movelist' && game.menu.returnTo === 'paused');
  sctx.setTransform(K, 0, 0, K, 0, 0);
  sctx.imageSmoothingEnabled = false;
  if (menuScene) {
    drawMenu(sctx, game, DISPLAY.env);
  } else {
    const m = game.match;
    if (!m || m.phase === 'load') drawLoading(sctx);
    else {
      render(wctx, game, alpha);
      blitWorld();
      sctx.setTransform(K, 0, 0, K, 0, 0);
      sctx.imageSmoothingEnabled = false;
      HUD.draw(sctx);
      if (m.phase === 'matchEnd') drawResults(sctx, game);
      if (game.scene === 'paused') drawPauseOverlay(sctx, game);
      if (game.scene === 'movelist') drawMoveList(sctx, game, null);
    }
  }
  if (game.fade > 0.01) { sctx.fillStyle = `rgba(4,4,8,${Math.min(1, game.fade)})`; sctx.fillRect(0, 0, CFG.STAGE_W, CFG.STAGE_H); }
  if (Options.get('crt')) drawCRT();
}

// fixed timestep with a panic cap (background tabs etc.)
let lastTime = performance.now();
let acc = 0;
const STEP = 1000 / 60;

function frame(now) {
  acc += Math.min(now - lastTime, 250);
  lastTime = now;
  while (acc >= STEP) { logicStep(); acc -= STEP; }
  if (typeof Music !== 'undefined') {
    const track = sceneMusic();
    if (track) Music.play(track);
    else if (game.scene === 'fight' && game.match && game.match.phase === 'load') Music.stop(300);
    if (game.scene === 'paused' || (game.scene === 'movelist' && game.menu.returnTo === 'paused')) Music.duck(0.6, 220);   // muffled under the pause menu
    const m = game.match;
    if (m && game.scene === 'fight' && Music.setIntensity) {
      const [a, b] = game.fighters;
      const low = 1 - Math.min(a.hp / a.stats.maxHp, b.hp / b.stats.maxHp);
      Music.setIntensity(Math.min(1, 0.35 + low * 0.55 + (m.wins[0] + m.wins[1]) * 0.1));
    }
  }
  drawFrame(CFG.RENDER_INTERP ? Math.max(0, Math.min(1, acc / STEP)) : 1);
  requestAnimationFrame(frame);
}

applyOptions();
Atlas.loadMany(CHAR_ROSTER.slice(0, 2));          // warm the first fighters; the rest load on demand
for (const id of CHAR_ROSTER) HUD.portrait(id);
requestAnimationFrame(frame);

// dev/QA entry: jump straight into a fight (tools/dev/*)
const Game = {
  debugStart(a, b, stage, mode) {
    beginMatch({ mode: mode || 'training', chars: [a || 'brawler', b || 'brawler'], stage: stage || 'foundry' });
    game.fade = 0; game.fadeTo = 0;
  },
};
