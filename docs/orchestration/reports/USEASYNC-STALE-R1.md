# USEASYNC-STALE-R1 report (review round 1 fix)

## Summary
- Branch `agent/ui-authoring/USEASYNC-STALE-r1` from `agent/ui-authoring/USEASYNC-STALE` (cb6ec7a2). Nothing merged. Plan: `docs/orchestration/plans/USEASYNC-STALE-R1.md` (8 findings), all fixed, each with a test seen red first.
- Commits: `8cfad70e` hook `refresh(onLanded?)`; `2f69199e` Deck Options (useAction, snapshot clear, locks, stale state, Delete fallback, functional Add select); `5316d70d` DeckDescription; `9083572d` guard-Save test made load-bearing; plus this report and notes.
- Diff vs the round-0 tip: 11 app files, +887 / -115 (code +274 / -107, tests +613 / -8), plus report and notes.
- Gate quick: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (73s)` (G1 vitest 558).
- Existing tests: 4 assertions in 3 existing tests changed because findings 3 and 4 require it (listed below). No test deleted, skipped or weakened otherwise.

## Per finding: fix, test, red evidence
Red = the test run against the round-0 code unless stated.

1. **Edits made during a save are lost.** Save snapshots the draft objects it sends (`sentDrafts`, `sentDeckDraft`); in the refresh's `onLanded` it drops only drafts that are still the same object (`withoutWritten`), deck draft likewise. DeckDescription: `setDraft(d => d === sent ? null : d)`.
   - `refresh.test.tsx` "keeps an edit made while the saved options reload (finding 1)": red `AssertionError: expected [] to have a length of 1 but got +0`.
   - "Save keeps a deck edit made while it ran (finding 1)" (renderHook on `useDeckOptions`): red `expected 'sent' to be 'typed meanwhile'`.
   - `extras.test.tsx` "keeps text typed while the saved description reloads (finding 1)": red `expect(element).toHaveValue(hello world)`.
2. **Preset menu and other actions ignore busy.** New `useAction<K>()` (options/api.ts): `run` refuses while busy (returns false, no side effect), checked through a ref so two calls in the same tick cannot both start. Add, Clone, Delete and Save to All Subdecks are `disabled` (Base UI sets `aria-disabled="true"` + `data-disabled`) while `busy !== null` (or stale, finding 4). Rename stays enabled: it is a local draft edit, which finding 1's rule keeps.
   - "disables Add, Clone and Save to All Subdecks while a save runs (finding 2)": red `expect(element).toHaveAttribute("aria-disabled", "true")`.
   - "refuses a second action while one runs: Enter twice adds one preset (finding 2)": red `expected "vi.fn()" to be called once, but got 2 times`.
   - `action.test.tsx` "refuses a second run while one is busy, with no side effect (finding 2)": red against `useAction` extracted with the round-0 `run` body unchanged: `expected "vi.fn()" to not be called at all, but actually been called 1 times`.
3. **Delete with a failed refresh leaves the removed preset editable.** After a landed Delete whose refresh fails, `remove` runs `reload()` (loading view, then the form or the error view with Try Again).
   - "re-reads in full after a Delete whose refresh fails (finding 3)": red `Unable to find an element with the text: Loading options…`. The test also fails the re-read once and checks the error view and Try Again.
4. **Wrong copy and stale screen after a landed write.** New state `stale` in both screens: alert "Saved, but the options couldn’t be reloaded." / "Saved, but the description couldn’t be reloaded." with a **Reload** button (`retryRefresh` = `run("reloading", refresh)`, clears `stale` on ok). The drafts that were sent are cleared, and the written values are folded into the shown data (`withWrites` / `withDescription` through useAsync's `setValue`), so nothing reads as unsaved and a second Save has nothing to send and reschedules nothing. Add with a failed re-read: I chose "Reload must succeed first": the form stays, `stale` locks Add/Clone/Delete/Save to All Subdecks until Reload succeeds, so the new preset cannot be added twice.
   - "says the options were saved but not reloaded, and Reload recovers (finding 4)": red `expect(element).toHaveTextContent()` (old copy).
   - "a Save after a failed reload neither rewrites nor reschedules (finding 4)": red `toHaveTextContent()` (old copy; on round 0 the second Save also resent).
   - "after a landed Add with a failed reload, no second Add until Reload (finding 4)": red `toHaveTextContent()`.
   - `extras.test.tsx` "says the description was saved but not reloaded; Save does not resend; Reload recovers (finding 4)": red `toHaveTextContent()`.
   - New en keys (add only): `options.window.reloadFailed`, `options.window.reload`, `options.extras.description.reloadFailed`, `options.extras.description.reload` (the Reload label needs a key per screen, so 4 keys, 2 sentences).
5. **busy can stick.** `useAction.run`: `try { … } catch (x) { report(Internal) ; return true } finally { setBusy(null) }`. A throw from `after` means the writes landed, so it returns true and shows the error. DeckDescription now runs through the same `run`, so the same guard covers it (and the duplicated throw→Internal mapping is folded into `attempt`).
   - `action.test.tsx` "clears busy and reports an Internal error when the follow-up throws (finding 5)": red against the extracted round-0 body: `Error: kaput` (the rejection escaped `run`). No UI path can make `after` throw today (refresh and the reschedule both catch), hence the hook-level test.
6. **One stale render after a landed Delete.** `useAsync.refresh(onLanded?)`: `onLanded(result)` runs inside the same `flushSync` as the new value (never when superseded). Delete drops its drafts there (and after a superseded refresh, as before).
   - "never flags unsaved changes once a Delete has landed (finding 6)": a MutationObserver records (preset shown, "Unsaved changes" present) per DOM batch; red `expected [ Array(1) ] to deeply equal []` (one frame with the new list and the flag).
   - `useAsync.test.tsx` "onLanded's updates commit together with the new data (no render in between)" and "onLanded gets a failed result, and is not called when superseded": red `expected "vi.fn()" to be called once with arguments: [ { status: 'ok', data: 'b' } ]` (parameter did not exist).
7. **Add overwrites deck edits made in flight.** `setDeckDraft(d => withNormal(d ?? r.data.deck, { configId: id }))` inside `onLanded`.
   - "Add keeps deck edits made while it ran, and selects the new preset (finding 7)" (renderHook; the Add dialog is modal, so the UI cannot reach this): red `expected '' to be 'typed meanwhile'`.
8. **Doc comment + first error wins.** Doc comment on `refresh` (why `flushSync`; never called during render; what `onLanded` is for). One alert: the action's error copy wins over the stale copy; the Reload button shows whenever stale.
   - "shows the reschedule error, not the reload one, when both fail (finding 8)": red on round 0 `Unable to find role="button" and name "Reload"`. Its copy assertion alone would pass on round 0 (both errors used the same text there), so it is shown load-bearing by mutation (below).

## Mutation checks (guard removed → red, then restored with `git checkout`)
| Guard (file) | Mutation | Red test, output |
|---|---|---|
| F1 preset snapshot (options/api.ts) | `setDrafts(new Map())` | keeps an edit made while… (finding 1): `expected [] to have a length of 1 but got +0` |
| F1 deck snapshot | `setDeckDraft(null)` | Save keeps a deck edit…: `expected 'sent' to be 'typed meanwhile'` |
| F1 DeckDescription snapshot | `setDraft(null)` | keeps text typed…: `toHaveValue(hello world)` |
| F2 run refusal (useAction) | remove `if (busyRef.current !== null) return false;` | Enter twice…: `called once, but got 2 times`; useAction refuses…: `to not be called at all, but actually been called 1 times` |
| F2 menu lock (DeckOptions) | `locked = c.stale` | disables Add, Clone…: `toHaveAttribute("aria-disabled", "true")` |
| F2 guard Save disabled | remove `disabled={c.busy !== null}` | first green (the run refusal also stops it), so I added `toBeDisabled()` to the test (commit 9083572d); then red: `expect(element).toBeDisabled()`. Both removed: `called once, but got 2 times` |
| F3 reload fallback | remove `await reload()` | re-reads in full…: `Unable to find … Loading options…` |
| F4 stale lock on Add | `locked = c.busy !== null` | after a landed Add…: `toHaveAttribute("aria-disabled", "true")` |
| F4 fold (options) | keep `s` instead of `withWrites(...)` | a Save after a failed reload…: `toHaveAttribute("aria-valuenow", "0.91")`; an edit after a failed reload…: `expected [ 1, 10 ] to deeply equal [ 2, 60 ]` |
| F4 fold (description) | keep `st` | both description reload tests: `toHaveValue(hello)` |
| F4 clear sent drafts on failure | only clear on ok | stays green: with the fold the kept drafts equal the shown data, so this is unobservable (equivalent behaviour). Kept because the finding asks for it and it frees the objects |
| F5 catch | remove the `catch` | throws…: `Error: kaput` |
| F5 finally | busy cleared only on the normal paths (round-0 shape) | throws…: `expected 'saving' to be null` |
| F6 drop inside onLanded | `await refresh(); drop();` | never flags unsaved…: `expected [ Array(1) ] to deeply equal []` |
| F6 hook: onLanded in flushSync | move `onLanded?.(r)` after `flushSync` | onLanded's updates commit together…: `… to not include 'b/false'` |
| F7 functional select | `setDeckDraft(withNormal(deck ?? r.data.deck, …))` | Add keeps deck edits…: `expected '' to be 'typed meanwhile'` |
| F8 precedence | `{c.stale ? reloadFailed : saveFailed}` | shows the reschedule error…: `toHaveTextContent()` |

## Changed assertions in existing tests (findings require them)
`refresh.test.tsx`, "keeps the form, the edit and an error when the reload fails after a saved write" (finding 4):
- before `toHaveTextContent("couldn’t be saved")` → after `toHaveTextContent(RELOAD_FAILED)` ("Saved, but the options couldn’t be reloaded.")
- before `expect(unsaved()).toHaveLength(1)` → after `toHaveLength(0)`
- before `Save … toBeEnabled()` → after `toBeDisabled()`

`refresh.test.tsx`, "Add keeps the form and selects nothing when the reload fails" (finding 4):
- before `toHaveTextContent("couldn’t be saved")` → after `toHaveTextContent(RELOAD_FAILED)`

`refresh.test.tsx`, "Delete still drops the edits when the reload fails, and says so" (finding 3):
- before `expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved")` → after `await waitFor(() => expect(combobox "Preset").not.toHaveTextContent("Exam"))`. The re-read now speaks for itself (loading view, then the form); the test name is unchanged, "says so" now means the loading view.

