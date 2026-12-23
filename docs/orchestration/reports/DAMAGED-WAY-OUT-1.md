# Report DAMAGED-WAY-OUT-1: commits 1 and 2 of the plan, and FIX1
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-1 · **Base:** origin/main 759db5ec5, 1e85494ad merged in before FIX1
**Commits:** 67e1a84a1 (part A), 014f0ecba (part C), FIX1 (the commit that holds this text) · **Status:** DONE

## Summary
- **A.** A used profile never gets a new collection in place of a missing, 0-byte or table-less file. A refused file keeps every byte, and so do its `-wal` and `-journal`. A new profile and the first run still open.
- **C.** The target opens before the current profile closes, so a failed switch leaves the current one open and announces nothing. A failed backup or close no longer stops a switch, a rename or a quit; it is logged.

## Red and green per kind (all refused now, files byte-identical)
| Damage | Before | Reason now |
|---|---|---|
| Missing or 0 bytes, with or without a `-wal`; no tables (only read, not run on old code) | opened as a new collection | missing |
| Zeroed header, schema page, `col` page, no `app_meta`, notes page with a migration due | refused, but `-wal` written into the file and deleted | damaged |
| Lost `col` row | opened and seeded over | damaged |
| Text file, truncated to half | refused, no reason given | damaged |
| Truncated to half with a `-wal` (FIX1) | opened | damaged |
| Another program's database; a `-journal` beside a damaged file | header changed; journal played back or deleted | damaged |
| Newer app or schema; open in another process | refused, no reason given | newer; inUse |

## FIX1: the review's findings
1. **CLI:** `info`, `dump` and `sql` refuse an empty file and leave it empty. Red: they answered and seeded it.
2. **New collection:** it is checkpointed into the main file before the profile is recorded as used. Red: the main file alone was `missing`.
3. **Reasons:** `get_meta`, `set_meta`, `has_foreign_tables` and the Default deck check name a busy file. Red: no reason. Seeding and the stock note types are `unreadable` when they fail; no test was red for those two.
4. **Restore:** if the collection can't be closed, the profile opens again and the error is returned. Red: nothing was open. The test waits for SQLite's 5 s busy timeout.
5. **Delete:** under the slot the folder only gets a hidden name (`.removed-<n>`) and leaves the index; it is deleted after that. `lib.rs` finishes cut-off deletes in the background at the next start. That the slot is free during the delete is by reading, not tested.
6. **Folder gone:** a launch whose last used profile has no folder fails as `missing` and keeps the stamp, also when other profiles exist. Only New Profile with that name drops the stamp.
7. **Trial copies:** old `collection.db.check-*` folders go when the profile opens, under its lock.
8. **Full download:** an empty download is refused as damaged. `CollectionBuilder::build` names the exception for a file that isn't in WAL mode.
9. **Truncated with a `-wal`:** it opened. A cheap check refuses it now: the page count against the file size plus the committed `-wal` frames. Without the check the test is red. **Limit:** a file that lost no more pages than the `-wal` has frames (plus one) still opens, and fails when a lost page is read.

**Tests changed on purpose:** `a_new_profile_still_opens` no longer expects a launch to make a used profile anew; the user creates it. `an_unwritable_index_does_not_close_the_profile` now expects the rename to be undone, because by item 6 the next launch would look for the old name.

## What the user sees with only these commits (read in the code, not run in the app)
- **Damaged, newer, in use:** "Couldn't load your decks", as before. Better, because the files survive.
- **Missing, empty or folder gone:** the same screen instead of a new, empty collection. Safer, but the way out inside the app is **worse until commits 4 and 5**: Backups needs an open profile, and "Your collection is safe" is wrong here.
- **Way out meanwhile:** Switch Profile…, New Profile…, Open, then Import the newest `backups/backup-*.colpkg` of the old profile. Its media stays in the old folder.

## Decisions
Owner answers applied: A-NAME-JADE, A-FIX-IMPORT-1 (restore guard unchanged). Skills loaded: ponytail, red-green-proof, verification-before-completion.
Not built from the plan: a header check without SQLite. SQLite refuses a bad header without writing, and a `-wal` can repair one cut off by a crash (test).

## Requests to master
- `core-api.md` and `public-api.txt`: `CollectionBuilder::create(self, bool) -> Self`. **G5 stays red until the snapshot is regenerated.** FIX1 adds nothing public to core.
- `ipc.md`: errors of `profiles_open` have `details.reason` = `missing | damaged | inUse | newer | unreadable`. No binding changes.
- ADR-0007: the state guards a slot (open profile, name of the failed one). ADR-0008: a refused collection file is never written to.
- The sync server still re-creates a user's lost collection file on the next request.
