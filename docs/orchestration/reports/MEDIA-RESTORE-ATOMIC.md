# Report MEDIA-RESTORE-ATOMIC — atomic media writes in a `.colpkg` restore
**Agent:** interop-parity · **Branch:** agent/interop-parity/MEDIA-RESTORE-ATOMIC · **Head (code):** 3413c7fb · **Base:** main@de3a45b6
**Status:** DONE

## Summary
- Bug (Proven): `restore_media` wrote each file in place (`std::fs::write`, colpkg.rs:267-269 on base). A failed or killed restore left a truncated file under the real name, and media check then lists it as a normal file.
- Fix: `write_restored_media` writes to `TempFile::create_in(media_folder, ".athena-tmp")`, closes the handle, then `TempFile::persist(target, false)` renames it over the target, as Anki does (anki-ref `rslib/src/import_export/package/colpkg/import.rs:127-135`, `rslib/io/src/lib.rs:255-284`). On error the temp is removed and the target is untouched. No per-file fsync (master decision 1); one best-effort fsync of the media folder after the loop on Unix.
- `package/tempfile.rs`: `TEMP_PREFIX`, `MEDIA_TEMP_SUFFIX`, `is_restore_media_temp` (exact `.athena-import-<16 lower-case hex>.athena-tmp`), `TempFile::persist(self, target, sync)`. `Drop` now returns early on an emptied path (after persist).
- `sweep_media_temps`: at the start of `restore_media`, removes regular files (not directories or symlinks) with that exact name. No age threshold; the code comment says why (restore is exclusive).
- Unchanged-content skip kept. Legacy `.athena-*` temp names kept (media check skips `*.athena-tmp`; backup `sweep_stale` keys on `.athena-import-`; JADE-RENAME owns the rename).
- ANKI_ANALYSIS §20.1: one bullet records Anki's behaviour and Jade's match.
- "Done when": no partial file under a final name after a failed restore ✔ (tests 1, 2); a killed restore's temps are cleaned on the next restore ✔ (test 3); lookalikes kept ✔ (test 4); identical-file skip and normal replace kept ✔ (test 5).
- Quick gates: G0 PASS (after fix 3413c7fb), G8 PASS, G1 1535/1537 with 2 load-timing failures in `storage::checkpoint_data_safety` (unrelated; 37/37 on re-run). Output below.

Commits:
- `8cab1ee1` test(import): media write fault seam (behaviour-neutral: `fs::write` becomes `File::create` + `write_all` behind `write_restored_media`, plus a `#[cfg(test)]` one-shot hook `colpkg::fail_after`; helpers in `colpkg_media_name_tests.rs` made `pub(super)`).
- `82a15b34` fix(import): write restored .colpkg media atomically (+ tests, ANKI_ANALYSIS line).
- `3413c7fb` fix(import): keep new legacy-name lookalikes out of the rename check (G0).

## Red-green-proof
Cause: **Proven** (read `colpkg.rs:267-269` on base; the red runs below show the partial file).

Red on base (seam commit only, new tests added), `cargo nextest run -p jade-core colpkg_atomic`: 3 passed, 3 failed:
```
a_media_write_that_fails_leaves_no_file_under_the_new_name   colpkg_atomic_tests.rs:50
  left: {"new.png": [110, 110, 110, 110, 110, 110, 110, 110, 110, 110]}   right: {}
a_media_write_that_fails_over_an_existing_file_keeps_the_old_bytes   :68
  left: {"pic.png": [110, 110, 110]}   right: {"pic.png": [111, 108, 100, 32, 112, ...]}  ("old picture bytes")
a_restore_sweeps_temp_files_left_by_a_killed_restore   :83
  left: {".athena-import-0123456789abcdef.athena-tmp": [104, 97, 108, 102, ...], "a.png": [97]}   right: {"a.png": [97]}
```
Green with the fix: `cargo nextest run -p jade-core colpkg tempfile` 22/22 passed; `import_export` 144/144; all of jade-core `1134 tests run: 1134 passed (1 slow), 4 skipped`.

Revert-red: `colpkg.rs` reset to the seam commit (tempfile.rs additions kept), same command: `6 tests run: 3 passed, 3 failed` with the same three failures and the same left/right values as above. Fix restored from a copy, then green again (`import_export` 144/144).

## Tests added
| Test / suite | What it proves | Kind | RULE / doc § |
|---|---|---|---|
| `colpkg_atomic_tests::a_media_write_that_fails_leaves_no_file_under_the_new_name` (Latest + Legacy) | write fails after 10 bytes: no `new.png`, no temp left | behavioural, red on base | §20.1 |
| `…::a_media_write_that_fails_over_an_existing_file_keeps_the_old_bytes` | write fails after 3 bytes: old `pic.png` bytes intact | behavioural, red on base | §20.1 |
| `…::a_restore_sweeps_temp_files_left_by_a_killed_restore` | a planted exact-name temp is removed by the next restore | behavioural, red on base | §20.1 |
| `…::the_sweep_keeps_files_that_only_look_like_restore_temps` | upper-case/15/17-digit hex, no dot, other suffixes, a user `*.athena-tmp`, a directory and (Unix) a symlink with the exact name all survive; the symlink target survives | guard (green on base too) | — |
| `…::an_identical_media_file_is_not_rewritten_and_a_changed_one_is_replaced` | identical file keeps its inode (Unix), changed one gets the new bytes | kept behaviour | — |
| `…::a_restored_media_file_is_complete_after_a_failed_earlier_attempt` | a restore after a failed one writes the whole file | kept behaviour | — |
| `package::tempfile::tests::a_restore_media_temp_name_is_recognised_exactly` | `create_in` names match; 8 lookalikes do not | unit | — |
| `…::persist_replaces_the_target_and_leaves_no_temp` | sync false and true: target replaced, only one file in the dir | unit | — |
| `…::a_failed_persist_removes_the_temp_and_keeps_the_target` | rename over a non-empty directory fails: temp gone, target intact | unit | — |

