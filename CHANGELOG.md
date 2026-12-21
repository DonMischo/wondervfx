# Changelog

## 0.2.0 (2026-12-21)

- Bake an effect to a sprite sheet (Save dialog, and the MCP tool `wondervfx_bake`): evenly spaced frames on a transparent background, with a JSON description
- Five shared themes (Weave, Classic, Cyberpunk, Fantasy, light EGE) and a theme picker
- Part of the GameAssetStudio desktop app

## 0.1.0 (first release)

First public version of WonderVFX, a visual-effects maker for school kids.

**Make effects**
- One scene in three worlds: Flat, Isometric and 3D, with a camera that glides between them.
- Over 25 shapes, 11 spawn patterns, 23 powers, 14 whole-picture lenses.
- Fills: stripes, dots, checks, a fade, other shapes inside a shape, or your own picture.
- 3D swirl kit: Helix and Tornado layouts; Swirl, Lean outward and Stretch powers; new solids (Crystal, Dome, Funnel, Capsule, Tube, Knot, Pyramid, Plane, Disc); starter spells Twister, Crystal burst, Force dome and Light beam.
- Sequences: each layer can start later, last a set time and fade in and out. Streams get wind and a floor to bounce on.
- Game-effect parts: Trail layout, Shockwave and Turbulence powers, Soft glow and Clouds fills; starter spells Blade spin and Smoky fire.
- Remix button: nudges colors, sizes and speeds of a whole spell in one undo step.
- Colors: type a #hex code, or use a gradient of 2 to 6 colors (across the copies, over time, or across a fill).
- Dice: the same shape with copies in new places: wobble, random spots, new spots every few seconds with a glide, chance to show up, and a mode that is different every time.
- Any number can become a wave, a formula or a hand-drawn curve; "Show math" reveals the formula.
- 10 starter spells in the Spell book, a Surprise me button, undo and redo everywhere.

**Share**
- Spell codes you can paste, PNG files with the spell hidden inside, WebM video, spell files.

**AI helper**
- Optional MCP bridge so an AI such as Claude can build effects with you, and check its own work: automatic lint after every edit, a picture check for washed-out frames, contact sheets of the loop, a before/after change list, a compact spell summary, and undo, redo and checkpoints. Off by default, local only, token protected.

**Languages**
- English, Deutsch, Français, Español, Svenska, Italiano.

**Safety**
- Shared spells and pictures are treated as untrusted: formulas are parsed, never run as code; pictures are upload-only,
  re-encoded and limited in size and pixels; the desktop app is sandboxed.

**Downloads**
- Windows installer and portable `.exe` (unsigned, so SmartScreen will warn on first launch).
- macOS and Linux builds come from the GitHub Actions release workflow.
