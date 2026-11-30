# PERF-CHECKPOINT: review round 1 (master, 2026-11-30): CHANGES_REQUESTED

Resume a13a194d2ceea4581 (high effort; branch at 2ee6fd84) with these findings, after apple-designer's local visual run ends.

1. **Blocking.** `perf_bench_backup_lock_time` (PERF-BACKUP) now fails 5 of 8 times on ext4 with `Conflict/checkpointBusy`. A backup right after a huge commit loses to our own checkpointer's multi-second PASSIVE pass. The plan's answer 3 said to add the pause only if the probe shows checkpointBusy; it does. Fix:
   - the backup's `start_backup` path tells the checkpointer to pause;
   - it interrupts the in-flight pass through that connection's rusqlite `InterruptHandle` (an interrupted checkpoint is safe, and progress made so far is kept);
   - it waits for the pass to return (bounded, a Condvar, no sleeps in tests);
   - it runs TRUNCATE, then resumes the checkpointer on every path, including errors (a guard with Drop).
   - No new public API.
   Tests, red first:
   - (a) a backup during an in-flight pass succeeds on the first TRUNCATE attempt;
   - (b) the checkpointer resumes after a backup error;
   - (c) pause and resume across close and Drop don't deadlock;
   - (d) the existing 17 stay green.
2. **Proof in a quiet slot** (wait for the master's "quiet slot: go"):
   - `perf_bench_backup_lock_time` 8 of 8 on ext4 (`TMPDIR` on /home), reporting the lock time per run;
   - re-run the 500-answer ext4 probe once, to show answers unchanged.
3. **Idle trigger stays at 2 s.** The paced 2.1 s case (one answer at 10.5 ms) is an adversarial alignment; any idle value collides with some study pace. Note it in the report as a known limit.
4. **Keep the env knobs.** In the report, document that timing needs `TMPDIR` on a real disk.
5. Then `just check-fast` and the quick gate. The G1 ignore count 3 is approved.
