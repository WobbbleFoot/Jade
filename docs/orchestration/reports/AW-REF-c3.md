# Report AW-REF-c3 (P19.04c part 3): quiet Study toolbar, Custom study from Study
**Agent:** apple-designer (helper H16) · **Branch:** agent/apple-designer/AW-REF-c3 · **Base:** main@6cc87fb5 · **Plan:** the c3 delta in `reports/AW-REF-c2.md` (PLAN-OK, with G7 headroom required in every report)
**Status:** PARTIAL. Code, tests and gates are done; the round-1 Playwright slot is still to run.

## Summary
- **Quiet Study toolbar** (`e7a84259`):
  - In Study the frame toolbar shows only the Windows menu, the sidebar toggle and Sync.
  - Back, Forward, Search and Add are not rendered there. Their shortcuts and the palette still work, and End Session stands in for Back.
  - The screen title stays as `main`'s visually hidden name.
  - Height (48 px), drag region and macOS padding are unchanged, and nothing animates.
- **screen-change.spec** leaves Study by End Session (`b14dfca5`). Neither that button nor the old Back carries a preload intent.
- **Custom study from Study** (`8d709896`, reworked in round 1 `a0604887`):
  - StudyScreen is the one source of truth. Through `ScreenContext.onStudyDeck` it reports the deck it studies: core's `curDeck`, read fresh when Study opens.
  - It reports null on collection scope (Study All, and after Keep going) and on unmount.
  - The frame opens Custom Study for that deck. With none, it shows the "open a deck" toast.
  - Building a filtered deck from inside Study replaces the Study entry (`navigation.replace`) instead of pushing a second one.
  - `study()` uses the id the screen passes, so the heading is right.
- **Custom Study… link** (`18c6e658`, `50f616d5`): on the end screen when nothing is left, and on All caught up, but only when the studied deck is known. It never dead-ends on the toast.

## Size and G7
- **Non-test lines:** about 180 (H16: toolbar 47, customStudy 11, link 16, round 1 103, all including comments).
- **G7** (`3aeec5aa`+round 1): PASS.
  - Total 2,440,051 B against a baseline of 2,263,753: +7.79 %, **headroom 50,077 B** to +10 %.
  - Startup 541,989 B against a baseline of 532,413: +1.80 %, **headroom 43,665 B**.
  - c3 adds +1,206 B total and +572 B startup against main `6cc87fb5`.

## "Done when"
- **Full vitest** (after round 1): 219/219 files, 3610/3610 tests.
- **Slot before round 1** (`7387e8a4`, Chromium):
  - reviewer.spec 5/5 (ten answers);
  - toolbar-band, sidebar-narrow, nav/screen-change, keyboard.flows and the full walker: 738/738;
  - gallery.a11y study: 48/48;
  - gallery.visual frame|study|toolbar with `=all`: 5 rewrites (frame ×2, toolbar ×3, 207–4012 px). With the baselines restored, two no-update runs each passed 9/9, so these were noise and **c3 moves no picture**.
- *Pending:* the round-1 slot (every `e2e/nav/` spec, since `navigation.ts` changed; keyboard.flows; reviewer.spec; sidebar-narrow; toolbar-band), then the quick gate on the merge result.

