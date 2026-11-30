# MINDLESS BRAWLER II

A ground-up sequel rebuild of **MindlessBrawler** with a custom **code-generated 16-bit pixel art engine**, zero sprite-sheet alignment glitches, clean fixed-60Hz combat simulation, smart character-aware CPU AI, 4 pixel-art arenas, and hybrid Web Audio SFX + arcade BGM.

## Quick Start

```bash
node server.js
```
Open **http://127.0.0.1:8000** in your browser (or open `index.html` directly — procedural Web Audio SFX automatically cover `file://` mode).

## Run Automated Verification & 15,000-Frame Fuzz Suite

```bash
node tools/test_sim.js
```

## Controls (Exact Original Bindings + Gamepad Support)

| Action | Player 1 | Player 2 |
|---|---|---|
| Move | `A` / `D` | `←` / `→` |
| Crouch | `S` | `↓` |
| Up Modifier (NOT jump) | `W` | `↑` |
| Punch | `F` | `K` |
| Kick | `G` | `L` |
| Jump | `Space` | `;` |
| Super (`H`, `→H`, `←H`) | `H` | `'` |
| Grab / Clinch / G&P / Execute | `F + G` | `K + L` |

### System & Training Hotkeys
- `1` — P2 Human · `2` — P2 Idle Dummy · `3` — P2 Auto-Block · `4` — P2 CPU
- `5` — Fill Super Meters · `0` — Toggle Hitboxes / Hurtboxes / Pushboxes
- `V` — Toggle CRT / Retro Scanlines · `M` — Mute All · `N` — Toggle Arcade BGM
- `Esc` / `P` — Pause · `R` — Quick Reset (Training Lab)

## The 5 Fighters
1. **MEKA** — Cyborg street bruiser (`Overclock`, Machine-Gun Blows → Electric Overhand / Just-Frame **Flatliner**, Meteor Elbow OTG Nuke, Mech Cannon / Overdrive Beam / Super Combo).
2. **ANDROMEDA** — Gun-kata assassin (Double Jump, Wall Jump, Air-Dash, Bullet Arts, Knife Rekka, Pistol/Uzi/Rifle/Shotgun, Aerial Rave / Skyhook / Shish Kebab / Execution / Skeet, Bullet Climax / Killer Tango / Witch Time).
3. **XAMORA** — Fallen-angel heavy zoner (Wing Glide, Walk Super-Armor, Bo-Staff Rekka, Extend Thrust tipper, Crescent Slam, Vacuum/Lantern/Smite, Talon Snatch & Sky Talon grabs, Wrath of God).
4. **GIIIOOO** — Lightning street boxer (1-frame Flicker Jab, Shin Rain, Dempsey Roll, The Weave & Perfect Weave, 3-hit Air Freedom, **Mindless Rampage** super install).
5. **BLACKWILL** — Heavy arsenal grappler (`Iron Will`, Machete Rekka, Meat Hook, Executioner Ground Crush, revvable Saw Swing, cooked Grenades, Molotov Fire Pools, Chainsaw Rip grab, **Scorched Earth** MGL + Rocket).
