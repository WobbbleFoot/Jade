# SLOW-TESTS report

Item 3 of `docs/research/rust-speed/PLAN.md` (branch `record`). Test code and nextest config only.

## Summary
- `.config/nextest.toml`: priority 100 for the three slowest search tests. There is one profile, `default`; `just`, the gates and `ci.yml` pass no `--profile`, so all of them get it.
- `card_name_ords_match_pairs`: 10 tests (5 variants x `with_stats`). `page_total_matches_two_queries`: 4 (mode x `with_stats`). `index_of_agrees_with_full_search`: 6 (one per seed, because the random targets of a seed run through both modes). Each calls one shared function whose loops and assertions are the old ones.
- The old names are now modules, so a filter on the old name still selects all the parts.

## Every case stays (printed by the tests)
| Test | Before | After, sum of the parts |
|---|---|---|
| ords: compared / rewritten | 8200 / 3280 | 10 x 820 = 8200 / 4 x 820 = 3280 |
| page: compared | 5260 | 2 x 1146 + 2 x 1484 = 5260 |
| index: compared / target found | 6048 / 4506 | 6 x 1008 = 6048 / 4506 |

"Before" is the old code plus a print line. Minimum in each part, all higher in sum than the old ones:
- ords: compared >= 800. Rewritten equals compared in the 2 agreeing variants and is 0 in the other 3 (old: 2000 rewritten and 1.5 x that compared, over all variants).
- page: >= 1100 (cards) and >= 1400 (notes) (old: 3000 in all).
- index: exactly 1008 compared and >= 700 with a target found (old: no minimum).

## Times
Before and "first run" are from the same slot on a loaded laptop (load 18 to 30), so read them as rough.

| | Before | After, first run | After, final code |
|---|---|---|---|
| `nextest -p jade-core --lib` | 92.7 s | 47.8 s | not run (see below) |
| the three alone | 76.6 s | 19.6 s | 20.7 s |
| slowest single test in the full run | 74.4 s | 16.0 s | 10.8 s |

- Final code, `nextest -p jade-core` with the integration tests: 45.2 s, 1959 passed, 6 skipped.
- The 127 s and 56 s of the plan came from a busier gate run; here the old tests took 74 s, 29 s and 9 s.
- No part is over 25 s, so nothing was split further and the queries were not changed.
- Ordering and split were not timed separately.

## Counts
- Core `--lib` tests: 1921 before, 1938 after (+17 = 20 - 3). The list diff shows only the 3 old names gone and the 20 new ones added. Ignored tests: unchanged.
- `metrics.json` is master-only and `metrics.py update` writes it at merge, so it isn't edited here. Its floor (`tests.rust` 1506) still holds; the workspace count grows by 17.

## Checks
fmt, clippy (`-p jade-core --all-targets -D warnings`), the runs above and `tools/gates/tests/nextest_junit.sh`: pass.
Not run: the quick gate (as told), other crates' tests, macOS and Windows.

## Log
- Removed `ORD_VARIANTS`: only the old loop used it. A variant that no test builds is now a dead-code error in clippy.
- My first "before" run failed to compile (my own print line); it was fixed and rerun.
- No profile was taken: my sampling script found no binary, and the split was enough without it.
