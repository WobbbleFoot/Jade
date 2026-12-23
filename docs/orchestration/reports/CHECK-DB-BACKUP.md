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
| That file can't be copied either | Nothing touched, still "the database file is damaged" |
| `VACUUM` or `REINDEX` fails on a damaged file | "The database file is damaged"; before, the general error |
| Another backup is running | The collection is let go until it is done |
| Cancel | No copy, no repair |

## The raw copy (`Collection::keep_raw_copy(&self, folder) -> Result<PathBuf>`)
- Copied page by page through SQLite (`copy_to`), never decoded; rows still in the `-wal` are included. Written to a dot-file, synced, then published without replacing anything.
- The first and the newest copy since the last normal backup are kept. Older ones go only after a new copy is safely written.
- A `-wal`, `-journal` or `-shm` beside a copy belongs to it: kept, counted and removed as one. Siblings without their `.db` are no copy and are cleaned up, so a writer of siblings publishes the `.db` last. The names and the keep rule are only in `backup/raw_copy.rs` (`raw_copies`, `thin_raw_copies`).
- `list_backups`, thinning and restore never see it. Putting one back is done by hand.

## Contract changes
`Collection::keep_raw_copy` and `CheckDatabaseOutput.raw_copy_path` (`rawCopyPath`). `bindings.ts` is updated.

## Limits
- The integrity check runs twice (before the backup and in the check itself), so a large collection takes that much longer. Not measured.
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
