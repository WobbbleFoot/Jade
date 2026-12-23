# Report CHECK-DB-BACKUP — Check Database always keeps a way back
**Agent:** interop-parity · **Branch:** agent/interop-parity/CHECK-DB-BACKUP · **Base:** ff01ab42 · **Plan:** `docs/orchestration/plans/IMPORT-SAFETY-C2-PLAN.md`

## What it does
Check Database said "A backup is made first" and made none. Now, in one hold of the collection:

1. SQLite's integrity check, read only.
2. If the file passes it, a normal forced backup.
3. If that backup fails for anything but a cancel, or the file failed step 1, a raw copy: `backups/unrepaired-<stamp>.db`.
4. Today's check.

| Case | Result |
|---|---|
| Damage that stops a normal backup | Raw copy, then repaired or skipped as before; the panel says where the copy is |
| Neither a backup nor a copy can be written | Refused, nothing repaired; `details.reason = "noCopy"` and a sentence with the cause (disk full, folder not writable, other) |
| The file fails the integrity check | Raw copy only, then the check: rebuilt, or "the database file is damaged" |
| That file can't be copied either | Nothing touched; "the database file is damaged", and why it was left alone |
| `VACUUM` or `REINDEX` fails on a damaged file | "The database file is damaged"; before, the general error |
| Another backup is running | The collection is let go until it is done |
| Cancel before a rebuild | Nothing repaired; a copy already written stays |
| Cancel after a rebuild | Too late: the check finishes and says that the file was rebuilt |
| The closing `VACUUM` or `ANALYZE` fails | The committed repairs are reported as usual |

## The raw copy (`Collection::keep_raw_copy(&self, folder) -> Result<PathBuf>`)
- Copied page by page through SQLite (`copy_to`), never decoded; rows still in the `-wal` are included. Written to a dot-file, synced, then published without replacing anything.
- Kept: the newest copy, the first since the last normal backup, and the oldest of the last 30 days. Backups stamped in the future don't count. The others go only after a new copy is safely written.
- A `-wal`, `-journal` or `-shm` beside a copy belongs to it: kept, counted and removed as one. Siblings without their `.db` are no copy and are cleaned up, so a writer of siblings publishes the `.db` last. The names and the keep rule are only in `backup/raw_copy.rs` (`raw_copies`, `thin_raw_copies`).
- `list_backups`, thinning and restore never see it. Putting one back is done by hand.

## Contract changes
`Collection::keep_raw_copy`, `CheckDatabaseOutput.raw_copy_path`. New in round 1: `CheckDatabaseOutput.no_copy_cause`, `Collection::file_is_intact(&self)`, `Collection::repair_database(&mut self, intact, job)` (`check_database` is the two together), and the problem key `dbcheck.fileRebuilt`. `bindings.ts` is updated.

## Limits
- The integrity check runs once, but neither it nor the raw copy can be interrupted: Cancel takes effect when the running step ends.
- A truncated file doesn't open at all, so Check Database is never reached with one (DAMAGED-WAY-OUT).
- A real full disk was not produced; the errors SQLite and the system give for it are tested.

## Proof
**15 kinds of damage** (`data_safety_raw_copy_keeps_every_kind_of_damage`, on a file collection with the damage still in the `-wal`): for each one the raw copy holds every row of every table exactly as stored, and the check repairs or skips it.

| Damage | Normal backup | Part C alone | Now |
|---|---|---|---|
| Negative interval; non-integer due date; unknown card type | fails | refused | copied, repaired |
| Unreadable deck; unreadable presets | fails | refused | copied, repaired |
| Unreadable note type settings; unreadable template settings | fails | refused | copied, note types skipped, the rest checked |
| Card without a note, note without cards, missing deck, missing template, field count, missing note type, bad config value, duplicate template | works | repaired | repaired |

**Damaged files:** a broken index is copied and rebuilt; a broken table page is copied byte for byte and reported as damaged; a truncated file doesn't open.

