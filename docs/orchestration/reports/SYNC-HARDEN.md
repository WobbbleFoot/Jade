# SYNC-HARDEN report

Branch `agent/sync/SYNC-HARDEN`. Skills loaded: security-audit, m07-concurrency, tdd, ponytail.

## Summary
- F8: login lockout is keyed by (email, client IP). An attacker locks only itself; the victim from another IP logs in. The per-IP lockout (4x threshold) still stops one IP spraying many emails. Existing test "locked from any IP" was changed to the new rule (spec change, not weakened); new test `an_attacker_cannot_lock_the_victim_out_from_another_ip`.
- F9: `Lockout` forgets entries an hour after the last failure / end of lock, and is capped at 10 000 keys (prune expired, then evict soonest-to-expire). `client_ip` canonicalises IPv4-mapped IPv6 (matches IPv4 `TRUSTED_PROXIES`) and buckets IPv6 per /64. Tests for each.
- F10: manual redacting `Debug` for `UserRow` and `TokenHashes`; test checks no hash in output.
- F11 verified, no change needed: `sync_auth.rs` tests `existing_file_token_migrates_then_the_file_is_deleted` and `debug_never_shows_tokens` exist; `SyncAuth` Debug is manual (endpoint only); the only print in the sync commands is an emit error with no token.
- SYNC-FLAKE root cause: `POST /v1/sync/abort` replied before the session thread rolled back and released the per-user file lock, so an immediate `start` (or the final honest `sync_via`, which had no retry) got 409. The test's 5 s retry loop masked it for the raw calls. Reproduced under 6 CPU spinners with the new regression test `data_safety_abort_releases_the_lock_before_replying` (fails: 409 at start 1; passes after fix). Fix: `Sessions::abort` waits for the file lock. I removed the retry loop from the original test. `data_safety_sync` 7/7 three times under load.
- `run_logged` (`tools/gates/lib.sh`): prints the whole log up to 400 lines, else the first FAIL/STDOUT/STDERR block (up to 400 lines) plus the last 40.

## Round 2 (master review)
- Distributed guessing: new per-email limit across all IPs (`email_lockout`, threshold 20x the per-client one, same backoff). Once tripped, a client is refused (429, before the password is checked) unless its (email, IP bucket) logged in successfully before. `KnownClients` remembers successes for 30 days, capped at 10 000 and pruned like `Lockout`. Tests: `a_botnet_guessing_one_account_trips_the_email_limit` (fresh IP refused even with the right password), `the_real_user_still_logs_in_from_a_known_ip_while_the_email_limit_is_tripped` (and the limit lapses after a quiet period), `known_clients_expire_and_stay_bounded`.
- `Sessions::abort` is bounded by `ABORT_WAIT` (10 s). On timeout the handler logs a warning and replies `Empty`: abort is idempotent and already took effect (session removed, rollback continues), so an error would only make the client retry; a too-early `start` gets the normal 409 it already handles. Tests in `sync.rs` `abort_tests`: lock held past the timeout returns promptly with `false` and the session is gone; free lock returns `true`.
- `run_logged` self-test: `bash tools/gates/tests/run_logged.sh` (short log printed in full; long log prints the FAIL block, panic text and tail, skips early noise; success silent). Output: `run_logged self-test PASS`.
- Build note: cargo with the full shell env hits the sccache SUN_LEN error here; `env -i HOME=$HOME PATH=$PATH cargo ...` works with sccache kept on.

## Residual risk
- A shared IPv6 /64 (e.g. an ISP prefix) shares one rate-limit bucket.
- The per-email limit also refuses the real user on a new IP (travel, new device) while a botnet attack is running; the limit lapses after the backoff (up to 1 h of quiet).
- Per-email counters are in memory: a restart clears them.

## Files
crates/sync-server/src/{limiter,app,accounts,db,sync}.rs, crates/sync-server/tests/{accounts,data_safety_sync}.rs, tools/gates/lib.sh, tools/gates/tests/run_logged.sh.
