# Report DAMAGED-WAY-OUT-6: commit 6 of the plan, the backup notice, and the last review points
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-6 · **Base:** master/BATCH-293 (a187ca423) · **Status:** DONE

## The notice
- When automatic backups fail, one message stays on the main window: "Automatic backups aren’t working". For the collection's fault it says "Your latest changes aren’t backed up. Check Database can find and repair problems." with a Check Database button; for the disk or folder "… Check that the disk has free space.", without a button.
- It goes when a backup works again (also one made with Back Up Now) or another profile opens. Closed, it stays away until backups work and fail once more, or the next launch. In Study it sits above the answer bar (PASS-C).
- **How it knows:** the periodic check keeps the outcome of each automatic backup, also of the one on the backup thread, which the next check reads (up to a minute later). `CollectionHealth.backupTrouble` has it, and `collection_health` is sent only when it changes. A postponed backup (`Conflict`) and a cancelled one don't count.
- **Which cause:** I/O errors, a full or unwritable disk are `disk`; everything else is `data`. SQLite's "disk is full" now carries `details.cause = "diskFull"` wherever it comes from, or a full disk would have sent people to Check Database.

## Review of FIX3
| Point | Now | Red before |
|---|---|---|
| 1. A file delivered while "Restoring…" runs was overwritten without a copy | Core notes length and time of the file and of its `-wal` and `-journal` first, checks that a raw copy still has the file's bytes, and looks again just before anything is moved. Different: nothing is replaced (`changedMeanwhile`), and the shell opens what is there. The order of the swap is the same | `a_file_that_arrives_or_changes_during_the_restore_is_not_replaced`, `a_raw_copy_of_another_file_is_no_safety_copy` |
| 2. A promised copy that could not be made | "There was no damaged file left to copy." in the success message | UI |
| 3. Thinning went by an incomplete list | `list_all_backups` is an error if one backup can't be read; raw copies and automatic backups are then not thinned. A new backup no longer counts as failed because the old ones couldn't be listed | `nothing_is_thinned_by_a_list_with_a_backup_missing` |

What is left of point 1: a file that arrives in the instant between the last look and the rename.
**Found on the way:** a restore without media reported no progress, so "Copying the damaged file…" stood until the end and "Restoring…" never came. Core now reports once at the start. The shell's test for point 1, `a_file_that_arrives_during_the_restore_is_opened_and_kept`, needs that report; it was red before both changes.

## G17: renaming a profile that another process has open
Refused with `inUse`, as deleting is, and the profiles list says so in the recovery screen's words (also for Open and Delete). Red before: `a_profile_open_elsewhere_is_not_renamed`, UI.

## The designer's words
Both `bodyBackupsUnreadable` sentences and Try Again as the primary button are in. His two facts are true, each with a test: Try Again reads the backups folder again, so Restore Backup… appears once it can be read; Show Folder selects the collection file, which lies beside the backups folder (without a file it selects the backups folder itself).
**New sentences for him:** `profiles.backups.changed` "Another program changed “{profile}” meanwhile, so nothing was replaced.", `import.import.changed` "… so its collection was not replaced. Some pictures and sounds may already have been replaced."

## The two WebKit failures of BATCH-289
**RecoveryGate is not the cause, as far as I can show here.** The tests' own 5 s wait is too close to what Study takes in WebKit.
- **Reading:** the gate mounts the app again only after a problem was shown. A late answer without a problem changes no state, and the app never waits for it.
- **Measured** in WebKit on the mock, four at a time, 12 runs each, from the click on Study to an enabled Show Answer: gate and notice on, median 2.3 s, slowest 4.8 s; both off, 2.3 s and 3.8 s; answer held back for 2.5 s, 2.3 s and 3.4 s. The app was mounted once in all 36 runs.
- **The same failure came up here**, with the gate, while other jobs loaded the machine: 3 of 20 runs of the two tests, one of them "Show Answer" not found within 5 s; the other two were the card frame not ready within 5 s and the 30 s test limit. An earlier round with the gate and one without it had 0 of 20 each. So these rounds alone don't clear the gate; the measurement does.
- **Why BATCH-289 and not 288:** probably the shards. Commit 5 adds tests, so other tests run beside these two. I can't check that: no network from a worktree. The failed run's error-context.md would show it: Study with a loading card means too slow, Today would mean a reload.
- **Suggestion** (not done, the files aren't mine): give these waits the 20 s that `mathjax.spec.ts` already has as `shown` for the same reason.

## Tests
**Red:** core 3 of 63; shell 2 of 54 (the arriving file, G17); UI 4 of 64 on the old screens. The notice itself is new, so it has no red run.
**Green:** 449 core tests (import and export, backup) and 202 (storage, backup), 397 shell tests, clippy for both crates; 460 UI tests; `tsc`, ESLint, Prettier. Browser: the four recovery tests, and the new one (the message, axe, above the answer buttons in Study, Check Database).
**Tests changed on purpose:** `recovery.test.tsx` has the designer's new words and one table for the success message.
**Not run:** full suites, the app itself, macOS, Windows.
**Pictures:** `docs/orchestration/reports/assets/DAMAGED-WAY-OUT-6/`: both causes in light and dark, in Study, and at 700 px with Extra Large. For the designer to judge: beside its button the text gets so narrow that the message is seven lines high. That is the toast's own layout, which I left alone.

## Requests to master
- `public-api.txt`: `BackupCause`, `BackupTrouble`, `CollectionHealth.backup_trouble`; `export_backup_now` has an `app` argument (not in the IPC). `ipc.md` and `bindings.ts` are done.
