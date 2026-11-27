# WIRE-CMD-QUERY report

## Summary
- Branch `agent/queues-search/WIRE-CMD-QUERY` (from `main`).
- Every `stub!` in `commands/{browser (10), search (4), study (4), stats (2)}.rs` is replaced by a thin body over athena-core. Reads use `with_col`; the 7 bulk browser ops use `mutate`, so they also broadcast `op_changes`. `search_normalize` and `search_build` are pure and take no collection. No `unwrap`/`expect` outside tests.
- CCR-29 (approved): `study_queued_cards(scope, fetch_limit, intraday_learning_only)` and `study_counts(scope)` forward to `get_queued_cards_in` / `queue_counts_in`. `StudyScope` already derives `specta::Type` with camelCase (`"currentDeck" | "collection"`). The UI callers, the mock handlers and tests were updated for the new arguments.
- CCR-30 (approved): `stats_insights_tree(period)` and `stats_insights_deck(deck_id, period, include_streak)` wired to `insights_tree` / `deck_insights` and registered in `commands/mod.rs`. The P18.02 commands (`stats_trouble_spots`, `stats_deck_map`, `stats_card_insights`) are not wired (not in `stats.rs`).
- `docs/contracts/ipc.md` study rows and the two Insights rows updated. `app/src/ipc/bindings.ts` regenerated with `export_bindings`; mock handlers added in `app/src/ipc/mock/base.ts` (the scope is ignored by the mock, the insights mocks return an empty-history tree and deck); `tsc` passes.
- Tests: 13 pass under `cargo test -p athena-app --lib commands::` (9 new: search 2, browser 3, study 2, stats 3 including insights).
- Test limitation (accepted by master): `tauri::State` cannot be built in a unit test (no `tauri` `test` feature, manifests not editable), so the tests drive the same core calls through `AppState::with_col_blocking` on a temp profile; they do not call the command functions directly. The command bodies are one-line `with_col`/`mutate` forwards.
- Gate (`tools/gates/run.sh --level quick --paths app/src-tauri/src/commands,app/src/ipc,app/src/features/study,docs/contracts/ipc.md`, TMPDIR=.claude/tmp): `GATES quick: PASS G0 G8 · FAIL G1 (4109s)`. G0 PASS (rust app, 1428 s), G8 PASS. G1 failed in vitest only: 18 of 1258 tests, all in files I did not touch (AppFrame, browser, bulk, editor-ui, home, notetypes, options, fsrs, settings, sync, Reviewer, structure-logic) and all timeouts or perf budgets (for example Reviewer 96 ms vs 50 ms, 200k range 583 ms vs 500 ms) on a machine at load 50-75. Re-running those files in the worktree: all 29 files pass (337 tests), fsrs.test.tsx included on a second run. So G1 is a load flake, not a regression; please still confirm on an idle machine. Also verified: `cargo test -p athena-app --lib commands::` 13/13, `pnpm -C app typecheck` clean.

## CCR
None open. CCR-29 and CCR-30 are done as approved.

## Notes for others
- ui-study: callers must pass `scope`. `app/src/features/study/api.ts` currently passes `"currentDeck"`; "Study All" passes `"collection"`.
- I touched `app/src/features/study/{api.ts,mock-scenario.test.ts}` and `app/src/ipc/mock/mock.test.ts` only to add the `scope` argument so `tsc` passes. Expect a trivial merge overlap with ui-study.

Owner answers applied: A-P11.01 (core collection scope reachable through `scope`), A-P06.03 (typed `CellValue` rows pass through `browser_rows` unchanged), A-P05.05 (`study_deck_tree` returns core's `estimatedSecs`; no formatting in the adapter), A-P16.01 (no conflicting requirement).

Skills loaded: m06-error-handling, tdd.
