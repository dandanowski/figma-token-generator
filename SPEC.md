# Primitive Token Generator — Design Spec

**Last updated:** 2026-07-11

## Overview

A Figma plugin that generates primitive design tokens across five categories: Color, Typography, Spacing, Border Radius, and Elevation. Tokens are previewed inside the plugin panel and exported as Figma variables. The intent is to produce a primitive token layer that the designer then maps to their own semantic token layer (v2 scope).

---

## Plugin Structure

A **Start** tab sits first in the tab bar as a brief, non-interactive orientation for new users — what the plugin does, a 3-step how-to, and a one-line summary of each tab. It has no generate/export behavior and is not selected by default (Color is).

After it, five tabs, one per token category:

1. **Color**
2. **Typography** (font family, font size, line height)
3. **Spacing**
4. **Radius**
5. **Elevation**

Last in the tab bar is a **?** tab — a technical reference tab (not the orientation tab) containing the naming convention for "Generate from existing collection", a note on the global footer, and author credit (Dan Danowski, dan.danow.ski).

Full tab order: **Start | Color | Typography | Spacing | Radius | Elevation | ?**

Export and canvas generation are handled exclusively in the **global footer** — no per-tab export buttons.

### Panel layout (per tab)

To keep visual complexity down, every tab (and Typography sub-tab that has more than a couple of controls) follows the same top-to-bottom flow:

1. **Primary inputs/controls** — the one or two fields you need to touch to get a reasonable result (e.g. base size, base unit, seed colors)
2. **Advanced settings** — a collapsed `<details>`/`<summary>` disclosure (closed by default) holding fine-adjustment controls: curve editors, scale/ratio pickers, stop counts, per-stop override tables, seed placement, endpoint overrides
3. **Generate button**
4. **Preview** — swatches, type specimen, spacing/radius tiles, or elevation cards — always the last thing in the tab, directly above the global footer

Each setting block inside the Advanced settings panel uses a darker card background (`--figma-color-bg`) against the slightly lighter panel surface, to make individual settings visually distinct.

---

## Theming

The plugin UI respects Figma's light/dark editor theme automatically, using Figma's native CSS variables (`--figma-color-bg`, `--figma-color-text`, etc.). A `themechange` listener in `code.js` updates the UI live if the user switches modes mid-session.

---

## Naming Convention

All tokens use a numeric scale (e.g. `color/blue/500`, `font/font-size/300`, `spacing/400`). Naming is suggested by the plugin and editable by the user. The numeric scale is intentionally primitive — semantic aliases are out of scope for v1.

---

## Tab 1 — Color

### Multiple ramps
- A ramp list at the top of the Color tab shows all ramps created so far, each with its name and a swatch strip preview
- "+ New ramp" button creates a blank ramp and makes it active
- Clicking a ramp in the list loads its settings into the editor below
- Each ramp has a delete (×) button
- A ramp is not added to the list until it has been generated at least once
- All ramps in the list are exported and added to the canvas together
- The Color tab opens with four pre-generated default ramps: blue (`#3B82F6`), green (`#22C55E`), red (`#EF4444`), and neutral (`#6B7280`). Each goes through the OKLCH generation pipeline on init. The first ramp (blue) is selected by default.

### Input
- Single seed color or multiple anchor colors (color picker or hex input)
- **Ramp endpoints:** Derived from the seed color's hue in OKLCH — a high-lightness, low-chroma tint at stop 0 and a low-lightness shade at stop 1000. User can click either endpoint swatch to override.
- Seed placement: perceptual best-fit by default; user can override to a specific stop

### Generation
- **Color space:** OKLCH (selected automatically)
- **Scale direction:** 0 = lightest, 1000 = darkest
- **Stop count:** 11 by default (0, 100, 200 … 1000); user-adjustable
- **Multi-color input:** anchors placed as close as possible to perceptual position; each stop marked as exact or adjusted (Δ%)
- **Curve:** plugin suggests best-fit on first generation; user reshapes via bezier curve editor (per ramp independently)

