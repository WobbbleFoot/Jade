# USEASYNC-STALE report

## Summary
- Branch `agent/ui-authoring/USEASYNC-STALE` from `41b65f65`; plan `docs/orchestration/plans/USEASYNC-STALE.md` built as approved. Nothing merged.
- `useAsync` (maintenance/api.ts) returns a 4th tuple item `refresh(): Promise<Refreshed<T>>` (`ok | error | superseded`). No loading state, same run counter, a failed refresh leaves an ok value alone, a refresh that supersedes a pending `run()` and fails shows the error. `settle` and `refresh` share one `call()` helper. The first three tuple items are unchanged.
- Deck Options (`useDeckOptions`): Save, Add and Delete keep the form mounted and swap data in when the re-read lands. Edits clear only when the new data is on screen. `run(kind, fn, after?)`: `after` runs only if `fn` succeeded. `save()` returns true once the writes landed (guard dialog still closes). `DeckDescription` does the same.
- Diff: 6 files, +831 / -92 (code about +160 / -92 incl. re-indentation of the `run` bodies; tests about +670). 5 commits.
- Gate `tools/gates/run.sh --level quick --paths <6 files>`: `G0 PASS — app (33s)`, `G1 PASS — vitest 481 (59s)`, `G8 PASS`, `GATES quick: PASS G0 G1 G8 (94s)`. (First run failed G0 on one needless `as never`; fixed and prettier applied in commit 16fe4f2b.)
- Existing `options.test.tsx`, `fsrs.test.tsx`, `extras.test.tsx`, `maintenance.test.tsx` unchanged and green (28 + 12 incl. new + 26).

## Decisions and deviations (also in notes)
1. `flushSync` in `refresh` (react-dom, already a dependency): without it `result.current[0]` still held the old data when the promise resolved (test (d) was red). With it the new data is committed before the caller's follow-up (`reset()`), so nothing renders against old data.
2. Superseded save refresh: edits are left alone (not reset). A newer read will show the saved data and the edits then compare equal, so nothing is lost; the plan only said ok resets.
3. Save button while busy: the Button's `loading` makes it `aria-disabled` (focusable), not `disabled`; tests assert `aria-disabled="true"`.
4. A failed reload after a landed write uses the existing `options.window.saveFailed` / `description.saveFailed` strings ("couldn't be saved. They're still here"). It is accurate for the text staying but not that the write succeeded; for Delete it reads oddly. A dedicated "saved, but the options couldn't be reloaded" string is cheap but is a copy decision: follow-up for the master/owner.
5. Extras tests: +2 rather than +1 (stays mounted; reload fails keeps text and shows an error). Options: 8 tests rather than the listed set (added "Add with failing reload selects nothing" to prove the `ok`-only select guard).
6. Not done (plan: only if cheap): screen-level (b) "Retry or unmount during a pending refresh". The hook tests cover supersede and unmount; no screen test written. No test for "first error wins" (`report`) because both errors render the same message.
7. `refresh` is not exposed from `useDeckOptions` (CUSTOM-SCRIPT-UI-a will).

## Red evidence (each new test seen red first)
- `useAsync.test.tsx`, against no `refresh` (4th item undefined): 12 failed / 5 passed (the 5 are the `run` regression tests, which must pass). Output: `× keeps the old data on screen while pending ...`, `× never passes through loading`, `× the new data is already ... resolves`, `× a newer refresh wins ...`, `× a run() after a refresh wins`, `× a refresh supersedes a pending run()`, `× unmounting mid-refresh ...`, `× a failed refresh keeps the old data ...`, `× a thrown refresh ...`, `× a refresh that supersedes a pending run() and fails ...`, `× refresh from the error state recovers`, `× uses the latest function`.
- Same file, naive stub `refresh = start` (4th item = `start`): 8 failed / 9 passed, for the right reason: `expected { state: 'loading' } to deeply equal { state: 'ok', data: 'a' }`, `expected [ 'loading', 'ok' ] to not include 'loading'`, `expected undefined to deeply equal { status: 'superseded' }` etc. (The remaining stub-passing tests are properties `start` also has; they are guarded by the mutation checks below.)
- Real implementation without `flushSync`: `(d) the new data is already in the state when the promise resolves` red: `expected { state: 'ok', data: 'a' } to deeply equal { state: 'ok', data: 'b' }`; green with it.
- `refresh.test.tsx` on the unchanged `options/api.ts`: 6 failed / 1 passed. Failing: Save keeps the form mounted (`"Loading options…"` present), shows edited value (`expected [] to have a length of 1`: edits were reset ahead of the data), reload fails after write (`Unable to find role="alert"`: whole-screen error view instead), Add keeps the form (`not.toBeInTheDocument` on Loading), Delete keeps the form and Delete with failed reload (`toHaveTextContent`/Loading). The passing one is "reports a failed reschedule even though the reload works", a regression guard (old code also reported it).
- `extras.test.tsx` new tests on unchanged `DeckDescription.tsx`: 2 failed (`Loading description…` in the document; `Unable to find role="alert"`).

## Mutation checks (guard removed, expected tests go red, then restored)
| Guard | Red tests |
|---|---|
| refresh stale check `id !== run.current` | newer refresh wins; run() after a refresh wins; unmount mid-refresh |
| refresh takes the counter (`++run.current`) | newer refresh wins; refresh supersedes pending run(); refresh superseding a run() then failing |
| keep-ok on failed refresh (`prev.state === "ok"`) | failed refresh keeps old data; thrown refresh |
| `flushSync` | new data already in state when the promise resolves |
| Save: `reset()` before the refresh lands | shows the edited value until the data lands; reload fails keeps edit |
| Save: error not reported | reload fails keeps form, edit and error |
| Save: reschedule error not reported | reports a failed reschedule |
| Delete: drafts cleared before the refresh | Delete keeps the form and drops edits |
| Delete: drafts kept when the refresh fails | Delete still drops the edits when the reload fails |
| Add: select the new preset even if the refresh failed | Add keeps the form and selects nothing |
| DeckDescription: `setDraft(null)` before the refresh | stays mounted; reload fails keeps text |

## Follow-up step REFRESH-ADOPT (not done, as instructed)
Same remount pattern (clear state then `await reload()`, the screen blanks to its loading view): `TagManagerPanel`, `EmptyCardsPanel`, `NotetypesManager`, `ProfilesPanel`, both `BackupsPanel`s (`settings/` and `profiles/`), `EditNoteSheet`, `InsightsSection`. These are in other agents' paths; one step, swap `reload()` for `refresh()` where a mounted form or list must survive, one test each in the same style (gate helper plus "same element, no loading view").

## CCRs / requests
None. In-flight rename: JADE-RENAME-a touches repo-wide names; this branch adds no `athena` names.

## Notes
Appended to `docs/orchestration/notes/ui-authoring.md` (refresh contract, gate-helper test pattern, modal aria-hidden, loading Button is aria-disabled, guard refusals).
