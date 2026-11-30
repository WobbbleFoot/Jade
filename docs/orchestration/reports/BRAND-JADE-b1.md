# Report BRAND-JADE-b1 — app-id data-folder migration engine (tested, NOT wired)
**Agent:** platform · **Branch:** agent/platform/BRAND-JADE-b1 · **Head:** see `git log` (report commit on top of the feat commit) · **Base:** main@989bac73 (already at the base; no fast-forward needed)
**Status:** DONE

## Summary
- `app/src-tauri/src/profile/migrate.rs` is a pure engine. It is not called by anything. `lib.rs`, `brand.rs` APP_ID, `tauri.conf.json` and every manifest are unchanged, so the app id is still `io.github.wobbblefoot.athena`. `profile/mod.rs` gains one `pub mod migrate;` with a temporary `#[allow(dead_code)]` for b2 to drop.
- API: `roots(os, base_dirs, new_id) -> Vec<Root>` (per-OS derivation, empty when `new_id` equals the previous id), `migrate(os, base, new_id, clock, &Hooks)` and `migrate_roots(roots, clock, &Hooks)`. It returns `Report` of `Absent | BothExist | Migrated{files,bytes,skipped,warnings} | Failed(AppError)` per root, or `Err(AppError)` with `details {oldPath, step}` for the startup dialog. `BaseDirs::from_system()` and `Os::current()` read the environment only. `Hooks { integrity, before_commit }` are the injection points: `Hooks::core()` uses `core_integrity_check`, and `before_commit` is where b2 puts the keychain re-key.
- Order: per root, stage and verify all roots first (lock, copy to `<new>.migrating`, verify, integrity). Then `before_commit` runs once. Then each root gets its marker and an atomic rename. A failure before the commit phase removes every staging folder; the old data is never touched and the new folder stays absent. The previous id is a private const (answer 6).
- Never deletes old data (answer 2). The only deletes are the engine's own `<new>.migrating` folders (stale ones and failed ones); `remove_path` is only given paths from `staging_path()`.
- Source/test split: `migrate.rs` 788 lines (of which ~110 module and item docs), `migrate/tests.rs` 1,102 lines, `profile/mod.rs` +3. Total +1,893, so over the ~600 expected, mostly tests (rustfmt expanded both files).
- Tests red first: 40 of 43 failed against the stub (the 3 that passed were the vacuous "same id is a no-op", "current OS" and "damaged file does not pass the check"). Then green, 43/43.
- Done-when evidence: tests 1–11 below, plus the data-safety snapshot. Every migrate-level test goes through `World::run_roots`, which takes a snapshot of the whole temp tree before and after. It asserts that no path was deleted or changed (bytes plus unix mode), and that nothing under an old root was added, removed or modified.
- Quick gates: `G0 PASS — rust (72s)`, `G1 PASS — rust 214 (5s)`, `G8 PASS — brand clean · Rust licences ok (1s)`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (78s)`. `just check-fast`: OK (214 tests run, 214 passed, includes `tauri_conf_matches_brand` and `bindings_are_up_to_date`; unchanged).
- TOOLING-2 first proof. `tools/agent-target.sh platform` printed: `agent-target: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/agent-a3fce67b52f11dc0b builds into /home/wobbblefoot/.cache/athena-target/platform`. The directory already existed (created 07:53–07:58 today by an earlier platform worktree, 2.5 GB, `debug/` present), and the first `cargo test` here linked against it. I did not time a cold build for comparison, and I never set `CARGO_TARGET_DIR`. So: reused, yes; the speed-up is not measured.

## Tests added (`app/src-tauri/src/profile/migrate/tests.rs`, 43 tests, temp dirs only)
| Test | What it proves | Doc § |
|---|---|---|
| t01 fresh install touches nothing; same id gives no roots | absent old: no folder, no staging; the engine is a no-op until the id changes | plan Part b |
| t02 old-only is copied, verified, marked; old stays | full tree equals old minus lock files; counts 8 files / 54,471 bytes; marker; no staging left; old complete incl. lock files | plan b.3-7 |
| t02 marker; second run; lock released | marker fields (version, fromId, from, kind, migratedAt from the injected clock, files, bytes, skipped, warnings); second run is `BothExist`, snapshot identical; the shared lock is dropped | |
| t03 new present (non-empty, empty, dangling symlink) | neither side touched; roots are independent (config still migrated) | plan Part b |
| t04 locked old profile | `Conflict`, "close the previous version", details `oldPath`; new absent; no staging | plan b.2 |
| t05 lock/shm skipped, WAL copied; symlink and socket skipped and never followed; modes | reasons in the marker; a link target outside is untouched; 0600 stays 0600; a 0444 source becomes owner-writable; the old file keeps 0444 | plan b.3 |
| t06 stale staging wiped | a leftover `<new>.migrating` is removed and never merged | plan b.1 |
| t07 verify (missing, extra, size, one flipped byte in a SQLite file, flipped WAL byte, faithful copy) | each corruption is an `Io` error naming the file; a faithful copy gives no warnings | plan b.4 |
| t08 integrity: staged collection only; `Ok(false)` and `Err` | only `collection.db`, only the staged path, never a webview SQLite file; a failure on a byte-identical copy is a marker warning, not a block | master answer 3 |
| t09 hook failure, order, no call when nothing staged, error details, unreadable source file | staging removed, nothing committed; the hook runs once, after staging and before any commit; details have `oldPath` and `step`; an unreadable file aborts at `copy` (skips itself if run as root) | plan "Failures" |
| t10 roots per OS (Linux, macOS, Windows), essential/dedupe invariants, `Os::current` | derivation incl. the macOS WebKit `WebsiteData` root and the Windows Local root; only Data is essential; no root repeats | plan "Roots per OS" |
| t11 best-effort failure; essential failure; later essential failure; new folder that cannot be created | `Failed` outcome and data still migrated; `Err` with the old path and nothing committed; an earlier staged root is not committed when a later essential root fails | plan "Failures" |
| t12 core integrity check on a real collection, on a damaged file, and a real collection through `migrate` | the check runs on a scratch copy next to the db and leaves the folder byte-identical; the new collection opens; a damaged file is a warning | master answer 3 |
| scan tests | sizes, dirs, locks collected; a missing or non-folder root is an error, not an empty tree | |

Red-green-revert proof (the migrate engine mutated one behaviour at a time, tests re-run, file restored; all went red):
| Mutation | Tests that failed |
|---|---|
| byte comparison disabled | t07 flipped SQLite byte, t07 flipped WAL byte |
| ignore an existing new folder | t02 second run, t03 x3 |
| keep staging after a failure | t09 unreadable source |
| no shared lock | t04 |
| lock files copied | scan, t02 x2, t04, t05 |
| follow symlinks | t05 symlinks/special |
| no owner-writable fix | t05 modes |
| integrity run on the old file | t08 staged-only |
| no cleanup when an essential root fails | t11 later essential failure |
| no cleanup when the hook fails | t09 hook failure |
| hook called with nothing staged | t09 not-called (this was also a real bug in my first draft; the test caught it before any revert) |

## Decisions & assumptions
Owner answers applied: A-NAME-JADE incl. the amendment (id `io.github.wobbblefoot.jade`, one-time migration, NEVER deletes old data): the engine only reads old folders, and no code path deletes or renames them. A-P16.01: no new product-name literal; the only literals are the app-id strings, the previous one private to migrate.rs. A-Q6: not applicable, nothing here reads ids or mtimes from external data. A-ANKI-REF: no Anki behaviour involved (no refusal occurred).
Skills loaded: tauri-v2, red-green-proof, m06-error-handling (all invoked at the start).

1. Integrity check: core exposes only `Collection::sync_integrity_ok` (non-mutating `PRAGMA integrity_check`); `check_database` repairs, so it is not used. `core_integrity_check` copies the db (and its WAL) into a scratch folder `.verify-<pid>-<n>` beside the db and opens that copy, because `Collection::open` can write (schema upgrades, WAL). The scratch folder sits beside the db so a large collection cannot fill a small temp partition, and is removed afterwards. No core API change, no new dependency.
2. Byte comparison covers SQLite files (by magic header) and `-wal`/`-journal`; every other file (media, backups) is compared by size only, as planned. A same-size silent corruption of a media file during the copy would not be seen. Option for later: byte-compare all (doubles read time on large media folders).
3. Only `collection.db` files get the integrity check, so a webview's own SQLite files do not produce false warnings.
4. Only the Data root is essential. Config, LocalData and WebKitStore are best effort (`Outcome::Failed`, staging removed, new absent): losing window state or webview preferences must not stop the user reaching their cards. Note this means on a best-effort failure the new folder is absent and the app will create a fresh one next to the old data; b2 should show the Failed reasons in the log, not a blocking dialog.
5. Two-phase commit (stage and verify all, then commit all) is an addition to the plan's per-root text. It means a failure never leaves one root migrated and another not. A rename failing midway through phase 3 leaves earlier roots committed with their markers; the later ones are cleaned up and retried next launch.
6. "New present" is `symlink_metadata().is_ok()`, so an empty folder or a dangling link counts as present and nothing is touched (plan: never touch either). RISK for b2: if anything creates the new data folder before the migration runs (Tauri creates it before `setup()`), the user would silently start empty with the old data intact. b2 must run the migration before `Builder::build` (as planned) and should consider a warning when the old root has profiles and the new root is empty.
7. Shared locks are taken only on `collection.lock` files found in a root, so a previous version that is running with no profile open is not detected; if it writes while we copy, the size or byte verification fails and the migration aborts safely.
8. Marker `fromId` is always the previous id. It also records skipped files and warnings; timestamps come from the injected `Clock`, not `SystemTime`.
9. Not covered: macOS and Windows behaviour is covered by the per-OS root derivation tests and platform-neutral engine tests on Linux only. The Windows read-only attribute path (`set_readonly(false)`), mandatory file locks and `rename` onto a WebView2 folder have never run. The dialog and fault injection on a real launch are b2.
10. Not done by design: no keychain re-key, no startup wiring, no id flip, no native dialog (all b2). No "remove old data" action (answer 2).

## Requests to master
- Dependencies: none new. `dirs = "7"` was already added by the master (answer 9); it is used by `BaseDirs::from_system`.
- CCRs: none.
- Cross-path edits needed: none. For b2: `lib.rs` (~30 lines) calls `migrate(Os::current(), &BaseDirs::from_system()?, APP_ID, &SystemClock, &Hooks { before_commit: <re-key>, ..Hooks::core() })` before `Builder::build`, and drops the `#[allow(dead_code)]` in `profile/mod.rs`.
- Follow-ups: consider byte-comparing all copied files; consider a user-facing note on the old folders (master's docs); a later "Remove old data" step.

## Risks noticed
- See decisions 6, 7 and 9. The id flip must not merge without the wiring (as planned).
- `cargo fmt -p athena-app` expanded the engine to ~790 lines; no behaviour concern.

## Revision 1 (master review: macOS SUN_LEN)
- Finding: `t05_symlinks_and_special_files_are_skipped_and_never_followed` bound a Unix socket under the deep macOS temp dir and panicked ("path must be shorter than SUN_LEN"; `sun_path` is 104 bytes on macOS). The engine was not at fault.
- Fix (test only): the socket is bound through a short symlink `/tmp/jn<pid>` that points at the old root, so the kernel creates the socket file inside the old root while the bound path stays short. A guard removes only that link. The skip assertion (`reason_of("a.sock") == "special file"`) and the whole-tree snapshot check are unchanged, on every OS.
- Proof: the test asserts `socket_path.len() < 104` and that `old/a.sock` exists as a non-regular file inside the old root. 43/43 pass locally; no `/tmp/jn*` left behind. The macOS result itself is for your platforms=all re-run.
- `just check-fast` OK (214/214). Quick gate: `G0 PASS — rust (4s)`, `G1 PASS — rust 214 (5s)`, `G8 PASS — brand clean · Rust licences ok (2s)`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (11s)`.
