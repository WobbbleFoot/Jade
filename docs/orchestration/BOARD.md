# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T10:37Z (master session master-session-housekeeping-plan). Progress 147/166 PROGRESS steps (P19.11 merged this session). main `4bdd699` (BATCH-16 + docs); main CI green. Disk 66 % (67 GB free), 16 worktrees._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-BACKUP | PARTIAL, pre-reviewed (no findings); parked for QUIET SLOT ~10 min (a5a523da3306fedf3) | 2026-11-30 | CI-SPEED-CORE merged |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | PERF-LEARN-QUEUE | PARTIAL; parked for QUIET SLOT ~5 min (a9bb50fd210e9de4d); next LEARN-QUEUE-PARITY | 2026-11-30 | WIRE-CMD-SCHED merged |
| queues-search | PERF-BROWSE-PAGING-a | PARTIAL, pre-reviewed (matches Anki sqlwriter); parked for QUIET SLOT ~10 min (ad86005f0aa7a88c3) | 2026-11-30 | P15.01b, P18.03 merged |
| interop-parity | PERF-IMPORT-GUID | PARTIAL, red proof done (6/6); parked for QUIET SLOT ~5 min (ad2315d1db41712c8) | 2026-11-30 | NEXTPOS-PARITY merged |
| platform | SIZE-CRATETYPE | PARTIAL; CI + fork-build on 3 OSes green (run 46391654793); parked for QUIET SLOT ~6 min (a58684ff0c64eb070) | 2026-11-30 | WIRE-DECKOPTIONS merged |
| design-system | PALETTE-E2E-VACUOUS | PARTIAL, proofs done (deviation accepted); parked for contention ×20 in the quiet window (ae7fbefa4ed539f4a); PALETTE-ESC-TEST in BATCH-17 | 2026-11-30T10:17Z | WARMUP-SCREENS merged |
| ui-study | — | idle; CARDINFO-BROWSE APPROVED (incl. the key-guard bug fix), joins BATCH-18 | 2026-11-30T10:17Z | STUDY-ANSWER-MENU merged |
| ui-authoring | — | idle; MAINTENANCE-MOUNT approved, in BATCH-17 | 2026-11-30 | EDITNOTE-OUTSIDE-STUDY merged |
| sync | — | idle; next SYNC-JOBID (small) | — | CI-SPEED-SYNC merged |
| apple-designer (session build-alive-focus-design; equal lead; **top priority**) | P19.03–P19.10 re-plan | AW-EXPLORE (P19.11) MERGED 04e674c; re-plan to the owner next (fresh session likely); AW-PRIM branches only after BATCH-17/18 are on main | 2026-11-30T10:37Z | P19.11 merged |
| Project Hercules chat agent (owner's read-only chat session) | — | relays owner questions | 2026-11-30 | Preact answer delivered |
| ci-speed-pipeline-optimization (previous master 3df9e55c) | — | idle, still listed; owner may close it | 2026-11-30 | handed off 07:28Z |
| PERF-AUDIT | — | session ended; post-merge re-measurement falls to the agents' own before/after timings unless restarted | — | DEPS-OPT-NAMED measured |

## In progress
- **CI:** BATCH-17 PR #16 (MAINTENANCE-MOUNT + PALETTE-ESC-TEST): linux (gates) PASS. Local G6 visual (PW_VISUAL=1, zero differences, 2 workers) after the quiet window, then merge.
- **CI:** TOOLING-1 PR #17 (incremental tsc; touched-only lint at quick level; --no-warn-ignored), full unfiltered run.
- **Order (owner: apple-designer top priority):** apple-designer's runs first, then the PERF quiet window, then BATCH-17's G6 visual.
- **Parked for one quiet window** (booked with apple-designer once the two builds park): PERF-LEARN-QUEUE 5 min, PERF-IMPORT-GUID 5 min, SIZE-CRATETYPE 6 min, PERF-BROWSE-PAGING-a 10 min, PERF-BACKUP 10 min, PALETTE-E2E-VACUOUS contention ~2 min.

## In review / waiting to merge
- BATCH-17 (PR #16): MAINTENANCE-MOUNT, PALETTE-ESC-TEST. Waiting on local G6 visual.
- Next batch (BATCH-18): CARDINFO-BROWSE, PALETTE-E2E-VACUOUS, and the five PERF steps as their timings land. SIZE-CRATETYPE adds the P17.01 note to the step text; PERF-BACKUP adds CCR-BACKUP-JOB to docs/contracts/core-api.md.

## Queued next (in order)
1. The quiet window; then G6 visual for BATCH-17 and merge; then apple-designer's runs; then BATCH-18.
2. Fix steps, plan-first: LEARN-QUEUE-PARITY (scheduler, high), CSV-GUID-PARITY (interop-parity), DBCHECK-CANCEL-MID and MEDIACHECK-CANCEL-ATOMIC (core-storage), SYNC-JOBID (sync), DECK-BROWSE-SEARCH / STATS-BROWSE (check Anki first), ZOOM and MENU-UNHANDLED-FEEDBACK (platform, R29).
3. Next PERF waves: PERF-CHECKPOINT (after PERF-BACKUP), PERF-ROWCACHE+ROWSQL, PERF-EXPORT-BULK, PERF-MEDIA, PERF-STARTUP, SIZE-IPC, SIZE-ZIP/SCHEMARS (master), PERF-BROWSE-PAGING-b (+ CCR-BROWSE-TOTAL + WIRE-P15.01b), DEPS-OPT-BISECT.
4. CCR-STUDY-SUMMARY (queues-search: collection streak, session time, cards remembered) once apple-designer's re-plan names what each screen shows (A-APPLE-WEB-3).
5. CI-SPEED finish (nightly heavy cron after 2026-12-01T03:17Z; G3 red check), CP-06 (R15) after this wave, then P18.09.

## Blocked
- P19.03 AW-PRIM onward: the owner's approval of apple-designer's P19.03–P19.10 re-plan (direction decided: A-APPLE-WEB-3, prototype D); and BATCH-17/18 on main first.
- P15.04 (owner screen-reader walkthrough, after the AW screens), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0. Preact held (A-PREACT-HOLD).

## Waiting on wobbblefoot
- Long unbroken words in cards: wrap or scroll sideways.
- The VM move.
- A `just dev` check (deferred by the owner until apple-designer's AW output lands).
- The screen-reader pass (P15.04b), after the AW screens.
- Signing certificates (P16.03+); a real-keychain sign-in.
- apple-designer's P19.03–P19.10 re-plan approval (coming).
- Optional: restart PERF-AUDIT for post-merge re-measurement; close the old master session.

## Decided this session
A-CARDINFO-BROWSE-TEST, A-APPLE-WEB-3 (Alive + Focus speeds + Athena glow + one action colour), A-CARDINFO-STUDY-TEST, A-PREACT-HOLD; worktree and branch cleanup done (57 worktrees, 495 branches); pushes allowed.

## Merged (last 10)
P19.11 AW-EXPLORE (04e674c, by apple-designer) · BATCH-16 (PR #15) · BATCH-15 (PR #14) · BATCH-14 (PR #13) · BATCH-13 (PR #12) · BATCH-12 (PR #11) · BATCH-11 (PR #10) · CI-SPEED (PR #9) · PERF-AUDIT (docs) · BATCH-10 (PR #8) · P19.02 AW-TOKENS (PR #7)
