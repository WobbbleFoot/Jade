# AW-MOTION-c (P19.06c): motion tuned by measurement

**Status:** built, gated, slot in progress. Then the master's review, MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-MOTION-c` (this worktree), from main a56f4937; the six parts are merged in as separate helper branches. **Plan:** `notes/apple-designer-plan-24-motion-c.md` (PLAN-OK, master [d69ce4], 2026-12-17T23:50Z, three conditions; the re-split of m1/m2/m3 and two design calls OK'd 2026-12-18 ~10:35Z).
**Source:** the owner's decision via the master (2026-12-17, AskUserQuestion "Automate, I spot-check"): no wait for him at the T480; tune by measurement; Reduce Motion fully respected; a short spot-check list after merge.

## What changed (one helper branch per part; red → green → revert-red in each commit body)
1. **m1, card probe and card ladder** (f349ea46). `design/frame-probe.ts` gains `probeCard()`, timed from the card slot switch to the end of the fade plus one frame, and recorded only for a change that ran. There is a card ladder beside the screen ladder, kept separate in both directions: level 1 fades, 0 swaps at once. 3 misses in the last 5 card changes drop it to 0, and it never steps up. The stored shape is `{ level, opaque, card }` under the same key: an old `{ level, opaque }` reads as card 1, and a bad `card` reads as 1 without touching the other fields. `motionState()` gains `lastCard` and `cardLevel`. The dev line is `[motion] card worst N ms median N ms level N`. **Both lines now round up** (approved design call), so a printed 34 is never a hidden 34.4 miss. The motion lab shows the last card change under the last screen change, and Reset resets both ladders. New DOM-free `design/frame-budget.ts` holds the budgets and the key; `throttle.spec.ts` imports them and counts a miss with `>`, which is exact under ceil.
2. **m2, Study wiring** (0289ce70). In `Reviewer.tsx`, `useCardProbe` loads the probe with a literal `import()` on mount and captures it when a change starts. The probe starts in a layout effect when the active slot changes, and stops one frame after that slot's own `opacity` transitionend. `ran` means the card was still active and drawn. A cancelled transition, a newer switch or unmounting stops it with ran false. **Design call (accepted):** a card still behind the placeholder when its fade ends was never seen fading, so it isn't counted; its frames would time the card's loading, not the fade. At card level 0 the active slot gets `transition-none` and no probe starts. Under Reduce Motion the fade stays (it has no movement) and is still timed. New `e2e/study/card-frames.spec.ts`: 20 card changes at 1×, and at 4× CPU (CDP, Chromium only). Each faded change must print exactly one line, and the printed levels must follow the ladder's rule. **Accepted change from my brief:** it replays the rule (3 of the last 5 → 0) over the printed lines instead of requiring every change to be within budget. A lone miss is the ladder working, so the strict version would fail a correct app.
3. **m3, the Linux blur trial** (1bcbb331). This replaces "Linux, level ≤ 1 → opaque". On Linux with blur on, the first step down due in a session doesn't happen. Instead the materials go opaque for this session only (`materials-opaque`, the Reduce Transparency materials, no new tokens) for the next 5 screen changes. If fewer than 3 of them miss, blur was the cost: opaque is kept and stored, and the level stays. If 3 miss (decided at the third), blur wasn't the cost: blur comes back and the ladder steps down. One trial per session, and none once opaque is stored. Nothing is stored mid-trial: `save()` writes only `savedOpaque`, so a card-ladder save during a trial can't make the app launch opaque (`appearance-boot.js` reads `opaque`; the stored shape is unchanged). The screen line ends `blur on|off|trial`; the motion lab shows Blur; throttle.spec's regex follows. `window-background.test.ts` imports the key.
4. **m4, the streak tick** (3e472e97). `EndData.streakFrom` is Today's cached streak, set only when it was ≥ 1 and the new one is greater (so there's no tick after a cold start, on a new streak of 1, or when the streak didn't grow). **No new string:** the sentence is formatted for the new value and split at the locale-formatted new number, when it occurs exactly once. Otherwise the plain sentence shows. The slot is an inline grid with both copies stacked in one cell, with tabular figures, so it is as wide as the wider number and nothing reflows. It is clipped on the slot only. Translate and opacity run on `spring-snappy` (290 ms) over `--motion-rise`, starting on the frame the ring's sweep starts, plus `--motion-stagger` (30 ms) when the ring sweeps; it ends by 320 ms. Under Reduce Motion it is the plain final sentence. Screen readers get one sr-only final sentence, and the moving copy is aria-hidden. With no tick, the markup is exactly the old markup, so no picture can move.
5. **m5, the reveal runs once** (853496e9, 095fa07d). `design/reveal.ts` uses one IntersectionObserver per screen scroller. At 40% of the tile in view (or 40% of the screen, for a taller tile), matching `entry 40%`, the tile drops `data-reveal` and goes into a done set. So it never replays and keeps no animation or compositor layer, and its end frame is the static look, so no pixel changes. `settleReveals(scroller)` unmarks a marked tile that crosses the fold after Back/Forward restores a position (a synchronous `SCROLL_RESTORED` event from `scroll-memory.ts`) or after the scroller resizes. **Round 2:** round 1 imported reveal into scroll-memory, which pulled it into startup (+1,685 B). The event keeps reveal lazy (+68 B). theme.css: the comment only.
6. **m6, D8 (mine)** (f7092d94, plus card-frames in the project). The `webkit` project runs `e2e/nav/*.spec.ts` and `study/card-frames`. screen-change.spec's file-wide Chromium skip became `needsCdp()` on the three tests that slow animations through CDP, so its other 12 run in WebKit. deck-title's file skip is gone. throttle.spec keeps its CDP skip.
7. **Docs (mine)** (8a30985f, and the Scroll line). DESIGN_SYSTEM §2.4 :169 (the measured trial; never under Reduce Motion), §2.5 Scroll (runs once, settles), §2.5 probe and ladder (card changes, the card ladder, round-up lines, the trial, no reset outside dev builds), §5.3 Next card (the card ladder) and End of a session (the tick as built).

