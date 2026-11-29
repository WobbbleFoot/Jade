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

## Before: local Rust (measured by PERF-AUDIT, quiet slot 21:42–21:48Z, 2026-11-29)

**Setup:**
- a clean detached worktree at main 2411bc8, with a fresh target dir;
- no sccache, `-j8`;
- this machine's `.cargo/config.toml` (mold, `debug=line-tables-only`, deps `debug=false`).

This is an agent build, not hosted CI.

**Clean `cargo build --workspace --all-targets --timings`: 188 s.** 743 units, 1177 s of CPU. Slowest units:

| Unit | Time |
|---|---|
| athena-core lib | 56.1 s |
| athena-core lib (test) | 46.6 s |
| gtk | 43.3 s |
| athena-app | 33.6 s |
| athena_app_lib (test) | 29.5 s |
| gio | 23.9 s |
| zbus | 21.6 s |
| zstd-sys build script | 20.1 s |
| tauri-utils | 18.6 s |
| athena-sync-server | 18.3 s |
| libsqlite3-sys build script | 13.5 s |

Report: `ci-speed/before-cargo-timing-clean.html`.

**`cargo nextest run --workspace`: 89 s including its compile.**
- Run: 47.9 s, 1322/1322 passed, 164 s of summed test time.
- The three slowest tests set the wall time.
- Per-test times: `ci-speed/before-nextest-times.txt`.

**By binary:**

| Binary | Time |
|---|---|
| sync-server data_safety_sync | 51.5 s |
| core data_safety_fuzz | 44.6 s |
| core lib | 21.2 s |
| sync-server client | 15.9 s |
| core data_safety_kill | 13.8 s |

**Slowest tests:**

| Time | Test |
|---|---|
| 28.1 s | sync-server `data_safety_client_survives_corrupt_server_replies` |
| 23.5 s | core `data_safety_fuzz_import_apkg_never_panics_and_rejects_atomically` |
| 16.3 s | core `…_with_corrupt_inner_collection` |
| 6.9 s | `media_sync_failure_at_every_request` |
| 6.7 s | fsrs `simulator_request_mapping_matches_anki` |
| 5.7 s | `incremental_sync_failure_at_every_request` |
| 5.5 s | `hostile_bodies` |
| 5.4 s | `deck_tree_budget` |
| 4.8 s | `kill_during_import` |

**Incremental (a one-line edit in `crates/core/src/time.rs`, rebuild all targets): 28 s.**
- The long pole is athena-app: lib 20.4 s plus `athena_app_lib` (test) 11.1 s.
- Core itself takes 3.9 s plus 8.9 s.
- So every core edit pays about 30 s in the app crate. The causes are the per-command IPC monomorphisation and the staticlib/cdylib outputs; both are queued: IPC-MONO-SIZE and DESKTOP-CRATE-TYPE.
- Report: `ci-speed/before-cargo-timing-incr.html`.

**Related finding (PERF-AUDIT #2):**
- .apkg import does an unindexed `SELECT id FROM notes WHERE guid = ?` for each note.
- A 30k-note import takes 52.2 s; with a guid map (Anki's approach) it takes 9.4 s.
- That also speeds up the import fuzz tests. Queued as IMPORT-GUID-MAP for interop-parity.

## Before: local app suites (master, quiet window 21:54–22:11Z, main 79b970d)

**vitest: 88 s wall, 1740/1740.**
- No single slow test: the slowest is 2.6 s (options presets).
- Slowest files: fsrs.test.tsx 13.4 s, options.test.tsx 10.6 s, bulk.test.tsx 8.7 s, App.test.tsx 7.8 s, add.test.tsx 7.0 s.
- In CI, about 25 % of vitest's time goes to jsdom environment setup (vitest's own hint: 139 environments created).

**Playwright: 1013 s wall (16.9 min) with `--workers=2`. 645/645, 0 flaky.**
- 1982 s of summed test time, so the 2 workers are almost fully used.
- **`gallery.a11y.spec.ts` alone accounts for 1215 s of the 1982 s (61 %).** It runs 399 tests, one per gallery entry × theme, with a median of 2.9 s. Each test boots a fresh page and opens its section before axe runs.
- In CI, G6 then runs these 399 a second time (`--grep @a11y`).
- Next spec files: axe.screens 137 s, keyboard.flows 129 s (each "every screen: Tab walks" case about 11.5 s), pseudo-locale 73 s, rtl 68 s.

Lists of the slowest tests and files: `ci-speed/before-app-slowest.txt`.

**Reading for the plan:**
1. Run the a11y gallery scans once per CI run (G6 reuses G1's results). That saves about 14 min per PR.
2. Proposed step **GALLERY-AXE-FAST** (design-system, plan-first, `app/e2e` is apple-designer's lane): keep all 399 tests and their results, but reuse one page per worker and theme, switching sections in the app instead of a fresh page load each time. It needs a measured before and after with the seeded-violation control kept.
3. Playwright `--workers` on the 4-vCPU hosted runner: measured in Step 1, not assumed.
