# Report UI-ANS-1 — owner-answer follow-ups for authoring UI
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/UI-ANS-1 · **Base:** P11.10, merged P11.07 (only conflict: notes file, kept both sides) and queues-search/P06.07 (clean).

## Summary
- **A-P06.03 typed cells.** `browser/cells.ts` formats every `CellValue` kind through `STRINGS.cells` (new #n, notStudied, learning, filtered, due / hidden due in parentheses, interval/stability days with plural, ease/difficulty/retrievability percent, dates in the locale, number, flag, decks). Markers render dimmed (`text-label-2`). Table cells and the inspector use it. The mock (`ipc/mock/base.ts`) now emits `BrowserCell { value, isRtl }`; the 200k gallery emits new/due/interval cells. Tests: one per kind, plus dimmed-marker rendering in the grid.
- **A-Q24 Open in New Window.** View menu item dispatches the existing `openBrowse` window action on the command bus (`onOpenNewWindow` prop for tests); hidden inside the detached Browse window. Browse stays in the main window by default.
- **A-Q25 sticky pins.** Pinned fields now show a visible caption "Pinned: stays filled after adding" next to the pin toggle (which keeps its name "Keep X after adding"); clicking the pin unpins. Pins and pinned values persist per note type in config key `athenaAddSticky` (written on toggle and after each add; only pinned values are stored) and are restored on a fresh start. Tests: caption + unpin, persistence round trip across a remount, malformed config ignored.
- Screenshots (light, dark, light-hc): `docs/orchestration/reports/assets/UI-ANS-1/` (browser cells, View menu, pinned field). Taken with a temporary gallery registration and Playwright spec, not committed (registry is master-owned).

## Gates
`GATES quick: PASS G0 G1 G8 (227s)`, vitest 565 passing. Log: target/uians1-gates.log. Earlier runs fixed: eslint unnecessary assertions, `MenuItem` uses `onSelect`, mock typing.

## Decisions & assumptions
- Owner answers applied: A-P06.03, A-Q24, A-Q25.
- Sticky memory lives in a new collection config key `athenaAddSticky` (JSON `{ [notetypeId]: { sticky: bool[], values: string[] } }`), same pattern as `athenaAddDecks`. Used only when the saved field count matches the note type. Please confirm the key name.
- "Open in New Window" shows in the main window's View menu only.
- No CCR. Bindings were not regenerated (P06.07 already did).

## Follow-ups
- Register BROWSER_SECTIONS / ADD_SECTIONS in the gallery registry (master).
- Strings for cells are English-only until P15.05; keys are in `browser/strings.ts` `cells`.

## Round 1 (review)
- axe (PW_VISUAL=1, workers=1) on Browser cells, View menu, Add pinned field (before and after pinning), light/dark/light-hc: 9/9, 0 violations. Log: assets/UI-ANS-1/axe.log.
- Added test: default "Open in New Window" dispatches openBrowse via commandBus.
- View-menu screenshots retaken after the open animation settles (first set was mid-fade); all themes checked, nothing to fix.
