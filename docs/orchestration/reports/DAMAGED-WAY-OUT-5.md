# Report DAMAGED-WAY-OUT-5: commit 5 of the plan, the recovery screen
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-5 · **Base:** master/BATCH-285 (6ddd502e2), then master/BATCH-286 merged in · **Status:** DONE

## Summary
- **`profiles_health()`** and the event **`collection_health`** say whether a profile could not be opened: its name, the reason, what to show in the file manager, and its backups. Sent after opening, renaming and restoring.
- **`export_list_backups`** also answers for the profile that failed to open.
- **`RecoveryGate`** (main window only) shows the recovery screen instead of the app while nothing can be opened. When a profile opens, the app starts afresh below it, query cache included.
- **The screen** has the designer's words and look: seven states, one primary button each. A backup is offered only for `damaged` and `missing`. Restore Backup… opens a list, the list asks once more, and only then is something replaced.
- **V1-WIRING:** the backup list and a restore work with no profile open (P1); an emptied collection with backups beside it is `missing`, not a first run (P6); the restore text is true (L3).

## The question before a replace (for the researcher)
Title: "Restore the backup from {date}?" Buttons: Cancel (has the focus) and Restore.
- Damaged: "Anything you did in “{profile}” after {date} isn’t in this backup. A copy of the damaged file is kept in the backups folder."
- Missing or empty: only "Anything you did in “{profile}” after {date} isn’t in this backup."

If the copy can't be made, nothing is replaced (`noCopy`): "The damaged file couldn’t be copied, so nothing was replaced. Free up some disk space, then try again."

## Media (review of 4e6fabe63, security side)
A `.colpkg` with media writes the media folder before the collection is swapped. The import warning now ends with "Pictures and sounds with the same names are replaced too, and the backup doesn’t include them."

| Sentence after a stopped import or restore | Now |
|---|---|
| `import.import.cancelledBody` "Nothing was imported." | For a `.colpkg` that was sent to the core: `restoreStopped`, "Your decks, notes and reviews are unchanged. Some pictures and sounds may already have been replaced." Before that, and for other files, as it was |
| `import.import.errorBody` "The file couldn’t be imported. It may be damaged…" | For a `.colpkg`: the same sentence follows |
| `import.import.backupFailed`, `otherProfile`, `noProfile` (nothing was imported or replaced) | Unchanged: these stop before any media |
| `import.import.idOutOfRange` "… Nothing was imported." | Unchanged: found while the package is read, before any media |
| `profiles.backups.restoreFailed`, `safetyFailed`, `otherProfile`; `profiles.recovery.restoreFailed`, `restoreFailedMore`, `copyFailed` | Unchanged: these lists hold only our own backups, which have no media |

The sheet can't tell how far the core came, so every `.colpkg` that was sent gets the sentence.
**`copy_whole`** opens its temporary file with `create_new`, after removing a leftover, so it can't write through a link (test with a symlink).

## Speed (G7)
Startup bytes: 564,334 with the gate and 563,015 without (base BATCH-285), so 1,319 more. That build is from before the last small edits. The screen's own code loads only when it is needed. A healthy start renders the app at once and asks afterwards (test: the app is there before the answer).

## Tests
**Green:** 386 shell tests, then the import tests again after `copy_whole` (25); clippy. UI: 378 tests in the run before the last fix, 2 of them red: the startup guard found the gate importing the screen's type. Fixed and run again with the gate, i18n and frame tests (84 passed); `tsc`, ESLint, Prettier. FIX2's run (407) covers profiles and import once more.
**Browser, on the merged tree with FIX2:** `recovery.spec.ts` 4 passed (axe in light and dark high contrast, a restore by keyboard, another profile), gallery axe 8 passed, visual 9 passed (6 new baselines, `profiles-backups` unchanged).
**Tests changed on purpose:** none of the existing ones, apart from the new sentences.
**Not run:** full suites, the app itself, macOS, Windows.

## FIX2 (data safety review of 4e6fabe63), a commit of its own
| Point | Now | Red before |
|---|---|---|
| 1. The old `-wal` could be lost when both renames fail | It is tried four times in 0.6 s. If that fails, the new file stays, so `undo_interrupted_restore` knows whose rows those are. The error is `notPutBack` with `rawCopyPath`; the profile stays closed, and the recovery screen's Try Again puts the rows back and opens it | `old_rows_that_cannot_be_put_back_are_not_forgotten`, `putting_the_old_rows_back_is_tried_again` (core), `a_collection_without_its_rows_is_not_opened` (shell) |
| 2. A stopped restore could leave nothing open without telling | Logged, and the windows are told (`profile_switched`; `collection_health` anyway) | `a_stopped_restore_that_leaves_nothing_open_is_told` |
| 3. A held collection was blamed on the file | The close error has the reason `inUse`; both screens: "Another {appName} window or another program is using “{profile}”. Close it, then try again." | `a_restore_that_cannot_close_the_collection_leaves_it_open` |
| 4. "No profile is open" was shown as a failed read | The import sheet names the profile that failed to open and replaces it if the reason is damaged or missing. Else: "No profile is open, so there is nothing to replace." | new UI tests |

