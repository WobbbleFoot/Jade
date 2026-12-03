# Notes — core-storage

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `storage/` layout (P01.02): `sqlite.rs` (connection, collation, pragmas, trx, close, `From<rusqlite::Error> for AppError`),
  `migrations.rs` + `migrations/NNNN_name.sql` (runner, `app_meta`), `rows.rs` (generic row helpers), `col.rs` (col row + seeding),
  `data_safety.rs` (G3 durability tests; keep `#[cfg(test)] mod data_safety;` LAST in `storage/mod.rs` — the public-API
  snapshot stops reading a file at its first test attribute).
- **Every data write goes through `SqliteStorage::put_row(Table, &Row)` / `delete_row(Table, &key)`** (rows.rs). They return the
  before image and, inside an op, record a `RowChange (table, before, after)` (identical rewrites are NOT recorded).
  Undo/redo replays them via `restore_row`. Typed table files (`storage/deck.rs`, `card.rs`, …) convert struct <-> `Row` and must not write SQL.
  Only exception: `app_meta` (schema bookkeeping, outside undo). Bulk ops later may need a `put_rows` batch variant — keep it in rows.rs.
- `Table::columns()` must match the SQL column order exactly (test `table_columns_match_the_created_schema_in_order`).
  Primary key = leading `key_len()` columns (graves/fields/templates: 2).
- Migrations: add `NNNN_name.sql`, append to `MIGRATIONS`, bump `APP_SCHEMA_VERSION` (contract const → CCR). Compile-time
  assert + test enforce agreement. Runner is called inside the caller's trx (`upgrade_or_create`), so failures roll back.
- `app_meta` keys: `schemaVersion`, `migration:<name>` = applied-at ms.
- Error mapping: constraint violation → `Conflict`, no rows → `NotFound`, else `Db`.
- Transactions: `begin_trx` (BEGIN IMMEDIATE) / `commit_trx` / `rollback_trx` / `in_trx(f)`. Tests that call `*_inner`
  helpers under raw `begin_trx` record nothing (recorder is only on inside `transact`).
- `set_schema_modified` only touches `scm`; `col.mod` is bumped by transact (recorded, so undo restores scm/mod too).
- Config (P01.03): `storage/config.rs` = `get_config_text` / `set_config_text(key, json, usn, mtime)` /
  `remove_config_key` (reads Text or Anki Blob). `config/mod.rs` bodies; tests in `config/tests.rs` (mod declared last).
  Invalid JSON or wrong type → `None` → default. Rollover: `u8` then `min(23)`; non-u8 → 4 (Anki `get_rollover`).
  Op writers use `put_config_json_if_changed` (unchanged value = no write, no usn bump); `set_preferences` diffs against
  effective `get_preferences()` (minutes are lossy views of seconds). `affects_study_queues(key)` lists scheduling keys.
- Undo (P01.10, `undo/mod.rs`): `transact` = begin_trx → recorder on + `marks` → f → changes = derived-from-tables ∪
  marks → if non-empty set_modified + `mtime` → commit → push entry (empty ops push nothing; SkipUndo clears both
  stacks; new entry clears redo; cap 30) → `clear_study_queues` if `study_queues`. Derivation: cards → cards+browser
  +study_queues (not for `Op::AnswerCard`); notes/notetypes → +browser_table+note_text; decks/tags/config/deck_config
  → own flag; revlog/graves/col → mtime only. Nested transact joins the outer op (no savepoint).
  `transact_no_undo` = same trx, rows discarded, col.mod still bumped. Undo/redo replay in one trx, bump col.mod, report
  entry.changes + study_queues if cards; replay failure rolls back and clears both stacks.
- `transact_reporting(op, f -> (T, OpChanges))` (collection/mod.rs) = transact + `mark_changes`; config/deck/preset/tag
  ops use it (replaced `op_stand_in`). New ops can just use `transact` and mark extra flags.
- G5: `op_changes_invariant_*` tests live in `undo/tests.rs`; add one per new op family (non-empty + mtime; no-op = empty
  and no undo entry).