`extras.test.tsx`, "keeps the text and reports an error when the reload fails after a saved write" (finding 4):
- before `toHaveTextContent("couldn’t be saved")` → after `toHaveTextContent("Saved, but the description couldn’t be reloaded.")`

## Other paths found while reading the whole flow
Fixed (with tests):
- **Enter twice in the Add/Clone name dialog created two presets** (also on main): the TextField's Enter bypasses the loading button. Fixed by the run refusal; test "Enter twice adds one preset".
- **The unsaved-changes guard's Save resent the writes (and the reschedule) during a pending save**: Cancel is enabled while saving and the drafts are still dirty until the data lands. Guard Save is now disabled while busy (and refused by `run` anyway); test "keeps the guard's Save from resending while a save runs".
- **Silent revert after a failed re-read** (would follow from a plain "clear drafts" fix for finding 4): the form would show pre-save values and the next edit would write them back. Fixed by folding the written values; test "an edit after a failed reload saves on top of what was written" (green on round 0, which kept the drafts; red under the fold mutation).

Not fixed (decisions for the master/owner):
- **Guard "Don't Save" during a pending save** discards the drafts and closes the window while the save in flight still lands, so "If you don't save, your changes will be lost" is wrong in that moment. Options: disable Cancel while busy, or have the guard wait for the save.
- **A failed reschedule after a landed save** still shows "Your changes couldn’t be saved. They’re still here…" (the options were saved; only the due dates were not updated). Needs its own copy; finding 8 keeps this error first.
- **A Reload that fails again** leaves the same alert text, so a screen reader hears nothing new. Could re-announce; left as is.

