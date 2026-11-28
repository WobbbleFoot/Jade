# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-12-01T16:46Z (wave 2b dispatch). Progress 137/155._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle | — | FSRS-RESUME-ON-OPEN approved, awaiting merge gate |
| templates | — | idle | — | TEST-CMD-NOTES2 merged ✔ |
| scheduler | — | idle | — | WIRE-CMD-SCHED merged ✔ |
| queues-search | — | idle (P15.01b held for gate) | — | P18.03 approved |
| interop-parity | — | idle (SCHEMA11-USN held for gate) | — | IO-ROUNDTRIP approved |
| platform | — | idle (PER-COMMAND-CAPS held for gate) | — | FRAME-NO-REVEAL approved |
| design-system | P15.04a | working (a75fad2b15292bdb6) | 2026-12-01T18:32Z | PALETTE-BROWSE approved, awaiting merge gate |
| ui-study | IO-FRAME-CHECK | working (a855ed9af983e3685) | 2026-12-01T17:40Z | SM2-BAND approved, awaiting merge gate |
| ui-authoring | — | idle (P15.05a-2 held for gate) | — | P15.05a-1 approved |
| sync | SYNC-HARDEN r1 | revising (ac2d14b55675c0ca8) | 2026-12-01T20:06Z | SYNC-KEYCHAIN merged ✔ |

## Queued next
- interop-parity: SCHEMA11-USN (owner) · platform: PER-COMMAND-CAPS (F5) · ui-authoring: P15.05b, then P18.11 (needs P18.06/07) · queues-search: P15.01b
- master: DROP-PLUGIN-FS, CCR-26 plugin_commands, mock onboardingDone, SyncButton shortcut, import_colpkg→announce_switched
- checkpoint (quiet machine): benches incl. deck_map/insights (D16)
- Dec 1+: platforms=all CI + PREACT-PROOF CI jobs → owner Preact decision

## In review
SM2-BAND (approved) · P18.03 (approved, next batch; master registers) · P15.05a-1 (approved, next batch) · IO-ROUNDTRIP (approved, next batch) · FRAME-NO-REVEAL (approved, next batch) · FSRS-RESUME-ON-OPEN (approved) · PALETTE-BROWSE (approved) · master/SMALL-FIXES — merge gate when load allows

## Merged (last 10)
UI-STACK (PLAIN-LANG, P12.03b r1, SETTINGS-PERSIST) · RUST-STACK (SYNC-KEYCHAIN+FUZZ, RESTORE-GUARD, FSRS-RECOMPUTE-JOB, P18.02) · P15.03 · SIZE-2 + FRAME-H1 · TEST-CMD-NOTES2 · UI batch
