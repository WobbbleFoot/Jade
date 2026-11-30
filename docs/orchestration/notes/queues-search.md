# Notes — queues-search

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- P06.01: the AST lives in `search/parser.rs` (`Node`, `SearchNode`, `parse`). The writer is in `writer.rs` and the builder in `builder.rs`. The P06.02 SQL writer should match on `SearchNode`.

- P06.02: SQL writer in `search/sqlwriter.rs` (`build_query(col, nodes, SearchMode, &SearchOrder)`, `Collection::search_ids`); SQLite fns in `search/sqlfuncs.rs` (registered from `storage/sqlite.rs::prepare`). Tests in `search/sqlwriter_tests.rs` (fixture collection with all keyword families).
- Column ORDER BY lives in `sqlwriter::column_order_terms` (P06.03 should refine/reuse it).

## Gotchas
- rusqlite `functions` feature was missing; requested from master in P06.02 (separate commit).
- Worktree guard rejects complex bash (python heredoc + cd); write scripts to scratchpad and run them.
- `prop:r` and FSRS filtered orders wait on P04.04 (`fsrs_r`).
- nom 8: `escaped(is_not(..), '\\', anychar)` needs `anychar::<&str, ParseError<'_>>` because of the custom error type.
- Quick gates take more than 2 minutes, so run them in the background.

