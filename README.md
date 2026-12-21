# ✦ WonderVFX

**Build your own visual effects, no coding needed.** WonderVFX is a free, open-source effect maker for school kids, in **2D, isometric and 3D**. Stack shapes, give them powers, add camera lenses, and use real maths when you're ready for it.

Draw a curve with your mouse and it becomes the movement. Press **🔍 Show math** and see the formula behind it.

> **Status:** version 0.1.0, the first release. It works and is tested, but installers are unsigned (see [Build installers](#build-installers)).

## What you can do

- **Shapes and layers:** over 25 shapes (flat shapes, 3D solids, shapes drawn from a formula), stacked as "things", each repeated by 11 spawn patterns (ring, line, grid, ball, spiral, burst, stream…).
- **Powers:** 23 effects that make things move or change: spin, orbit, wiggle, bounce, pulse, ripple, echo, rainbow, twinkle, stop-motion, your own formula, and more.
- **Fills:** fill a shape with stripes, dots, checks, a fade, *other shapes*, or your own picture, and slide the fill around.
- **3D swirl kit:** Helix and Tornado layouts, a Swirl power, Lean outward and Stretch powers, and solids like Crystal, Dome, Funnel, Capsule, Tube, Knot, Pyramid, plus flat Plane and Disc for floors, arenas and shockwaves. Four starter spells (Twister, Crystal burst, Force dome, Light beam) show them off.
- **Sequences:** every layer can start later, stop early and fade in and out, so an effect can play as a little story. Streams get wind and a bouncing floor.
- **Game-effect parts:** a **Trail** layout (slashes and comets), a one-shot **Shockwave**, **Turbulence** for smoke and flames, and **Soft glow** and **Clouds** fills with see-through edges.
- **Remix:** one button nudges the colors, sizes and speeds of the whole spell. Same spell, new feel (and one Undo goes back).
- **Colors:** type a `#hex` code or pick from swatches, or switch to a **🌈 Gradient** of 2 to 6 colors that spreads across the copies, drifts over time, or runs across a fill.
- **Dice:** the shape stays the same, but the copies find new places. Add wobble, send some copies to random spots, move them to new places every few seconds (and glide there), give each copy a chance to show up, or make it **different every time**.
- **Lenses:** 14 whole-picture filters such as glow bloom, glitch, pixelate, old TV and poster.
- **Make any number move:** turn it into a wave, a formula, or a curve you draw yourself.
- **One scene, three worlds:** switch between Flat, Iso and 3D and the camera glides between them.
- **Never an empty canvas:** it opens on a playing spell, with 16 starter spells in the Spell book and a 🎲 **Surprise me** button. Everything can be undone.
- **Share:** copy a **spell code** to a friend, save a **PNG with the spell hidden inside** (drop it back on the window to load it), or record a **WebM** video.
- **AI helper:** let an AI such as Claude build with you (optional, see [AI helper](#ai-helper-mcp)).
- **Six languages:** English, Deutsch, Français, Español, Svenska, Italiano.

Keyboard: **Space** play/pause · **Ctrl+Z** undo · **Ctrl+Y** or **Ctrl+Shift+Z** redo.

See [docs/DESIGN.md](docs/DESIGN.md) for the ideas, architecture and roadmap.

## Get it

Download an installer from the project's **Releases** page when one is published, or run it from source:

```powershell
npm install
npm run dev          # browser at http://localhost:5173
npm run electron     # build + open the desktop app
```

Needs Node.js 22 or newer.

## Develop

```powershell
npm test             # 138 tests: formula language, determinism, ops/undo, hostile input, fills, languages, MCP end-to-end
npm run typecheck    # TypeScript
npm run test:smoke   # boots the real Electron app, checks a frame is drawn, does an AI-bridge round trip
```

## Build installers

```powershell
npm run dist:win     # NSIS installer + portable .exe   -> release/
npm run dist:mac     # .dmg + .zip   (run on a Mac)
npm run dist:linux   # AppImage + tar.gz (run on Linux)
npm run icon         # regenerate build/icon.png
```

Installers are **unsigned** (no certificates configured), so Windows SmartScreen / macOS Gatekeeper will warn on first launch.
To sign, add your certificate secrets to the workflow and drop `CSC_IDENTITY_AUTO_DISCOVERY`.

### Release (GitHub Actions)

`.github/workflows/release.yml` builds Windows, macOS and Linux, smoke-tests the packaged app, and attaches everything to a **draft** GitHub Release:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

`ci.yml` runs typecheck, tests, build and the Electron smoke test on every push and pull request.

## AI helper (MCP)

WonderVFX can let an AI (Claude Desktop, Claude Code, any MCP client) build effects *with* you.

1. Open the app, click **🤖 Helper**, switch on **Let a helper connect**, and copy the settings it shows.
2. Paste them into your MCP client's config (needs Node.js 22+):

```json
{ "mcpServers": { "wondervfx": { "command": "node", "args": ["C:/path/to/WonderVFX/resources/mcp/server.mjs"] } } }
```

From a source checkout the path is `mcp/server.mjs`. The helper gets 13 tools: `get_catalog`, `get_spell`, `apply_ops`, `set_spell`,
`load_template`, `set_view`, `set_time`, `screenshot`, `check_formula`, `probe`, and three that let it check its own work:

- `check`: lint without guessing (nothing visible, a layer that never plays, copies off screen, a loop that restarts with a jump) plus a look at the real picture (washed out to white, or all black).
- `contact_sheet`: several moments of the effect in one labelled picture.
- `bake`: writes the effect as a **sprite sheet** for a game engine (`<name>.png` + `<name>.json` with frame size, fps and a Phaser snippet). Frames cover one loop and the last leads back to the first. `matte: "alpha"` gives a transparent PNG for normal blending, `"black"` an opaque picture for additive blending (best for glow and fire). The same thing is in the app under 📸 Save → 🎞 Sprite sheet (16 frames of 128 px).
- `history`: undo, redo, and named checkpoints to return to.

`apply_ops` already answers with what changed, the lint warnings and a compact summary (add `preview: 6` for a contact sheet), and `get_spell` is compact by default.
Everything it does is **one undo step**.
It is off by default, loopback-only, token-protected, and refuses browsers.

## Safe for kids, safe with shared files

Spell codes and PNG spells come from other people, so they are treated as untrusted. Formulas are parsed by a small
hand-written parser and never run as code. Every loaded spell is cleaned and size-limited. Pictures are upload-only
(no web addresses) and are re-encoded to small, safe images. The desktop app runs sandboxed, and its page is not allowed to contact the internet.
Details in [docs/DESIGN.md](docs/DESIGN.md#safety-it-is-a-kids-app-that-loads-shared-files).

## Languages

English, Deutsch, Français, Español, Svenska and Italiano. The app starts in your system language and the
dropdown in the top bar switches it (your work is saved first, then the page reloads).

Translations are flat files in `src/i18n/locales/<lang>.json` (`{ "English text": "translation" }`). English is the
source text, so the engine, the MCP helper and the tests stay English. To add or fix a language:

```powershell
npm run i18n:extract   # rewrites src/i18n/source.json: every string the app can show
```

Translate that list into `src/i18n/locales/<lang>.json`, add the language to `LANGS` and `LOADERS` in `src/i18n/index.ts`
and to `LOCALES` in `test/i18n-keys.ts`. `npm test` checks that no string is missing, that `{placeholders}` and leading
emoji survive, and that `source.json` is up to date. New UI text goes through `tr('English text')`.

## Project map

| Path | What |
| --- | --- |
| `src/core` | pure engine: formulas, animation, catalog, powers, filters, ops/undo, spell codes |
| `src/render` | three.js stage, camera rig, fills, filter passes |
| `src/ui`, `src/app` | the kid UI, export, picture upload, bridge handler |
| `src/i18n` | translations (one JSON file per language) |
| `electron/` | main process, preload, bridge server |
| `mcp/server.mjs` | stdio MCP server (zero dependencies) |
| `test/` | vitest suites |

## Contributing

Bug reports, translations, new shapes, powers and starter spells are welcome. Please run `npm run typecheck` and `npm test`
before opening a pull request. New text in the UI goes through `tr('…')` (see [Languages](#languages)). The engine in
`src/core` stays free of DOM and three.js imports so it can be tested and reused.

## Support the project

WonderVFX is free for everyone, forever, and always will be. If it helps in your classroom or at home and you would like
to chip in towards its development, use the **Sponsor** button on the GitHub repository. Thank you! 💜

## License

[MIT](LICENSE). Uses [three.js](https://threejs.org/) (MIT) and [ws](https://github.com/websockets/ws) (MIT).
