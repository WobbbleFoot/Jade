# Report: FLAKE-SCROLL-RESTORE

**Agent:** apple-designer (helper "fsr", Opus high, found the cause and wrote the red test and the fix; I ran green, revert-red, ×5, throttle, check-fast, and committed the fix after the helper stopped).
**Found by:** the master, CI run 47193153017 (CI-only branch), `e2e/nav/screen-change.spec.ts:95`: `restored 81, left at 92`.
**Branch:** `agent/apple-designer/FLAKE-SCROLL-RESTORE`. Test-only; `scroll-memory.ts` unchanged.

## Cause (proven; a test bug, not the restore)
After the screen change to Decks, the rows play their `screen-rise` entrance after the view transition ends (later still when the list arrives after the hold). The test set scrollTop to 92 and clicked a row while it was still rising. Playwright's actionability retry ("element is not stable") scrolls the row into view with a forced alignment, so the list moved to 81 (or 185, or 0) just before the press. The app then saved 81 and restored 81: correct. The test compared with its stale 92.
- Numbers (temporary logging, removed): at 300 ms latency, pointerdown t=2432, a scroll event t=2468 moving 92 → 81, with no app code setting scrollTop (setter, `scrollTo`, `scrollIntoView` patched to log); `save` stored 81; the restore set 81 and reached it.
- Separation: Playwright `hover()` / `click({trial:true})` move the list; a raw `page.mouse.click`, `scrollIntoViewIfNeeded()`, `el.click()` and focusing the row don't.
- At 0 latency with a 4× CPU throttle the rise ends ~200 ms before the click: the thin margin CI lost.
- The Back-placeholder hypothesis is real but harmless: the restore clamps to 0, then reaches its target when the list lands (scroll height 372 → 577).

## Fix (`app/e2e/nav/screen-change.spec.ts`)
- The steps move into `backRestoresScroll(page, latency)`, run at latency 0 (the original test) and 300 (a sibling: "…when the deck list arrives after the hold").
- Before measuring and scrolling: a Decks treeitem visible, then no finite animation running.
- Premise: a once-only capture `pointerdown` listener records scrollTop at the press; asserted equal to `saved`.
- After Back: `expect.poll(|scrollTop − saved|)` within `RESTORE_CAP_MS` (imported from `src/app-frame/scroll-memory`); **`toBeLessThanOrEqual(2)` unchanged** (master's condition).

## Commits
`c560002d` red (the sibling failed 5/5, the original 2/5 under repeat: `restored 81|185|0, left at 92`); `50dbb04d` fix; merged `3c43a754`.

## Checks
- Green: both cases ×5, 10/10. Under a 4× CPU throttle (scratch copy, not committed): 6/6.
- Red again with the fix reverted: `restored 81, left at 102` (1 of 6 at today's load); fix restored byte-identical.
- typecheck, eslint `--max-warnings 0`, `just check-fast` OK.
- Pending: quick gate, e2e/nav ×3, full merge gate in a slot.
