# Handoff: NAV-JITTER (open step; delete in the step's final commit)

- **Plan:** the owner-approved master plan `UI-JITTER-THEMES-plan.md` (branch `record`), Lane A; my session plan (A1 measure → A2 fixes red-first → A3 re-measure → A4 only if measured).
- **Branch:** `agent/apple-designer/NAV-JITTER` (A1 `384ad3c7`, A2-1 `776f9ed4`, main `3a972071` merged, guards `3c654ddd`).
- **State (2026-12-04T02:50Z):** A1, A2-1, A2-3 (A-NAV-DATA-WAIT), A3 done; report `reports/NAV-JITTER.md` sent to the master for review.
- **Next:** master review (≤ 2 fix rounds) → full `--level merge` gate GATES_SCANS=all → MERGE-LOCK → code-only merge (app/ + DESIGN_SYSTEM.md + granted playwright.config.ts) → CI → unlock → tell the owner what to look at in `just dev`; delete this file in the final commit. Scratch: prod config `/tmp/claude-1000/s/351639273894/scratchpad/prod/`, Back probe `.../scratchpad/zz-scratch-back-scroll.spec.ts`.
