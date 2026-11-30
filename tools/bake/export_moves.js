// Dump per-character move → animation facts the bake needs (which anims are airborne,
// frame data per anim) straight from the engine's own tables. Run: node export_moves.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const R = path.join(__dirname, '..', '..');
const ctx = { console, Math }; vm.createContext(ctx);
for (const f of ['config', 'moves', 'characters'])
  vm.runInContext(fs.readFileSync(`${R}/js/${f}.js`, 'utf8') + '\n;this.CHARACTERS=typeof CHARACTERS!=="undefined"?CHARACTERS:undefined;this.CHAR_ROSTER=typeof CHAR_ROSTER!=="undefined"?CHAR_ROSTER:undefined;', ctx);
const out = {};
for (const id of ctx.CHAR_ROSTER) {
  const ch = ctx.CHARACTERS[id], anims = {};
  for (const name in ch.moves) {
    const m = ch.moves[name];
    const a = anims[m.anim] || (anims[m.anim] = { air: false, moves: [] });
    if (m.air || m.flight) a.air = true;
    // contact window + box the art should be filling when the move is live. Phased hitboxes
    // (axe kick, ripper...) sync on their FINAL segment — the committed strike.
    let hb = m.hitbox, s = m.startup, act = m.active;
    if (Array.isArray(hb)) { const seg = hb[hb.length - 1]; s = seg.t0; act = seg.t1 - seg.t0; hb = seg; }
    if (m.revHitbox) hb = m.hitbox;
    a.moves.push({ name, startup: m.startup, active: m.active, recovery: m.recovery, air: !!(m.air || m.flight), kind: m.kind || null,
      hb: hb && hb.w > 0 && hb.h > 0 ? [hb.x, hb.y, hb.w, hb.h] : null, s, a: act, phased: Array.isArray(m.hitbox) });
  }
  out[id] = anims;
}
fs.writeFileSync(path.join(__dirname, 'moves.json'), JSON.stringify(out));
console.log('wrote moves.json', Object.keys(out).map(k => k + ':' + Object.keys(out[k]).length).join(' '));