- Tauri `commands/{config,decks}.rs` bodies still stubbed: wait for P09.02's collection-access helper.
- Decks (P01.04): `decks/{name,update,tree}.rs` + `tests.rs`; contract bodies in mod.rs delegate to `*_inner` helpers
  (write directly — call inside an op). `storage/deck.rs` works on `(NativeDeckName, Deck)` pairs; `put_deck(name, deck)`
  takes the native name explicitly (human `::` round trips are lossy for components with `:` at the edges).
  Children = Anki range query `name > p\x1f AND name < p\x20` (unicase column collation). Default deck re-created on
  open (`ensure_default_deck`). Deck-removal card/note helpers now live in `storage/{card,note}.rs`;
  `storage/graves.rs::add_grave` (P01.09 reuses). `put_config_json_if_changed` is now pub(crate).
- `update_deck_studied_counts` (CCR-2, P01.05) updates the deck AND every ancestor, per-deck day reset; orphans skipped.
- Presets (P01.05): `deckconfig/{mod,update,tests}.rs`; `storage/deckconfig.rs` (JSON text, missing keys merged from
  defaults, wrong type = Db error). Remove: id 1 → InvalidInput; decks re-pointed via
  `decks/update.rs::reassign_deck_config_inner` (pub(crate)); bumps `col.scm` (Anki parity, no preset graves).
  `config_for_deck`: filtered / dangling → preset 1 → synthesized defaults. Non-finite floats → InvalidInput
  (JSON null would make the row unreadable). `deck_config_exists` still lives in `storage/deck.rs`.
- Note types (P01.06): `storage/notetype.rs` = rows (`get_notetype`, `get_notetype_id`, `notetype_exists`,
  `get_notetype_names_with_use`, `put_notetype` (diffs child rows: deletes stale ones first so name swaps can't trip
  the unique `(name, ntid)` index; unchanged rows not rewritten), `remove_notetype` (for P02.08)) + save
  normalization `normalize_notetype_for_save` / `same_content` (Anki `prepare_for_update` subset: NFC/trim names,
  field `fix_name`, `+` for dup field/template names, ≥1 field+template, cloze keeps 1 template, sort field follows
  its field, ords 0..n, changed/new/moved templates stamped). Tests in `storage/notetype_tests.rs` (declared after
  data_safety by rustfmt — fine, both are test mods). Collection block in `notetype/mod.rs` (templates owns the rest).
  Notetype name clash → `+` (Anki), also on update (`&Notetype` → stored copy may differ; callers re-read).
  Incoming `ord` = previous position (identity for template stamps / sort field). Explicit non-zero id taken → Conflict.
- Notes/cards (P01.07): `storage/note.rs` (`get_note` reads `CAST(sfld AS TEXT)`; `put_note` needs sort_field+checksum
  set, keeps old `flags`/`data` on update; `fill_sort_field_and_checksum(note, nt)`; `remove_note_if_orphaned`),
  `storage/card.rs` (`get_card`, `get_cards_of_note`/`card_ids_of_note` ORDER BY ord, id; `put_card`; `card_exists`;
  `CardDeckColumn` helpers; `card_{type,queue}_{to,from}_i64`). Unknown type/queue or out-of-range ints → Db error;
  bad `data` JSON → tolerated. Collection: `add_card` stamps mtime/usn=-1; `update_card` NotFound if missing, always
  writes; `add_note_only` keeps mtime/usn, fills id/guid(if empty)/sfld/csum, missing notetype → NotFound;
  `update_note_only` recomputes sfld/csum. Tests: `storage/note_card_tests.rs`, `cards/tests.rs`.

- Revlog/graves (P01.09): `storage/revlog.rs` (`put_revlog`, `revlog_exists`, `get_revlog_entry`,
  `get_revlog_for_card` ORDER BY id; bad `time`/`type` → 0/Learning like Anki, other bad ints → Db).
  `add_revlog_entry`: id 0 → IdGenerator+table check; taken explicit id → +1 ms bump (Anki ensure_unique); usn −1.
  `remove_cards` = Anki `remove_cards_and_orphaned_notes`; `storage.remove_note_with_cards` (for P02.07 remove_notes).
  Revlog survives card deletion. Tests in `revlog/tests.rs`.