## Ideas for later steps
- P05.01: `scheduler/queue/limits.rs` — `LimitTreeMap` (pub(crate)), `LimitKind::{New,Review}`, `Collection::limit_tree(deck)`.
- Disk on /home was full during P05.01 (G1 couldn't build workspace); `cargo nextest run -p athena-core` worked.
- P05.02: `queue/gather.rs` — `Collection::gather_cards(deck) -> GatheredCards{intraday_learning, day_learning, review, new, limits}` of `GatheredCard` (lightweight rows). `mod gather` has a dead_code allow until P05.03/04 consume it; remove then. Retrievability orders sorted in Rust (swap to P04.04 fn later). `fnvhash` SQL fn in sqlfuncs. Parity proto enums: gather priority 1=LowestPosition, 2=HighestPosition, 5=DeckThenRandomNotes.
- P06.04 (on its own branch): bulk ops in `browser/bulk.rs`; nested `update_note()` inside transact adds no undo entry.
- P05.05: `queue/counts.rs` — grouped raw counts + tree walk capping (Anki sum_counts_and_apply_limits_v3); limits via one LimitTreeMap per top-level deck. Perf check is ignored test `deck_tree_budget` (release). Criterion bench pending master adding criterion dev-dep + [[bench]] (benches/ is auto-discovered, so do not add the file before).
- P06.05: `stats/graphs.rs` (SQL aggregates; day = floor via positive shift), `stats/card.rs`. New collections default to FSRS on: set Fsrs false in SM-2 tests. Local forgetting curve duplicated in stats + gather until P04.04.
- Gates: `--paths` takes a space-separated list (comma-separated silently skips G0/G1). G4 runs at merge level: `--level merge --only G4`.
- P06.03: `browser/table.rs` (columns, rows), sort fixes in sqlwriter (sfld NOCASE like Anki; deck/notetype via inlined CASE rank). Rust collation callbacks are very slow for 200k-row sorts. Budget tests assert time only in release; the machine is often at load 30+, so ask master to measure idle.
- P06.04: bulk ops in `browser/bulk.rs` (inner fns), tests `browser/bulk_tests.rs`. Nested `col.update_note()` inside `transact` is fine (transact_nested: no extra undo entry). Tag registry canonicalises case to first spelling seen. `find_duplicates` search still stubbed in notes/mod.rs (not ours).
- Write multi-line files with the Write tool; heredoc+redirect bash is rejected by the worktree guard.
- P06.03: `browser/table.rs` (columns, rows), sort fixes in sqlwriter (sfld NOCASE like Anki; deck/notetype via inlined CASE rank). Rust collation callbacks are very slow for 200k-row sorts. Budget tests assert time only in release; the machine is often at load 30+, so ask master to measure idle.
- FIX-P05.05: estimated_secs Option<u32> (CCR; bindings regen needed). P06.06: StudyScope + *_in fns, COLLECTION_ROOT=DeckId(0) virtual unlimited root. P06.07: CellValue {kind,value}; ui mock base.ts needs adapting.
- /tmp quota can fill up: keep scratch scripts under target/scratch/ in the worktree. The disk filled once (No space left): `cargo clean --release` + rm target/debug/incremental.
- P06.05: `stats/graphs.rs` (SQL aggregates; day = floor via positive shift), `stats/card.rs`. New collections default to FSRS on: set Fsrs false in SM-2 tests. Local forgetting curve duplicated in stats + gather until P04.04.
- Gates: `--paths` takes a space-separated list (comma-separated silently skips G0/G1). G4 runs at merge level: `--level merge --only G4`.
- P05.05: `queue/counts.rs` — grouped raw counts + tree walk capping (Anki sum_counts_and_apply_limits_v3); limits via one LimitTreeMap per top-level deck. Perf check is ignored test `deck_tree_budget` (release). Criterion bench pending master adding criterion dev-dep + [[bench]] (benches/ is auto-discovered, so do not add the file before).
- P05.03: `queue/builder.rs` (Intersperser, SizedChain, sort_new, build_queues -> CardQueues with pub(crate) fields). All 16 queue_order fixture scenarios are hard-coded in builder_tests. Fixture proto enums: mix 0 Mix, 1 After, 2 Before; sort 0 Template, 1 NoSort, 4 RandomCard.
- P05.04: `queue/session.rs`. Entries carry reps; answered entries are reconciled lazily on the next call, so no scheduler hook is needed. Settings stamp = max mtime of deck_config/config. `SchedulerSlot` + `session_queues_mut()` is the load-balancer hook. Rust `\` string continuation strips leading spaces, so pad snapshot lines with zeros.
- P15.01: benches `browser_first_page`, `session_answer` (+ `deck_tree`); each needs a `[[bench]] harness = false` in crates/core/Cargo.toml. Browser sort cost is a 200k-row SQLite sort (NOCASE), not rows; see report for the index + `n.sfld, n.id, c.id` + paged-API plan. Never `git add -A` over a merge without grepping for conflict markers. `tools/gates/run.sh --paths` takes ONE quoted space-separated string.
- P18.01: Insights core in `stats/insights.rs` (types + API) and `stats/insights_tree.rs` (engine: card->home-deck hash map, one streaming revlog scan, roll-up over `deck_tree`). A join revlog->cards per row is 5x slower than a Rust hash lookup. Process-global aggregate cache (file collections only). Bench source parked in `benches/pending/insights.rs` until master adds the `[[bench]] path=` entry. `proptest`/`insta` are not in the manifest: use seeded StdRng loops. `--paths` for gates must be ONE quoted string. Disk on /home can hit 100%; delete `target/release` first. Worktree guard rejects heredocs mixed with git/cargo in one command: use Write/Edit or separate calls.
- P18.02: `stats/{deck_map,trouble,card_insights}.rs`. `insights_scope(deck)` (deck_map.rs) = subtree JSON for json_each + deck name; HOME_DECK const shared. Search strings via `build_search([Deck, Tag])` / `Text("cid:N")` (exact, escaped). Test fixture revlog ids must differ per card (INSERT OR IGNORE swallows collisions): `Fx::rev_id` adds card seq as ms. G1 rejects new `#[ignore]` tests: budgets live in `benches/pending/deck_map.rs` (needs `[[bench]] path=` entry). Foreground cargo >180s goes to background; poll the output file with a bounded loop.
- P18.03: three insights commands in commands/stats.rs (unregistered until master S3m); mocks in mock/scenarios/stats.ts via spread so tsc is green pre-bindings. Possible specta clash: stats::CardState vs scheduler::CardState (unverified; rename to MapCardState if bindings fail). Master-owned mod.rs edits are blocked by the permission system even temporarily.
- P15.01b: `Collection::browser_search_page` (ids + total), migration 0002 `ix_notes_sfld_nocase` (schema v2), Cards sort-field order uses `FROM notes CROSS JOIN cards` to walk the index; Anki tie-break (sfld, ord) kept. Bench switch `ATHENA_BENCH_NO_INDEX=1`, `ATHENA_BENCH_N`. Disk on /home filled mid-gate: rm target/release + target/debug/incremental. Mock page scenario spread untyped until bindings regen.
- CCR-STUDY-SUMMARY-a: `stats/study_summary.rs` (+ `study_summary_tests.rs`, declared in `stats/mod.rs`). Day math lives in `day_start_ms`/`day_of_id` (tested against `revlog_day_sql`). Streak = early-exit `MAX(id) < day_start` seeks. Mark = clock now (never MAX(revlog.id): a future-dated synced row would blank the summary). Orphan revlog rows count in the collection streak. `athena-rustc-wrapper` in ~/.local/bin vanished once mid-clippy; a rerun worked.
