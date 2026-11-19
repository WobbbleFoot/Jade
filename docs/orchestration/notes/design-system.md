# Notes — design-system

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Global stylesheet: `app/src/design/global.css` (imported once by main.tsx) = tailwind (source scoped to app/src) → fonts.css → tokens.css → theme.css → @layer base.
- `tokens.css` is the ONLY place for raw hex/px. Guarded by `design/no-raw-values.test.ts` (scans all of app/src: CSS files + string literals in TS/TSX; tests and ipc/ exempt).
- Theme state lives on `<html>` as classes: `theme-light|theme-dark`, `contrast-more`, `reduce-motion`, `reduce-transparency`, `platform-mac|win|linux`; attrs `data-accent`, `data-text-size`. Tailwind variants `dark: contrast-more: motion-reduce: motion-safe: reduce-transparency: platform-*:` follow these classes (not media queries).
- Tailwind v4 `@theme inline`, default palette/radii/shadows/fonts/text sizes reset. Utility names: colours `bg-window bg-content bg-elevated bg-grouped bg-grouped-row bg-sidebar bg-material-bar bg-material-popover bg-fill-1..3 text-label text-label-2 text-label-3 text-label-disabled border-separator bg-accent text-accent-fg text-accent-text text-danger-text bg-danger-fill text-danger-fg …`; type `text-large-title … text-footnote text-numeral-xl` (size+leading+weight+tracking); radius `rounded-xs..xl, rounded-full`; shadows `shadow-raised shadow-popover shadow-sheet`; spacing = 4-pt (`p-1` = 4 px).
- Colour roles: hue tokens (`--system-*`, again/hard/good/easy, flags, danger/warning/success) are INDICATORS only. Text uses `*-text`; filled controls use `*-fill` + `*-on-fill` (`--accent`/`--accent-fg`, `--danger-fill`/`--danger-fg`). Counts use `--count-*` (text-safe).
- ThemeProvider API (`app/src/design/theme`): `useAppearance()` → `{ preferences, system, resolved, setPreferences(patch|fn), resetPreferences() }`. Props: `storage`, `source`, `platform`, `root` (null = no DOM writes; use for gallery/tests). Fake OS for tests: implement `SystemAppearanceSource` (see ThemeProvider.test.tsx `fakeSystem`).
- Preferences persist in localStorage `athena.appearance.v1` (sanitized field by field).

## Gotchas
- Vitest stubs CSS imports (even `?raw`) to "". Read CSS from disk in a `// @vitest-environment node` test (jsdom gives a non-file import.meta.url).
- tsconfig `types` is restricted: node APIs in tests need `/// <reference types="node" />`.
- Lightning CSS strips `/*! */` comments in the build, so licence notices must live in files, not CSS comments.
- e2e `app-info.spec.ts` latency test is racy (load fires before the async render; expect backoff can skip the 400 ms window). Unscoped Tailwind scanning made it worse; `source("..")` fixed most of it. Reported to master.
- Context value functions must be arrow properties (`setX: () => void`), not methods: lint `unbound-method` fires when consumers destructure.
- Shell commands with heredocs + `cd` are rejected by the worktree guard: use Write for files, plain commands for the rest.

## Ideas for later steps
- P10.02 motion.ts: read `useAppearance().resolved.reduceMotion`; CSS fallback durations already in tokens (`--motion-*`).
- P10.03 ColorPicker: `ACCENT_COLORS` + `[data-accent]` swatches; render each swatch with `data-accent={x}` and `bg-accent`.
- P10.07 gallery: wrap stories in `<ThemeProvider root={null}>` per pane, or set classes on a wrapper (tokens use class selectors, so `.theme-dark` on a wrapper div works for nested content too).
- P15.04: non-text 3:1 for indicator dots (yellow/orange on light surfaces fail 3:1; always paired with labels today). Consider a flag-* "-mark" variant if dots stand alone.
- Acknowledgements screen should show the OFL notices from `design/fonts/*.txt`.