## Review round 1 (master, CHANGES_REQUESTED; all in customStudy from Study)
| # | Finding | Fix (in `a0604887`) |
|---|---|---|
| 1 | `study()` recorded a stale `lastDeckId`; French studied while the current deck was Spanish opened Spanish | StudyScreen reports core's fresh `curDeck`; the frame no longer records its own |
| 2 | `studyDeck` was set only in `study()`; entries via the overlay, `go("study")` or history were null or stale | The same report covers every entry. The link only shows when a deck is reported |
| 3 | Building from inside Study pushed a second Study entry | `navigation.replace` swaps the entry; End Session lands on the screen before Study |
| 4 | After Keep going, menu and palette opened the old deck | On collection scope StudyScreen reports null, so they show the toast |
| nit | Forward shortcut in Study | Test added: Ctrl+] moves forward, and there is no Forward button |
Each fix: red first, green, then red again with that fix removed (H16's table: 1–5 failures per removal).

**Retargets (round 1):** `AppFrame.test.tsx` › "custom study from Study". Its two tests relied on the frame keeping its own record of the deck, which was the bug. One now uses a fake Study that reports deck 42. The other drops `requestStudyScope("collection")` because the screen now reports none. Not weaker: the responsibility moved to StudyScreen, and `study-deck.test.tsx` (7 tests) and `StudyEnd.test.tsx` (4 more) cover it there.

## Decisions and follow-ups
- Deck id source: core config `curDeck` via `configGetJson`, the key `AppSettings` reads. No id is derived from names.
- `customStudy` has no keyboard shortcut (`actions.json`), so the Keep going check covers the menu and the palette.
- **Known edge:** building a filtered deck from inside a Study whose route has the same deck name ("Custom Study Session" built from a "Custom Study Session" study) replaces the entry with the same route and does not remount. Rare. Named follow-up.
- Follow-up: there is no gallery entry for the Study route inside the frame, so the quiet toolbar has no picture. Covered by AppFrame tests and e2e; shown live at the owner's gate.

## Pictures
None move (proved above). The quiet toolbar is shown live at the gate.

## Review round 2 (master, the last; all fixed in `77194a38`, each red, then green, then red again)
| # | Finding | Fix |
|---|---|---|
| 1 | `replace()` did nothing when the route was unchanged, so a second build inside "Custom Study Session" kept the old session | `replace()` always makes a new entry with a new key. Study's React key includes the entry key, so a replaced Study is a new session. Test: build twice from inside Study |
| 2 | `onStudy` awaited reads and then replaced whatever entry was on show | It captures the Study entry's key at click time and replaces only if that key is still current. If the user left Study, nothing happens (a push would pull them back) |
| 3 | A failed curDeck read passed `null`, which means Study All | A failure passes `undefined`, so `null` means only Study All. The overlay doesn't know the built deck's id (`onApplied(builtDeck: boolean)`) |
| 4 | The reported deck was null until the async read resolved | `onStudyDeck` takes a `Promise<number \| null>`, and in Study `customStudy` waits for it. If Study changed meanwhile, the request is dropped. This was chosen over an opening id because history and restored entries never pass through `study()` |
| nits | `onStudy` types; two curDeck helpers | `(deckId?: number \| null) => void`; one shared `app-frame/current-deck.ts` |

- **Named follow-ups:** Study Now's heading uses `settings.lastDeckId`, not core's curDeck (pre-existing). A same-route replace remounts Study without the screen-change transition (rare path).
- **Retargets (round 2):** test fakes now report a promise (`study-deck.test`, `StudyEnd.test`, `AppFrame.test`). Tests that took the single h1 now query by name, because the frame's sr-only "Study" h1 is also on the page. No assertion was dropped.
- **Checks after round 2:**
  - full vitest: 219/219 files, 3614/3614 tests;
  - G7 PASS: total 2,440,482 B (+7.81 %, **headroom 49,646 B**), startup 542,366 B (+1.87 %, **headroom 43,288 B**);
  - non-test lines in round 2: +75 / −56.
- Slot after round 1 (`0ee53d42`): reviewer 5/5; every `e2e/nav/` spec, plus keyboard.flows, sidebar-narrow and toolbar-band: 49/49. *Pending: the same set on the round-2 head.*

## AW-REF-c3-EDGES (named by the master at approval; before the owner's gate)
Branch `agent/apple-designer/AW-REF-c3-EDGES-step` from main 706e1764, with H16's `394629cf` merged. Each fix is red first, then green, then red again with the fix removed.
1. **A same-route replace focuses and scrolls like a screen change.** `screenKey()` (Study: `study:<param>#<entryKey>`; any other screen: its route) is also `<Screen>`'s key. When it changes, the old scroll is saved and the new entry gets `scrollMemory.restore` + `followHeading`. When it doesn't change, nothing happens.
   - Entry keys were tried first and broke two `screen-change-cancel` tests: reselecting the screen on show while a change is pending must stay a no-op. The mount key keeps that.
   - Guard test (the master's ask): "choosing the screen on show again stays a no-op, even while a change is pending".
2. **A failed curDeck read after a build inside Study** replaces the entry with the same param, so the heading stays.
3. **A delayed Custom Study** opens with `setOverlay(open => open ?? "customStudy")`, so an overlay opened meanwhile (Card Info) stays.
4. **`onStudyDeck`'s effect deps** include `endApi`. Test: a new end API re-reads the deck.
No retargets.
- Full vitest: 219/219 files, 3619/3619 tests.
- G7: PASS. Total 2,440,857 B (+7.82 %, **headroom 49,271 B**). Startup 542,739 B (+1.94 %, **headroom 42,915 B**).
- Non-test lines: +41 / −15.
