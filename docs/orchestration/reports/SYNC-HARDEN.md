# SYNC-HARDEN report

Branch `agent/sync/SYNC-HARDEN`. Skills loaded: security-audit, m07-concurrency, tdd, ponytail.

## Summary
- F8: login lockout is keyed by (email, client IP). An attacker locks only itself; the victim from another IP logs in. The per-IP lockout (4x threshold) still stops one IP spraying many emails. Existing test "locked from any IP" was changed to the new rule (spec change, not weakened); new test `an_attacker_cannot_lock_the_victim_out_from_another_ip`.
- F9: `Lockout` forgets entries an hour after the last failure / end of lock, and is capped at 10 000 keys (prune expired, then evict soonest-to-expire). `client_ip` canonicalises IPv4-mapped IPv6 (matches IPv4 `TRUSTED_PROXIES`) and buckets IPv6 per /64. Tests for each.
- F10: manual redacting `Debug` for `UserRow` and `TokenHashes`; test checks no hash in output.
- F11 verified, no change needed: `sync_auth.rs` tests `existing_file_token_migrates_then_the_file_is_deleted` and `debug_never_shows_tokens` exist; `SyncAuth` Debug is manual (endpoint only); the only print in the sync commands is an emit error with no token.
- SYNC-FLAKE root cause: `POST /v1/sync/abort` replied before the session thread rolled back and released the per-user file lock, so an immediate `start` (or the final honest `sync_via`, which had no retry) got 409. The test's 5 s retry loop masked it for the raw calls. Reproduced under 6 CPU spinners with the new regression test `data_safety_abort_releases_the_lock_before_replying` (fails: 409 at start 1; passes after fix). Fix: `Sessions::abort` waits for the file lock. I removed the retry loop from the original test. `data_safety_sync` 7/7 three times under load.
- `run_logged` (`tools/gates/lib.sh`): prints the whole log up to 400 lines, else the first FAIL/STDOUT/STDERR block (up to 400 lines) plus the last 40.

## Residual risk
- Distributed guessing of one account from many IPs is no longer slowed by the account counter (each IP gets its own 5 tries then backoff; each IP is also rate limited). Accepted trade-off for F8; a global per-email soft limit could be added if wanted.
- IPv6 /64 bucketing means one noisy /64 (e.g. a shared ISP prefix) shares a bucket.
- Did not run the app-level cargo tests (no change there).

## Files
crates/sync-server/src/{limiter,app,accounts,db,sync}.rs, crates/sync-server/tests/{accounts,data_safety_sync}.rs, tools/gates/lib.sh.
