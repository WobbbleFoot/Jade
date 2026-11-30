# JOBID-EXPORT: plan (agent a26fa00b67ba57338 phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN (read-only, nothing edited, no branch, no gate). Two PLAN blocks. Base main @ 95a2f28b, today's names.

=====================================================================
PLAN 1: JOBID-EXPORT   (branch agent/ui-authoring/JOBID-EXPORT)
=====================================================================
Owner answers: none in this step's index. I will still read ANSWERS_FOR_OPEN_QUESTIONS.md at build start and report the line.

1. Every hand-made job id in app/src (grep of Math.random, Date.now, counters, randomUUID, `jobId`, `newJobId`; tests and bindings excluded)
- ONE offender: `app/src/features/options/extras/logic.ts:49-51`, `export function nextJobId(): number { return Math.floor(Math.random() * 2 ** 31); }`. Its one caller is `app/src/features/options/extras/ExportDeckDialog.tsx:15` (import) and `:49` (`.exportApkg(..., nextJobId())`). Both files are in my folders (features/options/extras).
- Why it is a bug: the shared counter (`features/maintenance/api.ts:41`, starts at 1,000) and a random id in [0, 2^31) can collide. The Rust `JobRegistry::start` rejects a duplicate running id, and progress and cancel are keyed by id only (SYNC-JOBID plan). A random id can hit a running counter id. It is rare, but it is the same class SYNC-JOBID fixed.
- Everything else already uses the shared one: import (`import/api.ts:10,70`), sync (`sync/api.ts:96`), profiles (`profiles/api.ts:3`, `BackupsPanel.tsx:60`), `options/api.ts:16,179`, `options/fsrsJob.ts:7,30`. The other Date.now/Math.random hits (study timers, toasts, lazy-popup, mock base `localModified`, plugins session) are not job ids. `ipc/mock/scenarios/import.ts` only receives ids. No file outside my folders needs a change.
- Note: ExportDeckDialog has no mock-progress path in its test that depends on the number, but `extras.test.tsx` may import `nextJobId`. I will check at build start. If it does, I update the import.

2. Red tests first (in `features/options/extras/extras.test.tsx`)
- T1 (format and sharing): `import { newJobId } from "../../maintenance/api"`. Assert that `ExportDeckDialog`'s export call receives an id equal to the previous `newJobId()` + 1, using a spy on `api.exportApkg`. This is red today (random id). Also assert `extras/logic` no longer exports `nextJobId` (`expect("nextJobId" in await import("./logic")).toBe(false)`).
- T2 (same-millisecond uniqueness): with `vi.useFakeTimers()` frozen at one instant, open and confirm the export twice and interleave `newJobId()` calls; assert all the captured ids are distinct and strictly increasing. Red today in the probabilistic sense only. T1 is the deterministic red; T2 guards against a later timestamp-based regression.
- Format: ids are positive safe integers from the shared counter, at least 1,000 (same assertion `maintenance.test.tsx:223` already makes for import).
- I will prove each red by running it on the old code before the change (red-green-proof), then revert-check.

3. The change
- `logic.ts`: delete `nextJobId` and its comment. `ExportDeckDialog.tsx`: `import { newJobId } from "../../maintenance/api"` (deep import in the same pattern as `fsrsJob.ts`) and call `newJobId()`.
- Test `extras.test.tsx`: add T1 and T2.

4. Size: about 6 changed lines of source, about 40 lines of test. No strings, no baselines, no gallery, no e2e. Quick gate only. Effort: medium, fix-class so master may set high. One commit: `fix(options): export dialog uses the shared job id (JOBID-EXPORT)`.

## Master's answers (PLAN-OK, 2026-11-30)
Approved as planned. Fix work: fresh agent, effort high, skills vitest-v4 and frontend-design. One commit.
