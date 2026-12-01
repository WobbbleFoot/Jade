# Report JADE-RENAME-a R1: review round 1 fixes
**Agent:** platform · **Branch:** agent/platform/JADE-RENAME-a-r1 (final) · **Base:** agent/platform/JADE-RENAME-a @ e106a9d5 · **Findings:** docs/orchestration/plans/JADE-RENAME-a-R1.md
**Status:** DONE

## Summary
- All five findings are fixed in the script (`tools/rename/jade_rename.py`) and its tests. The tree changed only through a re-apply of the script: one file, `docs/self-hosting.md`.
- Unit tests: 54, OK (`python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py'`). Before this round there were 50. Each script change went red first, then green, then red again with the fix reverted, then green.
- Reproduction: the R1 script, run on two `git archive` exports of 41b65f65, gives the same output both times (`diff -r` is empty). That output differs from `git archive HEAD` only in the expected places: `tools/rename`, the two lock files (reordered only, same sorted lines), 22 `cargo fmt` files, the one prettier file (`runner.ts`), and the round-0 report and notes.
- A second `--apply` on the real tree: `changed 0 files … 0 hand edits, 0 file renames`, and it lists no hand-edit no-ops. `--check`: `jade_rename --check: clean`.
- The apply output changed (`docs/self-hosting.md`), so I ran the quick gate on the touched paths: `G0 SKIP · G1 SKIP (no Rust or app paths) · G8 PASS — brand clean · GATES quick: PASS G8`. No cargo build ran this round.