### Layout
- Visible by default: ramp list, seed colors, naming template
- **Advanced settings** (collapsed): ramp endpoint overrides, stop count, seed placement (best-fit vs. per-seed stop override), bezier curve editor
- Preview (horizontal swatch row, 0–1000, anchor stops flagged exact/adjusted) sits at the bottom of the tab, above the global footer

---

## Tab 2 — Typography

All typography variables export under a `font/` parent group in Figma:
- Font family: `font/font-family/{slot-name}` (e.g. `font/font-family/one`, `font/font-family/two`)
- Font size: `font/font-size/100` … `font/font-size/900`
- Line height: `font/line-height/100` … `font/line-height/900`

### 2a — Font Family
- **Dynamic slots**, starting with two by default (`one`, `two`); a "+ Add font family" button appends more (e.g. `mono`, `display`)
- Each slot: a slot-name input (becomes the variable path `font/font-family/{name}`) + a font stack value input (e.g. `"Inter, sans-serif"`), with a live preview of the string rendered in that font
- Every slot after the first has a `✕` remove button; the first slot is permanent (minimum one family)
- Export includes all current slots, not a fixed count
- **Figma font autocomplete:** on plugin init (and again the first time the Typography tab is opened, if not already loaded), the sandbox calls `figma.listAvailableFontsAsync()`, dedupes the results by family name, sorts them alphabetically, and posts the list to the UI. The UI populates a shared `<datalist>` that every font stack value input is wired to via `list=`, so typing in the field suggests real fonts installed/available in the current Figma file

### 2b — Font Size
- User seeds with a **base size** (e.g. 16px) — the only field visible by default
- **Advanced settings** (collapsed): which stop the base anchors to, the two-ratio scale (lower ratio for stops below the base, upper ratio for stops above — defaults 1.125× Minor Second / 1.333× Perfect Fourth, both via dropdown presets or custom input), stop count, and the bezier curve editor for fine-tuning individual stops
- Presets labelled with name and value (e.g. "Perfect Fourth — 1.333")
- Output: **integer px values** (rounded)
- Stop count: user-defined; default 9 stops
- Values & naming table and the "Generate scale" button stay visible; the type-specimen preview sits at the bottom of the sub-tab, above the global footer

### 2c — Line Height
- User seeds with a **base ratio** (e.g. 1.5) — the only field visible by default
- **Advanced settings** (collapsed): spread, output unit (unitless ratio vs. px), and the bezier curve editor for adjusting the ratio curve
- Plugin generates line height values per font size stop
- Values stored as unitless ratios; applied to Figma text nodes as `{ unit: 'PERCENT', value: ratio * 100 }`
- Naming: `font/line-height/100` … `font/line-height/900`

---

## Tab 3 — Spacing

- User seeds with a **base unit** (e.g. 4px or 8px) — the only field visible by default
- **Advanced settings** (collapsed): scale type (Linear multiples 4/8/12/16/20/24…, Geometric 4/8/16/32/64…, or T-shirt hybrid 4/8/12/16/24/32/48/64/96…), stop count (default 9), and the values & naming table where individual stop values can be adjusted after generation
- Output: integer px values
- Naming: `spacing/100` through `spacing/900`
- Preview (spacing tiles) sits at the bottom of the tab, above the global footer

---

## Tab 4 — Border Radius

- Numeric ramp (not named steps)
- User seeds with a **base radius** (e.g. 4px) — the only field visible by default
- **Advanced settings** (collapsed): scale type suggestion, stop count (default 6), "Include full (9999)" toggle, and the values & naming table where individual stop values can be adjusted after generation
- Includes a `0` stop (no radius) and optionally a `9999` stop (pill/full)
- Naming: `radius/0`, `radius/100` … `radius/500`, `radius/full`
- Preview (radius tiles) sits at the bottom of the tab, above the global footer

---

## Tab 5 — Elevation

- **Level count:** user-defined, default 5 (levels 0–4) — the only field visible by default
- **Generated algorithmically:** two-layer shadow stacks (contact + ambient) that scale with each level
  - Level 0: no shadow (flat)
  - Level 1–4: progressively deeper shadows
