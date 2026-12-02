# Report CCR-STUDY-SUMMARY-b — study summary bench, 200k perf test, named mock scenarios
**Agent:** queues-search · **Branch:** agent/queues-search/CCR-STUDY-SUMMARY-b-r1 (cut from agent/queues-search/CCR-STUDY-SUMMARY-b @ 1bbb13a5) · **Head:** see git log · **Base:** main@085c2774
**Status:** DONE (perf test timed; criterion bench cannot run until the manifest entry exists)

## Summary
- Reviewed the dead agent's commit 1bbb13a5 (5 files, +304) against plan part b. Every listed item is present and correct; no code change was needed.
  - Criterion bench `crates/core/benches/study_summary.rs`: `study_streak` (365-day streak) and `session_summary` (30-min window) over 2M revlog rows / 200k cards, on a file DB.
  - 200k perf test `stats/study_summary_perf_tests.rs`: `study_summary_200k_cards_within_budget`, median of 20 runs < 10 ms per query. It is the one `#[ignore]` (see below).
  - 6 named mock scenarios in `app/src/ipc/mock/scenarios/study-summary.ts` (default, missed-day, day-one, all-again, empty, long) with values equal to the plan; test `study-summary.test.ts` (shapes, invariants, plan values, default == base handlers, `?studySummary=` parsing, `__proto__` safe).
- Done when:
  - bench and perf test compile (`cargo bench --no-run`, `cargo test --release --lib --no-run`): OK. Timed numbers: pending quiet slot.
  - 6 scenarios + test: vitest related run, 2 files / 22 tests pass.
- Quick gates: `G0 PASS — rust app (172s)`; `G1 FAIL — new #[ignore] tests (3 > baseline 2) — needs a master-approved reason (17s)`; `G8 PASS — brand clean · Rust licences ok (2s)`. `just check-fast`: OK (5 changed files), 3m15s.
- G1 failure is the expected #[ignore] ratchet. Test: `stats::study_summary_perf_tests::study_summary_200k_cards_within_budget`, ignored because it builds 2M revlog rows and asserts wall-clock medians, which only mean something on a quiet machine in --release. Master applies the baseline 2 -> 3 at integration.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| study_summary_200k_cards_within_budget (ignored) | streak and summary medians < 10 ms at 2M rows | plan "a few ms at 200k cards"; ARCHITECTURE §7 |
| bench study_summary | criterion numbers for both queries | same |
| study-summary.test.ts (4 cases, 6 scenarios) | mock shapes, invariants, plan values | plan part b |

## Decisions & assumptions
Owner answers applied: A-NAME-JADE (new text says Jade; no athena-* names renamed), A-ANKI-REF (no Anki source needed; none fetched). A-STREAK-ORPHANS left alone (streak query untouched).
Skills loaded: m10-performance, sql-queries, vitest-v4
1. The dead agent's uncommitted notes edit could not be carried over: reading that worktree with `git -C` was refused by the harness ("must target its own worktree"), with no alternative given. Per the rules I stopped at that and did not read it another way. The notes file here only gets this step's entry. Master: if that edit held something true, send it.
2. Target dir: `tools/agent-target.sh queues-search` gave slot `queues-search-2`; CARGO_TARGET_DIR unset.

## Requests to master
- Cross-path edit: register the scenario in `app/src/ipc/mock/scenarios/index.ts` (master-owned): `import { studySummaryScenario } from "./study-summary";` and add it to `scenarios`. Until then `?studySummary=` does nothing in the app; only the unit test exercises it.
- `crates/core/Cargo.toml` needs `[[bench]] name = "study_summary" harness = false` if benches are not auto-discovered (`cargo bench --no-run` built it, so it ran as auto-discovered here; check the entry matches your convention).
- G1 baseline: #[ignore] count 2 -> 3 (above).

## Risks noticed
- None beyond the timing run itself writing a ~2M-row DB (bench uses temp dir; see timed plan).

## Timed results (quiet slot, release)
- Command 1: `cargo test -p athena-core --release study_summary_200k -- --ignored --nocapture`, TMPDIR=/home/wobbblefoot/.cache/jade-ccr-b (the test uses an in-memory DB, so TMPDIR does not matter for it).
  - Before: 2026-11-30 17:39:33 UTC, load 0.71 2.25 4.93. After: 17:40:38 UTC, load 1.42 2.11 4.68.
  - 2,000,000 revlog rows, 200k cards, 365-day streak: **streak median 0.963 ms, session summary median 0.028 ms** (budget < 10 ms each, plan "a few ms"): PASS. Test finished in 21.84 s. Informational full-log scan (window since 0): 848 ms, not a session shape.
- Command 2: `cargo bench -p athena-core --bench study_summary`: **NOT MEASURED.** Before 17:40:58 UTC, load 1.11; after 17:40:58 UTC. It ran "0 tests" in 0.00 s: cargo auto-discovered `benches/study_summary.rs` with the default libtest harness, so criterion's `main` is not used. It needs `[[bench]] name = "study_summary" harness = false` in `crates/core/Cargo.toml` (master-owned, I cannot edit manifests). After that entry lands, run `cargo bench -p athena-core --bench study_summary`. (The same entry was needed in earlier steps' notes.) The perf test already covers the budget.
- Temp dir /home/wobbblefoot/.cache/jade-ccr-b deleted.

**Update (STREAK-JOIN, 2026-11-30):** these lines are history and now stale. The bench manifest entry, the scenario registry and the G1 baseline all landed in 55d556c7, so "bench cannot run until the manifest entry exists", "Timed numbers: pending", "Command 2: NOT MEASURED" and the three "Requests to master" are closed (the criterion run is BENCH-CID). "A-STREAK-ORPHANS left alone" is superseded: STREAK-JOIN changes the streak so rows whose card is gone no longer count (see `reports/STREAK-JOIN.md`), and the fixture here now has 200k real `cards` rows.
