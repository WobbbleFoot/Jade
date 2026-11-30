# Report SYNC-JOBID
**Agent:** sync · **Branch:** agent/sync/SYNC-JOBID (cut from main @ 89315e21, no fast-forward needed) · **Status:** DONE

Owner answers applied: A-P16.01, A-Q6, A-ANKI-REF, A-NAME-JADE (read first; no effect on this step: no new strings, no external-data reader, no Anki source needed)
Skills loaded: vitest-v4, m07-concurrency

## Summary
- Bug: the sync UI had its own job-id counter starting at 1, the rest of the app shares the one in `maintenance/api.ts` (starts at 1,000). Two counters could hand the same id to overlapping jobs, and core rejects a duplicate running id while cancel and progress are keyed by id only.
- Fix: `features/sync/api.ts` now has `export { newJobId } from "../maintenance/api";` in place of its counter. `useSync.ts` is unchanged (it still imports `newJobId` from `./api`). No import cycle, no ipc change.
- Stale comment at `features/maintenance/api.ts:35-37` (granted, comment only) now says the counter is shared by every feature, sync included.

## Tests (red then green)
In `app/src/features/sync/sync.test.tsx`, new `describe("job ids")`:
- T1 sync, import and maintenance `newJobId` are the same function.
- T2 a sync id after a maintenance id is that id + 1.
- T3 2,000 alternating sync and import ids are all unique.
Red before the fix: 3 failed, 30 skipped (T2: got 1 expected 1001; T3: 1999 unique of 2000, the old counter overlapped the shared one). Green after: sync + maintenance suites 82 passed.

## Gates
```
just check-fast: OK (3 changed files): eslint, prettier, tsc, vitest related 33 files / 432 tests passed
G0 PASS — app (11s)
G1 PASS — vitest 432 (35s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (48s)
```

## Notes and follow-ups
- JOBID-EXPORT (for the master to queue, ui-authoring): `features/options/extras/logic.ts:49` uses a random `nextJobId`; switch it to `newJobId`.
- Surprise: the master's brief said the `CARGO_TARGET_DIR` advice is at notes/sync.md:31. On this base line 31 is the `TMPDIR=target/tmp CARGO_INCREMENTAL=0` disk tip and no `CARGO_TARGET_DIR` text exists in the file. I left that line as is and added a SYNC-JOBID note saying TOOLING-2 supersedes it (never set CARGO_TARGET_DIR).
- No CCR needed. No contract, manifest or binding touched.

## Files
app/src/features/sync/api.ts, app/src/features/sync/sync.test.tsx, app/src/features/maintenance/api.ts (comment only), docs/orchestration/notes/sync.md, docs/orchestration/reports/SYNC-JOBID.md
