# Board

_Maintained by the master after every event. Source of truth for "who is doing what right now"._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | P01.03 | dispatching | — | P01.02 merged ✔ |
| templates | P02.02 | dispatching | — | P02.01 merged ✔ |
| scheduler | — | idle (next P03.04/P03.03) | — | P03.01 merged ✔ |
| queues-search | P06.01 | paused (WIP on branch; usage-limit pacing) | 2026-11-19T05:26Z | — |
| interop-parity | P08.01 | paused (WIP on branch; usage-limit pacing) | 2026-11-19T05:26Z | — |
| platform | P09.05 | resuming WIP | — | — |
| design-system | P10.02 | dispatching | — | P10.01 merged ✔ |
| ui-study | — | idle (P11.03 ready, queued) | — | — |
| ui-authoring | P11.06a | paused (WIP on branch; usage-limit pacing) | 2026-11-19T05:26Z | — |
| sync | P13.01 | paused (WIP on branch; usage-limit pacing) | 2026-11-19T05:26Z | — |

## Ready (dispatch order: critical path → most "Unblocks" → lowest depth)
- templates: P02.02 (27) · scheduler: P03.04 (23), P03.03 (22) · interop-parity: P05.06a (3) · platform: P16.01 (7) — queued behind each agent's active step

## In progress
P01.02 (critical path) · P10.01 · P03.01 · P02.01 · P09.05 · P13.01 · P08.01 · P06.01 · P11.06a

## In review
—

## Blocked
— (paused for pacing: P09.05, P13.01, P08.01, P06.01, P11.06a — WIP committed on their branches)

## Merged (last 10)
P10.01 · P02.01 · P03.01 · P01.02 · P00.06 · P00.08 · P00.07 · P01.01 · P00.05 · P00.04

## Main
- Head: 2749bc1 (+ this board commit)
- Status: green
- Merges since last checkpoint: 0 (CP-00 at Wave 0 end)
