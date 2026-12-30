# Design: lmtp workbench

The locked system for the lmtp web workbench. Every page reads this first and shares it. Change it on purpose; the file is the rule.

## System
- Genre: modern-minimal
- Shape of the first page: app screen
- Theme: custom (vibe: "neutral workbench, clear blue signal")
- Axes: neutral / system sans / restrained blue · posture: restrained
- Signature: project and branch above the composer; project board and activity timeline; one fixed resource strip.

## Tokens
`web/app/tokens.css` is the source of truth for spacing, radius, control height and motion. `web/app/globals.css` defines color roles; `web/app/base.css` styles shared tracks and primitives.
```css
:root {
  --bg: #fafafb; --bg-panel: #f1f2f4; --bg-hover: #e9ecf0; --bg-selected: #e5efff;
  --border: #dde0e5; --text: #202124; --text-muted: #454e5c; --text-dim: #59616d;
  --accent: #215fc4; --accent-hover: #184d9f; --accent-contrast: #ffffff;
  --danger: #b71c1c; --warning: #9a4a00; --success: #166534;
  --space-2xs: 4px; --space-xs: 8px; --space-sm: 12px; --space-md: 16px; --space-lg: 24px;
  --radius-small: 4px; --control-radius: 5px; --radius-card: 6px; --radius-panel: 8px; --radius-dialog: 10px;
  --control-height: 34px; --font-noto-mono: 'Geist Mono', 'SFMono-Regular', Consolas, monospace;
  --dur-micro: 120ms; --dur-short: 160ms;
}
```
Dark default: `--bg: #18191c`, `--bg-panel: #212328`, `--bg-hover: #2c2f35`, `--bg-selected: #263b57`, `--border: #363940`, `--text: #e3e5e8`, `--text-muted: #c4c9d1`, `--text-dim: #aab1bd`, `--accent: #89b8ff`. Keep the optional themes and system mode intact; never hard-code green into default surfaces, buttons, selection or brand assets.

## Controls
- Primary: accent fill, `--accent-contrast` text, `--control-radius`, 34px tall (44px on coarse pointers and small screens).
- Secondary: neutral panel or outline, same radius and height; hover uses `--bg-hover`.
- Inputs, selects and number fields share the control height and a visible focus ring. Booleans use one switch pattern.
- Progress: one shared `ProgressBar` / `UsageMeter` / `TimelineBar`; 6px regular, 4px compact, neutral track, accent fill, amber warning at 70%, red danger at 85%. Indeterminate work uses the pending track, never a fake percentage.
- System metrics: fixed bottom status strip with labels, monospaced values and independent meters; wrap compactly on narrow screens and disclose details on phones.
- Code, diffs and genuine shell output use monospace; structured tool results use purpose-built views instead of raw JSON. Diagnostics stay in collapsible details.

## Layout
- Desktop: workspace sidebar, main work area, optional inspector. Workbench panels use a left category rail and aligned label / control / hint columns.
- Board: compact view tabs, separated creation and filters, task detail as compact sidebar, central content and activity column. Empty groups collapse to heading and count on phones.
- Mobile: single column, drawer navigation and staged settings. Reserve safe areas, support soft keyboards, wrap long paths and model names, and keep every core action reachable.
- Breakpoints to verify: 320, 390, 640, 900, 1280, 1440, 1920px.

## Motion
- Character: brisk. Transitions use only `transform` or opacity, `--dur-micro` to `--dur-short`; reduced-motion ends at the final state at once.

## States
- Every panel covers loading, empty, ready, disabled, error and retry. Missing metrics show an unavailable marker; a real zero shows zero.
- Errors state what failed and the next action. Never expose internal stack traces or raw JSON in the default surface.
- Destructive actions require confirmation; unsaved forms warn before leaving.

## Exports
`web/app/tokens.css` in this project; the palette and semantic roles live in `web/app/globals.css`.
