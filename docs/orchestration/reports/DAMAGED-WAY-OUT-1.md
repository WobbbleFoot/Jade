# Report DAMAGED-WAY-OUT-1: commits 1 and 2 of the plan
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-1 · **Base:** origin/main 759db5ec5
**Commits:** 67e1a84a1 (part A), then the commit that holds this report (part C) · **Status:** DONE

## Summary
- **A.** A profile that was used never gets a new collection in place of a missing, 0-byte or table-less file. A refused file keeps every byte, and so do its `-wal` and `-journal`. A new profile and the first run still open.
- **C.** The target opens before the current profile closes, so a failed switch leaves the current one open and announces nothing. A failed backup, close or index write no longer stops a switch, a rename or a quit; it is logged.
- Same tests, three states: before 13 red; with commit 1 only the 7 tests of part C red; with both all green.

## Red and green per kind (all refused now, files byte-identical)
| Damage | Before | Reason now |
|---|---|---|
| Missing, 0 bytes, 0 bytes or missing with a `-wal` | opened as a new collection; `-wal` deleted | missing |
| No tables (copied without its `-wal`) | not run on old code (needs the new `create`) | missing |
| Zeroed header, schema page, `col` page, no `app_meta` | refused, but `-wal` written into the file and deleted | damaged |
| Notes page broken while a migration is due | the same | damaged |
| Lost `col` row | opened and seeded over | damaged |
| Text file, truncated to half | refused, no reason given | damaged |
| Another program's database | refused, header changed | damaged |
| `-journal` beside a damaged file | played back or deleted | damaged |
| Newer app or newer schema | refused, `-wal` written and deleted | newer |
| Open in another process | refused, no reason given | inUse |

A full disk, an unwritable file and SQLite I/O errors are `unreadable` (checked by error code only).

## What the user sees with only these two commits (read in the code, not run in the app)
- **Damaged, newer, in use:** as today: Today and Decks say "Couldn't load your decks". Better, because the files survive.
- **Missing or empty:** the same screen instead of the welcome of a new, empty collection. The data is safer. The way out inside the app is **worse until commits 4 and 5**: Backups needs an open profile, Try Again only asks for the decks again, and "Your collection is safe" is wrong here.
- **Lost `col` row:** the same screen instead of a collection with reset settings. Safer, but the user loses access until commit 5.
- **Way out meanwhile:** Switch Profile… (Mod+Shift+P), New Profile, Open, then Import the newest `backups/backup-*.colpkg` of the old profile. Its media stays in the old folder.
- **Broken notes page:** opens as today. Switching away used to end with nothing open; now it works. Nothing says that backups fail until commit 6.
- The profile that failed can't be deleted or renamed until another one is open ("That didn't work. Nothing was changed.").

## Decisions
Owner answers applied: A-NAME-JADE, A-FIX-IMPORT-1 (restore guard unchanged). Skills loaded: ponytail, red-green-proof, verification-before-completion.
1. Not built from the plan: a header check without SQLite. SQLite refuses a bad header without writing, and the `-wal` can repair a header cut off by a crash during a checkpoint (test).
2. Added: a file with a `-journal` is tried on a copy first; `create` and `rename` drop a stale "opened" stamp, or a re-created profile would be refused; a refused new name no longer closes the profile (Undo survives); a failed case-only rename puts the folder back.
3. `lib.rs` needed no change.

## Limits
- Truncated **with** a `-wal`, the file still opens, because SQLite takes the size from the `-wal`. It should then behave like a broken notes page: backups fail and old ones stay. Not tested.
- A refused file that isn't in WAL mode can get a changed header if only a later step refuses it (a due migration, the decks table). Only another program leaves a collection in that mode.
- CLI and sync server still create a missing collection (default `create(true)`).

## Tests
Added: 12 in `profile/data_safety.rs`, 5 in `storage/open_data_safety.rs`, 1 in `storage/sqlite.rs`. No existing test changed.
Green on the final code: 249 (storage, profile, commands::profiles) and 890 (backup, import, sync client, dbcheck, undo, commands, shell). Clippy for both crates, all targets: clean. Sync server full, upload, download: 28, run with the final core code.
Not run: the full suites, UI tests, the app itself, macOS, Windows, commit 1 alone under clippy.
Trial merges with OPTIONS-WINDOW b and f, FRESH-SCREENS, BACKUP-SETTINGS, CHECK-DB-BACKUP and today's origin/main have no text conflicts; the merged code was not built.

## Requests to master
- Contract: `CollectionBuilder::create(self, bool) -> Self` in `core-api.md` and `public-api.txt`. **G5 stays red until the snapshot is regenerated** (one added line).
- `ipc.md`: errors of `profiles_open` have `details.reason` = `missing | damaged | inUse | newer | unreadable`. No binding changes.
- ADR-0007: the state now guards a slot (open profile, name of the failed one). ADR-0008: a refused collection file is never written to.
- Commit 5: replace "Your collection is safe" when nothing is open.
