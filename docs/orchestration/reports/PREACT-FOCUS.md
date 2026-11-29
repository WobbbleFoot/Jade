# PREACT-FOCUS

Branch `agent/design-system/PREACT-FOCUS`, base 2b2e304. Verified everything below; gate results at the end.

## Root cause
Not a focus bug. After Escape the sheet stayed open because the Escape was never seen by Base UI: it was pressed before the sheet's dismiss listener existed.
- Base UI (`useDismiss`) attaches its `keydown` Escape listener, and the focus manager moves focus into the popup, in passive effects.
- React flushes pending passive effects before it handles the next discrete event, so a key pressed right after the sheet is visible is always seen.
- Preact (`preact/compat` 11.2.0) runs passive effects after the next frame (rAF with a 100 ms fallback timer). Under load the window grows. A key in that window is lost.
- The case "rebuilt while the palette is open" is the only one with nothing between `toBeVisible()` and `Escape` (the "sheet" case polls for the rebuild first; the stretched-exit case waits for the palette to unmount). That is why only it failed.

Evidence (real runs, Preact, base code, Escape sent at a delay after focus/DOM appeared): delay 0 and 50 ms failed (1 of 3 at 50), 150 ms passed 3 of 3. Under React the same harness failed at delay 0 and passed at 50 ms: the window exists on both runtimes but is much narrower. Natural flake on base under 12 workers: 2 of 36 failed (same assertion as the master's, `palette-opener.spec.ts:58`). Focus timeline: Escape was sent while focus was still on the palette input / opener (focus is moved by the same delayed effect flush), nothing had moved it to `<body>`.

Signal that is safe: focus inside the sheet. It is set in the same effect flush as the dismiss listener. Harness: Escape dispatched in a task started from `focusin` inside the sheet, 4 of 4 closed under Preact.

## App code: no change needed
The code under test (ranRef, `useOpenerMemory`, `flushSync` in the lazy trigger) has no ordering dependence on this path. Checked the others:
- `ranRef` reset in a passive effect on open: could in theory run late under Preact, but a run needs focus in the palette input, and Base UI moves it there in the same flush, so no event can run an item before the reset.
- `useState(rememberFocus)` in `OpenerMemory` reads `document.activeElement` in the first render; focus only moves in an effect after it, on both runtimes. Dialog, Sheet, Alert share it.
- `flushSync` from `preact/compat` worked: the rebuild cases and `focus-cold-start` pass.
- The other lazy triggers (Tooltip, Menu) only use `useLazyTrigger`, same code, covered by `menu-keyboard`, `focus-cold-start`, `sidebar-narrow`.

## Fix (test synchronisation)
`app/e2e/a11y/palette-opener.spec.ts`: after the sheet is visible, wait until focus is inside it before pressing Escape. New 4th case "(late frames)": an init script wraps `requestAnimationFrame` with +1000 ms so Preact's effects fall back to the 100 ms timer; it does not change React.
- Red before (Preact, no wait, late frames): 2 of 10 failed at `toBeHidden`.
- Green after: 25 of 25 (2 workers); plus 60 of 60 of the original case under 12 workers (before: 2 of 36).

## Runs (`--workers=2`; palette-opener, focus-cold-start, keyboard.flows, sidebar-narrow, menu-keyboard, image-occlusion-review)
- Preact: 43 passed, 3 failed. The 3 are `keyboard.flows` "add a note" (light, dark, light-hc): the editor typing test, known red under Preact, owned by PREACT-IO-KEYS ("frn tet").
- React (lines 78-84 of `app/vite.config.ts`, the `react*` aliases, deleted locally, reverted with `git checkout`, never committed): 46 passed, 0 failed, including the late-frames case.

## Requests
None. (An unconditional Escape handler in our own popups was considered and rejected: it would duplicate Base UI's dismiss logic for a window a person cannot reach.)

## Gates
See the final message of the step (quick and G7 results are appended below once run).

### Gate results
- quick (`--paths app/src/app-frame,app/src/design,app/e2e`): G0 PASS (78 s), G8 PASS (2 s), G1 FAIL (132 s): 3 failed of 1598 vitest tests, all in `src/features/editor/occlusion/occlusion-ui.test.tsx` (arrow keys, Space/G grouping, Delete/Mod+Z): the known PREACT-IO-KEYS tests, not touched by this step (only an e2e spec changed).
- G7: PASS, bundle total 1848927 B (baseline 1904972), startup 293157 B (baseline 475509).
