# USEASYNC-STALE-R2 report (review round 2 fix, the last round)

## Summary
- Branch `agent/ui-authoring/USEASYNC-STALE-r2` from `agent/ui-authoring/USEASYNC-STALE-r1` @ be2fd366. Nothing merged. Findings: `docs/orchestration/plans/USEASYNC-STALE-R2.md` (5 items, record branch). All five done; items 1–4 each with a test seen red on the round-1 code, then green, then red again with the fix reverted.
- Commits: `ce99a7b7` items 1–4 and the item-5 rename; `99d5c1b1` useAction error test (closes a mutation survivor of item 1); `924b7c27` drop a redundant check; `34bdff9b` OPEN_QUESTIONS line (item 5); plus this report and notes.
- Diff vs be2fd366: 5 files, +235 / -21 (code: api.ts +33/-16, DeckOptions.tsx +24/-4; tests +175/-1; OPEN_QUESTIONS +3).
- Gate quick: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (192s)` (G1 vitest 117).
- Existing tests: unchanged except the item-5 rename (one test name, no assertion touched).
- One addition beyond the literal item 3 (logged as a decision): a failed Add now keeps its dialog, so the error is shown inside the dialog (existing string), because the page behind a modal is inert.

## Per item: fix, test, red evidence
Red = the new test against be2fd366's code (the tests were added before any fix).

1. **Reload silently cleared a reschedule error.** `useAction.run` takes `{ keepError }`; `retryRefresh` (Reload) passes `keepError: true`, so a re-read never hides an earlier action's error. A new action still clears it.
   - `refresh.test.tsx` "Reload keeps a reschedule error: the due dates were never updated (item 1)": save with "Update due dates", reschedule fails, re-read fails, Reload (ok) → the Reload button goes and the "couldn’t be saved" alert stays. Red: `TestingLibraryElementError: Unable to find an accessible element with the role "alert"`.
   - `action.test.tsx` "a new action clears the earlier error; a keepError run leaves it (round 2, item 1)": added after the fix because of the mutation survivor below; proven by mutation only.
2. **Guard "Don’t Save" / "Cancel" while a save runs.** Both are `disabled={c.busy !== null}` (Save already was).
   - "disables Don't Save and Cancel in the guard while its save runs (item 2)": guard Save pending → both `toBeDisabled()`, clicking them neither calls `onClose` nor closes the guard; once the save lands the guard's Save closes the window once. Red: `expect(element).toBeDisabled()` (refresh.test.tsx:745, Don’t Save).
3. **Add dialog closed whatever `add` returned.** `if (await c.add(...)) setDialog(null)`; otherwise the dialog stays with its name and is marked `failed`.
   - "a refused second Enter keeps the Add dialog open until the first Add ends (item 3)": red `Unable to find an accessible element with the role "dialog" and name "Add Preset"` (refresh.test.tsx:772).
   - "a failed Add keeps the dialog and the name, and says so inside it (item 3)": red on be2fd366 for the same reason (dialog closed); against the item-3 fix without the in-dialog message: `Unable to find role="alert"`.
4. **Delete + failed refresh flash.** In `remove`, the refresh's `onLanded` now drops the drafts and, on a failed re-read, sets the async state to loading in that same commit; `reload()` follows.
   - "never shows the deleted preset once a Delete whose refresh fails has landed (item 4)": the deck is saved onto Exam, edited again (a draft), Delete; a MutationObserver records (preset shown, unsaved flag) per DOM batch. Exam with no draft = the Delete had landed and Exam was still on screen. Red: `AssertionError: expected [ { preset: 'Exam', unsaved: false } ] to deeply equal []`.
5. **Test name.** `refresh.test.tsx:280` "Delete still drops the edits when the reload fails, and says so" → "Delete still drops the edits when the reload fails, and a full re-read removes the preset". Body unchanged. One line in `docs/OPEN_QUESTIONS.md` (see Surprises: the heading had to be added).

## Revert and mutation checks (fix removed → red, restored → green)
All run on committed code, edited in place and restored with `git checkout -- <file>` (nothing uncommitted at the time).
| Item | Revert / mutation | Result |
|---|---|---|
| 1 (mutation check asked) | `run`: `if (!keepError) setError(null)` → `setError(null)` | item 1 UI test red: `Unable to find … role "alert"`; action test red: `expected null to deeply equal { kind: 'Db', message: 'boom' }` |
| 1 | `retryRefresh` passes `{}` instead of `{ keepError: true }` | item 1 UI test red: `Unable to find … role "alert"` |
| 1 | default `keepError = true` (run never clears) | **survived** the whole options folder (71 tests green); added the action test → red: `expected { kind: 'Db', message: 'boom' } to be null` |
| 2 | remove `disabled` from Don’t Save | red: `toBeDisabled()` at :745 |
| 2 | remove `disabled` from guard Cancel | red: `toBeDisabled()` at :746 |
| 3 | `await c.add(...); setDialog(null);` (round-1 shape) | both item-3 tests red: `Unable to find … dialog "Add Preset"` |
| 3 | in-dialog message off (`addFailed = false`) | failed-Add test red: `Unable to find role="alert"` |
| 4 | drop `setState({ state: "loading" })` from `onLanded` | red: `expected [ { preset: 'Exam', unsaved: false } ] to deeply equal []` |

## Test runs (single files, after the last commit)
`refresh.test.tsx` 26/26, `action.test.tsx` 4/4, `options.test.tsx` 12/12, `fsrs.test.tsx` 16/16, `extras/extras.test.tsx` 14/14, `maintenance/useAsync.test.tsx` 19/19. `tsc --noEmit` clean; eslint and prettier clean on the changed files.

## Gate
`tools/gates/run.sh --level quick --paths "<api.ts DeckOptions.tsx refresh.test.tsx action.test.tsx docs/OPEN_QUESTIONS.md>"` on 34bdff9b (all code commits in):
```
G0 PASS — app (47s)
G1 PASS — vitest 117 (140s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (5s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (192s)
```

## Decisions and assumptions (also in notes)
1. **Item 2, which Cancel:** the guard's own Cancel (the finding says "in the unsaved-changes guard"). The toolbar Cancel stays enabled: an existing round-1 test opens the guard with it during a save, and tests stay unchanged. Reason Cancel needs it too: after a guard Save, Cancel closed the guard but the pending Save still closed the window when it ended.
2. **Item 3, failed Add:** the literal fix keeps the dialog open on a failed Add, and the page alert behind a modal is inert (not seen, not announced). So the dialog shows `options.window.saveFailed` ("Your changes couldn’t be saved. They’re still here, so you can try again.") with `role="alert"` once its own Add failed. No new string. A refused Enter sets the same flag, but the running Add has cleared the error, so nothing shows unless that Add fails.
3. **Item 1 shape:** an options argument on `run` (`{ keepError }`), not a direct `setBusy`, so the busy ref refusal stays in one place.
4. **Item 4:** `setStale(false)` moved into the same `onLanded`; behaviour otherwise as round 1 (superseded still drops after the await).

## Surprises
- **OPEN_QUESTIONS heading missing on the base.** "Decisions the master took on 2026-12-01 (session project-hercules-56)" exists only on the `record` branch (commit 3de4fa97), not on be2fd366 or `main`. I added that heading with the one granted line at the end of the file. Merging with the record branch will conflict at the end of the file; keep one heading with both lines under it.
- The item-1 mutation "run never clears the error" survived every existing test; closed with the new action test.

## Left for DECKOPTIONS-RETRY (not started)
- **Escape on the guard during its Save** still closes the guard, and the pending Save then closes the window (the same path the disabled Cancel now blocks). Base UI dialogs close on Escape; keeping that exit seemed right for keyboard users, so the follow-up should decide (for example, close the window only if the guard is still open).
- **Clone with a partial write** (add lands, update fails) now keeps the dialog open with "try again", which makes the duplicate on retry (already on the follow-up's list) one click away. Worth handling first in that step.
- Everything else the findings file lists for DECKOPTIONS-RETRY.

## CCRs / requests
None. No `athena` names added.
