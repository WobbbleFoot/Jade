# Report DAMAGED-WAY-OUT-3 — part B in core
**Agent:** interop-parity · **Branch:** agent/interop-parity/DAMAGED-WAY-OUT-3 · **Base:** master/BATCH-265 @ 8267e7818 · **Plan:** `docs/orchestration/plans/DAMAGED-WAY-OUT-PLAN.md`, commit 3

## 1. A copy of a closed file: `backup::keep_closed_copy(col_path, folder, now) -> Result<Option<PathBuf>>`
- Byte for byte, for a file SQLite can't open: `unrepaired-<stamp>.db`, with its `-wal` and `-journal` when they hold anything. Each file is written under a dot-name, synced and compared with the source before any gets its name.
- The `.db` is published last. A crash before that leaves only siblings, which are no copy and go with the next one.
- A missing file with a `-wal` is copied as an empty `.db` with it. `None`: nothing there at all.
- It takes `now`, which the plan's signature lacked: core takes no time of its own. The keep rule and the errors (`noCopy`) are those of `keep_raw_copy`.

## 2. `Collection::close_without_checkpoint(self) -> Result<()>`
A normal close checkpoints the `-wal` into the damaged file and deletes it, before anything has copied it. This one leaves the file and its `-wal` as they are. Call it first, then `keep_closed_copy`, with the profile lock held.

## 3. Restore
- `verify_fresh_backup` also accepts a raw copy: named as one, a regular file, written in this run, and empty only if the collection is. Everything else is refused as before.
- A missing collection file with rows left beside it now needs a safety copy too. A collection path that can't be read is refused; before, it counted as missing.
- The old `-wal`, `-shm` and `-journal` are moved aside, not deleted, and come back if the final rename fails.

## The file the user picked (BACKUP-SETTINGS round 2)
It belongs in commit 4: the file has to be pinned at the start of `restore_colpkg` in `commands/import.rs`, before the forced backup waits for a running one. Core's `import_colpkg` starts after that.
**Trap:** don't name the pin `.athena-backup-*` or `.athena-import-*`. A hard link keeps the old modified time, and the next backup deletes such files once they are an hour old, so the forced backup itself would delete the pin.

## Contracts (for the master to record)
New and public: `backup::keep_closed_copy`, `Collection::close_without_checkpoint`. `import_colpkg` keeps its signature; its `backup` may now be a raw copy.

## Proof
Touched tests of jade-core, jade-app and jade-testkit: 467 of 467. Two sets of breaks, each run against the same tests:
- Old siblings deleted instead of put back, any fresh raw copy accepted, a missing file with rows beside it not protected, the `.db` published first, a normal close: 5 tests fail.
- Raw copies not accepted for a restore, `-wal` and `-journal` not copied: 6 tests fail.
