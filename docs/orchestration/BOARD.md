# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-28T20:06Z (real clock; fresh master resume — see the clock RISK in LOG). Progress 137/155._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle | — | WINDOWS-MEDIA-PATH approved, in PR #1 |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged ✔ |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged ✔ |
| queues-search | — | idle | — | P15.01b approved (BATCH-5); P18.03 approved, in PR #1 |
| interop-parity | NEXTPOS-PARITY | in progress | 2026-11-28T20:40Z | SCHEMA11-USN approved (BATCH-5); DATA-KILL-IMPORT in PR #1 |
| platform | — | idle (IO-MAC-SPACE next, when the macOS trace arrives) | — | PER-COMMAND-CAPS approved (BATCH-5); FRAME-NO-REVEAL in PR #1 |
| design-system | — | idle (P18.06 needs P18.05) | — | FLAKE-WELCOME approved, in PR #1; A11Y-FOLLOWUPS approved (BATCH-5) |
| ui-study | P18.05a (critical path) | in progress | 2026-11-28T20:40Z | IO-FRAME-CHECK approved, in PR #1 |
| ui-authoring | P15.05a-3 (+ FLAKE-HTML-LANG) | in progress | 2026-11-28T20:40Z | P15.05a-2 approved (BATCH-5) |
| sync | — | idle (no ready step) | — | WINDOWS-SYNC-FILES approved, in PR #1 |

## In progress
P18.05a (ui-study) · NEXTPOS-PARITY (interop-parity) · P15.05a-3 (ui-authoring). Bases: master/BATCH-4 30db441; P15.05a-3 on P15.05a-2 0ca347e.

## In review / waiting to merge
- **PR #1 = `master/BATCH-4` @ 30db441** (all approved): FRAME-NO-REVEAL + SECURITY.md, IO-FRAME-CHECK, IO-ROUNDTRIP, SYNC-HARDEN, P18.03 (+ CCR-33), P15.05a-1, P15.04a, DATA-KILL-IMPORT, WINDOWS-MEDIA-PATH, WINDOWS-SYNC-FILES, FLAKE-WELCOME. CI: macOS failed twice (run 46177961887, attempts 1 and 2) on the same single test, `image-occlusion-review.spec.ts:110` "real Space reveals"; ubuntu, windows, safety gates, deny, bindings pass. Deterministic on macOS → **IO-MAC-SPACE**. Run 46187172089 (30db441) now uploads the Playwright trace on failure.
- **BATCH-5** (all approved, not integrated): A11Y-FOLLOWUPS (3c41a1a), P15.05a-2 (0ca347e; 6 baselines to review), PER-COMMAND-CAPS (6b687b2), SCHEMA11-USN (506b707), P15.01b (b137682; master registers `browser_search_page` + `cmds-search`).

## Queued next (in order)
1. PR #1: read the macOS trace → dispatch IO-MAC-SPACE (platform, cross-path grant) → fix on master/BATCH-4 → CI green → merge, tick P18.03.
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
BATCH-3 (SMALL-FIXES, FSRS-RESUME-ON-OPEN, SM2-BAND, PALETTE-BROWSE) · UI-STACK (PLAIN-LANG, P12.03b r1, SETTINGS-PERSIST) · RUST-STACK (SYNC-KEYCHAIN+FUZZ, RESTORE-GUARD, FSRS-RECOMPUTE-JOB, P18.02) · P15.03 · SIZE-2 + FRAME-H1 · TEST-CMD-NOTES2 · UI batch
