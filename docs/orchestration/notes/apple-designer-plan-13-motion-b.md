# Plan 13: AW-MOTION-b (P19.06 part b): shared title, reveal, frame probe and the ladder

**Base:** plan 10 (`notes/apple-designer-plan-10-motion.md`, on branch AW-MOTION-a), the part-b table, which stands except where this file changes it. **Planning only:** the build starts after the owner's gate P19.05 (the owner's order; the master's PLAN-OK). The work runs on helpers (owner, 2026-12-04: "give more coding work to your subagents"). I own the design, the reviews, the pictures and the report.

## On main now (checked against `f1cb898c`)
- AW-MOTION-a is in place:
  - `app-frame/screen-transition.ts` (`changeScreen`, the hold, the skip, direction; a `level?: () => number` hook that defaults to 3, so the ladder plugs in there);
  - `ScreenReady.tsx` / `useScreenReady` (Today, Decks, deck page);
  - `data-enter` marks; CSS in `theme.css`; scroll and focus rules.
- Not built: the shared element (`deck-title` is only an element id on the deck page today), the below-the-fold reveal, `frame-probe.ts`, the ladder, the dev console line, the motion-lab panel, and the Linux blur switch.

## Parts (each is red first, then green, then red again with the fix removed)
**b1 Shared title (helper M1).**
- When a deck tile's name is clicked on Today or Decks, it gets `view-transition-name: deck-title` at that moment. The deck page's h1 carries the same name. Only one pair exists at a time, and the name is cleared after the transition.
- Skipped below level 3, under Reduce Motion, when the title isn't ready within the hold, and when the start point isn't a tile name.
- The morph uses `spring.smooth`; transform and opacity only, as the view-transition pseudo-elements already are.
- **Tests:**
  - unit: the name is set only on the clicked tile and cleared afterwards;
  - e2e (Chromium): during the change exactly one element named `deck-title` exists, and the pseudo pair is present;
  - Reduce Motion: none.
- break-ui: a long deck name morphing; RTL.

**b2 Below-the-fold reveal (helper M2).**
- Tiles on Today, Decks and the deck page fade and rise 8 px as they first enter view, using `animation-timeline: view()` behind `@supports`. The static look is the fallback. Off under Reduce Motion.
- **Tests:**
  - CSS test: the rule sits inside `@supports` and a reduce-motion block turns it off;
  - e2e: layout shift 0 while scrolling Decks with 200 decks; nothing moves under Reduce Motion.

**b3 Frame probe and ladder (helper M3; the design is mine).**
- `design/frame-probe.ts` records rAF deltas from the start of a screen change, and later a card change, until it ends, and keeps the worst and the median.
- **Ladder:** level 3 (full), 2 (no shared title), 1 (fade only), 0 (instant). When 3 of the last 5 changes miss worst 34 ms or median 17 ms, it steps down one level. The level is kept in `localStorage` and plugs into `changeScreen`'s `level` hook.
- **Dev builds** print one line per navigation: `[motion] screen today→deck worst 21 ms median 16 ms level 3`.
- **The motion lab** gains a panel with the last change's worst and median, the level, and a reset.
- **Linux blur switch (§2.4):** the same probe can turn `backdrop-filter` off. The switch and its test are built; it trips only on the measured rule.
- **Tests:**
  - unit: steps down on 3 of 5; remembers; resets; level 0 equals a plain swap (already true in `changeScreen`);
  - e2e: the lab shows numbers after a change.

**b4 CPU throttle 4× (helper M3, after b3).** A Chromium CDP throttle: the a5 nav checks still pass, or the ladder steps down by itself (row 19). Playwright only in a slot from the master.

**b5 (me).**
- Spec §2.5 updated to what was built.
- Pictures: a short GIF of Today → deck (light and dark), frames of the morph, and the motion-lab panel.
- The report with the Smoothness table (rows 1, 2, 6, 8, 12, 13, 19, 20) and the probe numbers.
- Review and §12 merge.

## G7 (the master asks for this in every plan; reframed 2026-12-05 after the owner's limit change)
- **The owner raised the total limit** (main `9be53901`): "increase the app size limit by 20% of its current value to meet future requirements", then "Limit x 1.2; this while keeping startup as small as possible". The total cap is now baseline +32 % (2,988,154 B; about 547 KB of headroom). **The startup cap stays at +10 %** (585,654 B; **42,915 B of headroom** at 542,739 B, +1.94 %).
- **So startup is the number to protect.** The probe and the ladder load lazily, with a literal `import("./frame-probe")` on the first screen change, so startup carries only the existing `level` hook. The dev console line is dev-only. The lab panel is gallery-only. The shared-title and reveal CSS are a few hundred bytes in the global stylesheet: the only startup growth I expect, and the report justifies it.
- **Estimate:** startup about +0.5 KB; total about +2.5 KB.
- **Stop rule:** before startup would pass **+3 % (548,385 B)**, or if any helper's diff adds more than 1 KB to startup, I stop and tell the master. Every report gives both headrooms.

## Order and size
- M1 and M2 run in parallel (≤ 2 running vitest), then M3 (b3, then b4).
- Plan 10's estimate is about 500 lines. If the non-test lines pass about 600, b4 and the lab panel become b' (the size rule).
- **AW-NAV-RACES** (the master's five race paths in `move()`, `onStudy` and `settleEntry`) touches the same frame code. It runs **after** b, not alongside, so the two don't conflict.

## Checks
- `just check-fast` before each commit.
- The quick gate and G7 at each merge.
- The full vitest suite once.
- Slots from the master: `e2e/nav/*`, `e2e/smooth/*`, keyboard.flows, rtl and lazy-modules, ×3 in Chromium (D8: the timing risk); the throttle run; gallery.visual for the motion lab with `=all` and a diff.
- The real window (T480, WebKitGTK debug build) and the owner's check of the console line come in AW-MOTION-c.

## Risks
1. **WebKitGTK and the shared element in a snapshot.** A morph that renders badly there is turned off by the ladder (level 2). AW-MOTION-c checks it in the real window.
2. **A false step-down on a busy dev machine.** The ladder needs 3 of 5 misses, keeps its state per device, and the lab can reset it.
3. **`animation-timeline: view()` support.** It is supported in WebKitGTK 2.54 (Appendix B) and sits behind `@supports` elsewhere.
4. **Bytes:** see G7 above.

## PLAN-OK notes (master, 2026-12-05)
1. b2's reveal: transform and opacity only, durations and easing from motion tokens, fully off under Reduce Motion. The report says so.
2. The ladder's per-device state is a UI preference only (`localStorage`), never core data, and can be reset from the lab panel.
3. The b' split is agreed. The G7 stop rule is reframed against startup (see G7 above; the owner's limit change).
4. AW-NAV-RACES comes after b.

## Open questions
None for the master. For the owner (at the gate or after it): whether the deck name gliding into the deck page title feels good or is decoration (the handoff, §4.7, says to drop it if it reads as decoration).
