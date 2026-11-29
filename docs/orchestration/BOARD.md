# Board

_Maintained by the master after every event. Regenerated from LOG.md on 2026-11-29T14:58Z (real clock; fresh master session `project-hercules-03`). Progress 144/165. Last LOG event: HANDOFF 2026-11-29T14:44Z (previous master). main `48ec324`, push CI green on `358a419` (run 46241970084)._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | — | idle | — | DBCHECK-PARITY-2 merged (BATCH-7) |
| templates | — | idle (no ready step) | — | TEST-CMD-NOTES2 merged |
| scheduler | — | idle (no ready step) | — | WIRE-CMD-SCHED merged |
| queues-search | — | idle (no ready step) | — | P15.01b, P18.03 merged |
| interop-parity | — | idle (no ready step) | — | NEXTPOS-PARITY merged (BATCH-5) |
| platform | — | idle | — | REAL-WEBVIEW-SMOKE approved (waits for WIRE-WINDOWS batch) |
| design-system | P18.08b | building (a44df0d0b13b6e63a, medium) | 15:19Z | RTL-DS merged (BATCH-8) |
| ui-study | — | idle | — | REVIEWER-SHOT-STABLE merged (BATCH-8) |
| ui-authoring | WIRE-WINDOWS | running (a401c143eec75f1a2, high; fix for R27) | 15:00Z | P18.11 merged (BATCH-8) |
| sync | — | idle (no ready step) | — | WINDOWS-SYNC-FILES merged (BATCH-4) |
| apple-designer (owner's session apple-web-ui-redesign) | P19.02 AW-TOKENS next | owner-run; A-APPLE-WEB recorded | 2026-11-29 | P19.01 AW-SPEC merged 6e5b644 |

## In progress
- ui-authoring WIRE-WINDOWS (R27: secondary windows showed the placeholder).
- platform REAL-WEBVIEW-SMOKE (real-app smoke test; its Add-window case is red until WIRE-WINDOWS).

## In review / waiting to merge
- P18.08a (design-system) — APPROVED; non-vacuity fix at integration; 8 new baselines.
- REAL-WEBVIEW-SMOKE (platform) — APPROVED; batch with WIRE-WINDOWS; fix case (c) fixed sleep at integration.

## Queued next (in order)
2. P18.08b (design-system: zoom, ar-XB, axe) after P18.08a; then tell apple-designer (P19.03 AW-PRIM needs P18.08 + WIRE-WINDOWS).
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
