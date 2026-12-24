# Report RECOVERY-SEAMS-r1: three points of the data safety review
**Agent:** platform · **Branch:** agent/platform/RECOVERY-SEAMS-r1 · **Base:** master/BATCH-314 · **Status:** DONE

| Point | Now | Red before |
|---|---|---|
| **1** An edit that waited for a restore or a switch was saved in the other collection | Refused, nothing read or written | `an_edit_that_waited_for_a_restore_is_not_saved_in_the_restored_profile`, `…_for_a_switch_…`, `…_for_a_restore_of_its_own_profile`, `a_command_that_comes_back_to_the_collection_finds_its_own` |
| **2** After `changedMeanwhile` the profiles list went on calling the profile damaged | The tile goes, the list is read again, and it counts as opened if it is the open one | `goes when another program put a good file there meanwhile` |
| **3** A restore that didn't open the profile gave no feedback there | "It still can't be opened.", and a toast names the backup that was put in place and the kept copy | `says that it still doesn't open after a restore` |

## Point 1 in the shell
- `AppState` publishes the number of the current opening in an atomic. `run_blocking` reads it when the command arrives and hands it on with the state, so `with_col`, `mutate`, `run_job`, `mutate_job`, imports, LaTeX, Back Up Now and the plugin folder are covered in one place, also when a command lets go of the collection and comes back. Code that calls the blocking functions directly (card media, the periodic check) reads it just before the lock. That is one atomic read per command and nothing else.
- With another opening in the slot afterwards: `Conflict`, `details.reason = "anotherCollection"`.
- The number is published last, after the previous profile is closed: closing takes a backup, and its windows go on sending meanwhile. Checked by a mutation: published earlier, the switch test fails.
- **A rename, and a restore that changed nothing, keep the number.** It is the same collection, no window starts again for it, and a refused save would only be a false alarm. So "another opening" is now exactly when `profile_switched` is sent. A rename also keeps what is known about failed backups (red before: the notice went away).
- Import's own check by profile name is gone: the number says more (it also sees a restore of the same profile).

## Point 1 in the windows
- Every window that asks before losing typed text (Add, Browse's inspector, the Edit sheet, Deck Options, Note Types) knows what is unsaved. When another collection opens and something is, that window now says so in a toast that stays: also for a plain profile switch, which dropped such text silently.
- Until its screen starts again the text stays. Before, the inspector gave the edit up and read the note anew, and Add read the note type anew and could blame changed fields; both would have read the other collection.

## Left
- **A gap of about a millisecond:** what a window sends after the new collection is open and before it has heard `profile_switched` still goes to the new one. Closing it needs the window's own number with every write, a contract change; I don't propose it.
- Settings has no typed drafts: a refused change says "couldn't be saved" until the window starts again, without the toast.

## Tests
**Red:** shell 5 of 36 data safety tests, UI 12 of 238; each for the reason above. Two shell tests passed before too and guard the limits: an edit that waited for a rename, and a command that waited for the first profile, are done.
**Green:** 498 shell tests (profile, commands, windows, protocols), clippy; 2834 UI tests in 169 files (profiles, import, add, browser, editor, options, note types, frame, platform, i18n, ipc), `tsc`, ESLint, Prettier. Browser: `recovery.spec.ts` 6 passed.
**Not run:** full suites, the app itself, macOS, Windows, and the other browser specs. No pictures of the new toast.
**Tests changed on purpose:** none; one Deck Options test also expects the new toast.

## Words for the designer
- Toast in a window: "Your last changes in this window weren't saved." / "Another profile or a backup was opened."
- Kept copy: "A copy of the damaged file is in the backups folder." It follows the existing "“Work” couldn't be opened." / "The backup from … was restored." The recovery screen shows this toast too.

## Requests to master
- `ipc.md` has the new reason (Conventions, "Whose collection"). No signature and no binding changed.
