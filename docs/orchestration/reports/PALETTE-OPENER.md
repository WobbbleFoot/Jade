# PALETTE-OPENER (+ FOCUS-COLD-START)

Branch `agent/design-system/PALETTE-OPENER`, base 0a8e74a.

## PALETTE-OPENER: root cause
Failing test: `keyboard.flows.spec.ts:143` (sync sheet), light-hc, Windows. Focus ended on `<body>` after Escape.

The suspected cause (the palette body rendering after focus moved in) was NOT the cause. Evidence: `opener` was read correctly (the toolbar "Add" button) in every run I could make. What breaks is the opener NODE: the toolbar buttons are lazy tooltip triggers, and `useLazyTrigger` rebuilds the element when the tooltip chunk arrives. If that lands while the palette or the sheet is open, the remembered "Add" is a disconnected node. Two failure paths, both red on base:
1. Swap while the palette is open: `run()` saw `opener.isConnected === false`, skipped the focus, blurred the palette input (IO-MAC-SPACE), the sheet recorded `<body>` as its opener. Red: `palette-opener.spec.ts` "rebuilt while the palette is open" (poll showed the old Add detached; final `toBeFocused` got "inactive").
2. Swap while the sheet is open: Base UI's return-focus held the dead node. Red: "rebuilt while the sheet is open" (same symptom). This is the more likely CI path (slow Windows run, the chunk lands during the 12-Tab walk of the sheet).

Could a real user hit it? Yes: open the palette or any dialog/sheet in the first moments after launch (or on a slow disk) from a toolbar button, and the tooltip code arrives meanwhile. Focus is lost after close (WCAG 2.4.3, 2.4.7). The natural flake could not be reproduced locally (0/24 of the full flow under 8 workers), so the deterministic loop holds the chunk with `page.route` until the chosen moment.

Fix (at the cause): `rememberFocus()` in `design/primitives/lazy-popup.ts` records the focused element plus its lazy markers and finds the rebuilt node later. `useOpenerMemory()` (`design/primitives/opener-memory.tsx`) captures it on the popup's first render and feeds Base UI `finalFocus` for Dialog, Sheet, Alert and the command palette. The palette's `run` uses the same finder: one source of the opener, replacing `useState(() => document.activeElement)`. IO-MAC-SPACE is intact (blur-in-popup logic untouched; "Space reveals while the palette is still fading out" passes). With `<body>` as opener, `finalFocus` returns `true` (Base UI default).

Regression tests: `src/design/primitives/remember-focus.test.ts` (3, unit); e2e `e2e/a11y/palette-opener.spec.ts` (2 cases, red on base, green after).

## FOCUS-COLD-START: root cause
Failing test: `keyboard.flows.spec.ts:53`, light, Windows: "no focus ring on BUTTON||Menu", body focused.

Cause: the Windows "Menu" button is a lazy Menu trigger whose IconButton is wrapped in a lazy Tooltip. Both put `data-lazy-popup="<id>"` on the same DOM button, so the later one overwrote the earlier. The Menu trigger's `element()` lookup then found nothing, so its swap did not save or restore focus: a user who Tabbed onto "Menu" just as the menu chunk arrived lost focus to `<body>` for good. Real users can hit it (Tab right after launch).

Fix: each lazy trigger uses its own attribute `data-lazy-popup-<id>` (and exposes `key`), so shared elements keep every marker. Red loop on base: `e2e/a11y/focus-cold-start.spec.ts` (Windows UA, hold MenuPopup and TooltipPopup, Tab to Menu, release; red: `toBeFocused` "inactive") and unit `lazy-shared-element.test.tsx` (red on base, green after). The test file's `keyboard.flows` Tab walk is unchanged.

## DONE WHEN
1. Root causes with evidence: above.
2. Loops red on base, green after: palette-opener 2 cases x 15 = 30/30 green; focus-cold-start 15/15 green (45/45 in one run, 3 workers). Unit tests red on base (lazy-shared-element) and green.
3. Regression tests at the lowest level: `lazy-shared-element.test.tsx`, `remember-focus.test.ts`, plus the e2e specs.
4. See the Gates and Runs below.

## Gates
G0 PASS — app (133s)
G1 PASS — vitest 1521 (139s)
G8 PASS — brand clean · Rust licences ok (2s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —

Runs (--workers=2): keyboard.flows.spec.ts + image-occlusion-review.spec.ts + palette-opener + focus-cold-start + menu-keyboard = 43 passed (4.3m). The flows test at line 143 (light-hc) passed.

## Round 1 (review: palette-opener "rebuilt while the palette is open" failed on hosted macOS and Windows)
Owner answers re-read (How to use + "all": A-P16.01, A-Q6, A-ANKI-REF): none changes this fix.

**Cause (confirmed, red on my machine).** My own change made the palette's popup return focus to the opener through `finalFocus` when it finished closing. On a slow runner the sheet is already open and focused by then; the late focus call hit the opener behind the modal (inert), and focus fell to `<body>`, so Escape went nowhere. Before my change the stored opener was a dead node in this case, so the call did nothing.

**Red loop.** New third case in `e2e/a11y/palette-opener.spec.ts`: the palette's exit transition is stretched to 4 s (`transition: opacity 4s linear !important`; the `transition-duration` form used by the IO spec did not take effect here under Reduce Motion from `openApp`), the sheet opens and is focused, then the test waits for the palette to unmount and asserts focus is still inside the sheet. Red on 4b03594: "focus is still inside the sheet after the palette unmounted".

**Fix.** Once an item has been run, the palette no longer moves focus when it closes. `run()` already put focus on the opener before the item ran, and the item's modal records that opener (it has its own opener memory). `CommandPalette` keeps a `ranRef`; `finalFocus` returns `false` when it is set, else the opener memory (dismissing with Escape still returns focus to the opener, rebuilt or not). One source of the opener (`useOpenerMemory`).

**Results.** palette-opener 3 cases x 10 = 30 of 30; the stretched case alone 30 of 30 (4 workers).

## Round 1, item 5: sidebar-narrow.spec.ts:6
Code read: `useNarrowWindow` (matchMedia plus change event) and the derived `narrowOpen` reset in `AppFrame` are correct for every real sequence. What I found:
1. Test race (test fixed): after widening, "Today visible" is true for both the wide sidebar and the leftover peek, so the test could narrow again before the page had seen the wide window. Widen then narrow back to back is then no media change at all, and the peek rightly stays open. The test now waits for the media query change and two frames before narrowing (browser state, no sleep, no platform condition). I could not reproduce that exact failure (0 of 30 on a back-to-back variant), so this is a race I can see in the code path, not a proven match for the macOS trace.
2. Product race (found by looping, fixed): in a 90-run loop of "focus Toggle Sidebar, press Enter", 1 run lost focus right after `focus()` (active element body), so Enter did nothing. Cause: `useLazyTrigger.swap` recorded focus, then scheduled the rebuild; focus that landed in between was never restored. Fix: `flushSync` the rebuild in `swap`, so recording and rebuilding are one step. Deterministic red test (unit): `lazy-shared-element.test.tsx` "keeps focus when focus moves onto it between the swap being decided and the rebuild" (red before, green after).