Core's red run used the old `replace_file` with the new signature; afterwards the final file was compared byte for byte. Green: 600 core tests (import and export, storage, backup), 388 shell tests, 407 UI tests, clippy for both crates.
New sentences for the designer: `profiles.backups.inUse` and `import.import.inUse` (his recovery sentence, with the profile's name), `import.import.noneOpen`.
`public-api.txt`: new `import_export::NOT_PUT_BACK`.

## FIX3 (both reviews of f90897aca), a commit of its own on BATCH-291
**Researcher, three points**
| Point | Now | Red before |
|---|---|---|
| 1. An unreadable backups folder looked empty | `list_backups` skips a backup that can't be read or is deleted meanwhile; if nothing can be read, that is an error. `OpenProblem.backups` is null then, and the screen says "The backups folder couldn’t be read." instead of "there are no backups" | `a_backup_that_cannot_be_read_does_not_hide_the_others`, `a_backups_folder_that_cannot_be_read_is_not_an_empty_one` |
| 2. The import warning promised a backup of a collection that didn't open | Damaged: "A copy of the damaged file is kept first. Pictures and sounds with the same names are replaced too, and the copy doesn’t include them." Missing: only that pictures and sounds are replaced. The line "Your collection is backed up automatically…" below it goes too in both cases | UI tests, not run on the old code |
| 3. A planted year | Names with a year past 9999 are no backups. A huge one overflowed the date sum before | `a_year_past_9999_is_no_backup_name` |

**Data safety, five points**
| Point | Now | Red before |
|---|---|---|
| 1. A file that had come back, or that a newer version wrote, was replaced on the reason of the last failed open | Under the lock the collection is tried once more. If it opens, it is the open one and nothing is replaced (`opensAgain`): "“{profile}” can be opened again, so nothing was replaced." If a backup no longer helps, the error says what is wrong now. The success message names the raw copy when the question didn't promise one | `a_collection_that_opens_again_is_not_replaced`, `a_restore_goes_by_what_is_wrong_now`, part of `a_stopped_restore_that_leaves_nothing_open_is_told` |
| 2. A lock error left the old reason on the screen | It is stored and sent | `a_restore_goes_by_what_is_wrong_now` (its second half was not reached in the red run) |
| 3. `notPutBack` blamed the backup | The sheet closes, as for an open failure, and whenever the reason is no longer damaged or missing | UI |
| 4. Focus fell to the page after Try Again with another reason | It goes to the primary button | UI |
| 5. Rename and Delete for the broken profile always failed | Disabled, with a description | UI |

UI red run on the old screen: 31 tests, 6 failed (points 1, 3, 4, 5).
**Green:** 90 core tests (backup, restore), 391 shell tests, clippy for both crates; UI: 420 tests (profiles, import, gate, deep links, i18n, IPC mock); `tsc`, ESLint, Prettier.
Two tests were changed on purpose: `a_collection_without_its_rows_is_not_opened` put the good file back before the restore, which now rightly opens it; it does so inside the swap now. `recovery.test.tsx` shows the screen through a small stand-in for the gate, so that the reason can change.
New sentences for the designer: `profiles.recovery.bodyBackupsUnreadable.damaged` and `.missing` (the researcher's sentence inside his), `import.import.replaceWarningDamaged` and `.replaceWarningMissing`, `opensAgain` (both screens, the coordinator's words), `profiles.profiles.failedBlocked`: "This profile can’t be renamed or deleted now. Open another profile first."
`public-api.txt`: `OpenProblem.backups` is an `Option<Vec<BackupInfo>>`.

## Pictures for the designer
`docs/orchestration/reports/assets/DAMAGED-WAY-OUT-5/`: all seven states in light and dark, the list with 1 and 30 backups in light and dark, the question, working, both failures, still failing, 700 px, Extra Large. I looked at all of them. One thing for him to judge: in light, the list in the sheet has no visible box (white on white), in dark it has one; that is how `FormSection` looks in every sheet.

## Decisions
1. The gate waits for its code before it replaces the app; until then the app shows the error states it has anyway.
2. If the backup is in place but the profile still doesn't open, the sheet closes and the screen says "It still can’t be opened.", with the new reason (true for every refusal since FIX3).
3. While the damaged file is being copied the text is "Copying the damaged file…"; the core's first progress report turns it into "Restoring…".

## Requests to master
- **ipc.md, CCR-COLLECTION-HEALTH:** `profiles_health() -> CollectionHealth { openProblem: { profile, reason, folder, backups } | null }` and the event `collection_health` with the same payload; `export_list_backups` also for the profile that failed to open. Commit 6 adds `backupTrouble`.
- **public-api.txt:** `OpenProblem`, `CollectionHealth`, `profiles_health`, and `profiles_rename` has an `app` argument (not in the IPC).
- **Permissions:** `allow-profiles-health` is in `cmds-main-shell` (main window only). `bindings.ts` is regenerated.
- **Known limit (plan, after v1):** a package that is double-clicked while nothing opens may be dropped.
