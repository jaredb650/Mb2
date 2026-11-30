// ─────────────────────────────────────────────────────────────
// Mindless Brawler II — High-Resolution Remastered Sprite Engine
// Loads pre-keyed, despilled, color-graded, tight-cropped WebP
// sprite atlases & high-res portraits from assets/sprites/manifest.json.
// Includes complete state/move/cinematic mapping, zero-GC shader
// tinting (hit-flash, super-armor, electrocution, KO silhouette,
// Mindless Rampage aura), and priority background streaming.
// ─────────────────────────────────────────────────────────────
'use strict';

const SpriteBank = {
  ready: false,
  loading: false,
  manifest: null,
  portraits: {},     // charId -> HTMLImageElement (loaded)
  chars: {},         // charId -> { artFacesLeft, sheets: { key: { ...cfg, img, ready, loading } } }
  _fxCanvas: null,
  _fxCtx: null,

  CORE_KEYS: [
    'idle', 'walk', 'run', 'crouch', 'prejump', 'air', 'land', 'backdash',
    'hitstun', 'blockstun', 'launched', 'fallheavy', 'downed', 'getup',
    'wallsplat', 'gassed', 'crumple', 'electrified', 'superstart',
  ],

  // Smart fallback aliases for moves & states (guarantees 100% sprite coverage, esp. Xamora)
  ANIM_ALIASES: {
    // Generic / state aliases
    gppinned:     ['gpmounted', 'downed', 'crumpled', 'crumple', 'hitstun', 'crouch'],
    gpmount:      ['gpmount', 'crouchjab', 'crouch'],
    ko:           ['downed', 'executed', 'crumpled', 'crumple', 'crouch'],
    throw:        ['throwanim', 'throwgrab', 'clinchgrab', 'jab', 'staffthrust'],
    thrown:       ['thrown', 'launched', 'fallheavy', 'hitstun', 'backdash'],
    crumpled:     ['crumpled', 'crumple', 'downed', 'crouch'],
    crumple:      ['crumple', 'crumpled', 'hitstun', 'crouch'],
    parried:      ['parried', 'hitstun', 'blockstun', 'backdash'],
    countered:    ['countered', 'hitstun', 'backdash'],
    slipcounter:  ['slipcounter', 'cross', 'hook', 'gjab', 'slasharc', 'machete', 'staffthrust'],
    wallsplat:    ['wallsplat', 'hitstun', 'launched', 'backdash'],
    electrified:  ['electrified', 'hitstun', 'backdash'],
    gassed:       ['gassed', 'crouch', 'idle'],
    launched:     ['launched', 'fallheavy', 'air', 'backdash'],
    fallheavy:    ['fallheavy', 'launched', 'air', 'backdash'],
    downed:       ['downed', 'crumpled', 'crumple', 'crouch'],
    getup:        ['getup', 'kipup', 'crouch', 'idle'],
    kipup:        ['kipup', 'getup', 'prejump', 'idle'],
    backroll:     ['backroll', 'wakeuproll', 'backdash', 'crouch'],
    wakeuproll:   ['wakeuproll', 'backroll', 'backdash', 'crouch'],
    clinch:       ['clinch', 'clinchgrab', 'idle'],
    clinched:     ['clinched', 'hitstun', 'blockstun', 'idle'],
    clinchgrab:   ['clinchgrab', 'clinch', 'jab', 'staffthrust'],
    suplexthrow:  ['suplexthrow', 'suplex', 'throwanim', 'staffslam'],
    suplexed:     ['suplexed', 'thrown', 'launched', 'backdash'],
    sawgrab:      ['sawgrab', 'sawswing', 'cleave'],
    sawgrabbed:   ['sawgrabbed', 'hitstun', 'clinched', 'backdash'],
    supercombo:   ['supercombo', 'magiccombo', 'hook', 'slasharc', 'staffspin'],
    swordfinish:  ['swordfinish', 'supercombo', 'overhand', 'cleave', 'staffslam'],
    execute:      ['execute', 'execpistol', 'overhand', 'executioner', 'haymaker', 'staffslam'],
    executed:     ['executed', 'execkneel', 'crumpled', 'downed', 'crouch'],
    blockstun:    ['blockstun', 'crouch', 'backdash', 'idle'],
    hitstun:      ['hitstun', 'backdash', 'crouch', 'idle'],
    // Xamora & weapon move aliases
    staffswat:     ['staffswing', 'staffthrust'],
    staffswat2:    ['staffswing', 'staffspin'],
    staffswat3:    ['staffslam', 'staffswing'],
    staffsweeplow: ['staffswing', 'crouch'],
    staffsweep:    ['staffswing', 'crouch'],
    staffvert:     ['staffrise', 'staffslam'],
    skypillar:     ['staffrise', 'staffslam'],
    risingpole:    ['staffrise', 'staffswing'],
    extendthrust:  ['staffthrust', 'staffswing'],
    spearrush:     ['staffthrust', 'run'],
    crescentslam:  ['staffslam', 'staffswing'],
    meteorstaff:   ['staffslam', 'air'],
    divebomb:      ['staffslam', 'air'],
    smite:         ['staffslam', 'staffrise'],
    tremor:        ['staffslam', 'staffswing'],
    vacuum:        ['staffspin', 'staffthrust'],
    lantern:       ['staffspin', 'staffswing'],
    wingbeat:      ['staffspin', 'air'],
    fallingstar:   ['staffspin', 'air'],
    airstaff:      ['staffthrust', 'air'],
    skytalon:      ['staffthrust', 'staffrise', 'air'],
    glidepoke:     ['staffthrust', 'air'],
    // Super kinds
    cannon:        ['mechcannon', 'superstart', 'cross'],
    mechcannon:    ['mechcannon', 'superstart', 'cross'],
    bulletclimax:  ['upuzi', 'rifleaim', 'pistolaim', 'superstart'],
    witchtime:     ['backdash', 'superstart', 'idle'],
    wrath:         ['staffrise', 'staffspin', 'staffslam'],
    scorched:      ['grenadetoss', 'molotovtoss', 'superstart'],
    rampage:       ['superstart', 'haymaker', 'idle'],
    // Generic attack fallbacks if a character doesn't have an inherited base move sheet
    jab:           ['jab', 'gjab', 'slasharc', 'machete', 'staffthrust'],
    cross:         ['cross', 'onetwo', 'pistolaim', 'machete2', 'staffspin'],
    hook:          ['hook', 'checkhook', 'slasharc', 'cleave', 'staffswing'],
    uppercut:      ['uppercut', 'risinghook', 'slashup', 'ripperupper', 'staffrise'],
    overhand:      ['overhand', 'goverhand', 'shotgun', 'executioner', 'staffslam'],
    sweep:         ['sweep', 'slidekick', 'slidetackle', 'sawsweep', 'staffswing'],
    dashpunch:     ['dashpunch', 'dashrush', 'runcleave', 'staffthrust'],
    dashkick:      ['dashkick', 'dashslide', 'runtackle', 'staffswing'],
    airpunch:      ['airpunch', 'gairjab', 'airmachete', 'staffthrust', 'air'],
    jumpkick:      ['jumpkick', 'gairkick', 'dropkick', 'staffspin', 'air'],
    divekick:      ['divekick', 'stompdive', 'sawplunge', 'staffslam', 'air'],
    frontkick:     ['frontkick', 'footjab', 'boot', 'staffswing'],
    legkick:       ['legkick', 'footjab2', 'boot', 'staffswing'],
    crouchjab:     ['crouchjab', 'gjab', 'machete', 'crouch'],
  },

  init() {
    if (this.loading || this.ready) return;
    if (typeof fetch === 'undefined' || typeof Image === 'undefined' || typeof document === 'undefined') return;
    this.loading = true;
    fetch('assets/sprites/manifest.json')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data || !data.characters) { this.loading = false; return; }
        this.manifest = data;

        // 1. Load all 5 high-res portraits immediately
        for (const [cid, src] of Object.entries(data.portraits || {})) {
          const img = new Image();
          img.onload = () => { this.portraits[cid] = img; };
          img.src = src;
        }

        // 2. Register all character sheet descriptors
        for (const [cid, cdata] of Object.entries(data.characters)) {
          const entry = { artFacesLeft: !!cdata.artFacesLeft, sheets: {} };
          for (const [key, sh] of Object.entries(cdata.sheets || {})) {
            entry.sheets[key] = Object.assign({ img: null, ready: false, loading: false }, sh);
          }
          this.chars[cid] = entry;
        }
        this.ready = true;
        this.loading = false;

        // 3. Eagerly load core locomotion/reaction sheets for all 5 characters first
        for (const cid of Object.keys(this.chars)) {
          for (const k of this.CORE_KEYS) this._loadSheet(cid, k);
        }
        // 4. Stream remaining combat sheets smoothly in the background
        this._streamRemaining();
      })
      .catch(() => { this.loading = false; });
  },

  _loadSheet(cid, key) {
    const entry = this.chars[cid];
    if (!entry) return;
    const sh = entry.sheets[key];
    if (!sh || sh.ready || sh.loading) return;
    sh.loading = true;
    const img = new Image();
    img.onload = () => {
      sh.img = img;
      sh.ready = true;
      sh.loading = false;
    };
    img.onerror = () => {
      sh.ready = false;
      sh.loading = false;
    };
    img.src = sh.src;
  },

  preloadCharacter(cid) {
    const entry = this.chars[cid];
    if (!entry) return;
    for (const k of Object.keys(entry.sheets)) this._loadSheet(cid, k);
  },

  _streamRemaining() {
    const queue = [];
    for (const [cid, entry] of Object.entries(this.chars)) {
      for (const k of Object.keys(entry.sheets)) {
        if (!entry.sheets[k].ready && !entry.sheets[k].loading) queue.push([cid, k]);
      }
    }
    let idx = 0;
    const pump = () => {
      const end = Math.min(queue.length, idx + 8);
      for (; idx < end; idx++) this._loadSheet(queue[idx][0], queue[idx][1]);
      if (idx < queue.length) setTimeout(pump, 35);
    };
    setTimeout(pump, 60);
  },

  getPortrait(charId) {
    return this.portraits[charId] || null;
  },

  _pickSheet(entry, candidates) {
    for (let i = 0; i < candidates.length; i++) {
      const k = candidates[i];
      if (!k) continue;
      if (entry.sheets[k]) return { key: k, sh: entry.sheets[k] };
      const aliases = this.ANIM_ALIASES[k];
      if (aliases) {
        for (let j = 0; j < aliases.length; j++) {
          if (entry.sheets[aliases[j]]) return { key: aliases[j], sh: entry.sheets[aliases[j]] };
        }
      }
    }
    return entry.sheets.idle ? { key: 'idle', sh: entry.sheets.idle } : null;
  },

  _resolveAnimation(entry, f, tick) {
    const cands = [];
    const cine = (typeof Cinematics !== 'undefined' && Cinematics.isRunning && Cinematics.isRunning()) ? Cinematics.current : null;

    // 1. Active Cinematic states get explicit priority
    if (cine && (cine.att === f || cine.def === f)) {
      const isAtt = cine.att === f;
      const ck = cine.kind;
      if (ck === 'execute') {
        if (isAtt) cands.push(f.charId === 'vesper' ? 'execpistol' : 'execute', 'execute');
        else cands.push(cine.frame < 18 ? 'execkneel' : 'executed', 'executed', 'crumpled');
      } else if (ck === 'counter') {
        if (isAtt) cands.push('slipcounter', 'cross');
        else cands.push('countered', 'hitstun');
      } else if (ck === 'throw') {
        if (isAtt) cands.push('throwanim', 'throwgrab');
        else cands.push('thrown', 'launched');
      } else if (ck === 'suplex') {
        if (isAtt) cands.push('suplexthrow', 'suplex', 'throwanim');
        else cands.push('suplexed', 'thrown', 'launched');
      } else if (ck === 'gpmount') {
        if (isAtt) cands.push('gpmount', 'crouchjab');
        else cands.push('gpmounted', 'downed');
      } else if (ck === 'sawgrab') {
        if (isAtt) cands.push('sawgrab', 'sawswing');
        else cands.push('sawgrabbed', 'hitstun');
      } else if (ck === 'supercombo' || ck === 'magiccombo') {
        if (isAtt) cands.push('supercombo', 'magiccombo');
        else cands.push('hitstun', 'launched');
      } else if (ck === 'swordfinish') {
        if (isAtt) cands.push('swordfinish', 'supercombo');
        else cands.push('hitstun', 'executed');
      }
    }

    // 2. Super startup / active beam
    if (f.state === 'superstart') {
      if (f.superKind === 'cannon') cands.push('mechcannon', 'superstart');
      else if (f.superKind) cands.push(f.superKind, 'superstart');
      else cands.push('superstart');
    }

    // 3. Active attack move
    if (f.state === 'attack' && f.move) {
      if (f.move.anim) cands.push(f.move.anim);
      if (f.moveKey) cands.push(f.moveKey);
    }

    // 4. Jump land override (e.g. MEKA Meteor Elbow crash land)
    if (f.state === 'land' && f.landAnim) {
      cands.push(f.landAnim, 'land');
    }

    // 5. Direct fighter state
    if (f.state) cands.push(f.state);
    cands.push('idle');

    const picked = this._pickSheet(entry, cands);
    if (!picked) return null;

    // Trigger load if not ready yet; fall back to idle if idle is ready so fighter never disappears
    if (!picked.sh.ready || !picked.sh.img) {
      this._loadSheet(f.charId, picked.key);
      if (entry.sheets.idle && entry.sheets.idle.ready && entry.sheets.idle.img) {
        return { key: 'idle', sh: entry.sheets.idle, cine: null };
      }
      return null;
    }
    return { key: picked.key, sh: picked.sh, cine };
  },

  _pickStep(key, sh, f, tick, cine) {
    const steps = sh.steps && sh.steps.length ? sh.steps : [{ cell: 0 }];
    const nfe = steps.length;
    if (nfe <= 1) return steps[0];

    // Hold windup frame during swordfinish anticipation
    if (key === 'swordfinish' && f.swordWind && sh.windFrame != null) {
      return { cell: sh.windFrame | 0 };
    }

    const sf = f.stateFrame != null ? f.stateFrame : (f.animTick != null ? f.animTick : tick);

    // Sync whole sheet across cinematic duration when inside a cinematic
    if (cine && (cine.att === f || cine.def === f) && cine.maxFrames > 0) {
      const dur = Math.min(cine.maxFrames, cine.duration || cine.maxFrames);
      const idx = Math.min(nfe - 1, Math.max(0, Math.floor((cine.frame / Math.max(1, dur)) * nfe)));
      return steps[idx];
    }

    // Attack moves with syncMove scale cleanly across startup + active + recovery
    if (sh.mode === 'syncMove' && f.state === 'attack' && f.move) {
      const dur = (f.move.startup || 0) + (f.move.active || 0) + (f.move.recovery || 0);
      if (dur > 0) {
        const idx = Math.min(nfe - 1, Math.max(0, Math.floor((sf / dur) * nfe)));
        return steps[idx];
      }
    }

    // Standard FPS playback (loop, once, boomerang)
    const fps = sh.fps || 18;
    const clock = (f.state === 'idle' || f.state === 'walk' || f.state === 'run')
      ? (f.animTick != null ? f.animTick : tick)
      : sf;
    const ft = Math.floor((clock * fps) / 60);

    let idx;
    if (sh.mode === 'once' || f.state === 'attack' || f.state === 'prejump' || f.state === 'land' || f.state === 'ko' || f.state === 'downed') {
      idx = Math.min(nfe - 1, Math.max(0, ft));
    } else if (sh.mode === 'boomerang' && nfe > 1) {
      const per = 2 * (nfe - 1);
      const p = ((ft % per) + per) % per;
      idx = p < nfe ? p : per - p;
    } else {
      idx = ((ft % nfe) + nfe) % nfe;
    }
    return steps[idx] || steps[0];
  },

  _getFxCanvas(w, h) {
    if (!this._fxCanvas && typeof document !== 'undefined') {
      this._fxCanvas = document.createElement('canvas');
      this._fxCtx = this._fxCanvas.getContext('2d');
    }
    if (!this._fxCanvas) return null;
    if (this._fxCanvas.width < w) this._fxCanvas.width = Math.max(w, 512);
    if (this._fxCanvas.height < h) this._fxCanvas.height = Math.max(h, 512);
    return this._fxCanvas;
  },

  drawFighter(ctx, f, tick, overrideX, overrideY, opts) {
    if (!this.ready) return false;
    const entry = this.chars[f.charId];
    if (!entry) return false;

    const o = opts || {};
    const resolved = this._resolveAnimation(entry, f, tick);
    if (!resolved) return false;
    const { key, sh, cine } = resolved;
    const stepObj = this._pickStep(key, sh, f, tick, cine);

    const cell = stepObj.cell | 0;
    const cols = sh.cols || 1;
    const cw = sh.cw || 240;
    const ch = sh.ch || 240;
    const sx = (cell % cols) * cw;
    const sy = ((cell / cols) | 0) * ch;

    const rx = overrideX != null ? overrideX : f.x;
    const ry = overrideY != null ? overrideY : f.y;

    // 1. Afterimage trails (when dashing / lunging / Mindless Rampage)
    if (!o.ghost && !o.silhouette && f.trail && f.trail.length > 0) {
      for (let i = 0; i < f.trail.length; i++) {
        const g = f.trail[i];
        ctx.save();
        ctx.globalAlpha = ((i + 1) / (f.trail.length + 1)) * 0.36;
        this.drawFighter(ctx, f, tick - (f.trail.length - i), g.x, g.y, {
          ghost: true,
          tint: f.rampageTimer > 0 ? '#ff3858' : '#4fc3f7',
        });
        ctx.restore();
      }
    }

    // 2. Ground shadow (skip for ghosts & KO silhouettes)
    const isSil = !!o.silhouette;
    if (!o.ghost && !isSil) {
      const isMenu = overrideY != null && overrideY < CFG.FLOOR_Y - 30 && f.y >= CFG.FLOOR_Y - 2;
      const shadowY = isMenu ? (ry + 6) : (CFG.FLOOR_Y + 6);
      const airH = isMenu ? 0 : Math.max(0, CFG.FLOOR_Y - ry);
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(rx, shadowY, Math.max(20, 48 - airH * 0.08), 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Dynamic state shader tints
    const hitFlash = f.hitFlash > 0;
    const armored = (f.armorFlash > 0) || (f.state === 'attack' && f.move && f.move.armor && f.stateFrame < (f.move.startup || 0) + (f.move.active || 0));
    const electrified = f.state === 'electrified' || f.electrocuteTimer > 0;
    const rampage = f.rampageTimer > 0;
    const overclock = f.isOverclocked && f.isOverclocked();

    // 4. Subtle glow aura behind fighter during Rampage / Overclock / Armor / Saw Rev
    if (!o.ghost && !isSil && (rampage || overclock || armored || f.sawRev > 0)) {
      ctx.save();
      const auraCol = rampage ? 'rgba(255, 56, 92, 0.22)'
        : (armored ? 'rgba(255, 210, 74, 0.22)'
        : (f.sawRev > 0 ? 'rgba(255, 130, 40, 0.22)' : 'rgba(79, 195, 247, 0.2)'));
      const pulse = 1 + Math.sin(tick * 0.35) * 0.1;
      ctx.fillStyle = auraCol;
      ctx.beginPath();
      ctx.ellipse(rx, ry - 96, 54 * pulse, 92 * pulse, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Exact screen transform matching original calibrated scale/offX/offY + per-frame nudge
    const facesLeft = sh.faceLeft != null ? sh.faceLeft : entry.artFacesLeft;
    const flip = facesLeft ? (f.facing === 1) : (f.facing === -1);
    const scale = (sh.scale != null ? sh.scale : 1) + (stepObj.ds || 0);
    const offX = (sh.offX || 0) + (stepObj.dx || 0);
    const offY = (sh.offY || 0) + (stepObj.dy || 0);
    const fflip = stepObj.flip ? -1 : 1;

    const dw = cw * scale;
    const dh = ch * scale;
    const dx0 = -dw / 2 + fflip * offX;
    const dy0 = sh.flipY ? -offY : (-dh + offY);

    const xamoraDownFallback = f.charId === 'xamora' && (f.state === 'downed' || f.state === 'ko' || f.state === 'crumple' || f.state === 'crumpled') && key === 'crouch';

    // 6. Source drawable: fast direct draw, or zero-GC scratch canvas for shader tints
    let drawImg = sh.img;
    let drawSx = sx, drawSy = sy;
    let tintCol = null;
    let tintAlpha = 0;

    if (isSil) { tintCol = '#090910'; tintAlpha = 1.0; }
    else if (o.tint) { tintCol = o.tint; tintAlpha = 0.72; }
    else if (hitFlash) { tintCol = '#ffffff'; tintAlpha = 0.72; }
    else if (electrified && ((tick & 3) < 2)) { tintCol = '#66f6ff'; tintAlpha = 0.65; }
    else if (armored && ((tick & 4) === 0)) { tintCol = '#ffd24a'; tintAlpha = 0.32; }
    else if (rampage && ((tick & 6) === 0)) { tintCol = '#ff2850'; tintAlpha = 0.22; }

    if (tintCol) {
      const fxCv = this._getFxCanvas(cw, ch);
      if (fxCv) {
        const fx = this._fxCtx;
        fx.clearRect(0, 0, cw, ch);
        fx.globalCompositeOperation = 'source-over';
        fx.globalAlpha = 1;
        fx.drawImage(sh.img, sx, sy, cw, ch, 0, 0, cw, ch);
        fx.globalCompositeOperation = 'source-atop';
        fx.globalAlpha = tintAlpha;
        fx.fillStyle = tintCol;
        fx.fillRect(0, 0, cw, ch);
        fx.globalCompositeOperation = 'source-over';
        fx.globalAlpha = 1;
        drawImg = fxCv;
        drawSx = 0;
        drawSy = 0;
      }
    }

    ctx.save();
    if (f.invuln > 0 && (tick & 2) && !o.ghost && !isSil) ctx.globalAlpha *= 0.6;
    const jitterX = ((f.hitVib > 0 || (f.state === 'hitstun' && hitFlash) || electrified) && !o.ghost)
      ? ((tick & 1) ? 3 : -3) : 0;
    ctx.translate(Math.round(rx + jitterX), Math.round(ry));

    if (xamoraDownFallback) {
      ctx.translate(0, -24);
      ctx.rotate(-f.facing * (Math.PI * 0.44));
    }

    if (flip) ctx.scale(-1, 1);
    if (fflip < 0) ctx.scale(-1, 1);
    if (sh.flipY) ctx.scale(1, -1);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(drawImg, drawSx, drawSy, cw, ch, Math.round(dx0), Math.round(dy0), Math.round(dw), Math.round(dh));
    ctx.restore();

    return true;
  },
};

if (typeof window !== 'undefined') SpriteBank.init();
