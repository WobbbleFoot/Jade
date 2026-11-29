# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-29T14:58Z (real clock; fresh master session `project-hercules-03`). Progress 145/165. Last LOG event: HANDOFF 2026-11-29T14:44Z (previous master). main `48ec324`, push CI green on `358a419` (run 46241970084)._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle | — | DBCHECK-PARITY-2 merged (BATCH-7) |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged |
| queues-search | — | idle (no ready step) | — | P15.01b, P18.03 merged |
| interop-parity | — | idle (no ready step) | — | NEXTPOS-PARITY merged (BATCH-5) |
| platform | — | idle | — | WIRE-DECKOPTIONS approved (next batch) |
| design-system | — | idle; next: REFLOW-WAIT | — | SIDEBAR-NARROW-RACE approved (next batch) |
| ui-study | — | idle; STUDY-ANSWER-MENU plan approved, builds after next batch | — | WIRE-STUDY-ACTIONS approved |
| ui-authoring | — | idle; EDITNOTE-OUTSIDE-STUDY plan approved, builds after WIRE-STUDY-ACTIONS + WIRE-DECKOPTIONS merge | — | WIRE-WINDOWS merged |
| sync | — | idle (no ready step) | — | WINDOWS-SYNC-FILES merged (BATCH-4) |
| apple-designer (owner's session, equal lead) | P19.02 AW-TOKENS | merging itself (MERGE-LOCK held since 18:4xZ) | 2026-11-29 | P19.01 merged |

## In progress
- master: BATCH-9 local full run (vitest, entire Playwright), then G6 + 12 new baselines, `just smoke`, PR.

## In review / waiting to merge
- SIDEBAR-NARROW-RACE (design-system) — APPROVED; next master batch.
- WIRE-STUDY-ACTIONS (ui-study) — APPROVED; next master batch (run axe.screens, windows, insights-flow + entire suite).
- WIRE-DECKOPTIONS (platform) — APPROVED; next master batch after AW-TOKENS unlocks.
- P19.02 AW-TOKENS — approved; apple-designer holds MERGE-LOCK and runs §12.

## Queued next (in order)
2. After BATCH-9 merges: tell apple-designer (P19.03 AW-PRIM unblocked); ask owner to retry Add cards in just dev.
- WIRE-DECKOPTIONS (deck Options button does nothing; platform windows.ts + ui-study; fix, high) · CCR-WINDOW-PARAMS (platform) · SMOKE-CI (master) · IMPORT-REFRESH check.
3. P18.09 (master) after P18.08.
4. WIRE-P15.01b (ui-authoring, after WIRE-WINDOWS).
5. Preact branch table for the owner (MASTER_HANDOFF §5); CP-05 part 2 (§6); follow-up queue (§7); disk prune (§9).

## Blocked
- P15.04 (owner screen-reader walkthrough), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0.

## Waiting on wobbblefoot
- Long unbroken words in cards: wrap or scroll sideways.
- VM move still planned? (push the four local-only Preact branches first).
- Confirm the three interim decisions (Insights never-drop columns, "Wrong only" chip, time charts LTR in RTL) directly.
- Preact decision once the table is ready.
- Screen-reader pass (P15.04b); real-keychain sign-in; signing certificates.

## Merged (last 10)
BATCH-8 (PR #5) · BATCH-7 (PR #4) · BATCH-6 (PR #3) · BATCH-5 (PR #2) · BATCH-4 (PR #1) · BATCH-3 · UI-STACK · RUST-STACK · P15.03 · SIZE-2 + FRAME-H1
