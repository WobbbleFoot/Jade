# CI speed: baseline (Step 0) and results

Owner decision 2026-11-29 (LOG `DECISION CI-SPEED`): fix the pipeline, keep every test.

## Before: hosted CI (measured from run logs, 2026-11-29)

Per-job wall time (minutes):

| Job | main push 46296037574 | PR #6 46288168705 (BATCH-9) | PR #7 46301128886 (AW-TOKENS) |
|---|---|---|---|
| safety gates (merge level) | 44.6 | 44.6 | 45.5 |
| check (ubuntu-latest) | 29.4 | 23.4 | 26.9 |
| check (macos-latest) | 13.2 | 36.4 (re-run) | 33.6 |
| check (windows-latest) | 21.6 | 27.3 | (failed, re-run) |
| bindings drift | 3.2 | 3.3 | 4.3 |
| cargo deny | 0.3 | 0.4 | 0.3 |
| fork-build ×3 (main only) | 15.9 / 13.3 / 19.8 | — | — |

A PR's wall time is set by **safety gates, about 45 min**. Every push to main also runs fork-build on 3 OSes.

### Gate breakdown (main push run, `run.sh --level merge`, 2497 s total)

| Gate | Time | Note |
|---|---|---|
| G0 | 186 s | fmt, clippy, eslint, tsc, prettier |
| G1 | 1313 s | nextest 1322 + vitest 1714 + Playwright 642 |
| G2 | 52 s | `just parity` re-runs the parity test G1 already ran, plus the export check |
| G3 | 30 s | re-runs 48 data_safety tests from G1 |
| G4 | 6 s | deny, pnpm audit, gitleaks, 11 security tests (re-run) |
| G5 | 39 s | re-runs the bindings test and 5 opchanges tests |
| **G6** | **860 s** | **re-runs every @a11y Playwright spec G1 already ran (CI skips @visual)** |
| G7 | 9 s | bundle |
| G8 | 2 s | brand; `cargo deny check licenses` again |

### check (ubuntu-latest), main push

| Phase | Time |
|---|---|
| Runner setup | ~2.3 min (free-disk 1.0, apt 0.4, caches) |
| `cargo clippy` build | 2m01 |
| `cargo nextest` build (test profile) | 1m48 |
| nextest run, 1322 tests in 21 binaries | 48.4 s |
| vitest, 139 files | 142.8 s |
| Playwright, 642 tests | 18.5 min |

**Reading:**
- Rust is build-bound: about 3m49 of building against 48 s of running.
- Playwright is the largest single cost, and it runs four times per PR: Linux, macOS, Windows, and gates G1, then again for @a11y in G6.

## Before: local (quiet machine), slowest tests

_To be filled by the local measurement:_
- nextest with JUnit (`--config-file` scratch profile `measure`);
- `vitest --reporter=json`;
- `playwright --reporter=json --workers=2`.
