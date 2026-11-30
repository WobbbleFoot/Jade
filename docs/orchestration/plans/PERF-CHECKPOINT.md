# PERF-CHECKPOINT: approved plan (core-storage a82f30b39a9b4dde7, 2026-11-30)

The full plan is the agent's phase-1 PLAN in LOG.md.

- **Pragmas:** `wal_autocheckpoint=10000` pages (a backstop; commits never checkpoint in normal use) and `journal_size_limit` ~4 MiB on the collection connection.
- **Checkpointer:** new `storage/checkpointer.rs`, a core-owned `std::thread` per file-backed collection.
  - Stopped and joined in close/Drop before the final FULL; Condvar stop.
  - Polls `<db>-wal` every 500 ms with `Instant` timing.
  - Triggers: >= 1000 pages, or non-empty and idle 2 s; no repeat on an unchanged WAL.
  - Each pass opens its own short connection and runs `wal_checkpoint(PASSIVE)`; busy and errors are ignored; no panics.
  - `run_once` is pub(crate) for tests.
- **Unchanged:** `checkpoint_truncate`, FULL at close and before a full upload, `synchronous=NORMAL`. No public API change, no CCR.
- **Tests 1–9, red first:**
  - commit never checkpoints;
  - pragmas;
  - `run_once` shrinks the WAL;
  - trigger rules without sleeps;
  - concurrent stress with integrity, undo and reopen;
  - a pinning reader does not block;
  - backup TRUNCATE on the first attempt;
  - lifecycle joins (Windows file delete);
  - no leaked statements.
- **Measurement** (quiet slot, 10–15 min, 200k, release): answer max/p99 over 500 answers (target < 10 ms), WAL size before backup, lock time and retries, the first-after-big-write stall.

## Master answers (PLAN-OK)
1. The 10000-page backstop plus `journal_size_limit` is confirmed (deliberate deviation from the audit's 0; record it in the report).
2. The thread lives in core, not the app periodic tick: confirmed (keeps the flush off the collection lock).
3. No backup pause hook now. Add the flag only if the probe shows checkpointBusy.
4. The master adds the ADR-0008 line at merge.
5. Effort high (storage concurrency, data safety). Stop at PARTIAL "QUIET SLOT NEEDED" before timing.
