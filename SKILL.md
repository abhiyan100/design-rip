---
name: design-rip
description: Extract a design system from any public website URL into a structured design.md file. Captures screenshots and computed styles via Playwright, then synthesizes tokens, components, and aesthetic principles by fusing vision analysis with raw style data. Use when the user says "rip design from <url>", "extract design.md", "clone design system from <site>", "generate design tokens from <url>", or wants to reverse-engineer a site's visual language for use with interface-design:init or similar UI scaffolding.
---

# Design Rip

Reverse-engineer a public website's design system into a `design.md` file the user can feed to `interface-design:init` or any UI generation flow.

## Prerequisites

- Node 18+ installed
- Playwright installed locally OR globally (`npm i -g playwright && npx playwright install chromium`)
- Public URL (auth-gated sites need manual cookie injection — out of scope for v1)

If Playwright missing, run `bash ~/.claude/skills/design-rip/setup.sh` first and tell the user.

## Inputs

- `url` (required): the website to rip
- `out` (optional): output path for design.md, default `./design.md`
- `pages` (optional): comma-separated additional paths to crawl (e.g. `/pricing,/docs`)
- `viewports` (optional): comma-separated widths, default `375,768,1440`

## Steps

### 1. Run capture

```bash
node ~/.claude/skills/design-rip/capture.mjs \
  --url "<url>" \
  --pages "<paths>" \
  --viewports "375,768,1440" \
  --scale 2 \
  --out-dir "./.design-rip-cache"
```

Add `--dark` to capture dark-mode variant. Add `--scale 1` for faster captures on slow machines.

This produces under `./.design-rip-cache/`:

- `shots/` — PNG screenshots per page per viewport (downscaled to 1600px max width)
- `shots/components/` — tight crops for nav, hero, first CTA, first card, pricing section, and footer when detected
- `shots/hover/` — tight hover-state crops for visible buttons and links
- `shots/tiles/` — overlapping 1600x1200 page tiles for long pages over 3000px tall
- `styles.json` — computed styles aggregated across all visible elements
  - includes `gradients`, `transitionValues`, and per-element `transitions`
- `vars.json` — CSS custom properties found on `:root` and themed selectors
- `meta.json` — framework detection, theme-color, fonts, URL list crawled, component crop paths, hover crop paths, tile paths, and dark section detections
- `tokens.draft.json` — deterministic first-pass tokens (color/spacing/typography clusters)

Wait for the script to finish. If it fails with `playwright: not found`, run the setup script and retry.

### 2. Read the capture output

Use the Read tool on every important PNG in `shots/`, especially:

- first desktop full-page screenshot
- first mobile full-page screenshot
- all files in `shots/components/`
- representative files in `shots/hover/`
- `shots/tiles/` when the full-page screenshot is too tall to inspect clearly

Use Read on the JSON files for exact values. Cross-reference vision with data — vision gives aesthetic and component patterns, JSON gives precise tokens.

### 3. Synthesize design.md

Use the template at `~/.claude/skills/design-rip/template.md` as the skeleton. Fill in:

- **Aesthetic** — 1-2 sentences from vision pass
- **Color tokens** — semantic names (`primary`, `accent`, `background`, `text`, `text-muted`, `border`, `surface`) anchored to roles, not raw hex dumps
  - Detect `primary` = color of primary CTA button (largest button, above fold, highest contrast)
  - Detect `background` / `text` from `<body>` computed styles
  - Prefer values already in `vars.json` (existing CSS custom properties beat inferred ones)
- **Typography** — font stacks, scale clustered to nearest sensible step, weights actually used
- **Spacing** — cluster `tokens.draft.json` margin/padding histogram, snap to base unit (usually 4 or 8)
- **Radii / Shadows / Motion** — dedupe and order by visual weight
- **Components** — describe each component you see in screenshots: button (primary/secondary/ghost), input, card, nav, badge. Use `shots/components/` for base styling and `shots/hover/` for hover states.
- **Layout** — max-width, grid, breakpoints from viewport behavior
- **Dark sections** — use `meta.json.darkSections` to identify dark bands or inverted sections. Describe how text, borders, and CTAs adapt there.
- **Gradients / motion** — use `styles.json.gradients`, `tokens.draft.json.gradientsByFrequency`, and `transitionValuesByFrequency`.
- **Principles** — 3-5 bullets capturing aesthetic rules an LLM should follow when generating new UI in this style ("heavy whitespace", "single restrained accent", "type-driven hierarchy")

### 4. Validate

Before writing, sanity-check:

- All color values are valid hex/rgb
- Spacing scale is monotonic and uses a consistent base
- Typography scale has no duplicates
- No raw `color-500`-style names — use semantic roles
- Every component has at least a base style entry

If a value is ambiguous (two equally plausible primaries, unclear accent), flag it inline as `<!-- ambiguous: candidates X, Y -->` and pick the more frequent one.

### 5. Write design.md

Write to the `out` path (default `./design.md`).

### 6. Report

Tell the user:
- Where the file landed
- Which pages were crawled
- Any ambiguities flagged
- Suggested next step: feed to `interface-design:init` to scaffold UI in this style

## Cleanup

Leave `./.design-rip-cache/` in place — user may want to re-synthesize or inspect raw data. Mention it can be deleted safely.

## Edges

- **Auth-gated sites**: out of scope v1. Suggest user use a public mirror or a logged-out marketing page.
- **Heavy SPAs**: capture.mjs uses `waitUntil: networkidle` + 1.5s settle. If page still empty, user should add `--wait-extra 5000`.
- **Screenshot size**: capped at 1600px width, 8000px tall. Long pages get tiled into multiple files (`page-0.png`, `page-1.png`...).
- **Dark mode**: add `--dark` flag to capture dark variant. Run twice (light + dark) and merge into one token set with `light` / `dark` variants in the color section.
- **Retina quality**: default `--scale 2` produces 2× screenshots. Use `--scale 1` if disk space is constrained or captures are slow.
- **Iframes / ads / cookie banners**: capture skips third-party-domain elements and elements matching common cookie-banner selectors. If output still has noise, mention it.

## Non-goals

- Pixel-perfect clone
- Legal/ToS arbiter — the user is responsible for how they use ripped designs
- Replacing professional design audit
