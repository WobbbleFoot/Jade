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

---
# Round 1 (coordinator review)

## Part 1: the same race one step earlier
CI run 46214265936 (Windows, React) failed at `expect(option).toBeVisible()` after `keyboard.type("Sync")` with no options in the list. Same family: a key is sent before the page has handled the previous one. Fix: the spec waits for the combobox to have the typed value (`toHaveValue("Sync")`) before it looks for options; the combobox focus wait was already there.

Specs read for "open an overlay, then press or type with nothing between":
- `e2e/a11y/helpers.ts` `goTo` and `keyboard.flows.spec.ts` `runPalette`: typed, then looked for an option. Now wait for `toHaveValue(query)` first. Fixed.
- `menu-keyboard.spec.ts` (2 tests): menu visible, then Escape at once. Same shape as the sheet case. Now waits for focus inside the menu first. Fixed.
- `keyboard.flows` modal helpers (`modalRoundTrip`, `settleFocus`), welcome guide, sync sheet: already wait for focus. `browse`, `study`, `settings` press keys on an element they focused themselves. Fine.
- `sidebar-narrow`, `focus-cold-start`: press on a focused button. Fine. "Menu button opens with Enter straight after Tab" is deliberately immediate (a feature test).
- Outside `e2e/a11y` (not edited): `command-palette.spec.ts`, `app-info.spec.ts`, `image-occlusion-review.spec.ts` use `fill()` (waits for actionability) after the focus wait; `i18n/pseudo-locale.spec.ts` types after a focus wait and then polls the options. No insights e2e directory exists on this base.

## Part 2: product side, palette shortcut then typing
Measured with a scratch spec (deleted): Mod+K, wait N ms (the CDP round trip adds a few ms), type one letter; and Mod+K, wait N ms, Escape. Lost = letter not in the input, or palette still open 1.5 s later. Dev server, 8 cores. Idle: 6 trials per delay (Preact before: 10). Load: 8 parallel workers, 12 trials per delay.

Letter lost, number of trials, by delay in ms:

| runtime | load | 0 | 3 | 6 | 10 | 16 | 33 | 50 | 100 | 150 |
|---|---|---|---|---|---|---|---|---|---|---|
| Preact before | idle | 4 | 3 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| Preact before | load | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| React before | idle | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| React before | load | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Preact after | idle and load | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| React after | idle and load | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Escape lost: Preact before, idle (10 trials): 4 at 0 ms, 1 at 10 ms, 1 at 16 ms, none elsewhere. Preact before, load: 5 of 16 at 0 ms only. React before: idle none, load 2 of 12 at 0 ms only. Every "after" row: none. The "Preact before / load" row used an earlier delay set (0, 16, 33, 50, 100, 150) with 16 trials per delay, so 3 and 5 are of 16.

Reading: with the palette code already loaded, the loss window is about 0 to 35 ms on Preact (one letter lost at 33 ms) and a few ms on React. Below about 10 ms a person cannot chain the keys, but 16 to 33 ms is reachable on Preact. With the palette code still loading, the window lasts as long as the load (the type-ahead test below is red on both runtimes). Samples are small: they show where losses exist, not their rate.

Fix (plain React, both runtimes): `app/src/app-frame/type-ahead.ts`. The shortcut actions (`commandPalette`, `find` in `AppFrame.tsx`) arm a capture `keydown` listener in the same event. Printable keys, Backspace and Escape typed before the palette input has focus are recorded and kept from the page (a Space on the focused opener button would otherwise click it). `PaletteBody` drains the buffer in a layout effect on mount and again in the input's `onFocus`, which then disarms; a 2 s give-up timer disarms an unclaimed buffer. Shortcuts with Ctrl, Meta or Alt are untouched. Found on the way, both fixed: (1) a second `arm` while armed must not wipe the buffer; (2) disarming in the layout effect's cleanup lost keys in dev, because StrictMode mounts, unmounts and mounts the body again and the input only got focus about 200 ms later (React, first version: about 4 of 75 lost).

Tests, red before and green after: `e2e/a11y/palette-type-ahead.spec.ts`. Letters straight after the shortcut with the palette chunk held: red on React and Preact before (input empty). Letters with late frames: red on Preact before; passes on React before, as expected, since the stub does not touch React. Escape straight after the shortcut: red before (the palette opened after the Escape). An unrelated key after a closed palette is not swallowed. Unit: `src/app-frame/type-ahead.test.ts` (4 tests).

## What remains for sheets and dialogs under Preact
Not fixable here: sheets, dialogs, alerts and menus go through Base UI, which attaches its Escape listener and moves focus in passive effects. Under Preact an Escape or Tab pressed in the first 50 to 150 ms after one appears (longer under load) can be lost; under React the window is a few tens of ms. The palette is covered by type-ahead; the same buffer could be wired to other overlays, but only the palette shortcut arms it. A person reaches this window by chaining a shortcut that opens a sheet with an immediate Escape. Tests now wait for focus inside the popup. A real fix is upstream (Base UI attaching the dismiss listener in a layout effect) or a Preact-side flush of effects before input events: the master's call.

## Runs after round 1 (`--workers=2`)
Specs: palette-opener, palette-type-ahead, focus-cold-start, keyboard.flows, sidebar-narrow, menu-keyboard, image-occlusion-review, command-palette.
- Preact: 48 passed, 3 failed (`keyboard.flows` "add a note" in 3 themes, the known editor failure).
- React (the `react*` aliases, lines 78-84 of `app/vite.config.ts`, deleted locally and reverted, never committed): 51 passed, 0 failed.

## Gates after round 1
- quick: G0 PASS (80 s), G8 PASS (2 s), G1 FAIL (106 s): 3 of 1602 vitest tests, the PREACT-IO-KEYS occlusion tests in `occlusion-ui.test.tsx`, red on this base as expected and untouched.
- G7: PASS, total 1850103 B (baseline 1904972), startup 293839 B (baseline 475509).
