# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T17:33Z by master session **project-hercules-25**. Progress 146/166 (PROGRESS.md header). main `95a2f28b` + docs (BATCH-20a 549204ee and BATCH-21 95a2f28b merged this session); main's push run 46471846204 in progress (native macOS and Windows passed). Disk 61 %. Priority order: `plans/QUEUE.md`._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-CHECKPOINT round 1 proof | **PARTIAL, QUIET SLOT NEEDED ~12 min** (a058a1f1a56c6a365; branch agent/core-storage/PERF-CHECKPOINT-r1 at e3a89036; release test binary built). Resume with "quiet slot: go" | 2026-11-30T17:22Z | PERF-BACKUP merged |
| queues-search | CCR-STUDY-SUMMARY-b (finish) | building (ac3f2f2e4d0407f9c; branch agent/queues-search/CCR-STUDY-SUMMARY-b-r1 from 1bbb13a5); then PARTIAL for a ~10 min bench slot | 2026-11-30T17:16Z | CCR-STUDY-SUMMARY-a merged |
| scheduler | LEARN-FETCH-LIMIT | **PLAN-OK**; build (high) after the quiet slots | 2026-11-30T17:26Z | LEARN-QUEUE-PARITY merged |
| interop-parity | APKG-MTIME-PARITY | **PLAN-OK**; build (high) after the quiet slots. CSV-GUID-PARITY f17731d1 approved, waits for BATCH-20b | 2026-11-30T17:30Z | NEXTPOS-PARITY merged |
| templates | LATEX-GEN-a | **PLAN-OK** (10 answers); build (medium) after the quiet slots | 2026-11-30T17:26Z | TEST-CMD-NOTES2 merged |
| ui-authoring | JOBID-EXPORT | **PLAN-OK**; build (high) after the quiet slots. CUSTOM-SCRIPT-UI: plan in, waits for apple-designer's read and the capability change on main | 2026-11-30T17:26Z | WIRE-P15.01b merged |
| ui-study | CARD-WRAP | plan in with answers; PLAN-OK after apple-designer's read | 2026-11-30T17:26Z | CARDFRAME-REVEAL merged |
| design-system | I18N-LANGS-a | plan in (split a1–a7); PLAN-OK after the owner's two answers and apple-designer's read | 2026-11-30T17:30Z | PALETTE-* merged |
| platform | JADE-RENAME | **PLAN-OK**; part a builds at the freeze (after BATCH-20b), then part b, then BRAND-JADE-b2 | 2026-11-30T17:21Z | BRAND-JADE-b1 merged |
| sync | — | idle; next SYNC-ON-CLOSE (with platform, after b2) | — | SYNC-JOBID merged |
| apple-designer (session plan-part-b-visual-refresh; equal lead; **top priority**) | P19.03 AW-PRIM part b | h1 and h2 merged into its branch (h2 8de45403); Vitest only; asks before its picture run at the end of part b. Reading three plans (CARD-WRAP, CUSTOM-SCRIPT-UI, I18N-LANGS). Treats project-hercules-25 as the master | 2026-11-30T17:21Z | P19.11 merged |
| wave-3-batch-19-dispatch-plan (previous master) | — | stood down; writes nothing; the owner may close it | 2026-11-30T17:15Z | handed off |
| Project Hercules chat agent | — | relays owner questions | — | — |
| incremental-tsc-check-fast (side session) | — | read-only; offered the MASTER-SKILLS patch (not applied; needs the owner's direct yes) | 2026-11-30T17:22Z | master-skills research |

## In progress
- **CI:** main push run 46471846204 (BATCH-20a + BATCH-21 together). Then metrics.json (CI counted rust 1421, vitest 1877, e2e 665 on PR #24, before BATCH-21's 43 Rust tests).
- **Quiet slots, one at a time, apple-designer told before each:** PERF-CHECKPOINT proof (12 min), then CCR-STUDY-SUMMARY-b bench (10 min). Nothing else builds meanwhile.

## In review / waiting to merge
- BATCH-20b (not built): CSV-GUID-PARITY f17731d1 (approved) + PERF-CHECKPOINT (after its proof and review) + CCR-STUDY-SUMMARY-b (after it is finished and reviewed). Integration: metrics `ignored.rust` 2 → 3, the ADR-0008 line, the capability group `cmds-custom-script` for the deck-options window (for CUSTOM-SCRIPT-UI), local G6 if `app/` changed.

## Queued next (plans/QUEUE.md)
1. After the slots: builds for LEARN-FETCH-LIMIT, APKG-MTIME-PARITY, JOBID-EXPORT, LATEX-GEN-a; CARD-WRAP and CUSTOM-SCRIPT-UI-a after apple-designer's read; I18N-LANGS a1 (ui-authoring) and a4 (design-system) after PLAN-OK.
2. BATCH-20b → the freeze → JADE-RENAME-a (3-OS) → JADE-RENAME-b → BRAND-JADE-b2 (b1 review findings 1–3).
3. Tier 2 follow-ups, including the four added today: LATEX-GEN-UI, LATEX-COLPKG-GUARD, APKG-ALWAYS-NOTETYPE, CKPT-STOP-INTERRUPT.
4. Machine-long: CP-06 (R15) in a night window agreed with apple-designer; the nightly heavy check after 2026-12-01T03:17Z; then P18.09.

## Blocked
- P19.04a/c: CCR-STUDY-SUMMARY-b on main. P19.04+: AW-PRIM (P19.03).
- BRAND-JADE-b2: JADE-RENAME on main.
- P15.04 (owner screen-reader pass, after AW), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0. Preact held (A-PREACT-HOLD).

## Waiting on wobbblefoot
- MASTER-SKILLS patch: apply it? (a side session relays your yes; the master needs it from you directly).
- I18N: digits in Arabic and Bengali (Western digits recommended); may a language change reload the window (recommended).
- Review at leisure: five interim decisions in OPEN_QUESTIONS ("Decisions the master took on 2026-11-30").
- Later: the 10-language list if it needs correcting; custom themes; a `just dev` check; the screen-reader pass; signing certificates.

## Decided today (2026-11-30)
A-CARDINFO-BROWSE-TEST, A-APPLE-WEB-3 (+ prototype D, three re-plan answers), A-CARDINFO-STUDY-TEST, A-PREACT-HOLD, A-NAME-JADE (+ amendments 1 and 2), A-CARD-WRAP, A-NO-VM, A-RTL-CHARTS, A-APKG-MTIME, A-STREAK-ORPHANS; wave 4 = FEATURE-GAPS; top-10 languages; the priority reset; the new-master announcement rule; this session's plan ("Approve all") and "Fresh agents".

## Merged (last 10)
BATCH-21 (95a2f28b, PR #22: BRAND-JADE-b1) · BATCH-20a (549204ee, PR #24: SYNC-JOBID, LEARN-QUEUE-PARITY, WIRE-P15.01b) · TOOLING-2 (23029db3) · BATCH-19 (a2e21bca: BRAND-JADE-a, CARDFRAME-REVEAL, CCR-STUDY-SUMMARY-a) · BATCH-18 (PR #19) · BATCH-17 (PR #16) · TOOLING-1 (PR #17) · P19.11 AW-EXPLORE (04e674c, by apple-designer) · BATCH-16 (PR #15) · BATCH-15 (PR #14)
