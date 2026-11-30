# CI-SPEED-SYNC — approved plan (sync a6f6680b1bb912efd phase 1; master PLAN-OK 2026-11-29)

## Findings
- `data_safety_client_survives_corrupt_server_replies` (28 s) waits on a real idle timeout, not on its case count:
  - 40 seeds run; about 14 corrupt-reply failures each leave a session holding the user's lock until `sync_idle_timeout` (2 s in the test);
  - the retry polls every 250 ms.
- The idle timeout is a real blocking `recv_timeout` on the session thread (`src/sync.rs:415`). It can already be configured through `Config.sync_idle_timeout`.
- Token expiry and lockout already use the injectable `Clock`/`ManualClock`.
- `src/sync.rs:720` is inside `#[cfg(test)]`.

## Plan
1. **One binary per crate.**
   - sync-server: `tests/it/main.rs` with modules accounts, client, reliability (was `data_safety_sync`), deploy_kit, logging, media, media_store, sync, support, heavy.
   - sync-types: `tests/it/main.rs` with modules codec_fuzz (was `data_safety_codec`), schema_snapshot, heavy.
   - Move files with `git mv`.
   - **G3 pitfall avoided:** no module is named `data_safety_*`. The fn names are unchanged, so `test(/data_safety/)` selects the same tests. Record the G3 list and every test name, before and after; the sets must be equal, modulo the module prefix.
2. **No src/ behaviour change.** Production `SESSION_IDLE_TIMEOUT` stays 300 s. Tests set `Config.sync_idle_timeout` to 100–150 ms.
   - **Master decision on the deviation:** the owner's "make the session TTL / clock injectable so the test needs no real sleep" is met. The TTL is already injectable, and every fixed sleep is replaced by a condition wait with a short real timeout.
   - Making the idle loop clock-driven would change the session machinery. Rejected, with the reason recorded.
3. **Sleeps.**
   - `data_safety_sync.rs:652` (3 s): `wait_until(5 s, || start session returns 200)`, with the idle timeout at 150 ms.
   - `:465` (250 ms backoff): `wait_until` polling every 10 ms, 10 s deadline.
   - `tests/sync.rs:427`: removed; abort releases the lock before replying (SYNC-FLAKE regression guard).
   - `:456` and `:484`: `wait_until` the lock is free.
   - `:511` (600 ms): the idle expiry is the behaviour under test, so idle stays 100 ms plus a `wait_until`, with a comment.
   - `src/sync.rs:720` (unit test): stays, at about 30 ms. It is the ordering race under test; comment it.
   - Add a `wait_until(timeout, cond)` helper in `tests/it/support.rs`.
4. **corrupt_server_replies:** fixed by items 2 and 3 with all 40 seeds; expected 1–2 s. Put it under the heavy helper (floor 12) only if it is still slow. Profile media/incremental_sync_failure_at_every_request first, and reduce them only if a case-count loop shows.
5. **Heavy helper**, one copy per crate (`tests/it/heavy.rs`, about 12 lines):
   - semantics: unset → `max(floor, full/10)`; `full` → full; a number → that number, clamped to full; garbage or 0 → default;
   - seeds `0..n`, so a reduced run is a prefix of the full run;
   - each reduced test prints the number of cases it ran;
   - codec_fuzz 3000 → 300 (floor 100);
   - hostile_bodies 25 per endpoint → 5 (floor 5), and seed 0 (the zstd bomb) always runs;
   - the 100-iteration abort loop stays full.
   - Reconcile with CI-SPEED-CORE: the master checks both helpers have the same semantics.

## Proof
- Red-first unit tests for the heavy parser and for `wait_until`.
- A local negative check, not committed: with a huge idle timeout, the condition wait times out and fails.
- Measure before and after with the baseline command: per-test times, plus a run with `ATHENA_HEAVY_CASES=full`.
- `nextest list` sets before and after.
- Targets: slowest sync test under 3 s; sync total about 10 s. Report what is measured.

## Master answers
- **Nightly:** `.github/workflows/ci.yml` job `heavy` already sets `ATHENA_HEAVY_CASES=full`, and `tools/gates/run.sh` exports it at checkpoint level. No CI change is needed.
- **Floor ratio:** the default is 10 % with a per-loop floor for both crates; core-storage was told the same.

## Build
- Base: current main. Independent of PR #10.
- Size: about 250–350 lines plus renames.
- Quick gate: fmt, clippy, and nextest on the two crates.
