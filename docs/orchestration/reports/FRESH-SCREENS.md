# Report FRESH-SCREENS (parts a and b) — screens follow what changed
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/FRESH-SCREENS · **Base:** c3da4733 (master/BATCH-240)
**Status:** a and b built; c, d, e follow in a later dispatch

## What changed
**b. Another collection opens (profile switch or restore).**
- `ipc/collection-epoch.ts` (new): a number that goes up when `applyProfileSwitch` runs.
- `applyProfileSwitch`: the cache is cleared, the epoch goes up, and the observers still mounted move to the new cache and read again (the app's settings, before, kept the old profile's).
- Main window: the frame changes its state while rendering, never through `move`, so nothing asks. A route with a parameter, and Study, becomes Today; other screens start again; history goes; the palette and sheets close, except Import. The old route is never mounted on the new collection (a finished deck's page makes its deck current as it opens, which would write).
- Secondary windows: the screen starts again. That is the Deck Options data bug.
- Three more ways the closed collection could be written or acted on, found while building:
  1. `useAutosave` saves what waits when it unmounts, so the remount itself would write a waiting note edit into the new collection. After a restore the ids match, so it would overwrite the restored note. It is now dropped.
  2. A Deck Options Save is several commands. It stops before the next one when the collection changes under it, the script check and reschedule included.
  3. An open maintenance tool (Empty Cards) lists card ids of the closed collection beside a delete button. It closes.

**a. Own changes.**
- The bridge applies every broadcast. Another window's at once, as before; this window's collected for 50 ms and applied in one pass, leaving out prefixes `applyChanges` refreshed after the event came.
- `meta: { ownOps: false }`, used by the Browse editor's note watch only. `useOpApplied(changes, op, own)` for screens with their own state (parts c and e).
- The mock sends `op_changes` as Rust does (changed ops only, before the reply, a failed send never fails the op).

**Fixture (own commit).** `app/src-tauri/src/profile/op_changes_fixture.rs` runs ten real changes and compares what is broadcast with `app/src/ipc/op-changes.fixture.json`; `op-changes.fixture.test.ts` checks each reaches the reads the screens show.

## Evidence
Green, on the committed code: 8 touched Vitest files, 115 passed; `tsc -b` and ESLint clean. Rust: `op_changes_fixture` passes (compare only), clippy and fmt for jade-app clean.

Red, by breaking one thing at a time and restoring it (part b's tests were also run before the code: 16 of 28 failed; two of those, Deck Options, failed on a wrong test fixture then, so the rows below are their proof):

| Broken | Red |
|---|---|
| own events ignored | 6 in `op-changes.test.tsx`, among them Decks behind Import and Insights |
| refreshed prefixes not skipped | "read once when the caller applies the changes too" |
| the note watch hears own ops | "typing goes on through its own saves' op_changes" |
| secondary window not started again | Deck Options "saves the new profile's preset, never the old profile's" |
| Save not stopped | "a Save under way when the switch lands writes nothing into the new profile" |
| maintenance tool stays | "closes a maintenance tool…" |
| route kept | 8 in `app-frame/profile-switch.test.tsx` |
| observers not moved | "reads the new collection, and never shows the old answer meanwhile" |
| one flag differs in the fixture | the Rust test |

"Study's card on show stays as it is" passes with and without the change: it guards, it proves no fix.

Dangers: typing through two autosaves keeps text, node and focus (test). Study's card: same node, no new queue read (test). One bulk action, one read (test). Browse lists: they don't listen to events until part c, so parts a and b can't move them or their selection; no test of its own.

## Not run
- The full app and Rust suites, Playwright and the gates: GitHub. A wide local run was stopped at the master's word before it finished.
- That run showed one failure, **not from this step**: `home/decks.test.tsx:303` looks for "Delete deck", the button says "Delete Deck" (P15.06's Title Case met UNDO-STEP's new test on BATCH-240). I didn't touch the file.
- The mock now names a window in the browser build (`VITE_IPC=mock`), so the bridge runs in Playwright for the first time. Look there first if an e2e spec changes.
- ASK-BEFORE-LOSING: a trial merge has no conflicts, and the switch sets the route without `move`, so `leaving` isn't reached. The two were not run together.

## Existing tests changed
- `ipc/invalidation.test.ts`, the approved one: "skips the window's own echo" is now "applies the window's own broadcasts and another window's, each its own way". `shouldApplyBroadcast` became `broadcastFrom` ("own" / "other").
- `inspector-edit.test.tsx`: `mount` got an optional `bridge`; no assertion changed.

## Decisions
1. The epoch is its own small file, so the editor and window shell don't import the query layer.
2. The history goes at a switch, not only the entries that name a deck.
3. The Profiles sheet stays open, as today: the switch is made in it and it re-reads itself.
4. The Rust test lives in jade-app, whose tests already read `app/src`; in jade-core it would have needed a new gate and CI input.
5. The fixture shows an answer reports `cards`, `decks`, `browserTable`, not `studyQueues`; the screens are reached through `cards` and `decks`.

Owner answers applied: A-Q24 (Browse and Statistics in the main window), A-NAME-JADE.
Skills loaded: tdd, react-best-practices.

## Known limits and requests
- A command already sent, or sent in the moment between core opening the new collection and the event arriving, still lands in the new one. Closing that needs core to refuse a command meant for another collection (a CCR). The Add window's and note types' saves are single commands and have only this gap.
- A restore from Backups announces the switch twice (Rust, then `announceRestore`), so screens start again twice. Harmless; `announceRestore` could go.
- With Insights on show and switched on, a switch shows Today for a moment while the new profile's setting is read.
- Master-owned text now out of date: `events.rs:25` (and `bindings.ts`), "so it can skip its own echo".

## Revision 1 (review of part b: the Import sheet)
Base: origin/main merged, `ff01ab42` (IMPORT-SAFETY) cherry-picked; neither conflicted.

- **Finding, true:** the sheet kept every step across an epoch, so a waiting CSV step sent the closed collection's deck and note type ids.
- **Fix in `ImportFlow`:** only a running job and a restore's result stay. The steps are keyed on the epoch and read everything again; the file stays chosen, the choices made for the closed collection go. A finished log, an error or a cancelled message goes; after a finished log the sheet waits for a new file and says so to the frame.
- **Two more of the same kind:**
  1. Import pressed, but the switch lands while the job id is still being asked for: the command was then sent to the new collection (for a `.colpkg`, replacing it). It is now never sent, and the sheet says "Nothing was imported."
  2. A running import whose answer comes after the switch shows its result without Browse Imported, whose ids are the closed collection's.
- **`AppFrame`:** when the sheet reports that it has no file, the frame forgets the path it was opened at. Otherwise double-clicking the same file again after a switch would do nothing.
- **Core already covers the rest:** IMPORT-SAFETY's `after_backup` refuses to start if another profile opened while it waited.
- **Not here:** the Quit left armed when its question is unmounted goes to the helper in `platform/leave.ts`, as the master decided.
- **Tests:** `features/import/profile-switch.test.tsx` (6, with the real `ImportFlow`; the restore one through the real Backups panel and its event) and one in `app-frame/deep-links.test.tsx` with the real frame and sheet. Without the fix 5 of the 6 and the frame one fail; "a restore's result stays" passes both ways and guards it. With it: 43 passed in the two files, `tsc` and ESLint clean. The rest of the import tests and `app-frame/profile-switch` last ran green one lint comment earlier. Full run: GitHub.