- **Advanced settings** (collapsed): the shadow values & naming table, where individual shadow values (offset, blur, spread, opacity, color) can be edited per level after generation
- Naming: `elevation/0` through `elevation/4`
- Export: as Figma Effect Styles (Figma variables do not natively support shadow/effect types)
- Preview (stacked elevation cards) sits at the bottom of the tab, above the global footer

---

## Global Footer — Export

The footer is the single export point. No per-tab export buttons.

**Footer layout (left to right):**
- Row 1: [Token type dropdown: All / Color / Typography / Spacing / Radius / Elevation] ——— [Export to Figma button]
- Row 2: [Refresh button] [Collection dropdown: new or existing] [New collection name input — hidden when existing collection selected]

**Token type dropdown:**
- Auto-updates to match the active tab when switching tabs
- Can be manually overridden without changing tabs
- "All" exports every token category in one action

**Collection controls:**
- Refresh button (leading position) re-queries `figma.variables.getLocalVariableCollections()` and updates the dropdown — fixes stale entries from deleted collections
- New collection name input is hidden when an existing collection is selected
- Collision detection: highlights conflicts and asks user to confirm before merging/overwriting

**Canvas generation:**
- "Generate canvas swatches" checkbox in the footer (off by default)
- When checked, canvas generation runs automatically after export using the just-created variables — one action, correct order guaranteed
- Separate "Generate from existing collection" mode: user selects any local collection and generates canvas documentation from variables already in it, regardless of how they were created. This works with any local collection, but requires variables to follow the plugin's naming convention — variables that don't match are silently skipped:
  - `color/<ramp>/<stop>` for color variables
  - `font/font-size/<stop>` and `font/line-height/<stop>` for typography
  - `spacing/<stop>` for spacing
  - `radius/<stop>` for radius
  - Local effect styles named `elevation/<level>` for elevation

---

## Canvas Generation — Primitives Page

All generated canvas content lives on a single **"Primitives"** page (created if it doesn't exist; used if it does). No separate component page.

**Layout:** One labelled section frame per token category. Within each frame:

- **Color:** Horizontal row of swatches per ramp, one ramp per row, labelled with ramp name and stop number. Stops sorted numerically (0, 100, 200 … 1000).
- **Typography:** Text specimens in ascending size order, showing sample text with font size and line height applied and bound to variables.
- **Spacing:** Horizontal row of tiles where width = spacing value (variable-bound), height = fixed. Each tile labelled with token name and px value.
- **Radius:** Fixed-size rectangles with corner radius bound to radius variable. Labelled with token name and px value.
- **Elevation:** Cards with effect styles applied per level. Labelled with level number.

If Figma requires main components before instances, main components are placed off-canvas (negative x) and not visible in the documentation layout.

All style setters use async API methods (`setEffectStyleIdAsync`, `setFillStyleIdAsync`, etc.) as required by `documentAccess: dynamic-page`.

---

## Technical Approach

- Standard Figma plugin structure: `manifest.json`, `ui.html`, `code.js`
- Plugin name: **Primitive Token Generator** (matches `manifest.json` and `ui.html` title)
- UI: vanilla JS/HTML/CSS, self-contained, tabbed layout
- OKLCH color math runs in the UI thread; resolved RGB values passed to sandbox
- Figma Plugin API: `figma.variables.createVariable` (COLOR/FLOAT/STRING) for all variable types; Effect Styles for elevation
- `documentAccess: dynamic-page` — all style setters use async equivalents
- Loadable via Plugins → Development → Import plugin from manifest

---

## Future Considerations (v2)

- Semantic token layer builder — map primitives to semantic aliases (e.g. `color/action/default` → `color/blue/500`)
- Component token layer — generic component tokens (button, card, etc.)
- Multi-mode variable support (light/dark, compact/comfortable)
- Additional color spaces (HSLuv, Display P3)
- Google Fonts integration for font family picker
- Export ramp as standalone canvas swatch frame (outside of Primitives page)