## For the master (PLAN-OK condition 1): resetting the ladder outside dev builds
`resetLadder` is used only by the dev gallery's motion lab, and nothing in Settings reads `jade.motion-ladder.v1`. **So a user can't reset either ladder, or a stored opaque, outside DEV.** One busy spell can keep the fade off, or the materials opaque, for good. Not built here. Options for a follow-up: a "Reset motion" row in Settings beside Reduce Motion, or a key version bump at each release so the device is measured again after an update.

## Tests (before → after)
frame-probe.test.ts 24 → 51 · MotionLab.test.tsx 2 → 5 · window-background.test.ts 21 → 21 (import only) · reveal.test.ts 9 → 19 · reveal-css.test.ts 5 → 6 · scroll-memory.test.tsx 22 → 23 · StudyEnd.test.tsx 52 → 60 · end-data.test.ts 0 → 7 · Reviewer.card-probe.test.tsx 0 → 7 · Reviewer.card-probe-unloaded.test.tsx 0 → 1. e2e: card-frames.spec.ts new (2 tests); the webkit project runs 18 more nav tests and card-frames 1×.

Tests that moved (none weaker):
- m1: the screen dev line under ceil (21.4 prints 22), plus a new 34.4 → 35 case. The motionState `toEqual` gains two fields.
- m3, four tests moved off the removed "level ≤ 1 → opaque" rule. Each now asserts more (level, blur state, nothing stored, the reload). The old rule is asserted false in the once-a-session test. Format and state tests gained `blur`.
- m5: the scroll-memory spy case became "dispatches SCROLL_RESTORED on the restored scroller after the offset is written": same scroller, scrollTop 600, synchronous.

Non-test lines: +620 / −98 over 11 files (frame-probe 202, reveal 127, Reviewer 121, StudyEnd 96, MotionLab 94, theme.css 30 of comment, the rest small). Tests +1,105 / −23, e2e +222 / −21. That is over the ~600-line split line, but it is one plan-approved step in six separately reviewed parts. Say if you want it merged in two.

## Gates (assembled 76751411)
- tsc 0 on both configs.
- Scoped vitest (design, dev-gallery, app-frame, study, home, deck): **2202/2202**, 143 files.
- `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (152s)`.
- G7 PASS: total 2,473,180 B (headroom 514,974), **startup 542,417 B (+660 vs main 541,757; headroom 43,237)**. Startup JS gains only the event-name string. The rest is new Tailwind utilities in the global CSS (main-*.css 113,011 B): the tick's `inline-grid overflow-clip col-start-1 row-start-1 transition-[translate,opacity] ±translate-y-(--motion-rise) delay-(--motion-stagger)`, and the lab's `grid-cols-5`.

## Slot (granted 2026-12-18 ~11:20Z; load from other sessions throughout)
**Part 1, behaviour** (e2e/nav + study/card-frames + study/reviewer, both projects; 2 workers; load 7 → 18):
- 41 passed, 5 skipped (CDP), 3 failed:
  - chromium reviewer rule 5: median 55.6 ms against 50 ms.
  - webkit deck-title :144: "DeckOverview.tsx was never requested", in hoverAndDwell.
  - webkit card-frames 1×: no line for change 1.
- Rerun of the 3 alone (1 worker, load 18): **5/5 passed** in both projects. Rule 5 and deck-title were load (lesson 7).
- card-frames under stress (repeat 2, 2 workers, load 28): webkit change 1 failed twice, and chromium 1× hit the 30 s test timeout once.
  - Cause: the probe is lazy, and the runner answered the first card before WebKit had the module. A change that starts before the module is in isn't timed, by design. A person takes seconds per card.
  - Fix (mine, spec only, no assertion changed): openStudy loads the module the way hoverAndDwell does. Each change waits until the prefetched next card is drawn (`[data-slot-role="next"] iframe[data-ready="true"]`), the designed case. The 1× test is `test.slow()`.
  - After the fix (repeat 2, 1 worker, load 15–20): **6/6 passed**.
- **No WebKit-only engine failure**, so no skip and nothing for OPEN_QUESTIONS.

**Part 2, pictures:** PENDING.
**Part 3, measurements:** PENDING.

## Spot-check list for the owner (after merge; not blocking)
PENDING (5 items).
