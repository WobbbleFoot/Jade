# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-28T20:06Z (real clock; fresh master resume — see the clock RISK in LOG). Progress 138/155. Last event: BATCH-4 merged (e90e46b)._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle (DBCHECK-PARITY approved, BATCH-6) | — | WINDOWS-MEDIA-PATH approved, in PR #1 |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged ✔ |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged ✔ |
| queues-search | — | idle | — | P15.01b approved (BATCH-5); P18.03 approved, in PR #1 |
| interop-parity | — | idle (no ready step) | — | SCHEMA11-USN approved (BATCH-5); DATA-KILL-IMPORT in PR #1 |
| platform | — | idle (no ready step; reviews any FRAME-NO-REVEAL change from IO-MAC-SPACE) | — | PER-COMMAND-CAPS approved (BATCH-5); FRAME-NO-REVEAL in PR #1 |
| design-system | — | idle (PALETTE-OPENER approved, BATCH-6) | — | FLAKE-WELCOME approved, in PR #1; A11Y-FOLLOWUPS approved (BATCH-5) |
| ui-study | — | idle (P18.05b2 approved; P18.05c next, once BATCH-6's G0 passes) | — | IO-FRAME-CHECK approved, in PR #1 |
| ui-authoring | — | idle (I18N-SPLIT in PR #2; P15.05b approved, BATCH-6) | — | P15.05a-2 approved (BATCH-5) |
| sync | — | idle (no ready step) | — | WINDOWS-SYNC-FILES approved, in PR #1 |

## In progress
No agent running. Master: BATCH-6 local gates; PR #2 CI.

## In review / waiting to merge
- **PR #2 = BATCH-5** (master/BATCH-5 02ef2c7 = batch + I18N-SPLIT; local G0 + G7 pass, startup 487,637 B; hosted CI running).
- **BATCH-6 (approved; integ branch master/BATCH-6 494799b; local G0,G5,G7 running):** PALETTE-OPENER (+FOCUS-COLD-START), P18.06, DBCHECK-PARITY, P15.05b, P18.05b1 + P18.05b2.
- **main CI:** run 46189974799 failed 1 e2e on Windows (R16 focus return; rerun queued).

## Queued next (in order)
1. Review NEXTPOS-PARITY; BATCH-5 integration (5 approved + NEXTPOS-PARITY, IO-MAC-SPACE, P15.05a-3 as approved).
2. On P18.05a's report: P18.05b (ui-study) and P18.06 (design-system); P18.05c after P18.06.
3. BATCH-5 PR (+ NEXTPOS-PARITY, P15.05a-3 when approved), then WIRE-P15.01b and P15.05b (ui-authoring).
4. PREACT-MERGE (master; A-PREACT-PROOF), re-lock G7 +10 %.
5. Then: P18.06 (design-system), P18.07 (ui-authoring) after P18.05 · P15.04b (owner screen-reader walkthrough closes P15.04) · P15.06 · P16.03–P16.07.
- Checkpoint on a quiet machine: benches incl. deck_map/insights (D16), cards-mode sort-field search (P15.01b RISK), sccache env diff.

## Blocked
None.

## Waiting on wobbblefoot
- `just dev` checks: Space and 1–4 on a card (private key port); open each window, no "not allowed" in the console (PER-COMMAND-CAPS).
- Screen-reader pass with `docs/A11Y_WALKTHROUGH.md` (P15.04b).
- Real-keychain sign-in check; SETTINGS-PERSIST leftovers (sync on close, Developer tools, Language).

## Merged (last 10)
BATCH-4 = PR #1 (FRAME-NO-REVEAL, IO-FRAME-CHECK, IO-ROUNDTRIP, SYNC-HARDEN, P18.03 ✔ ticked, P15.05a-1, P15.04a, DATA-KILL-IMPORT, WINDOWS-MEDIA-PATH, WINDOWS-SYNC-FILES, FLAKE-WELCOME) ·
BATCH-3 (SMALL-FIXES, FSRS-RESUME-ON-OPEN, SM2-BAND, PALETTE-BROWSE) · UI-STACK (PLAIN-LANG, P12.03b r1, SETTINGS-PERSIST) · RUST-STACK (SYNC-KEYCHAIN+FUZZ, RESTORE-GUARD, FSRS-RECOMPUTE-JOB, P18.02) · P15.03 · SIZE-2 + FRAME-H1 · TEST-CMD-NOTES2 · UI batch
