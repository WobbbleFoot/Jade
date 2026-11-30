# ATHENA_HEAVY_CASES: one meaning for every crate (master decision 2026-11-29, CI speed policy)

`scale(full, floor) -> count`, reading the environment variable `ATHENA_HEAVY_CASES`:

| Value | Count |
|---|---|
| unset | `max(full / 10, floor)`, where floor ≤ full |
| `full` (exact, lower case) | `full` |
| a positive integer N | exactly N (it may exceed `full` for a deeper manual run) |
| `0`, empty, or anything else | **panic** with a clear message naming the variable and the accepted values; a typo in CI must never silently run the reduced set |

- Seeds are `0..count` with `StdRng::seed_from_u64(seed)` (or the loop's existing deterministic stream). A reduced run is therefore a prefix of the full run, and a failure at seed k reproduces in a full run.
- Each reduced test prints the count it ran (`eprintln!`), so the reduction is visible in logs.
- The pure function takes `Option<&str>` and is unit-tested (no process-env races). It covers unset, `full`, a number, 0, empty, garbage, and floor ≤ full.
- Copies: core keeps the canonical file at `crates/core/tests/it/heavy.rs`; `src` unit tests include it through `#[cfg(test)] #[path = "../tests/it/heavy.rs"] mod heavy_cases;` in `crates/core/src/lib.rs` (master grants this one line to core-storage). sync-server and sync-types each have a ~12-line copy whose header names the canonical file. All copies keep these semantics exactly.
- `full` is set by `tools/gates/run.sh` at checkpoint level and by the nightly `heavy` job in `.github/workflows/ci.yml`.

**Performance assertions inside heavy loops** (for example `deck_tree_budget`: < 100 ms for 200,000 cards, release builds only) run **only at full size**. A reduced run keeps every correctness assertion but skips the timing budget; the budget check stays in the nightly job and checkpoint runs. This is the owner's allowance ("moving heavy cases to nightly/checkpoint"), not a new or scaled budget.