## Decisions and assumptions (also in notes)
1. Written values are folded into the shown data on a failed re-read (finding 4), so the screen shows what the collection holds as far as we know. useCount and subdeck links can still be out of date until Reload, which is why the list-changing actions stay locked while stale.
2. Add after a failed re-read: "Reload must succeed first" (stale lock), not `reload()`. Keeps the form mounted. After Reload the new preset is in the list but not selected.
3. Delete after a failed refresh: `reload()` with no extra message (an error after a successful re-read would be wrong).
4. `refresh(onLanded?)` is an additive parameter on the approved hook (the finding's suggestion); the first three tuple items and `refresh()` without arguments behave as before.
5. `useAction` lives in `options/api.ts` and is imported by `extras/DeckDescription.tsx`; Busy gains `"reloading"`. Retry by Reload clears an earlier action error.
6. Superseded refreshes can now only come from unmounting (Reload and every action are refused while busy).
7. Incident: during the round-0 red check I copied the fixed files to a scratch folder; one `cp` refused a same-name file, and the following `git checkout` wiped my `maintenance/api.ts` edit. I re-applied the identical edit and re-ran its tests (19/19) before committing. No other effect.

## Test runs (single files)
`refresh.test.tsx` 21/21, `extras.test.tsx` 14/14, `action.test.tsx` 3/3, `useAsync.test.tsx` 19/19, `options.test.tsx` 12/12, `fsrs.test.tsx` 16/16, `maintenance.test.tsx` 26/26. `tsc --noEmit` clean; eslint and prettier clean on the changed files.

## Gate
`tools/gates/run.sh --level quick --paths "<the 11 app files>"` on commit 9083572d:
```
G0 PASS — app (13s)
G1 PASS — vitest 558 (58s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (73s)
```

## CCRs / requests
None. No `athena` names added (JADE-RENAME-a in flight).
