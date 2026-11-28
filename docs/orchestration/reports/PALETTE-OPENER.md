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
