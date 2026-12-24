# Report RECOVERY-SEAMS: J7 to J10 of the join review
**Agent:** platform · **Branch:** agent/platform/RECOVERY-SEAMS · **Base:** master/BATCH-313 · **Status:** DONE

| Point | Now | Red before |
|---|---|---|
| **J7** A damaged profile had no way back once another one was open | See below | `a_profile_that_cannot_be_switched_to_can_be_restored`; UI |
| **J8** A full disk while the package is written was told as a damaged collection | The package writer keeps kind and `cause` of SQLite's and the zip writer's errors, and only adds what it was doing. Tested with a real "disk is full" of SQLite (a page limit) | `a_full_disk_keeps_its_name_while_a_package_is_written` |
| **J9** After `changedMeanwhile` the windows went on with the old collection | `profile_switched` is sent whenever another collection is in the place of the open one, whoever put it there | `a_file_that_arrives_over_an_open_collection_is_told` |
| **J10** The old collection's failed backup was held against the restored one | Every opening has a number. The periodic check and Back Up Now report by it, not by the name | `a_restored_collection_is_not_blamed_for_the_old_one` |

## J7: the way back
- **In the profiles list:** if Open fails, a tile says why in the recovery screen's words, for every reason. For a damaged or missing collection with backups it has Restore Backup…, which opens the same list and question as the recovery screen; Show Folder is always there. The open profile stays open meanwhile.
- **In the shell:** the last profile that couldn't be opened is remembered also while another one is open (`CollectionHealth.switchProblem`), and `import_colpkg` takes it. All the safety of a restore applies: the retry under the lock, the raw copy, the look before the swap.
- **After the restore** that profile is the open one, which is what the user had asked for. Only then is the other one closed, with its backup, as in any switch. If the restore fails, the other one was never closed.
- **Rename and Delete** stay allowed for it while another profile is open (it may be one the user gave up), and are refused on the recovery screen as before.

## Tests
**Red:** core 1 of 55, shell 3 of 58, UI 5 of 37 with the old profiles list; each for the reason above.
**Green:** 450 core tests (import and export, backup), 406 shell tests, clippy for both crates; 475 UI tests, `tsc`, ESLint, Prettier. Browser: `recovery.spec.ts` 6 passed, one of them new (restoring from the profiles list of another profile, with axe).
**Not run:** full suites, the app itself, macOS, Windows.
**Tests changed on purpose:** the notice's Rust test goes by the opening instead of the name. The mock's `openProblem` now stays broken after another profile is opened, as in the app.

## For the designer
No new sentences: title, texts and buttons are the recovery screen's. Pictures of the tile, damaged and newer, light and dark: `docs/orchestration/reports/assets/RECOVERY-SEAMS/`.

## Requests to master
- `public-api.txt`: `CollectionHealth.switch_problem`. `ipc.md` and `bindings.ts` are done.
- `RestoreSheet` and the texts by reason moved out of `RecoveryScreen.tsx` into `RestoreSheet.tsx` and `recovery.ts`, because the profiles list uses them too.
