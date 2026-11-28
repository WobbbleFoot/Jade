# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-28T20:06Z (real clock; fresh master resume — see the clock RISK in LOG). Progress 138/155. Last event: BATCH-4 merged (e90e46b)._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle (DBCHECK-PARITY queued, after NEXTPOS-PARITY) | — | WINDOWS-MEDIA-PATH approved, in PR #1 |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged ✔ |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged ✔ |
| queues-search | — | idle | — | P15.01b approved (BATCH-5); P18.03 approved, in PR #1 |
| interop-parity | NEXTPOS-PARITY r1 (changes requested) | in progress | 2026-11-28T21:10Z | SCHEMA11-USN approved (BATCH-5); DATA-KILL-IMPORT in PR #1 |
| platform | — | idle (no ready step; reviews any FRAME-NO-REVEAL change from IO-MAC-SPACE) | — | PER-COMMAND-CAPS approved (BATCH-5); FRAME-NO-REVEAL in PR #1 |
| design-system | IO-MAC-SPACE (R12) | in progress | 2026-11-28T20:55Z | FLAKE-WELCOME approved, in PR #1; A11Y-FOLLOWUPS approved (BATCH-5) |
| ui-study | P18.05a (critical path) | in progress | 2026-11-28T20:40Z | IO-FRAME-CHECK approved, in PR #1 |
| ui-authoring | P15.05a-3 (+ FLAKE-HTML-LANG) | in progress | 2026-11-28T20:40Z | P15.05a-2 approved (BATCH-5) |
| sync | — | idle (no ready step) | — | WINDOWS-SYNC-FILES approved, in PR #1 |

## In progress
P18.05a (ui-study) · NEXTPOS-PARITY (interop-parity) · P15.05a-3 (ui-authoring) · IO-MAC-SPACE (design-system). Bases: master/BATCH-4 30db441; P15.05a-3 on P15.05a-2 0ca347e.

## In review / waiting to merge
- **NEXTPOS-PARITY** (interop-parity, 94b2c41): CHANGES_REQUESTED r1 — apply Anki's two due-repair statements in sequence (3 hand-checked cases differ). Then DBCHECK-PARITY (core-storage).
- **BATCH-5** (all approved, not integrated): A11Y-FOLLOWUPS (3c41a1a), P15.05a-2 (0ca347e; 6 baselines to review), PER-COMMAND-CAPS (6b687b2), SCHEMA11-USN (506b707), P15.01b (b137682; master registers `browser_search_page` + `cmds-search`).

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
