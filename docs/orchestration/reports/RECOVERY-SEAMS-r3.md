# Report RECOVERY-SEAMS-r3: the refusal holds for the whole window
**Agent:** platform · **Branch:** agent/platform/RECOVERY-SEAMS-r3 · **Base:** master/BATCH-344 · **Status:** DONE

## 1. One place for every command
- `bindings.ts` imports `invoke` from the new `app/src/ipc/invoke.ts`; the bindings writer puts that import in and fails if tauri-specta ever writes its own differently. The three files that name commands by hand (plug-ins, sync, the Undo menu) go through it too, and a test finds any other.
- After a refusal with `anotherCollection`, every command that needs the collection gets the same error there and isn't sent, until `collectionEpoch()` has risen.
- **The refusal counts for the collection its command was sent for.** One that arrives after `profile_switched` holds nothing back.
- **Held back unless listed.** Free: `app_*`, `profiles_*`, `windows_*`, `jobs_new_id`, `jobs_cancel`, `menu_set_undo_labels`, and `import_colpkg` (the way out of a collection that doesn't open; the shell checks the profile it names). A test compares the list with the bindings.
- **If the news never came:** the shell sends it right after the switch, in the same command, to every window. Two windows can miss it. One that is still loading doesn't listen yet: it goes on after 10 seconds. The main window on the recovery screen has its listener taken down: `RecoveryGate` counts the new collection itself when it leaves. Without that, the main window would have been held back after a recovery.
- **The Undo menu** read its status at `profile_switched` itself, maybe before the window had counted the new collection, and would have been held back. It now waits for the count.

## Two questions
**Which number is a command tied to?** Never the screen's.
- In the shell: to the opening that is current when the command arrives (`run_blocking`).
- In the page: to the window's count when it is sent.
- **An old screen's code that sends after the window has moved on** gets no refusal: its command is as new as any other, and the new collection accepts it. `invoke.ts` can't tell who sends. The screen itself is gone by then, so this needs code that is still waiting for something. Whoever waits between the press and the write compares the count: autosave, Deck Options' Save, Settings, Study's grades and card actions, several files in a field, Import.
- **Not compared:** the start of the other jobs, which ask for a job id and a listener first (Check Media, Check Database, FSRS updates, exports), and one picture for image occlusion, which is read from disk first. The wait is one round trip or one file. None of them carries an edit; the worst is work done, or a picture stored, in the new collection.

**Commands before the first opening, and during a restore?** `invoke.ts` does nothing with either: it only acts after a refusal, and only `anotherCollection` counts as one.
- *Before the first opening:* the shell opens the last profile before it runs any command. If that failed, commands get `NotFound`, which holds nothing back. One that waits while the first profile is opened from the recovery screen runs on it: nothing was open before that it could be mistaken for.
- *During a restore:* commands are sent and wait in the shell. Then, by how it ended:

| The restore | The waiting command | Afterwards |
|---|---|---|
| replaced the collection, or another one opened | refused | the window holds back until it hears `profile_switched` |
| changed nothing | runs on the same collection | nothing held back |
| left nothing open | `NotFound` | nothing held back; the recovery screen comes up |

## 2. The review's finding: card actions behind a refused grade
Delete Note, Suspend, Bury and Undo send nothing: the refusal holds them back. The other half has no refusal: the window has heard of the new collection while the press still waited for the grades. Only the caller knows when it was pressed, so the three waits in `ReviewerActions` compare the collection as well. The user is told that it didn't work.

## 3. One `profile_switched` per restore
`announceRestore` is gone. The mock's `import_colpkg` tells the windows before it answers, as the shell does.

## Tests
**Red:** 12 of 31, each for its reason: 8 presses in Study (four actions, each behind a refused grade and after the news), a rename followed by commands that have nothing to do with Study, two events for one restore, the count after the recovery screen, the Undo menu.
**Green:** UI 2306 of 2308 in 173 files (ipc, frame, profiles, import, study, plug-ins, sync, settings, maintenance, platform, i18n). One failure was my own check that nothing else imports `invoke`, which also looked at test files: corrected. The other isn't from this branch, see the requests. After the last corrections (lint, clean-up in two tests) the touched files again: 209 of 209, `tsc`, ESLint, Prettier. Shell: 22 (bindings up to date, capabilities, profiles), clippy. Browser: `recovery.spec.ts` 6 passed.
**Not run:** full suites, other browser specs, the app itself, macOS, Windows.

**Changed on purpose:** two focus checks in `RecoveryGate.test.tsx` wait for the focus; one failed once under load. the test of `announceRestore` is now one of a restore in the sheet: one event, and the count rises by one. The Import test that restores from Backups gets the event from the mock instead.

## Left
- A window sends its commands freely until it either gets a refusal or hears the news: what it sends in between, without having waited, goes to the new collection. That gap is the one named in r1 and r2.

## Requests to master
- **`src/i18n/numbers.test.tsx` fails on BATCH-344 and still would on BATCH-347:** `features/editor/strings.ts:93` calls `.toLocaleString(currentLocale())` itself (from ef9432276), which the DIGITS test forbids. Not touched here.
- `ipc.md` ("Whose collection") says that a new command is held back unless it is on the list. `bindings.ts` changed in its import line only.
