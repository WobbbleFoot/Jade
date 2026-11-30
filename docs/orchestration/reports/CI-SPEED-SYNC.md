# CI-SPEED-SYNC report (sync, branch agent/sync/CI-SPEED-SYNC, commit cbd0a40 + this report)

## Summary
One integration-test binary per sync crate, every fixed sleep replaced by a bounded condition wait, heavy loops scaled by the `ATHENA_HEAVY_CASES` helper (HEAVY-CASES.md semantics). No production behaviour change, no manifest change. Nothing deleted or weakened: all 160 old tests remain, plus 21 new.

## What changed
- **sync-server**: `tests/*.rs` moved (git mv) into `tests/it/` with `main.rs`. Modules: accounts, client, reliability (was `data_safety_sync`), deploy_kit, logging, media, media_store, sync, support, heavy.
- **sync-types**: `tests/it/main.rs` with codec_fuzz (was `data_safety_codec`), schema_snapshot, heavy.
- `tests/it/support.rs`: `wait_until(timeout, cond) -> bool` (10 ms poll, checks once even at zero timeout) and `wait_until_async`.
- `tests/it/heavy.rs` in each crate (about 15 lines plus tests; header names `crates/core/tests/it/heavy.rs`): unset gives `max(full/10, floor)` (never above full); `full`; a number N gives exactly N (no clamp); 0, empty, garbage, negative panic naming `ATHENA_HEAVY_CASES`. `scale()` prints the count run.
- Sleeps (all in tests except the one cfg(test) line):
  - reliability: 3 s sleep to `wait_until` (start returns 200, then abort); 250 ms backoff to `wait_until` (10 s deadline); server idle timeout 2 s to 150 ms.
  - tests/sync.rs: sleep after abort removed (abort releases the lock before replying; comment cites SYNC-FLAKE); sleeps after sanity mismatch and after the out-of-order 409 now `lock_becomes_free` (start+abort probe, 10 s deadline); the 600 ms idle-expiry sleep: idle 100 ms and `lock_becomes_free` (a probe `start`, because `finish` first would commit the note), then the old session's `finish` must be 409.
  - `src/sync.rs` unit test delay 200 ms to 30 ms with a comment on the ordering it tests.
- Heavy: codec_fuzz 3000 (floor 100) gives 300 by default; hostile_bodies 25 (floor 5) gives 5, seed 0 (zstd bomb) always runs. The 100-iteration abort loop and the 40-seed corrupt-replies loop stay full (no longer slow). The sweep tests (`failure_at_every_request`) are bounded by request count, not a seed count, so they were not reduced (coverage of "every request").

## Evidence (all `nice -n 19`; load shown; machine was busy throughout, so every timing is "under load")
- **Red first**: stubbed `scale_from` (returns full) and `wait_until` (returns false) failed 12 of 13 new tests (the 13th, floor<=full, passes by coincidence with the stub); implemented, 13/13 green. The sync-types heavy copy is byte-identical, so its red proof is the same.
- **G3 selection unchanged**: `cargo nextest list -p athena-sync-server -p athena-sync-types -E 'test(/data_safety/)'` before and after: the same 9 tests (7 in sync-server, 2 in sync-types), only the binary id and module prefix differ (`data_safety_sync data_safety_x` becomes `it reliability::data_safety_x`). Full sets: 160 before; after, 181 = the same 160 (names equal modulo the module prefix, checked by script) + 21 new (8 heavy tests x2 crates, 5 support tests). Lists are in the scratchpad `sync/` dir (before_tests.txt, after_tests.txt, g3_before.txt).
- **Timings** (both runs `cargo nextest run -p athena-sync-server -p athena-sync-types`):
  - before, load 9.4 to 10.7: total 38.3 s; slowest `data_safety_client_survives_corrupt_server_replies` 36.3 s; media_sync_failure 9.8 s; incremental 7.6 s; hostile_bodies 7.0 s; client::media_add_delete 8.3 s.
  - after, reduced, load 9.4 to 9.8: total 9.3 to 12.7 s (best 9.3 s); corrupt_server_replies 7.9 to 11.2 s (8.9 s alone, load 9); media_sync_failure 6.5 to 11.1 s; incremental 4.4 to 4.8 s; hostile_bodies 3.2 to 3.7 s; codec_fuzz 0.03 s.
  - `ATHENA_HEAVY_CASES=full`, load 9.6: 181/181 green, total 15.3 s; hostile_bodies 3.7 s; codec_fuzz 0.15 s (3000 cases).
  - **Target miss, honestly**: slowest sync test is still above 3 s under load (corrupt_server_replies and media_sync_failure at 7 to 11 s). Per-seed timing for corrupt_server_replies shows the sleeps are gone (retry waits 35 to 330 ms); what is left is 40 real syncs over HTTP plus about 14 idle expiries, under load 9. I did not reduce the sweep tests (that would weaken "every request"). Expect much less on an idle machine; I could not measure one.
- **Negative check** (temporary, reverted): idle timeout set to 3600 s: `corrupt_server_replies` FAILS at seed 3 after the 10 s deadline with `no recovery after corrupt reply ... busy`. `hostile_bodies` still passed (the noise leaves no session holding the lock in that run), so that wait is a guard, not a proof of the sleep it replaced.
- **Transient**: one `just check-fast` run took 126 s (corrupt 85 s, media_sync 126 s, even plain sync tests 10 to 24 s) while the machine was stalled by other agents; an immediate rerun was 9.3 s with the same code. Not a test regression, but it shows the 10 s deadlines have margin only to about 10x slowdown.
- **Quick gate**: `just check-fast` green (fmt, clippy -D warnings, nextest on both crates).

## Decisions and surprises (also in notes)
- `support` helpers return `bool` (assert at the call site with a message) rather than panicking.
- `lock_becomes_free` uses start+abort as the probe; abort is idempotent and does not touch the sanity-failed decision (verified by the tests passing).
- Idle timeout 150 ms in the reliability server means a session that sits idle over 150 ms (a >150 ms scheduler stall between two requests of one sync) would expire. Not seen in about 8 runs under load 9 to 10; watch for flakes. If it appears, raise only that constant.
- The pre-existing doc comment on `data_safety_abort_releases_the_lock_before_replying` still carries the A-Q6 line meant for the next test (merged doc comments); left as is, a one-line fix for a later step.
- Heredocs and `cd` compound commands are refused by the sandbox guard; used Write and plain commands.

## CCR / follow-ups
- None needed. Master: check this heavy copy against core-storage's canonical `crates/core/tests/it/heavy.rs` (same semantics: unset `max(full/10, floor)`, `full`, N exact, 0/empty/garbage panic).
- `media_add_delete_and_conflict` (client) is 4 to 8 s under load and not in my plan; a candidate for a later profile.
