# Report RESTORE-FIX — a restore cut off by a power failure, and the sync stamps after a restore
**Agent:** interop-parity · **Branch:** agent/interop-parity/RESTORE-FIX · **Base:** master/BATCH-280 @ 35599bff5 · **Review:** `docs/orchestration/reviews/DAMAGED-WAY-OUT-3-4.md`, 6 and 7

## 6. `import_export::undo_interrupted_restore(col_path: &Path) -> Result<()>`
A restore moves the old `-wal`, `-shm` and `-journal` aside, then renames the new file over the old one. After a crash in between, this puts them back.

- **Where to call it:** in `AppState::lock_profile` (`app/src-tauri/src/profile/state.rs`), right after the lock is taken, with `store.collection_path(name)`. Both ways in go through it: opening a profile, and `replace_collection` with nothing open, which copies the file before it opens anything. No connection may be open on the file.
- **On an error** (`details.reason = "unreadable"`) the collection must not be opened: it would open without those rows. The moved files stay.
- **They stay aside** when the new file has its name already, when the old file was written to after the new one was built (an older build, another program), or when it has a `-wal` or `-journal` of its own by now. Old pages over a newer file would damage it.
- The profile folder is synced before the rename as well as after it, so that the new file can't be on disk beside the old `-wal`.

## 7. `mod` and `scm`
Both are the time of the restore, as in Anki (`check_collection_and_mod_schema`, `package/colpkg/import.rs:59-78`). `usn`, `ls` and `dty` stay the package's, as there. `restored_backup_equals_the_original` said they round-trip; it now checks the two stamps against the time of the restore and compares everything else as before.

## Known limits
- "Written to after" is read from the file times. If the clock was set back before the restore, the old rows stay aside; they are in the safety copy.
- If the rename fails while the app runs and a sibling can't be put back either, it stays aside and is not undone later: the new file is gone by then. The safety copy has the rows.
- The folder syncs do nothing on Windows, and no test can show them: a test can't cut the power.

## Proof
- Touched tests of jade-core, jade-app and jade-testkit: 719 of 719. Clippy on jade-core and jade-app: clean.
- Without the recovery and with the package's kind of old stamps: 5 tests fail.
- Each of the three reasons to leave the siblings aside taken out alone: its test fails.
