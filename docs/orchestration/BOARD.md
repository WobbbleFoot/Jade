# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-12-01T16:46Z (wave 2b dispatch). Progress 137/155._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | FSRS-RESUME-ON-OPEN | working (a1df43acec3528947) | 2026-12-01T16:45Z | FSRS-RECOMPUTE-JOB merged ✔ |
| templates | — | idle | — | TEST-CMD-NOTES2 merged ✔ |
| scheduler | — | idle | — | WIRE-CMD-SCHED merged ✔ |
| queues-search | P18.03 | working (abe88761e222cad8e) | 2026-12-01T16:45Z | P18.02 merged ✔ |
| interop-parity | IO-ROUNDTRIP | working (a7f995cdd1095ad1b) | 2026-12-01T16:45Z | RESTORE-GUARD merged ✔ |
| platform | FRAME-NO-REVEAL + SECURITY-MD | working (aa294bd635880042a) | 2026-12-01T16:45Z | P15.03 merged ✔ |
| design-system | PALETTE-BROWSE + PREACT-RO | working (a312c18f2b21af81c) | 2026-12-01T16:45Z | PREACT-PROOF (a) reported (not merged, owner) |
| ui-study | IO-FRAME-CHECK | working (a855ed9af983e3685) | 2026-12-01T17:40Z | SM2-BAND approved, awaiting merge gate |
| ui-authoring | P15.05a | working (a0085c1ab87a8a5b8) | 2026-12-01T16:45Z | P12.03b r1 merged ✔ |
| sync | SYNC-HARDEN | working (ac2d14b55675c0ca8) | 2026-12-01T16:45Z | SYNC-KEYCHAIN merged ✔ |

## Queued next
- interop-parity: SCHEMA11-USN (owner) · platform: PER-COMMAND-CAPS (F5) · design-system: P15.04 · ui-authoring: P15.05b, then P18.11 (needs P18.06/07) · queues-search: P15.01b
- master: DROP-PLUGIN-FS, CCR-26 plugin_commands, mock onboardingDone, SyncButton shortcut, import_colpkg→announce_switched
- checkpoint (quiet machine): benches incl. deck_map/insights (D16)
- Dec 1+: platforms=all CI + PREACT-PROOF CI jobs → owner Preact decision

## In review
SM2-BAND (approved) · master/SMALL-FIXES — merge gate when load allows

## Merged (last 10)
UI-STACK (PLAIN-LANG, P12.03b r1, SETTINGS-PERSIST) · RUST-STACK (SYNC-KEYCHAIN+FUZZ, RESTORE-GUARD, FSRS-RECOMPUTE-JOB, P18.02) · P15.03 · SIZE-2 + FRAME-H1 · TEST-CMD-NOTES2 · UI batch