## Per finding
**1. The self-hosting volume recipe could lose data** (hand edit #9). I rewrote the recipe; I did not alias the volume name. Why: the alias (`jade-data: {name: deploy_athena-data}`) would keep the old name in the volume of every new install for good, against the plan's "clean breaks". The new section, "Upgrading from before the rename", now sits under `## Upgrades`, so it follows the plain upgrade text it replaces. It says it replaces the plain upgrade once. The steps:
1. Back up with the old checkout: the old backup job reads the old volume.
2. `docker compose stop server`.
3. `git pull`.
4. `docker compose up --no-start --build server`. Compose creates the new, empty volume itself and does not start the server.
5. Copy with `/from:ro`. The copy refuses a target that is not empty, the same way `restore.sh` refuses a non-empty `/data`.
6. `docker compose up -d server`.
7. `docker compose ps server`: wait for healthy, then sync a client.
8. Keep the old volume until that check passes, then `docker volume rm`.

I tested the refuse-or-copy shell line locally with plain `sh` on temp directories: it copied into an empty target (exit 0) and refused a non-empty one (exit 1). Docker itself was not run. This change is doc text only, so there is no red test. The table tests still check that the new text passes `--check` and stays idempotent.

**2. Deletion hand edits reported a false miss.** Cause (proven): with `new == ""`, the check `not (new and new in text)` is always true, so the edit is listed as missed on every later run. Fix: the table now forbids an empty `new`. The SECURITY_RESEARCHER_HANDOFF edit now carries the words around the deleted clause (`inside the code too since 2026-11-30 (…):` → `inside the code too since 2026-11-30:`), and the output is byte-identical. I left the check on line 303 strict on purpose: treating "old text absent" as "applied" for a deletion would also hide real misses.
- Tests: new `test_the_real_table_reports_no_miss_on_its_own_output`. `test_the_real_table_is_clean_and_well_formed` now also asserts that `new` is not empty.
- Red: `AssertionError: Lists differ: [' (existing crate and path names still re[40 chars]ds)'] != []` and `'' is not true : a deletion must keep context around it` (FAILED, failures=2). With the fix reverted: FAILED (failures=2). Restored: OK.
- End to end: the e106a9d5 script run with `--dry-run` on today's tree prints `hand-edit no-op (text not found): docs/orchestration/handoffs/SECURITY_RESEARCHER_HANDOFF.md: ' (existing crate and path names still read `athena-*` until '`. The R1 script prints no such line.

**3. `--check` skipped binary and non-UTF-8 files.** `scan` now searches their raw bytes for `athena` in any case (the `OLD_BYTES` pattern) and records the hits. `--check` lists each one as `<path>: binary or non-UTF-8 file holds the old name`, except the files in the new `BINARY_ALLOWED` table: `crates/core/src/sync_client/testdata/ca.der` and `leaf.der`, each with a reason. `--apply` still never rewrites such files.
- The report asset is `docs/orchestration/reports/assets/STORAGE-PERF/gate-run2.txt`, 17 hits. It is under the `docs/orchestration/reports/` skip path, which `--check` never reads (text or binary). An allowlist entry for it would never be consulted, so I left it out. The new test proves that a binary file under that skip path is not reported. This differs from the finding's wording; say if you want the entry anyway.
- A scan of today's tree finds exactly 3 binary or non-UTF-8 files with the old name: the two `.der` files and that asset.
- Existing test changed (required by the finding):
  - Before: `test_binary_and_undecodable_files_are_skipped`. After `--apply`, it asserted `self.assertEqual(r.run("--check")[0], 0)`.
  - After: `test_binary_and_undecodable_files_are_left_alone_but_check_reports_them`. Same `--apply` assertions (the bytes stay unchanged). It now asserts that `--check` exits 1 and that its output names both `i/a.png` and `i/b.txt`.
- New test: `test_check_scans_binary_bytes_in_any_case_with_an_explicit_allowlist`. It covers an uppercase `ATHENA` in a binary file (reported), a clean binary file and the two allowlisted `.der` paths (not reported), and a binary file in a skip path (not reported).
- Red: both tests fail with `AssertionError: 0 != 1 : jade_rename --check: clean`. With the fix reverted: both fail again. Restored: OK.
- The allowlist is load-bearing: with the `BINARY_ALLOWED` condition removed, the test fails (`'.der' unexpectedly found …`).

**4. `rename_path` ignored `PROTECTED` and the pragma.** `rename_path` now runs `rename_text(path, path, hand_edits=())`. The path is treated as one line of text, so path-scoped and global protections, the pragma and the case mapping all match the text rule. A mixed-case token still raises `ValueError`.
- Tests: new `test_paths_keep_protected_names_and_the_pragma`. It covers `themes/default.athena-theme`, `fixtures/io.github.wobbblefoot.athena/…` and a path that contains the pragma, all kept. In `athena-ui/io.github.wobbblefoot.athena.json`, the first part is renamed and the protected part is kept. A mixed-case path raises. New `test_a_file_named_after_a_persisted_name_keeps_its_name`: `--apply` keeps the file and its contents, and `--check` is clean.
- Red: 4 subtest failures, for example `'themes/default.jade-theme' is not None` and `'jade-ui/io.github.wobbblefoot.jade.json' != 'jade-ui/io.github.wobbblefoot.athena.json'`, plus a `FileNotFoundError` from the CLI test. With the fix reverted: the same failures and error. Restored: OK.
- The `ValueError` assertion passes before and after the change (a characterisation of behaviour that already existed). It guards the refactor and is not a regression test.
- The real tree is unaffected: it still has the same 2 file renames.

**5. Operator notes.** Three lines in the same new section, each with the pragma where the old name appears:
- Old `athena-*.tar.gz` backups are not pruned by the new rotation; delete them by hand once a `jade-*` backup exists.
- The Prometheus metrics changed from `athena_*` to `jade_*`; update your alerts.
- The sync header is now `X-Jade-Sync-Version`; upgrade the server and every client together, because mixed versions refuse each other with `426` ("Please update"). I checked in `crates/sync-server/src/app.rs:249-262` that a missing header gets a 426.

## Reproduction (R1 script, saved outside the repo)
```
jade_rename --apply: changed 303 files, 1742 replacements (lower 1462, Title 154, UPPER 126), 1 article fixes, 12 hand edits, 2 file renames   (run1)
jade_rename --apply: changed 303 files, 1742 replacements (lower 1462, Title 154, UPPER 126), 1 article fixes, 12 hand edits, 2 file renames   (run2)
TWO RUNS: diff -r EMPTY
diff -rq run1 head(8a6ce849): 28 entries =
  tools/rename (only in head); Cargo.lock, crates/core/fuzz/Cargo.lock (sorted lines equal);
  app/src/features/study/custom-scheduling/runner.ts (prettier); 22 cargo-fmt .rs files (same list as round 0);
  docs/orchestration/reports/JADE-RENAME-a.md (only in head) and docs/orchestration/notes/platform.md (round-0 notes, additions only)
```
Before the re-apply commit, the same diff also listed `docs/self-hosting.md`. That file was copied from run1 in `8a6ce849`. The `--report` hand-edit and binary lines on the real tree: `files scanned: 3168 (binary 481, undecodable 0)`, `hand edits: 0 applied of 12`, `file renames: 0`.

## Commits (on e106a9d5)
1. `447cae7a` fix(rename): the deletion hand edit keeps context, so a later run reports no false miss (finding 2)
2. `2ecbb477` fix(rename): `--check` reports binary and non-UTF-8 files that hold the old name (finding 3)
3. `c07ee07d` fix(rename): path renames honour the protected names and the pragma (finding 4)
4. `9ec3b437` fix(rename): a self-hosting upgrade recipe that keeps the data, and operator notes (findings 1 and 5)
5. `8a6ce849` chore: re-apply the Jade rename with the R1 script (`docs/self-hosting.md` only)
6. This report and the notes.

## Decisions & assumptions
- Finding 1: I rewrote the recipe rather than aliasing the volume name (see above).
- Finding 2: I fixed this in the table rather than loosening the check (see above).
- Finding 3: no allowlist entry for the report asset, because the skip path already covers it (tested).
- Finding 4: a path is renamed as one line, so the pragma applies to a path only if the path itself contains it. That is the literal reading of "the pragma" for paths.
- **Slip, already fixed:** my `python3 -I -c` import of the script (without `-B`) left `tools/rename/__pycache__/…pyc`, and `git add tools/rename` committed it in `a112d2bf`. I removed it with `git commit --amend` (the result is `9ec3b437`) before any other commit was built on it. I did not use `reset --hard` or `branch -D`. The `.gitignore` request from round 0 (`__pycache__/`) still stands.
- Skills loaded: `tdd`, `red-green-proof`, `verification-before-completion`, `ponytail`, `ponytail-review` (run on the diff; the findings are below) and `tauri-v2` (the platform "Always" set; it does not apply to a stdlib Python script).
- Owner answers: A-NAME-JADE and its amendments (the rename, clean breaks); A-OWNER-2130 as the dispatch gives it.

## ponytail-review of my diff (e106a9d5..HEAD)
Verdict: ship. Only "nice to have" items, none changed:
1. `scan` reads each binary file twice (once to sniff it, once to search the bytes). 481 files, well under a second. It could return the bytes from `read_text`.
2. `--report` does not list binary hits; only `--check` does.
3. A stale `BINARY_ALLOWED` entry (for example, if a certificate is regenerated without the name) is not flagged.

## Not done / risks
- Docker was not run: the recipe is checked by reading the compose file and `restore.sh` and by running its shell line in `sh`. The recipe does not remove the old image (`athena-sync-server:local`); it is harmless and can be pruned with `docker image prune`.
- `S3_BUCKET` was checked: it is required and set by the operator, so existing installs keep their own bucket. The `jade` value is only an example in the docs.
- Not run: nextest and Vitest. No Rust or app file changed this round, and G0/G1 skip for these paths.
