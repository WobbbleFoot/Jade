# Handoff: AW-MOTION-a (open step; delete in the step's final commit)

- **Plan:** `notes/apple-designer-plan-10-motion.md` (plan 10). **Report:** `reports/AW-MOTION-a.md`.
- **State (2026-12-03T16:57Z):**
  - approved after review round 2;
  - merged as `c5ae6a35`, reverted as `44ba3728` (CI red: G7, palette-opener, row 6);
  - fix-forward on the branch: revert-of-revert `18cd92b9`; `568bd0a5` row 6a/6b; `a2be722f` palette (merged `6156b89a`); origin/main `8fc40daf` merged `e1fe43bd`; `cb2aa254` metrics `startup_bytes 532413` (owner A-G7-RELOCK).
  - **MERGE-LOCK is with me.**
- **Next:**
  1. full `--level merge` gate clean (G6: only the 11 approved pictures);
  2. send the master the fix-forward commits and the gate output for review;
  3. code-only `--no-ff` merge with the two approved metrics lines (`ignored.ts 3 → 4`, `startup_bytes 475509 → 532413`);
  4. watch CI and report MERGED;
  5. add a "Fix-forward" section to the report;
  6. delete this file in the step's final commit.
- See `handoffs/APPLE_DESIGNER_HANDOFF.md` §2.
