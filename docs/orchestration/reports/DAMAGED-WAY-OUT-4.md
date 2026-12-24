# Report DAMAGED-WAY-OUT-4: commit 4 of the plan, a restore with a raw copy
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-4 · **Base:** master/BATCH-266 (5ecf0260a) with ea4a91090 (commit 3) merged in · **Status:** DONE

## Summary
- **`AppState::replace_collection`** makes the safety copy, closes, lets the caller replace the file, and opens the profile again. It holds the slot and the profile's lock the whole time, so a quit and a switch wait and another process is refused (`inUse`). Whatever fails, what is on disk is opened again.
- **The safety copy** is a normal backup. If that can't be made, the collection is closed without a checkpoint and its files are copied byte for byte (true only since FIX1, see there). Without either, nothing is replaced (`noCopy`).
- **`import_colpkg`** with nothing open restores into the profile that failed to open. It returns `{ mediaFiles, rawCopyPath }` (CCR-COLPKG-RESULT).
- **The picked backup is pinned** before anything waits: it gets a second, hidden name (`.restoring-<name>`), and its own name back if a running automatic backup thinned it. A leftover of a cut-off restore is put right when the profile is next opened, under its lock (FIX1).
- **Backups panel:** it no longer makes a backup of its own first. It names a missing safety copy, reads the list again after a failure, and says where a raw copy is ("Show in Folder").

## Import sheet
- With a raw copy it shows that file instead of "the newest backup", which would be of an older state.
- **Wrong number fixed:** "Your collection now has {n} cards" was given the number of restored *media files*. It now says that everything comes from this file (`import.import.replacedBody`).

## Tests
| What | Where |
|---|---|
| Six kinds of damage: restored, copy equals the original bytes, not listed as a backup, opens at the next launch | `commands/import.rs` |
| Open collection with an unreadable page: copied, a change made just before included | same |
| Healthy: a normal backup and no raw copy | same |
| No copy possible, open or not: nothing replaced, `noCopy` | same |
| Bad package; replacing fails after the close: the old collection is open | same |
| A running automatic backup that thins everything: the restore works and the file stays | same |
| Quit, switch and a second process during a restore | `profile/data_safety.rs` |
| A leftover second name, with and without the original | same |
| Panel and sheet texts, the raw copy's button, the list after a failure | `profiles.test.tsx`, `import.test.tsx` |

**Changed on purpose:**
- `profiles.test.tsx`: "backing up first" and "does not restore when the safety backup fails" assumed that the panel makes the backup. The first now checks that it leaves that to the core. The guarantees themselves are the Rust tests above.
- `a_failed_backup_stops_the_import`: a `.colpkg` restore now fails with `noCopy` instead of `backupFailed`, because the raw copy failed too. The sheet has the same words for both, with a test.

**Red:** without the pin, the thinning test fails (the restore finds no file). The other Rust tests need the new API, so they weren't run on the old code; there a restore with nothing open was refused (`NotFound`), and a failed backup stopped the restore.
**Green:** 351 Rust tests (profile, commands, shell, bindings); clippy for core and app clean, all targets. UI: profiles and import tests, `tsc`, ESLint and Prettier on the touched files; the i18n, frame-mount, deep-link and job-id tests ran green before the last edits, which touched only tests.
**Not run:** the full suites, Playwright, the app itself, macOS, Windows.

## FIX1 (review of a2a0f6755)
**Correction: this report was wrong.** It said that the collection is closed without a checkpoint. At a2a0f6755 it was closed with one. I had put the checkpointing `close()` in as a mutation check, the `sed` that should have taken it out failed, and I didn't read its log. So I described the code I had meant, not the code in the commit. No other mutant was left (checked by hand).

| Finding | Now | Red before |
|---|---|---|
| 1. The close wrote into the damaged file, and its failure stopped the raw copy | `close_without_checkpoint`; the copy is tried even if that fails | `closing_for_a_copy_writes_nothing_into_the_collection`, `a_reader_elsewhere_does_not_stop_the_raw_copy` |
| 2. The wrong profile, or one that may be fine, could be replaced | `import_colpkg` takes the profile's name; another one is `otherProfile`. With none open only `missing` and `damaged`, else the stored reason. Both screens name the profile in the question and the result | `a_collection_that_may_be_fine_is_not_replaced`; `only_the_profile_the_user_was_asked_about_is_replaced` needs the new argument |
| 3. Replaced but not opened was reported as "left as they were" | `replacedNotOpened` with `rawCopyPath`, its own sentences, and the windows are told | `a_collection_that_was_replaced_and_does_not_open_says_so` |
| 4. The clean-up job could delete the pin of a running restore | `ProfileStore::tidy`, under the profile's lock, when it is opened | `a_restore_that_was_cut_off_leaves_no_second_name` (rewritten for the new place) |
| 5. A half copy could become a backup | copied to `.pinning-<name>`, synced, renamed; deleted on any error | new function, tested alone |
| Core's half (interop, RESTORE-FIX 880d514e5, contained here) | `undo_interrupted_restore` runs in `lock_profile`, before anything opens or copies the file | `a_restore_cut_off_by_a_crash_costs_no_rows`, `a_restore_after_one_that_was_cut_off_copies_its_rows_too` |
| Missing kinds | broken schema page, broken `col` page, lost `col` row, rows only in the `-wal`: green before too, so they were only missing | none |

**Red runs:** 41 tests, 5 failed; then 25 tests, 2 failed (core's half); all for the reasons above. **Green run:** 377 Rust tests of the shell (profile, commands, shell, bindings), clippy for the shell with all targets. Core's own tests of RESTORE-FIX were not run again. UI: 402 tests (profiles, import, job ids, deep links, gallery, i18n, IPC mock); one look test had to wait for the profile's name and was run again with the profiles tests; `tsc`, ESLint and Prettier on the touched files clean.
**On Windows** a file that another program has open can't be replaced, so there `a_reader_elsewhere…` expects the restore to be refused after the copy. Not run there.
**ipc.md:** the row for `import_colpkg` has the new argument and every reason. The review names `docs/ARCHITECTURE.md:256`; that table is in `docs/contracts/ipc.md:257`, and ARCHITECTURE.md doesn't mention the command.
**Texts for the designer** (mine): `profiles.backups.` `restoreMessage` (now names the profile), `restoredInto`, `notOpened`, `restoredAnyway`, `otherProfile`; `import.import.` `replaceWarning` and `replacedBody` (now name the profile), `replacedNotOpened`, `otherProfile`, `noProfile`.

## Decisions
Owner answers applied: A-FIX-IMPORT-1 (core still verifies the safety copy), A-NAME-JADE, A-BUTTON-TITLE-CASE. Skills loaded: ponytail, red-green-proof, verification-before-completion (earlier in this session).
1. A file is pinned only if it is one of our backups by name and folder; nothing deletes others.
2. The raw-copy toast stays until it is closed: it is the only place that names the file.

## Requests to master
- `ipc.md` and `public-api.txt`: `import_colpkg` returns `RestoreResult`, a new public type (G5 is red until then). `bindings.ts` is regenerated here, because the UI doesn't compile without it.
- FIX1: `public-api.txt` line 756, `import_colpkg` has `profile: String` between `path` and `job_id`.
- Designer: the sentences listed under FIX1.
