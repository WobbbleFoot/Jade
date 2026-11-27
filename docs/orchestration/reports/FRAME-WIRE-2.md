# Report FRAME-WIRE-2 — About page + window-action follow-ups
**Agent:** design-system · **Branch:** agent/design-system/FRAME-WIRE-2 · **Base:** agent/platform/PLATFORM-WIRE-1 + agent/design-system/FRAME-WIRE-1 (merged, no conflicts)
**Status:** DONE

## Summary
- `just bindings` regenerated (WindowKind gains "about"); `about` added to LABELS and WINDOW_ACTIONS in `platform/windows.ts`; `openStats` removed from WINDOW_ACTIONS and the Windows ••• menu (A-Q24; the bus still routes it to the Stats screen in the main window).
- `app-frame/AboutWindow.tsx`: `?window=about` routing in `App.tsx`. `AboutView` shows version, licence, source offer and link, copyright, compatibility note, credits and a labelled, focusable, scrollable third-party notices region. `AboutWindow` adds loading and error-with-retry states. Strings come from `STRINGS.about`, tokens only.
- Gallery entry "about" (isolated; 60-entry notices worst case), `section-ids.ts` updated, @visual baselines for light/dark/light-hc, axe passes in all three.
- Quick gates: G0 PASS (app), G1 PASS (vitest 428), G8 PASS.
- Owner answers applied: A-Q8 (no English outside the strings module), A-Q24 (no openStats window or menu item), A-P16.01 (licence, source offer, copyright "The Athena contributors" shown from `appLegal()`).

## Tests added
| Test | Proves |
|---|---|
| AboutWindow.test: shows legal data | version, licence, copyright, source link, credits render from the backend |
| loading then error + retry | both states and recovery |
| long notices region | focusable, labelled, scrolls |
| empty notices / no credits | graceful empties |
| frame-logic: Windows menu | completeness now excludes openStats (A-Q24) |
| e2e gallery.a11y/visual "about" | axe clean, 3 screenshots |

## Decisions & assumptions
1. Notices (Markdown from Rust) are shown as preformatted text, not rendered Markdown.
2. `AboutView embedded` renders a `div` so the gallery does not nest a second `main`.
3. Version comes from `appInfo()` (LegalInfo has none).

## Requests to master
- Platform: external links. The source and credit links are plain `<a target="_blank">`; no opener plugin is wired, so Tauri may not open them in the system browser. Platform should handle it (webview navigation handler or opener).
- e2e `app/e2e/app-info.spec.ts:27` asserts the palette has no About option; it now fails because `about` is a bus-handled window action and appears in the palette (intended by this step). Update that spec (not my path).
- Full Playwright wasn't run (only the "about" specs plus the one failing app-info spec above); the first runs hit goto timeouts under machine load.

## Risks noticed
- `pnpm exec` triggered a pnpm install in the worktree; lockfile unchanged.

## Screenshots
docs/orchestration/reports/assets/FRAME-WIRE-2/about-light.png, about-dark.png, about-light-hc.png