**Red:** with part C's rule put back, the five new command tests fail; without the `VACUUM` fix, the broken page gives "database disk image is malformed" as a general error; keeping only the newest copy, or copying the main file without its `-wal`, fails its own test.

## How long the collection is held
200,000 cards, 100,000 notes, 320,000 reviews (52 MiB), release build, one run on 2026-12-23 while other builds were running (load 16 to 21), so slower than on an idle machine: `perf_bench_check_database_hold`.

| Part | Time |
|---|---|
| SQLite's integrity check | 1.5 s |
| Normal backup | 24.5 s |
| Raw copy (instead of the backup) | 0.1 s |
| Repairs, closing `VACUUM` and `ANALYZE` (100,000 cards repaired) | 9.1 s |
| Rebuild (`VACUUM; REINDEX`, damaged file only) | 1.5 s |

An intact file is held for about 35 s in all (about 37 s with the second integrity check that round 1 removed). A damaged one takes about 14 s: check, raw copy, rebuild, check again, repairs. That is a sum of the parts, not measured as one. The backup is 70% of the wait; PERF-BACKUP measured the same backup at 12 to 13 s on a quiet machine.

## Round 1 (review of 2d5ee83a)
| # | Finding | Fix | Red test |
|---|---|---|---|
| 1 | A backup stamped in the future made the first raw copy deletable | Only backups up to now count | `data_safety_a_backup_from_the_future_costs_no_raw_copy` |
| 2 | A cancel could still let the file be rebuilt, and then say nothing was changed | Checked after the copy and before the rebuild; after a rebuild it is too late to cancel | `data_safety_a_cancel_never_hides_a_rebuild` |
| 3 | A failing closing `VACUUM` hid committed repairs | Best effort | `data_safety_a_failing_closing_vacuum_hides_no_repair` |
| 4 | "No problems found" beside a saved copy | Problem key `dbcheck.fileRebuilt`; the normal backup is only mentioned when one was tried | `data_safety_a_broken_index_is_copied_and_rebuilt`; vitest "says that a damaged file was rebuilt" |
| 5 | Any error counted as damage, and the cause was lost | Only `Corrupt` and `NotADatabase` count; `no_copy_cause` | `a_damaged_file_that_cannot_be_copied_is_reported_and_left_alone`; vitest "says why a damaged file was left alone" |
| 6 | Two integrity checks in one hold | `file_is_intact` once, its answer goes to `repair_database` | measured above |
| master | Keep the oldest raw copy of the last 30 days | Keep rule | `data_safety_raw_copies_keep_the_first_and_the_newest` |

## Putting a raw copy back by hand (for the manual)
Say it on screen first: the profile then has the state of the copy, damage included, and everything done since is lost.

1. Quit Jade completely. Check that no window is open and it isn't still syncing.
2. Open the profile's folder: Profiles and Backups › Backups › Show Backups Folder, then one folder up. (That button needs at least one normal backup. Without one, use Show in Folder in Check Database's result.) It has `collection.db` and the folder `backups`.
3. Move these out of the profile's folder, to a new folder on the desktop, and keep them: `collection.db`, and if they are there `collection.db-wal`, `collection.db-shm` and `collection.db-journal`. **All of them:** a `-wal` or `-shm` left behind belongs to the old file and can damage the new one.
4. In `backups`, find `unrepaired-<date>-<time>.db` (the time is UTC). **Copy** it into the profile's folder, don't move it, and name the copy `collection.db`.
5. If `backups` also has a file with the same date and time ending in `.db-wal` or `.db-journal`, copy it too, named `collection.db-wal` or `collection.db-journal`. Never copy a `.db-shm`: SQLite makes a new one.
6. Start Jade and open the profile. Check the decks and a few notes.
7. Don't run Check Database unless you want the same repairs again. To undo all this, quit and put the files from step 3 back the same way.
