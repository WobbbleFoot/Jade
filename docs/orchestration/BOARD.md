# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T09:04Z by the fresh master (project-hercules-72). Progress 146/166 PROGRESS steps. main `aa624ca` = `7c56dc4` (BATCH-16) + docs; main CI green._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-BACKUP | PLAN-OK (plans/PERF-BACKUP.md); build not dispatched; held on disk space (refused target/ cleanup, owner asked) | 2026-11-30 | CI-SPEED-CORE merged |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | PERF-LEARN-QUEUE | PLAN-OK; build not dispatched; held on disk space (refused target/ cleanup, owner asked) | 2026-11-30 | WIRE-CMD-SCHED merged |
| queues-search | PERF-BROWSE-PAGING-a | PLAN-OK; build not dispatched; held on disk space (refused target/ cleanup, owner asked) | 2026-11-30 | P15.01b, P18.03 merged |
| interop-parity | PERF-IMPORT-GUID | PLAN-OK; build not dispatched; held on disk space (refused target/ cleanup, owner asked) | 2026-11-30 | NEXTPOS-PARITY merged |
| platform | SIZE-CRATETYPE | PLAN-OK; build not dispatched; held on disk space (refused target/ cleanup, owner asked) | 2026-11-30 | WIRE-DECKOPTIONS merged |
| design-system | PALETTE-ESC-TEST | plan phase (a70cc11d868debe4e) | 2026-11-30T09:09Z | WARMUP-SCREENS merged (BATCH-16) |
| ui-study | CARDINFO-BROWSE | plan phase, high (a6766ab75e72d79c8) | 2026-11-30T09:09Z | STUDY-ANSWER-MENU merged |
| ui-authoring | MAINTENANCE-MOUNT | plan phase, high (a1c86c0c1ddcfd802) | 2026-11-30T09:09Z | EDITNOTE-OUTSIDE-STUDY merged |
| sync | — | idle | — | CI-SPEED-SYNC merged |
| apple-designer (owner's session, equal lead) | P19.11 AW-EXPLORE | waiting on the owner's A/B/C choice; R31 fix planned for AW-PRIM part 1 | 2026-11-29 | P19.02 merged |
| PERF-AUDIT (research session) | — | idle; re-measures each PERF item on main after merge | — | DEPS-OPT-NAMED measured |
| ci-speed-pipeline-optimization (side session, new 09:04Z) | — | idle; not started by the master; read-only unless the owner says otherwise | 2026-11-30 | — |

## In progress
- Plan phases: MAINTENANCE-MOUNT (ui-authoring), CARDINFO-BROWSE (ui-study), PALETTE-ESC-TEST (design-system).
- Held: the five PERF builds, until disk space is freed (19 GB free; my target/ cleanup was refused; the owner decides).

## In review / waiting to merge
- —

## Queued next (in order)
1. PERF builds: PERF-BACKUP (high), PERF-IMPORT-GUID, PERF-LEARN-QUEUE, SIZE-CRATETYPE, PERF-BROWSE-PAGING-a.
2. PALETTE-ESC-TEST (design-system).
3. CI-SPEED finish: watch the nightly heavy cron after 2026-12-01 03:17Z; the G3 red check (handoff §2.6b); the checkpoint run (also CP-05 part 2).
4. Next PERF waves: PERF-CHECKPOINT, PERF-ROWCACHE+ROWSQL, PERF-EXPORT-BULK, PERF-MEDIA, PERF-STARTUP, SIZE-IPC, SIZE-ZIP/SCHEMARS (master), DEPS-OPT-BISECT (PERF-AUDIT), PERF-BROWSE-PAGING-b (+CCR-BROWSE-TOTAL, WIRE).
5. P18.09 (master); follow-up queue in the handoff §8.

## Blocked
- P19.03 AW-PRIM onward: the owner's A/B/C choice (P19.11). P15.04 (owner screen-reader walkthrough), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0.

## Waiting on wobbblefoot
- Disk: approve clearing target/ in the 11 merged idle worktrees (~61 GB), or another way; the PERF builds wait on it.
- Is the side session ci-speed-pipeline-optimization yours?
- P19.11: choose prototype A, B or C (then the master asks about B-Today's "4 due" against A-Q19).
- Long unbroken words in cards: wrap or scroll sideways.
- VM move; Preact decision once the table is ready; screen-reader pass; signing certificates.
- OK to remove the merged agent worktrees (64 worktrees, disk 91 %).
- `just dev` check: Add cards, deck Options, Card Info Edit, Study menu.

## Merged (last 10)
BATCH-16 (PR #15) · BATCH-15 (PR #14) · BATCH-14 (PR #13) · BATCH-13 (PR #12) · BATCH-12 (PR #11) · BATCH-11 (PR #10) · CI-SPEED (PR #9) · PERF-AUDIT (docs) · BATCH-10 (PR #8) · P19.02 AW-TOKENS (PR #7)
