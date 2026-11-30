# SYNC-JOBID: approved plan (sync afa8c6fe5111caf90, 2026-11-30)

- **Change:** `features/sync/api.ts` replaces its own counter (from 1) with `export { newJobId } from "../maintenance/api";`. useSync.ts is unchanged. No cycle; no ipc change.
- **Tests first** (`sync.test.tsx`, red today):
  - T1: the same function from sync, import and maintenance;
  - T2: a sync run after a maintenance id gets that id + 1;
  - T3: 2,000 alternating sync and import ids are all unique.
- **Rust:** `JobRegistry::start` rejects a duplicate running id (`profile/jobs.rs`). Cancel and progress are keyed by id only, so the UI counter is the only guard.

## Master answers (PLAN-OK)
1. Approved as planned. Effort high (fix).
2. **Grant:** update the stale comment at `app/src/features/maintenance/api.ts:35-37` (comment only) to say the counter is shared by every feature.
3. **Follow-up for the master to queue (not this step):** JOBID-EXPORT (ui-authoring). `features/options/extras/logic.ts:49` uses a random `nextJobId`; switch it to `newJobId`.
4. Read the owner answers file at the start of the build; report the line.
