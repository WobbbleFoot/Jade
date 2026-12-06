# AW-NAV-RACES — report (Apple Designer)

**Status:** PARTIAL — code APPROVED by the master (round 2, a221e39a); the e2e slot and the owner's check pending.
**Branch:** `agent/apple-designer/AW-NAV-RACES` from origin/main `e391fb3d`. Plan 15 (PLAN-OK; refresh accepted 2026-12-06 01:20Z).
**Who:** helper N1 (fixes 1–5: `ad0ef893`, `c33a21e6`, `249d920f`, `e5054ff6`, `c653152e`, merged as `4dfde740`); helper N2 (the fix-4 message, the owner's choice: `02195fc2` the closeFirst toast, `1b2e4f5a` the #5 leftover, merged as `47f1d0f6`); the revert-red re-proof, review, gates and report are mine.
**Why:** the master's review of AW-REF-c3-EDGES named five narrow race paths in the frame's navigation. None loses data.

## The five fixes (`app/src/app-frame/AppFrame.tsx`; tests in the new `nav-races.test.tsx`)
| # | Race | Fix | Test (red on the old code) |
|---|---|---|---|
| 1 | Study chosen again while a change away from it waits: Study mounted anew (a new session) and a Decks entry the user never saw stayed in the history. | `go` navigates from the entry on show when it is the route chosen; `move` cancels the waiting change and keeps history and screen. Applies to every screen (choosing the screen on show cancels the change, pushes nothing). | Study → Decks (waiting) → Study: history and session unchanged. |
| 2 | Build (custom study) while a change away from Study waits replaced the waiting Decks entry with Study. | The Study entry's key is taken from the entry on show at click time; the replace runs only while that entry is on show and no change waits. | The waiting entry stays the change's; the Study entry stays Study's. |
| 3 | After a build inside Study, curDeck read OK but the deck-name read failed: the entry was replaced with an empty heading. | Either failed read keeps the current Study entry's param (one rule). | Study keeps its heading. |
| 4 | Custom Study pressed inside Study with a sheet already open (Import): silently dropped. | Compare with the sheet open at the press: a sheet opened since (Card Info) stays, no toast; one already open at the press stays, and a toast says to close it. | Import stays and the toast shows; guard: Card Info opened meanwhile stays, no toast. |
| 5 | `settleEntry` was one boolean: a replaced Study entry followed in the same tick by a move that stays never settled (scroll, focus to the heading). | `settleEntry.current ||= newEntry`: kept until the render settles it. | A replaced Study then a no-op move: focus lands on the h1. |

## Red → green → revert-red
- N1 wrote each test red first, then the fix. N1's run output wasn't kept, so I re-proved revert-red myself (2026-12-06 01:4xZ, worktree `c1-bar` detached at `333893c5`, nothing committed). Head: `nav-races.test.tsx` 6/6.
  - Revert #1 → test 1 red: `expected 'session 2' to be 'session 1'`.
  - Revert #3 alone → test 3 red only.
  - Revert #2: its hunk overlaps #3's, so it only reverts with #3 → tests 2 and 3 red. Test 2 is green with #3 alone reverted, so its red comes from #2.
  - Revert #4 → test 4 red.
  - Revert #5 → test 5 red: focus `BODY`, expected `H1`.
  - Each run: 1 failed | 5 passed (2 | 4 for the #2+#3 pair).
- N2 (the new message): toast `02195fc2`: red `Unable to find an element with the text: Close Import to open Custom Study.` (1 failed, 5 passed) → green 7/7 (+ a unit test that `overlayName` names all five sheets) → revert-red with only the call site reverted, same error. #5 leftover `1b2e4f5a`: new test (a same-route rebuild, then Today, whose change commits before React renders the rebuild; `followHeading` spied, real behaviour kept) red `expected "vi.fn()" to be called 1 times, but got 2 times` → green 8/8 → revert-red, same error.

## The fix-4 message (owner's choice, 2026-12-06 01:37Z)
- Asked in my session; the owner's answer, verbatim: "Say what to do (Recommended)".
- Old (N1, reused string): "Custom Study… isn't available yet." It read as if the feature were missing.
- New: "Close Import to open Custom Study." New key `frame.toast.closeFirst` "Close {sheet} to open {title}."; the names come from the existing action titles with the trailing "…" dropped (no new name literals). `overlayName(id)` maps each sheet to the action that opens it: import → "Import", export → "Export", cardInfo → `openCardInfo` "Card Info", newFilteredDeck → "New Filtered Deck", customStudy → "Custom Study". The toast id stays `unavailable-customStudy`; the `unavailable` string stays for its other callers.
- This is the only visible change in the step, and it shows only in that race.

## Tests before → after
- `src/app-frame` vitest: 350 on main (derived: N1 changed no existing test file and added the 6 in `nav-races.test.tsx`) → 356 (N1) → 358 (N2), 46 files, all green on the step head `47f1d0f6` (N1 added `nav-races.test.tsx`; existing nav tests `screen-change-cancel`, `study-deck`, `AppFrame` unchanged and green).

## Checks
- Typecheck, eslint, prettier: clean on the step head (`pnpm typecheck` both tsconfigs; N2 ran eslint `--max-warnings 0` and prettier on its files).
- Quick gate: PASS G0 G1 (vitest 3809) G8 (paths `app/src/app-frame`, `app/src/i18n/locales/en/frame.json`).
- G7: PASS: total 2,449,547 B (+554 vs main; headroom 538,607 B), startup 545,893 B (+554; headroom 39,761 B); benches skipped (load 23) (caps total 2,988,154 B, startup 585,654 B; main `e391fb3d` 2,448,993 / 545,339).

## Slot (e2e)
Master's slot, 2026-12-06 02:23–02:32Z, on `a221e39a` code (head `73eb2b67`), Chromium, `--workers=1`: `e2e/nav/*` (deck-title, screen-change, screen-error, sidebar-settings, throttle, v1-hide) + `e2e/a11y/keyboard.flows`.
| Run | Load at start | Result | Time |
|---|---|---|---|
| 1 | 1.90 | 47/47 | 2.7 min |
| 2 | 4.85 | 47/47 | 2.7 min |
| 3 | 2.40 | 47/47 | 2.7 min |
- The `Failed to fetch dynamically imported module … StatsScreen.tsx` console lines come from `screen-error.spec`, which makes a screen's code fail to load on purpose. They aren't failures.
- The working tree was clean after each run (no baseline changes). No picture spec was run: the new toast only shows in the race.
- Not shown in a picture: the toast appears only when Import is already open at the press, and no gallery entry covers that. The owner checks it in jade-latest before MERGE-LOCK.

## Follow-ups (named, not built)
- (moved: the #5 leftover is fixed in this step at the master's request, see N2.)

## Review round 1 (master, CHANGES_REQUESTED, 4 items) — helper N3, merged as `4bb9aaf3`
| # | Item | Fix (sha) | Red → green → revert-red |
|---|---|---|---|
| 1 | Custom study read the sheet open at the press from the render closure; handlers swap in a passive effect, so Import opened in the same frame was missed (no sheet, no toast). | `8a984c5b`: one `setOverlay` wrapper sets `overlayNow` and the state together (every caller goes through it); `atPress = overlayNow.current`. | Import open + Custom Study in one `act`: red `Unable to find … Close Import to open Custom Study.` → green → same red with the fix reverted. Card Info guard still green. |
| 2 | `study()`'s `go` after the deck-name read cancelled a newer waiting move (via fix 1). | `5d160bc7`: a `moves` counter; a Study Now without `replaceKey` drops itself when a move started since the press. | Study Now (name read held) → Decks waiting → read lands: red `Unable to find role="heading" and name "decks screen"` → green → same red. |
| 3 | `go` compared the raw entry; `move` compares the shown route (Insights off shows Today) → race 1's stray entry came back. | `042e5158`: `go` compares `shownRoute(currentRoute(navNow.current), insightsEnabled)`. | Insights entry, Insights off, Decks waiting, Today: red at `nav-races.test.tsx:437` (Back reached the stray Decks entry) → green → same red. |
| 4 | `overlayName` stripped only "…". | `79869a2c`: `sentenceName(title)` strips `/\s*(…\|\.\.\.)$/u`. | red `'Import...'` kept → green → same red. |

- **Retarget (fix 3, my decision):** `screen-change-cancel.test.tsx` "with Insights off, Forward then Back during the hold returns to the entry it left" built its history by choosing Today while the Insights entry showed Today. Under fix 3 that is a no-op (same rule as fix 1, handoff lesson 3), so the setup changed (`ca07251d`):
  - before: start on Insights with Insights off → Today → Decks → Back;
  - after: start on Insights with Insights on → Today → Insights switched off (a test wrapper holds the setting) → Decks → Back.
  - Same history (Insights shown as Today, Today, Decks), and every assertion is unchanged. It's still load-bearing: with the pre-`b0569752` early check put back, it goes red at `:339` (Back enabled).
- **Known limit (named):** fix 2 counts every `move`, including a no-op such as Forward with nothing ahead, so such a press also drops a pending Study Now. That's acceptable: it's a press after Study Now.
- **Checks on `4bb9aaf3`:** `src/app-frame` 46 files 358 → 362; typecheck clean; eslint/prettier clean (N3); quick PASS G0 G1 G8; G7 PASS total 2,449,679 B (+686 vs main; headroom 538,475), startup 546,025 B (+686; headroom 39,629).
