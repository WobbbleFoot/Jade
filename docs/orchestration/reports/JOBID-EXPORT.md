# JOBID-EXPORT report

## Summary
- Branch `agent/ui-authoring/JOBID-EXPORT`, from main `d96fe704`. One fix commit.
- `ExportDeckDialog` now takes its job id from the shared counter (`newJobId` in `features/maintenance/api.ts`, deep import like `fsrsJob.ts`). `nextJobId` (a `Math.random` id in [0, 2^31)) is deleted from `features/options/extras/logic.ts`. It was the only hand-made job id left in `app/src`.
- Tests (extras.test.tsx): T1 export receives `newJobId()+1` (safe integer, >= 1,000, counter advances after it) and `extras/logic` no longer exports `nextJobId`; T2 with `Date` frozen at one instant, two exports interleaved with `newJobId()` calls give distinct, strictly increasing ids.
- Red/green: both new tests red on the old code (T1: `expected 1171238368 to be 1001`; T2: `[1001, 59121104, 1002, ...]` not increasing), green after the change (10/10 in the file), red again with the old source put back (2 failed, 8 passed), then restored. A first red run also showed the `nextJobId` assertion failing; I moved it after the id assertions so the id check is the first red.
- `just check-fast`: OK (eslint, prettier, tsc, vitest related 22 passed). Prettier needed one reflow of the import in `ExportDeckDialog.tsx`, fixed.
- Gates quick (`--paths` the three files): G0 PASS, G1 PASS (22 tests), G8 PASS. No G-line failed or skipped.
- Files changed: only `app/src/features/options/extras/{ExportDeckDialog.tsx,logic.ts,extras.test.tsx}`, plus this report and the notes line.
- Owner answers applied: A-NAME-JADE (no user-visible name in this change; no strings touched).
- Skills loaded: vitest-v4, frontend-design (no visual change).

## Notes
- The worktree had no `node_modules`; I ran `pnpm install --frozen-lockfile --offline` in `app/` (no manifest or lockfile change).
- No Playwright, no cargo, no CCR, no OPEN_QUESTIONS entry.