- Tags (P01.08): `storage/tag.rs` (`get_tag` unicase, `all_tags`, `put_tag` keeps config, `remove_tag`,
  `preferred_tag_case`, `note_ids_with_tags_matching`, `all_tags_in_notes` incl. parents); `tags/registry.rs`
  (`normalize_tag_name`, `canonical_tag_name`, `register_tag_inner`, `canonify_tags` = what `register_tags` returns,
  `PrefixRenames` + `rename_tag_prefixes` shared by rename/reparent, `remove_tags_inner`, `clear_unused_tags_inner`,
  `set_tag_collapsed_inner`, `tags_to_tree`). Prefix match is per `::` component + unicase. Note rewrites: get_note →
  tags only → mtime now, usn −1 → put_note. Registry-only tags are renamed too (Anki deviation). Tests `tags/tests.rs`.

- HOOK-FSRS: `set_bool(Fsrs)` (if changed) and `update_deck_config_inner` (FSRS params/retentions, `update::fsrs_inputs_changed`)
  call `recompute_memory_states` nested → same op and undo entry. Tests `deckconfig/fsrs_hook_tests.rs`.
- WIRE-R-CS: `sqlite.rs::prepare` registers `extract_fsrs_retrievability` (scheduler's `register_sql_functions`) on every connection.
- WIRE-SQ: `undo::changes_from_rows` derives `study_queues` from config rows (scheduling keys), preset updates and
  deck rows (not AnswerCard, not collapse-only). Tests `undo/study_queues_tests.rs`.

## Gotchas
- Check Media (P07.02): `media/check.rs`; ref rewrite runs as `Op::SkipUndo` (file renames not undoable); tagging = `Op::AddTags`; tests `media/check_tests.rs`.
- Media (P07.01): `media/files.rs` holds name rules + folder ops; trash = `<media folder>.trash` (`files::trash_folder`). `col.media_folder()` errors for the default in-memory collection: tests use a TempDir collection (see `media/tests.rs`).
- `Op::SetFlag` and `Op::AnswerCard` don't set `study_queues` going forward (undo still does).
- `crt` follows Anki's `v1_creation_date` (04:00 local of the creation day, or previous day before 04:00), not raw "now".
  `creationOffset` uses `clock.local_offset_mins_at(crt)`, `localOffset` uses `clock.local_offset_mins()` (minutes WEST).
- Seeded config = Anki schema-11 defaults + `localOffset` + `fsrs: true` (KIT_README: new collections default to FSRS on).
- Default deck/preset are seeded with mtime 0, usn 0 (Anki does the same so synced versions win). Name "Default".
- Config blob columns are JSON **text** (ADR-0002); `col.conf/models/decks/dconf/tags` hold `{}` (unused in schema 18).
- `foreign_keys=ON` is set but the schema has no FKs (Anki has none either).
- In-memory DBs report journal_mode "memory" — don't assert WAL there.
- Opening a non-Jade SQLite file (tables but no app_meta) is refused untouched; import goes through P08.
- `close(downgrade=true)` → `NotImplemented("P08.04")`.
- Test helpers need `use crate::time::Clock;` to call `now_millis()` on `FixedClock`.
- PERF-CHECKPOINT-d r1 (2026-12-03): never count our POSIX locks from `/proc/locks` in a test. It is machine-wide and read by position a page at a time, so lock churn from other processes skips or repeats lines (flaked 1/1120 at integration, 6-13% under a churn helper). Use `/proc/self/fdinfo/<fd>` `lock:` lines of our descriptor (`shm_locks_held_here`). Repro harness: nextest `--stress-count` + python processes holding and churning `lockf` locks. `wal_frames` (cfg(test)) is now a NOOP probe like `wal_backlog` (`wal_counters`); `WalFrames` has no `n_backfill_attempted`. No build opens `-shm`/`-wal` with std::fs; the main db is still opened by `take_snapshot`/`full_upload` (STORAGE-FD-LOCKS, open). Worktree sandbox: `git -C <worktree> ...` one command per call works; `cd X && git ...` chains are refused.

## Ideas for later steps
- P12.01: replace the `P12.01 HOOK` refusal in `remove_decks_inner` with emptying the filtered deck.
- P12.07a: repair orphan decks (missing parents are skipped by `deck_tree`) and invalid `common`/`kind` JSON.
- Tests: use a scratch python script (`python3 -I script.py <file>`) for multi-replace edits; heredoc+chains are refused.
- `next_new_card_position` must be called inside transact (it writes directly).
- Tauri `commands/collection.rs` undo/redo/status are still stubs (wait for P09.02's collection-access helper).
- Sync (P10) must call `clear_undo` (or run as `SkipUndo`): replaying pre-sync before-images would resurrect stale usns.
- Unicase order compares folded code points: `ö` sorts after `s`, `é` after `x` (don't expect locale order).
- A `#[cfg(test)] mod tests;` in a contract mod.rs must be at the END (public-API snapshot stops at it).
- Shared `IdGenerator`: ids across tables are strictly increasing (a note added after a notetype gets now+1).
- Worktree sandbox refuses compound shell commands (`&&` chains with heredocs/pipes): use Write/Edit + simple commands.
- P12.07a Check Database can iterate `Table::ALL`.
- Check Database (P12.07a): `dbcheck/check.rs` (phase order documented in module doc; report keys in `check::keys`); empty cards in `dbcheck/empty.rs`; tests `dbcheck/tests.rs` + data_safety. `dbcheck.*` i18n keys still need strings.
- CLI (P01.11): `crates/cli/src/main.rs` hand-parses args (no clap); read-only inspection lives in `storage/inspect.rs`
  (`Collection::inspect_info/inspect_dump/inspect_query`; read-only via `Statement::readonly()`, multi-statement refused by rusqlite).
- STORAGE-PERF: migration 0002 `ix_notes_sfld (sfld COLLATE unicase)`; `APP_SCHEMA_VERSION`=2. Tests that fake a broken
  "next" migration must use version = latest+1. Estimate cache slot in `collection/estimate_cache.rs`, invalidated in
  `undo/mod.rs` (`run_recorded` + `replay`) when rows touch revlog. Bench: `storage/perf_bench.rs` (ignored). No pragma change
  (inconclusive at load ~37; re-measure when quiet). Export downgrade (P08.04) must drop the index.
- DBCHECK-PARITY: one card-property pass for every card, `dbcheck/check.rs` `fix_card_properties` (Anki `fix_card_properties`: fix_due_new, fix_due_other, fix_odue, fix_ivl, fix_mod, fix_ordinal), run first in `check_cards` (Anki order) via `check_card_properties`. `nextPos` is set last (`max(due)+1` over `type = 0`, 0 when none, can go down). Differential test `dbcheck/tests/parity.rs` holds Anki's rules as plain Rust. Still Jade-only: odid existence repair restores `due` from `odue` (Anki `check_filtered_cards` only clears odid/odue when the current deck is not filtered), invalid type/queue reset, cloze ord > 499 deletion, no `last_review_time` repair.
- DBCHECK-PARITY-2 (A-DBCHECK): `nextPos` is set silently every run (0 with no new card), `dbcheck.nextPositionFixed` is defined but never emitted; a completed .apkg import + Check Database reports nothing (data_safety_kill requires an empty list). Cloze cards are never deleted for ord (Anki `remove_cards_without_template`). `fix_last_review_times` ports Anki's `lrt` repair from the revlog (key `dbcheck.lastReviewTimeFixed`, needs a UI string; no mod/usn change, marks schema modified). Odue-restoring odid repair stays, documented in ANKI_ANALYSIS §21 as owner-approved. Sandbox refuses `git ... && ...` and python heredocs: use Edit/Write and one plain command per call.
- CI-SPEED-CORE: core integration tests are one binary `crates/core/tests/it/` (id `jade-core::it`, test names `data_safety_kill::...`). `JADE_HEAVY_CASES` helper is `it/heavy.rs` (also `crate::heavy_cases` in src unit tests): `scale(full, floor)`, `is_full(full)` for timing budgets (budgets run only at full size). Never take a baseline nextest list while moving files (it races); use a detached checkout. Kill worker name comes from `module_path!()`.
- PERF-BACKUP: `backup/job.rs` (core-storage, in interop-parity's `backup/` by grant). Under the lock `start_backup` = folder guard (static `BTreeSet<PathBuf>` + `Condvar`, canonical folder) -> due check (same rules as before) -> `storage.checkpoint_truncate()` (4 x 50 ms busy timeout, else Conflict `checkpointBusy`; open transaction = Conflict `transactionOpen`) -> `copy_file` of the main file to `.athena-backup-snap-<rand>.db` beside the collection. `BackupJob::run(self, &JobContext)` opens the snapshot as a private Collection, runs the unchanged `export_colpkg` into `.athena-backup-build-<rand>.colpkg`, fsync, `PackageReader::open`, `hard_link` to `backup-<stamp>.colpkg` (no-clobber; stamp+1 on AlreadyExists; rename fallback where hard links fail), fsync dir, then thins. `Scratch` deletes its dot-file and `-wal/-shm/-journal` on drop; `plan_backup` sweeps `.athena-backup-*`/`.athena-import-*` older than 1 h (injected clock vs mtime) in the backup folder and the collection dir. `maybe_backup[_with]` = `backup_now`: waits for the guard, snapshot + run inline, live export when no snapshot is possible (any Conflict, or in memory). Test hook: `BackupJob::run_hooked(job, &mut |Stage| Hook)` (`Stage::{Snapshot,Built,BeforePublish,BeforeThin}`, `Hook::Crash` keeps temporaries and returns Interrupted). Tests `backup/data_safety.rs`, `storage/data_safety.rs`, `backup/perf_bench.rs` (ignored, 200k cards; `JADE_HEAVY_CASES=full`), kill mode `backup` in `it/data_safety_kill.rs`. App: `periodic.rs` `tick_start` + `spawn_backup` ("backup" thread; `Periodic` joins it on drop, only tests drop it). Not covered: another process writing the same collection during the copy (the app opens a profile once); the Windows share-flag copy compiles only on Windows (native CI on main covers it). PERF-CHECKPOINT must keep the WAL small at backup time and must not hold a long reader, or `checkpointBusy` postpones backups.
- PERF-CHECKPOINT: `storage/checkpointer.rs` (Policy/Trigger/run_once/poll_once/Checkpointer thread). `SqliteStorage.checkpointer: Option<_>` is the FIRST field (dropped before `db`); `open_file` spawns it (absolute path), `close(mut self)` stops+joins it before the FULL checkpoint, `Drop for Checkpointer` joins on every other path (sync full-swap, tests). Pragmas on every connection: `wal_autocheckpoint=10000` (backstop, deliberate deviation from the audit's 0), `journal_size_limit=4 MiB`. Trigger = decision on the WAL FILE only (len + mtime, `Instant` for time): len > 4 MiB (more than a reset keeps) fires at once; otherwise changed + quiet 2 s; an unchanged signature after a complete pass never repeats; an unfinished pass (pinned reader) retries after 2 s. A PASSIVE pass never shrinks the WAL file (it keeps its high-water length); the next commit after a complete pass restarts it and `journal_size_limit` truncates it. Tests `storage/checkpoint_data_safety.rs` (name contains data_safety so G3 runs it); in tests hold `NoCheckpointer::new()` (thread-local) before opening when the WAL must stay untouched; `Checkpointer::spawn_observed` + channel instead of sleeping. Sandbox note: heredoc python worked for multi-replace in this run.
- PERF-CHECKPOINT R1: `checkpoint_truncate_counted()` (attempts) is the body, `checkpoint_truncate` wraps it; it holds `Checkpointer::pause()` (a `Pause` guard owning `Arc<Shared>`) from after the transaction check to return, so a backup interrupts our own in-flight PASSIVE pass (rusqlite `InterruptHandle`, re-sent every 5 ms because an interrupt before the statement starts is lost; bounded 2 s) and no pass starts until Drop. `Shared` = `Mutex<State{stop,pauses,pass}>` + `wake` + `pass_done` Condvars; `run_once_with(db, Some(shared))` registers/unregisters the pass (`PassGuard`) around the checkpoint statement. Test seams (cfg(test)): `register_pass`, `on_pass_start(Sender<()>)`, `shared()`, `is_paused()`, `poll_once_with`. rusqlite's `hooks` feature is NOT enabled (no `progress_handler`): use a watchdog thread + second `get_interrupt_handle()` in tests. Timing benches need `TMPDIR` on a real disk (/tmp is tmpfs: no fsync cost, hides every stall). `tools/agent-target.sh` did not exist on the branch base.
- PERF-CHECKPOINT R1 proof (2026-11-30, quiet slot, ext4): perf_bench_backup_lock_time 7 of 8 (run 1 failed the 1000 ms budget at 1049 ms; no checkpointBusy in any run). Lock time is bimodal: 22-24 ms (3 runs) vs 750-1049 ms (5 runs), the TRUNCATE flushing the backlog itself under the lock. Answer re-probe at load ~2.4: max 17.65 ms, 1 over 10 ms (earlier 5.5 ms / 0). The pause is not instrumented (cannot tell if PAUSE_WAIT expired); next step is to add timing of the wait, the deadline flag and WAL frames left at TRUNCATE, then re-run in a quiet slot. Compound shell commands (cd && ...) are refused in the worktree sandbox: write a script file with Write and run it as one plain command.
- PERF-CHECKPOINT R2 step 1 (2026-11-30, branch agent/core-storage/PERF-CHECKPOINT-r2 from r1 @ a81dc1a7): instrumentation is cfg(test) only. `checkpointer.rs`: `wal_frames(db)` reads `<db>-shm` (mxFrame u32 @16, nBackfill @96, nBackfillAttempted @128, native order), `trace::{BackupTrace, update, take}` (thread-local, filled by `checkpoint_truncate_counted` and `take_snapshot`/`start_backup_with` in `backup/job.rs`), `PassRecord` log + `interrupts_sent` + `passes_started` in `State`, `PauseReport` on `Pause`, gate (`hold_next_pass`) and `on_pause_waiting` seams. `pause_for_backup(finish_wait)` is a STUB = round 1 `pause()` (finish_wait ignored); `pause()` is now cfg(test) (production uses `pause_for_backup(FINISH_WAIT)`). Red on the stub: `a_backup_waits_for_a_running_pass_and_never_interrupts_it` and `a_held_real_pass_completes_when_the_backup_pauses` (interrupts_sent 1, want 0). Green on the stub by design: the bound fallback test, the resume/deadlock test, `wal_frames_reads_the_shm_header`. In a failing test keep the gate sender / pass guard INSIDE the `thread::scope` closure, or the unwinding order deadlocks (the checkpointer thread blocks in the gate while Drop joins it). Python multi-replace scripts work when written with the Write tool and run as `python3 -I <file>` (a long heredoc python command was refused once).
- PERF-CHECKPOINT R2 step 2 (measure, 2026-11-30, quiet slot): 6 paired runs (the first four with the old unaided arm). Result: slow lock (408-692 ms, 5 of 6 runs) = ONE flush of the whole 55.5 MiB WAL, not an interrupt redo. Cause: the thread's size trigger fires mid-transaction (WAL file > 4 MiB, 46 frames committed), that pointless pass holds the checkpoint lock, so the fill's COMMIT backstop autocheckpoint is skipped (frames after the fill 14129/0/46 vs 14129/14129/14129 in the fast run). Pause 23-121 ms = time for the interrupted pass to return (the interrupt is only looked at in the page-copy loop, sqlite3.c:69262). True unaided flush T0 (wal_autocheckpoint=0 in the arm): 426 and 1187 ms. Fix (a) cannot help: stopped with PLAN REVISED (P1: size trigger needs a committed backlog read from the -shm header; P2: quiet 250 ms; P3: no change). The release test binary must be run through `cargo test` (direct runs are refused by the classifier); `TMPDIR` dir must exist (mkdir it first or TestDir panics with NotFound). Smoke runs of ignored benches at 1/10 scale via `cargo test` debug are fine.
- PERF-CHECKPOINT R2 P1 (2026-11-30): `Policy::min_backlog_frames` (= `MIN_BACKLOG_FRAMES` 1000) + `wal_backlog(db)` (first 100 bytes of `<db>-shm`: isInit@12, mxFrame@16, nBackfill@96; None on any problem = size rule alone) + `Trigger::decide_with_backlog` (`decide` kept, cfg(test)). Fix (a) removed (`pause_for_backup`, `FINISH_WAIT`, gate seams); production uses `Checkpointer::pause()`. Test seams: `Shared::{polls, wait_for_polls}` (Condvar, no sleeping), `passes_started`, `pass_log`, `interrupts_sent`, `shared_arc()`. Huge-transaction tests lower `wal_autocheckpoint` to 500 and `cache_size` to 50 pages so a ~5 MB transaction spills to the WAL file before COMMIT; they pause the thread across the COMMIT (a legitimate pass starting at that instant is the known limit and would flake them). The old rule is the control (`min_backlog_frames = 0`). Never wait for a background gate with `pgrep -f` inside the same command (it matches itself and loops forever); read the gate's output file instead. `pkill` is refused.
- PERF-CHECKPOINT R2 proof (2026-12-01 02:56-03:10Z, quiet slot, fresh agent): PASS 5 of 5. perf_bench_backup_lock_time 8 of 8 at 21-22 ms, unaided T0 226-248 ms (both arm orders, UNAIDED_FIRST on even runs), 0 interrupts, 0 deadline_hit, 0 checkpointBusy, no pass ever started during the fill (backlog rule), so the fill COMMIT flushes itself (aided fill_commit 245-290 ms vs 41-43 ms unaided). Answer probe 5 runs: shipped max 1.34-1.84 ms, 0 over 10 ms, 0 passes in the window, probe backup lock 168-178 ms. Quick gate: G0/G8 PASS, G1 FAIL only on ignore count 4 > 3 (master-approved). Run wrapper: a scratchpad script that waits for load < 1.0 and PSI some avg10 < 5 before each cargo test; the desktop browser keeps idle load near 1.0, so the first run waited 460 s. The r2q branch is checked out in a dead worktree and git reset --hard is refused: merge the branch head into your own worktree branch instead.
- PERF-CHECKPOINT-c (2026-12-02): `SqliteStorage::checkpoint_full()` (pause + FULL, `Ok(false)` = busy) is what `full_upload` calls; any new caller of a FULL/RESTART/TRUNCATE checkpoint on the collection connection must hold `Checkpointer::pause()` (SQLite takes WAL_CKPT_LOCK without a busy handler, sqlite3.c 71291-71300). `stop()` takes a Pause before joining (interrupts a pass). Trigger done-marking: `settled_signature` (backlog 0 from -shm decides; equality only when the backlog is unreadable). `Pause::drop` does not notify (the thread waits for stop only). Test seams: `Shared::register_pass`, `Shared::after_pass(FnMut)`. Holding WAL_CKPT_LOCK in a test: a FULL checkpoint on another connection with a custom `busy_handler(fn)` blocked behind a `BEGIN IMMEDIATE` writer (a PASSIVE pass never calls a busy handler, so it cannot be held). Bench env vars are now `JADE_BENCH_*`. Compound `git add && git commit && ...` lines are refused in the worktree sandbox: one git command per call.
- PERF-CHECKPOINT-d (2026-12-02): NEVER open `-shm`, `-wal` or the db with `std::fs` while SQLite has it open (closing any fd drops all the process's POSIX locks on that file; sqlite.org/howtocorrupt.html §2.2). `stat`/`metadata` is fine (opens nothing). `wal_backlog` = `PRAGMA wal_checkpoint(NOOP)` on a private connection (`open_private` + `wal_checkpoint(conn, mode)`), probed only when `Trigger::wants_backlog` (WAL > size_bytes, or sig == done); ~0.2 ms per probe (debug). `wal_frames` still reads `-shm` with std::fs: tests/benches only. Lock check on Linux: count `/proc/locks` lines with our pid + the `-shm` inode (`shm_locks_held_here`). `open_file` spawns the thread on `Connection::path()` (symlinks resolved). Trigger: a known backlog > 0 overrides "done". Seams: `Shared::register_pass` (the Checkpointer copy is gone), `Shared::set_after_pass_hook`, `Checkpointer::watched()`. Still open (item 5, OPEN_QUESTIONS for master): `take_snapshot`'s copy_file and `full_upload`'s std::fs::read open the main db file the same way, once per operation.