## Decisions & assumptions
Owner answers applied: A-Q6 (errors name no card content: the injected and rename errors are plain io errors with no file name added), A-NAME-JADE (legacy `.athena-*` temp names kept, only JADE-RENAME renames them), A-ANKI-REF (Anki paths quoted from `tools/parity/anki-ref/`), A-P16.01 (no new dependency, no release surface touched).
Skills loaded: tdd, red-green-proof, m13-domain-error, codebase-design, domain-modeling.

1. **fsync (master decision 1):** media files are persisted with `sync = false`, as Anki's `atomic_rename(tempfile, path, false)`. One best-effort `sync_all` of the media folder after the loop on Unix (errors ignored). The proven guarantee is "no partial file under a final name after a failed or killed restore"; after a power loss a renamed file's data may still be lost, as in Anki. For OPEN_QUESTIONS.
2. **Sweep without an age threshold (decision 2):** safe because a restore is exclusive (collection closed, profile held). Comment in `sweep_media_temps`. Errors are ignored (a leftover is harmless; media check skips `*.athena-tmp`).
3. **A package media file literally named like the temp pattern (decision 3):** accepted. Such a name would be written to the folder and swept by the next restore. Recorded here.
4. **Windows:** `std::fs::rename` replaces an existing target; the write handle is dropped before `persist` because Windows cannot rename an open file. A sharing violation (file open in another program) becomes an io `AppError`, the temp is removed and the old file stays. Not run on Windows here (CI will).
5. `persist` keeps the `sync` parameter for a later collection-path caller; with `sync = true` it reopens the temp for write and `sync_all`s it (covered by the unit test).
6. `TempFile::persist` empties `self.path`; `Drop` now returns early on an empty path. Without that guard, Drop would try to delete `-wal`/`-shm`/`-journal` relative to the cwd.
7. History note: the seam commit `8cab1ee1` on its own trips clippy `items_after_test_module` (the `#[cfg(test)] mod fail_after` sat mid-file); `82a15b34` moves it to the end of the file and the branch head is clippy-clean. Squash if the master wants every commit clippy-clean.

## Requests to master
- Dependencies: none. CCRs: none.
- Follow-ups (already queued by the master): the collection rename in `restore_colpkg` (colpkg.rs:56) has no directory fsync; media check deleting stray `.athena-tmp` files and a unique temp name + fsync for apkg `write_atomically` (core-storage).

## Risks noticed
- STORAGE-FD-LOCKS (backup/job.rs) is in review; this step does not touch that file. Its `sweep_stale` deletes `.athena-import-*` files in the folders it sweeps; the media folder is not one of them as far as I read, so the two sweeps do not overlap.

## Gate output
Run 1 (head 82a15b34), `TMPDIR=$PWD/.claude/tmp tools/gates/run.sh --level quick --paths "<6 changed files>"`:
```
G0 FAIL — jade_rename --check (507s)
  jade_rename --check: 5 place(s) still hold the old name
  crates/core/src/import_export/colpkg_atomic_tests.rs:94, :97; package/tempfile.rs:111, :113, :13
G1 FAIL — cargo nextest (376s)   [environment: .claude/tmp did not exist, so mktemp and the linker failed:
  "clang: error: unable to make temporary file: No such file or directory"]
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (34s)
GATES quick: PASS G8 · SKIP — · FAIL G0 G1 (917s)
```
G0 was real: a new doc comment said `athena`, and two test lookalikes ("athena-import-…" without the dot, ".athena-tmpx") are outside the persisted-name allowlist. Fixed in `3413c7fb` (comment reworded; the two lookalike lines carry `// jade-rename: legacy`). `python3 -I tools/rename/jade_rename.py --check` then printed `jade_rename --check: clean`.

Run 2 (head 3413c7fb, `.claude/tmp` created), same command:
```
G0 PASS — rust rename (349s)
G1 FAIL — cargo nextest (1268s)
  Summary [ 659.459s] 1537 tests run: 1535 passed (18 slow), 2 failed, 4 skipped
  FAIL jade-core storage::checkpoint_data_safety::a_full_upload_during_a_pass_pauses_it_instead_of_failing_busy
       (checkpoint_data_safety.rs:1075: AppError { kind: Db, message: "collection busy; try again" })
  FAIL jade-core storage::checkpoint_data_safety::a_pinning_reader_does_not_block_the_pass_or_the_writer
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (16s)
GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (1633s)
```
The two G1 failures are timing tests in `storage/` (not touched by this step), run at load average 31 (`uptime`: 31.61, 28.43, 23.85). Re-run alone right after: `cargo nextest run -p jade-core checkpoint_data_safety` → `37 tests run: 37 passed`. Earlier full `cargo nextest run -p jade-core` on 82a15b34: `1134 tests run: 1134 passed (1 slow), 4 skipped`. I did not get a fully green quick gate in one run; the master's gate run decides.
