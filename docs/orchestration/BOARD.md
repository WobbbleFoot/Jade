# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T09:23Z (master session master-session-housekeeping-plan). Progress 146/166 PROGRESS steps. main `a49ec9b` (BATCH-16 + docs); main CI green._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-BACKUP | building, high (a5a523da3306fedf3); stops at QUIET SLOT | 2026-11-30T09:23Z | CI-SPEED-CORE merged |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | PERF-LEARN-QUEUE | building (a9bb50fd210e9de4d); stops at QUIET SLOT | 2026-11-30T09:23Z | WIRE-CMD-SCHED merged |
| queues-search | PERF-BROWSE-PAGING-a | building (ad86005f0aa7a88c3); stops at QUIET SLOT | 2026-11-30T09:23Z | P15.01b, P18.03 merged |
| interop-parity | PERF-IMPORT-GUID | building (ad2315d1db41712c8); stops at QUIET SLOT | 2026-11-30T09:23Z | NEXTPOS-PARITY merged |
| platform | SIZE-CRATETYPE | building (a58684ff0c64eb070); stops at QUIET SLOT | 2026-11-30T09:23Z | WIRE-DECKOPTIONS merged |
| design-system | PALETTE-ESC-TEST | PLAN received; PLAN-OK pending apple-designer's read | 2026-11-30T09:23Z | WARMUP-SCREENS merged (BATCH-16) |
| ui-study | CARDINFO-BROWSE | PLAN received; owner OK'd test change (A-CARDINFO-BROWSE-TEST); PLAN-OK pending apple-designer's read | 2026-11-30T09:23Z | STUDY-ANSWER-MENU merged |
| ui-authoring | MAINTENANCE-MOUNT | PLAN received; PLAN-OK pending apple-designer's read | 2026-11-30T09:23Z | EDITNOTE-OUTSIDE-STUDY merged |
| sync | — | idle | — | CI-SPEED-SYNC merged |
| apple-designer (owner's session, equal lead; now apple-designer-f7) | P19.11 AW-EXPLORE | waiting on the owner's A/B/C choice; reading the 3 wave-1 plans | 2026-11-30 | P19.02 merged |
| PERF-AUDIT (research session) | — | idle; re-measures each PERF item on main after merge | — | DEPS-OPT-NAMED measured |
| ci-speed-pipeline-optimization (= previous master 3df9e55c, by its own account) | — | idle, does nothing, touches no shared file; owner may close it | 2026-11-30 | handed off at 07:28Z |

## In progress
- Building (each stops at QUIET SLOT NEEDED before timing): PERF-BACKUP, PERF-IMPORT-GUID, PERF-LEARN-QUEUE, SIZE-CRATETYPE, PERF-BROWSE-PAGING-a.
- Plans in hand, PLAN-OK pending apple-designer's read: MAINTENANCE-MOUNT, CARDINFO-BROWSE, PALETTE-ESC-TEST.

## In review / waiting to merge
- —

## Queued next (in order)
1. Quiet slots for the 5 PERF proofs, one at a time; then review and BATCH-17+.
2. Builds of MAINTENANCE-MOUNT, CARDINFO-BROWSE, PALETTE-ESC-TEST after PLAN-OK.
3. CI-SPEED finish: watch the nightly heavy cron after 2026-12-01 03:17Z; the G3 red check (handoff §2.6b); the checkpoint run (also CP-05 part 2).
4. Next PERF waves: PERF-CHECKPOINT, PERF-ROWCACHE+ROWSQL, PERF-EXPORT-BULK, PERF-MEDIA, PERF-STARTUP, SIZE-IPC, SIZE-ZIP/SCHEMARS (master), DEPS-OPT-BISECT (PERF-AUDIT), PERF-BROWSE-PAGING-b (+CCR-BROWSE-TOTAL, WIRE).
5. P18.09 (master); follow-up queue in the handoff §8.

## Blocked
- P19.03 AW-PRIM onward: the owner's A/B/C choice (P19.11). P15.04 (owner screen-reader walkthrough), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0.

## Waiting on wobbblefoot
- P19.11: choose prototype A, B or C (then the master asks about B-Today's "4 due" against A-Q19).
- Long unbroken words in cards: wrap or scroll sideways.
- VM move; Preact decision once the table is ready; screen-reader pass; signing certificates.
- OK to remove the merged agent worktrees (64 worktrees, disk 91 %).
- `just dev` check: Add cards, deck Options, Card Info Edit, Study menu.

## Merged (last 10)
BATCH-16 (PR #15) · BATCH-15 (PR #14) · BATCH-14 (PR #13) · BATCH-13 (PR #12) · BATCH-12 (PR #11) · BATCH-11 (PR #10) · CI-SPEED (PR #9) · PERF-AUDIT (docs) · BATCH-10 (PR #8) · P19.02 AW-TOKENS (PR #7)
