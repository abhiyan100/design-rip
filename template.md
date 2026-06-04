# Design System: {SITE_NAME}

Source: {URL}
Extracted: {DATE}
Pages crawled: {PAGES}

## Aesthetic

{1-2 sentence vibe describing the visual personality — e.g. "editorial, high-contrast, generous whitespace, single restrained accent color"}

## Tokens

### Color

Light:
- `primary`: {hex}
- `background`: {hex}
- `surface`: {hex}
- `text`: {hex}
- `text-muted`: {hex}
- `border`: {hex}
- `accent`: {hex}
- `success`: {hex}
- `warning`: {hex}
- `danger`: {hex}

Dark (if site supports prefers-color-scheme: dark):
- `primary`: {hex}
- `background`: {hex}
- ...

### Typography

- Display: `{font stack}`
- Body: `{font stack}`
- Mono: `{font stack}`
- Scale (px): {12 / 14 / 16 / 18 / 24 / 32 / 48 / 64}
- Weights: {400, 500, 600, 700}
- Line-height: {1.2 display, 1.5 body}
- Tracking: {normal / -0.01em on display}

### Spacing

Base unit: {4 or 8}px
Scale: {4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96}

### Radii

- `sm`: {value}
- `md`: {value}
- `lg`: {value}
- `full`: 9999px

### Shadows

- `sm`: {value}
- `md`: {value}
- `lg`: {value}

### Motion

- Easing: {cubic-bezier or "ease-out"}
- Duration: {150ms / 250ms / 400ms}

## Components

### Button

- Primary: bg=`primary`, text=white, radius=`md`, padding={value}, weight={500}, font-size={value}
- Secondary: bg=transparent, border=1px `border`, text=`text`
- Ghost: bg=transparent, text=`text`, no border
- States: hover (darken 8%), active (darken 12%), disabled (opacity 0.5)

### Input

- Border: 1px `border`, radius `md`, padding {value}
- Focus: ring `primary` 2px, border `primary`
- Placeholder: `text-muted`

### Card

- Background: `surface`, radius `lg`, padding {value}, shadow `sm`

### Nav

- Height: {value}, bg: {value}, sticky/static, blur backdrop yes/no

### Badge

- Padding: {value}, radius `sm`, font-size {value}, weight {value}

{Add other components observed: dropdown, tabs, dialog, table, alert, avatar, etc.}

## Layout

- Max content width: {1200px}
- Grid: {12-col, gutter 24px} or {flex / stack-based}
- Breakpoints: {sm 640, md 768, lg 1024, xl 1280}
- Section vertical rhythm: {value between sections}

## Principles

- {3-5 bullets capturing aesthetic rules an LLM should follow when generating new UI in this style}
- Example: "Heavy whitespace — never crowd elements; default to 64px+ between sections"
- Example: "Single restrained accent; primary used only for CTAs and active state"
- Example: "Type-driven hierarchy — boxes/borders sparingly, weight + size do the work"

## Notes

{Anything ambiguous, dark-mode quirks, framework signals (tailwind/radix/etc), or caveats}
