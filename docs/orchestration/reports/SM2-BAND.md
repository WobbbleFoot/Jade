# SM2-BAND report

Skills loaded: tdd, impeccable, accessibility-compliance, ponytail.

## Summary
SM-2 cards now show "Difficulty: Easy / Medium / Hard" in Card Info's "How well you know it" section, mapped from the ease factor by `easeLevel()` in `card-info/format.ts`. Raw "Ease (SM-2)" stays under Technical details. FSRS cards are unchanged. The section now also renders for SM-2 review cards (ease > 0, no memory state); new cards (ease 0) still show no section.

Thresholds (ease 250% = 2500 permille): under 220% Hard; 220-279% Medium; 280% and up Easy. Rationale: 250% start is Medium; one "Again" (-20%) still reads Medium (230%), two reads Hard (210%); two "Easy" presses (+15% each, 280%) reads Easy.

Gate: quick G1 PASS (1432), G8 PASS; G0 eslint flagged one `||` (fixed, eslint + tsc + card-info tests re-run clean).

Tests: `easeLevel` at 1300, 2199/2200, 2500, 2799/2800, 3500; Card Info SM-2 component test asserts Difficulty = Medium (250%); existing FSRS test still asserts Medium from difficulty. 15/15 pass in card-info. No new strings (reuses `memory.difficulty` and `memory.levels`), so no collision with P15.05.

## Proposed DESIGN_SYSTEM patch (term table, Ease (SM-2) row)
Replace "exact thresholds set by SM2-BAND" with: "thresholds: ease under 220% Hard, 220-279% Medium, 280% and up Easy".

## Not done
No screenshot (display-only fact in an existing section). Dark/contrast unchanged (same Fact component).
