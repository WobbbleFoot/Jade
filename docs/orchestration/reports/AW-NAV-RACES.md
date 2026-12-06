# AW-NAV-RACES — report (Apple Designer)

**Status:** PARTIAL — built; gates, slot and the master's review pending.
**Branch:** `agent/apple-designer/AW-NAV-RACES` from origin/main `e391fb3d`. Plan 15 (PLAN-OK; refresh accepted 2026-12-06 01:20Z).
**Who:** helper N1 (fixes 1–5: `ad0ef893`, `c33a21e6`, `249d920f`, `e5054ff6`, `c653152e`, merged as `4dfde740`); helper N2 (the fix-4 message, the owner's choice: _N2_SHA_); the revert-red re-proof, review, gates and report are mine.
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
- N2 (the new message): _N2_RED_GREEN_.

## The fix-4 message (owner's choice, 2026-12-06 01:37Z)
- Asked in my session; the owner's answer, verbatim: "Say what to do (Recommended)".
- Old (N1, reused string): "Custom Study… isn't available yet." It read as if the feature were missing.
- New: "Close Import to open Custom Study." New key `frame.toast.closeFirst` "Close {sheet} to open {title}."; the names come from the existing action titles with the trailing "…" dropped (no new name literals). _N2_NAMES_
- This is the only visible change in the step, and it shows only in that race.

## Tests before → after
- `src/app-frame` vitest: _BEFORE_ → _AFTER_ (N1 added `nav-races.test.tsx`; existing nav tests `screen-change-cancel`, `study-deck`, `AppFrame` unchanged and green).

## Checks
- Typecheck, eslint, prettier: _CHECKS_.
- Quick gate: _QUICK_.
- G7: _G7_ (caps total 2,988,154 B, startup 585,654 B; main `e391fb3d` 2,448,993 / 545,339).

## Slot (e2e)
_SLOT_

## Follow-ups (named, not built)
- **#5 leftover (harmless):** with `||=`, a `settleEntry` set true whose render never comes (a screen change commits first) stays until the next nav render. That render then re-runs the same scroll restore and heading follow that the change's `after` runs. A one-line `settleEntry.current = false` in `changeScreen`'s commit would close it. I'll build it if the master wants it in this step.
