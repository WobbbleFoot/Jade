# Plan 26: four small items (master's queue, 2026-12-18 ~13:45Z)

**Source:** master [d69ce4], in this order: PROGRESS-LAST-RATING-TEXT, TABLE-SELECTALL-SHORTCUT, FLAKE-REVIEWER-50MS, INSIGHTS-TILE-TARGET. Base: main f8502c81 (P15.04g in). Survey: Explore, 2026-12-18 ~13:50Z (facts at origin/main, cited below). Written by designer [922350].
**Shape:** one step branch `agent/apple-designer/SMALL-FOUR`, one merge. Items 2 and 3 build now (no pictures). Items 1 and 4 are look changes: proposal pictures first (scratch, not committed) in one short slot, the owner picks, then they're built and the baselines are shot in a second slot.

## 1. PROGRESS-LAST-RATING-TEXT (WCAG 1.4.1, the visual half)
**Today:** SessionBar (design/primitives/Progress.tsx:398-447) marks the last answer with a coloured end cap only (`SESSION_CAP`, aria-hidden, :420/:440). Reviewer.tsx:1134-1144 puts the UndoChip right after it ("Undo Good" for 5 s, in a slot that is always reserved). Once the chip fades, nothing visible names the rating. P15.04g announces it to screen readers ("Good. Next card").
**Two proposals, as pictures for the owner (my recommendation first):**
- **A. The chip's slot keeps the name.** When the undo chip's 5 s end, its reserved slot shows the rating's name as quiet text (`text-fine text-label-2`, the existing `study.ratings.*` string, e.g. "Good") until the next answer. No new chrome, no layout change (the slot exists), no new string. It lives in Reviewer's UndoChip slot, not in Progress.tsx. I recommend it: the name sits where the eye already went for the chip.
- **B. The bar names it.** SessionBar gains a `lastLabel` prop and draws the name as fine text just past the bar's leading end. This is closer to your wording ("in Progress.tsx"), but it adds an element to a primitive every progress use shares, and the bar gets shorter.
- Either way: the cap stays; DESIGN_SYSTEM §3 :258/:260 and §5.3 :397 are updated; reduced motion has no effect (text appears with the chip's existing fade); a11y stays as P15.04g left it (the visible text is `aria-hidden` if the status region already speaks it, so a screen reader hears it once).
- **Pictures:** study-reviewer light/dark plus a "chip faded" state for each proposal, made by a scratch Playwright script that injects the text into the gallery's study-reviewer entry (nothing committed). After the owner picks, the build moves study-reviewer* pictures (and progress-* for B) in the second slot.

## 2. TABLE-SELECTALL-SHORTCUT (bug)
**Cause:** Table.tsx:398 selects all on `mod && key === "a"` with no shift/alt check, and only calls preventDefault. The event then bubbles to Browser's root (Browser.tsx:423, :680), where BulkActions.tsx:321 opens Add Tags on the now-full selection.
**Fix:** select-all only on Mod+A with no Shift and no Alt. Table owns its keys; the Browser's shortcut stays as it is.
**Tests (red first):** table.test: Mod+Shift+A and Mod+Alt+Shift+A on the grid leave the selection unchanged. bulk.test:292-306: assert Add Tags gets exactly the selected ids, not `expect.any(Array)`. That is stronger and goes red on main.

## 3. FLAKE-REVIEWER-50MS
**Today:** Reviewer.test.tsx:552-570 times 40 answers in jsdom with real `performance.now` (perf marks: markAnswer in session.ts:343, markNextShown in a layout effect, Reviewer.tsx:1059) and asserts p95 < 50 ms. No timer or rAF sits between the marks: it's one synchronous render and commit, so under load the 52–62 ms is CPU contention, not a wait.
**Method (diagnosing-bugs, as you asked):** measure first. Record wall time and process CPU time (`process.cpuUsage()`) at both marks, idle and under load, and check whether the excess is time the process wasn't running.
**Likely fix (only if the measurement confirms it):** the assertion stays p95 < 50 ms over the same 40 answers, but on CPU time between the two marks. That's the app's own cost; preemption by other processes isn't. Wall time stays as an annotation. It isn't weaker: at idle CPU ≈ wall, and a real regression in render work still fails it. If the measurement shows something else (GC, a stray await), the fix follows the evidence, and I'll tell you before it's built.
**Tests:** prove the new assertion red with a deliberate 60 ms busy loop in the layout effect, and green without it.

## 4. INSIGHTS-TILE-TARGET
**Today:** the card-map tiles are 24 px with a 4 px gap (tokens.css:345-346), interactive gridcells with a roving tabindex (TileGrid.tsx:196, :252). §7 :504 says ≥ 28 px on desktop. WCAG 2.2 AA's 2.5.8 minimum is 24 px, so 24 passes AA; 28 is our own stricter rule.
**My lean:** amend §7 for dense data maps: "the Insights card map may use 24 px tiles (WCAG 2.5.8's minimum) with a 4 px gap: each tile is also reachable from the keyboard grid". At 28 px the map shows ~12% fewer columns (about 32 → 28 at ~900 px) and grows taller.
**Pictures first:** insights-map light at 24 (today) and at 28 (the token overridden in the scratch script), side by side for the owner. If he picks 28: the token changes, insights-tokens.test.ts:88-92 moves to the new value (listed, not weaker), and the insights-map*, insights-map-ratio* and insights-deck* pictures move in the second slot. If 24: §7 gets the line and nothing else changes.

## Who does what
- **h2** (helper): item 2. Files: design/primitives/Table.tsx + table.test, features/browser/bulk.test.
- **h3** (helper): item 3, with diagnosing-bugs. Files: features/study/Reviewer.test.tsx, and a test helper if needed; no app code unless the evidence says so (then it comes to you first).
- **Me:** the proposal pictures for items 1 and 4 (scratch script, slot 1), the owner's choice, then a helper builds 1 (A or B) and the token or the §7 line for 4. Then slot 2 (baselines, walker, a11y). DESIGN_SYSTEM edits are mine.
- h2 and h3 start at PLAN-OK. Neither touches Reviewer.tsx (P15.04g's file is merged; item 1A will touch it after the owner picks).

## Gates
Scoped vitest, eslint, prettier, tsc on both configs, quick, G7 (item 1 B or a token change can move bytes). Slot 1 is ~10 min of pictures only; slot 2 covers the moved pictures, the walker, gallery.a11y and keyboard.flows.
