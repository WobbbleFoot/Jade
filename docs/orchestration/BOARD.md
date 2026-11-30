# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T09:35Z (master session master-session-housekeeping-plan). Progress 146/166 PROGRESS steps. main `2ed76cc` (BATCH-16 + docs); main CI green._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-BACKUP | building, high (a5a523da3306fedf3); stops at QUIET SLOT | 2026-11-30T09:23Z | CI-SPEED-CORE merged |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | PERF-LEARN-QUEUE | PARTIAL, parked for QUIET SLOT (~5 min) (a9bb50fd210e9de4d); next LEARN-QUEUE-PARITY | 2026-11-30T09:35Z | WIRE-CMD-SCHED merged |
| queues-search | PERF-BROWSE-PAGING-a | PARTIAL, pre-reviewed, parked for QUIET SLOT (~10 min) (ad86005f0aa7a88c3) | 2026-11-30T09:35Z | P15.01b, P18.03 merged |
| interop-parity | PERF-IMPORT-GUID | PARTIAL, parked for red proof + QUIET SLOT (~5 min) (ad2315d1db41712c8) | 2026-11-30T09:35Z | NEXTPOS-PARITY merged |
| platform | SIZE-CRATETYPE | PARTIAL, parked for QUIET SLOT (~6 min) (a58684ff0c64eb070); fork-build CI run 46391654793 | 2026-11-30T09:35Z | WIRE-DECKOPTIONS merged |
| design-system | PALETTE-ESC-TEST | building (a75085bd589017452) | 2026-11-30T09:35Z | WARMUP-SCREENS merged (BATCH-16) |
| ui-study | CARDINFO-BROWSE | building, high (a295b10f42ad6d6ba) | 2026-11-30T09:35Z | STUDY-ANSWER-MENU merged |
| ui-authoring | MAINTENANCE-MOUNT | building, high (a084c69afcaa6cdab) | 2026-11-30T09:35Z | EDITNOTE-OUTSIDE-STUDY merged |
| sync | — | idle | — | CI-SPEED-SYNC merged |
| apple-designer-f7 (owner's session, equal lead) | P19.11 AW-EXPLORE | owner chose (relayed, unconfirmed wording): C's feel + B's speeds + a faint Athena-colour background; resume plan awaiting owner approval | 2026-11-30T09:35Z | P19.02 merged |
| PERF-AUDIT (research session) | — | idle; re-measures each PERF item on main after merge | — | DEPS-OPT-NAMED measured |
| ci-speed-pipeline-optimization (= previous master 3df9e55c, by its own account) | — | idle, does nothing, touches no shared file; owner may close it | 2026-11-30 | handed off at 07:28Z |

## In progress
- Building: PERF-BACKUP (core-storage), MAINTENANCE-MOUNT, CARDINFO-BROWSE, PALETTE-ESC-TEST.
- Parked for one quiet window (~40 min, booked with apple-designer-f7 + PERF-AUDIT once compiles settle): PERF-LEARN-QUEUE 5 min, PERF-IMPORT-GUID 5 min (after its red proof), SIZE-CRATETYPE 6 min, PERF-BROWSE-PAGING-a 10 min; PERF-BACKUP ~10 min when it parks.
- CI: SIZE-CRATETYPE fork-build run 46391654793.

## In review / waiting to merge
- —

## Queued next (in order)
1. Quiet slots for the 5 PERF proofs, one at a time; then review and BATCH-17+.
2. New fix steps: LEARN-QUEUE-PARITY (scheduler, high), CSV-GUID-PARITY (interop-parity), DBCHECK-CANCEL-MID (core-storage) — plan-first, after their agents' PERF steps merge.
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
