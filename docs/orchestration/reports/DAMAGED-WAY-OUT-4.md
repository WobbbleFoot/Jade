# Report DAMAGED-WAY-OUT-4: commit 4 of the plan, a restore with a raw copy
**Agent:** platform · **Branch:** agent/platform/DAMAGED-WAY-OUT-4 · **Base:** master/BATCH-266 (5ecf0260a) with ea4a91090 (commit 3) merged in · **Status:** DONE

## Summary
- **`AppState::replace_collection`** makes the safety copy, closes, lets the caller replace the file, and opens the profile again. It holds the slot and the profile's lock the whole time, so a quit and a switch wait and another process is refused (`inUse`). Whatever fails, what is on disk is opened again.
- **The safety copy** is a normal backup. If that can't be made, the collection is closed without a checkpoint and its files are copied byte for byte. Without either, nothing is replaced (`noCopy`).
- **`import_colpkg`** with nothing open restores into the profile that failed to open. It returns `{ mediaFiles, rawCopyPath }` (CCR-COLPKG-RESULT).
- **The picked backup is pinned** before anything waits: it gets a second, hidden name (`.restoring-<name>`), and its own name back if a running automatic backup thinned it. A leftover of a cut-off restore is put right at the next start.
- **Backups panel:** it no longer makes a backup of its own first. It names a missing safety copy, reads the list again after a failure, and says where a raw copy is ("Show in Folder").

## Import sheet
- With a raw copy it shows that file instead of "the newest backup", which would be of an older state.
- **Wrong number fixed:** "Your collection now has {n} cards" was given the number of restored *media files*. It now says "Everything in this profile now comes from this file." (`import.import.replacedBody`). New words, so the designer should see them.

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
**Not proven by a test:** that the damaged file gets no checkpoint when it is closed. The failed backup has usually written the `-wal` into the file before that, as any running session does.
**Not run:** the full suites, Playwright, the app itself, macOS, Windows.

## Decisions
Owner answers applied: A-FIX-IMPORT-1 (core still verifies the safety copy), A-NAME-JADE, A-BUTTON-TITLE-CASE. Skills loaded: ponytail, red-green-proof, verification-before-completion (earlier in this session).
1. A file is pinned only if it is one of our backups by name and folder; nothing deletes others.
2. The raw-copy toast stays until it is closed: it is the only place that names the file.

## Requests to master
- `ipc.md` and `public-api.txt`: `import_colpkg` returns `RestoreResult`, a new public type (G5 is red until then). `bindings.ts` is regenerated here, because the UI doesn't compile without it.
- Designer: the sentence in the import sheet.
