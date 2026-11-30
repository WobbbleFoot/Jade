# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-30T05:28Z. Progress 146/166 PROGRESS steps (open: P19.03–P19.11 AW, P18.09, P15.04/06, P16.03–07, P17, P13.02b). main `72d9d8f` (BATCH-13); PR #12 linux job green in 17.2 min._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle | — | CI-SPEED-CORE merged (BATCH-12) |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged |
| queues-search | — | idle (no ready step) | — | P15.01b, P18.03 merged |
| interop-parity | — | idle; IMPORT-GUID-MAP / PERF-IMPORT-GUID queued (plan-first) | — | NEXTPOS-PARITY merged |
| platform | — | idle | — | WIRE-DECKOPTIONS merged (BATCH-10) |
| design-system | WARMUP-SCREENS | plan APPROVED (with apple-designer's 8–13); build dispatch next | 2026-11-30 | E2E-NO-TIMEOUTS merged (BATCH-13) |
| ui-study | — | idle | — | STUDY-ANSWER-MENU merged (BATCH-11) |
| ui-authoring | — | idle | — | EDITNOTE-OUTSIDE-STUDY merged (BATCH-11) |
| sync | — | idle | — | CI-SPEED-SYNC merged (BATCH-12) |
| apple-designer (owner's session, equal lead) | P19.11 AW-EXPLORE | waiting on the owner's A/B/C choice; R31 opsz fix planned for AW-PRIM part 1 | 2026-11-29 | P19.02 AW-TOKENS merged |
| PERF-AUDIT (research session) | DEPS-OPT-NAMED candidate | preparing the list; measures on the master's "go" | 2026-11-30 | Step 0 Rust re-measure done |

## In progress
- master: CI-SPEED finish. Step 0 app-suite re-measure (quiet window, apple-designer quiet from 05:14Z). Then: DEPS-OPT-NAMED measurement, WARMUP-SCREENS Phase A slot, the G3 red check, the checkpoint run.
- CI: verification dispatch 46357640023 on master/BATCH-13 (fork-build ×3 ci-release, heavy at full size, native); main push run for 72d9d8f.

## In review / waiting to merge
- —

## Queued next (in order)
1. WARMUP-SCREENS build (design-system; Phase A diagnosis first, ~30 min quiet).
2. BATCH-14 (master): tools/smoke/opsz.mjs (R31 check) + README line; DEPS-OPT-NAMED (Cargo.toml) once measured.
3. PALETTE-ESC-TEST (design-system, after WARMUP-SCREENS): pin CommandPalette.tsx:117.
4. CI-SPEED finish: before/after report, G3 red check (scratch), checkpoint run (hours, quiet machine; counts toward CP-05 part 2).
5. PERF backlog (plan-first): PERF-BACKUP, PERF-IMPORT-GUID, PERF-CHECKPOINT, PERF-ROWCACHE+ROWSQL, PERF-EXPORT-BULK, PERF-LEARN-QUEUE, PERF-MEDIA, PERF-STARTUP, PERF-BROWSE-PAGING, SIZE-IPC, SIZE-CRATETYPE, SIZE-ZIP+SCHEMARS, CI-QUERY-BUDGET, CI-BINARY-BUDGET.
6. Other: CCR-WINDOW-PARAMS, MAINTENANCE-MOUNT, ZOOM, MENU-UNHANDLED-FEEDBACK, CARDINFO-BROWSE, DECKOPTIONS-STALE, MODAL-KEY-GUARD, SMOKE-CI, IMPORT-REFRESH, WIRE-P15.01b, P18.09 (master), Preact table, CP-05 part 2, the wave2 preamble fix.

## Blocked
- P19.03 AW-PRIM onward: the owner's A/B/C choice (P19.11). P15.04 (owner screen-reader walkthrough), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0.

## Waiting on wobbblefoot
- P19.11: choose prototype A, B or C (then the master asks about B-Today's "4 due" against A-Q19).
- Long unbroken words in cards: wrap or scroll sideways.
- VM move; Preact decision once the table is ready; screen-reader pass; signing certificates.
- OK to remove worktrees (research-perf, research-ci2 and the merged agent worktrees).
- `just dev` check: Add cards, deck Options, Card Info Edit, Study menu.

## Merged (last 10)
BATCH-13 (PR #12) · BATCH-12 (PR #11) · BATCH-11 (PR #10) · CI-SPEED (PR #9) · PERF-AUDIT (docs) · BATCH-10 (PR #8) · P19.02 AW-TOKENS (PR #7, apple-designer) · BATCH-9 (PR #6) · BATCH-8 (PR #5) · BATCH-7 (PR #4)
