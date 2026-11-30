# Mindless Brawler II — Sound list

Every sound-effect NAME the game fires, with what it should sound like.

- A name plays the file `assets/sfx/<name>.<ext>` (`m4a` / `mp3` / `ogg` / `wav`) **if it is
  listed in `SFX_FILES` at the top of `js/sfx.js`** — add the file, then add its name there.
- Names with no file fall back to a synthesized stand-in if `js/sfx-synth.js` has a recipe
  (UI back, round bell, execution / flatliner stingers, chainsaw rev, glass break); otherwise
  they are silent.
- Every SFX gets a subtle **random pitch** each play, so a single file doesn't sound identical
  on repeats.
- Music is not file-based: it is synthesized by `js/music.js` (the music entries at the end of
  this list describe the original intent only).
- **M** mutes/unmutes in-game. Volumes are in the options menu.

Format tips: short SFX as **mp3 / m4a / ogg**, keep them punchy (trim silence). Music
as a seamless **loop**. When I add a batch I **loudness-normalize** them (boost the
quiet, cut the loud) so everything sits at a consistent level — drop new ones in raw
and I'll level them.

---

## Status (what's in / what's still needed)

**✅ In (27, normalized to ~−4 dBFS peak):** all impacts · all swings · all movement ·
all grapples · gassed · super_freeze · explosion · meter_ready · counter_slip ·
counter_hit · ko.

**⬜ Still needed (12 SFX + 2 music):**
`exec_grab` `exec_punch` `exec_riser` `exec_blast` (execution cinematic) ·
`flatliner_freeze` `flatliner_hit` `flatliner_drop` `flatliner_ko` (the one-punch KO) ·
`fight_start` · `ui_move` `ui_confirm` `ui_back` (menus) · `music_menu` `music_fight`.

---

## SFX (`assets/sfx/`)

### Impacts — hits landing (the most important; these carry the game's feel)
| file | what it should sound like |
|---|---|
| `hit_light` | light jab/poke landing — quick sharp slap/thud |
| `hit_med` | solid cross/kick — meatier mid thud |
| `hit_heavy` | a heavy **punch** ender — deep bassy **CRACK** (power-punch) |
| `hit_heavy2` | a heavy **kick** ender — meaty **flesh/thud** impact (so heavies aren't all one sound) |
| `body_blow` | shot to the body/liver — dull *winding* thud (knee, liver shot) |
| `block` | attack stopped on guard — deflecting clack/clang |
| `parry` | clean parry — crisp metallic *ting* |
| `bounce` | launched body bouncing off the floor — soft body whump |
| `body_slam` | body hitting the ground hard — heavy slam |
| `hard_slam` | BRUTAL-tier impact (top of the impact-energy table: hard spikes, high falls) — flesh impact with bones crackling ✅ |
| `chainsaw_rev` | BLACKWILL's chainsaw revving up at the grab (CHAINSAW RIP) |
| `glass_break` | molotov shattering — bottle break + fire whoomp |
| `grenade_launcher` | SCORCHED EARTH: the MGL thump, per round ✅ |
| `rocket_fire` | SCORCHED EARTH: the Carl Gustav letting go ✅ |
| `meteor_crush` | METEOR ELBOW nuking a grounded body — the finisher's own impact voice ✅ |
| `ground_pop` | downed body kicked off the floor (OTG) — juicy thwack |
| `wall_splat` | body splatting into the wall — hard crunch + thud |

### Swings — wind-ups / whiffs
| file | sound |
|---|---|
| `whoosh_light` | fast light swing — short airy whoosh |
| `whoosh_heavy` | big heavy swing — deeper, longer whoosh |
| `fly_takeoff` | leaping into a flying knee/uppercut — launch swoosh |

### Movement
| file | sound |
|---|---|
| `jump` | push-off — light foot/cloth |
| `dash` | run / backdash burst — quick scuff-step |
| `getup` | scrambling off the floor — effort + cloth |
| `tech` | teching a knockdown (roll/kip-up) — sharp recovery whoosh/grunt |

### Grapples / throws
| file | sound |
|---|---|
| `throw_grab` | grabbing / clinching — cloth snatch |
| `throw_slam` | judo toss / suplex landing — big body slam |
| `clinch_break` | breaking the clinch — shove/scuffle |

### Stamina
| file | sound |
|---|---|
| `gassed` | running out of gas — heavy exhausted exhale/pant |

### Crumple stuns
| file | sound |
|---|---|
| `crumple` | a body-shot CRUMPLE (liver shot / spinning elbow) — a pained hurt grunt |
| `buckle` | the calf-kick BUCKLE to one knee — a sharp bone-crack |

### Pain grunts (random, on any hit ≥45 dmg — add as many as you like)
| file | sound |
|---|---|
| `grunt_1` `grunt_2` | a fighter's pained/exertion grunt — picked at random on a meaty hit |

### Super (Mech Cannon = neutral+super · OVERDRIVE BEAM = forward+super)
| file | sound |
|---|---|
| `super_freeze` | cannon activation — cinematic power-up charge/whoosh |
| `explosion` | the 20mm shell / blast — heavy explosion boom (also layered on the beam blast-out + detonation) |
| `meter_ready` | meter hits full — rising "ready" chime |
| `beam_activate` | ✅ beam activation — electric twinkle as it charges |
| `beam_fire` | ✅ beam blast-out — layered on top of `explosion` when the beam erupts |

### Counter
| file | sound |
|---|---|
| `counter_slip` | the slip — quick dodge whoosh |
| `counter_hit` | the counter blow — extra-crunchy CRACK |

### Execution (the gassed-finisher cinematic)
| file | sound |
|---|---|
| `exec_grab` | the collar grab — menacing snatch |
| `exec_punch` | each flurry hit — rapid punch thud (plays many times) |
| `exec_riser` | the wind-up before the haymaker — rising tension |
| `exec_blast` | the final haymaker — devastating impact + wall splat |

### The Flatliner (just-frame one-punch KO)
| file | sound |
|---|---|
| `flatliner_freeze` | trigger moment — sharp time-stop stinger |
| `flatliner_hit` | the connecting fist — one huge CRACK |
| `flatliner_drop` | the body crumpling — heavy collapse |
| `flatliner_ko` | the finishing beat — dramatic boom/sting |

### Match flow
| file | sound |
|---|---|
| `fight_start` | round start — announcer "FIGHT!" or bell + sting |
| `ko` | the knockout — big "K.O." sting / impact |
| `ko_freeze` | the black/white KO freeze-frame — a sharp electric/time-stop stinger |

### UI (menus)
| file | sound |
|---|---|
| `ui_move` | cursor move — soft tick/blip |
| `ui_confirm` | select — confirm chime |
| `ui_back` | cancel/back — back blip |

---

## Music (`assets/music/`)

| file | what it is |
|---|---|
| `music_menu` | title / menu loop — moody, hype, seamless loop |
| `music_fight` | in-match loop — driving fight track, seamless loop |

---

## Nice-to-haves (not wired yet — say the word and I'll add the hooks)
- **footsteps** while walking/running
- **crowd** ambience loop (cheers, swells on big hits)
- **announcer** voice lines ("FIGHT", "K.O.", "EXECUTED", combo callouts)
- distinct per-move whooshes (spinning kicks, the divekick, etc.)
