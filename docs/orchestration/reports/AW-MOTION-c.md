# AW-MOTION-c (P19.06c): motion tuned by measurement

**Status:** built, gated, slotted; review round 1 fixed (m2r2) and re-gated on main 1c6f54cd. Waiting for MERGE-LOCK, then §12.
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

## Review round 1 (master, code-review medium on 132b9c17 vs 1c6f54cd; m2r2 1228e3bf, merged 0c3f5bc2)
- **Finding 1 (fixed): a hidden window counted as slow frames.** rAF pauses while the window is hidden, so the worst gap took in the whole hidden time, and 3 of those in 5 changes would step a ladder down for good.
  - `measureFrames` notes a document that went hidden during the measurement, or was hidden at its start (frame-probe.ts:73, removed at stop :83).
  - `probeScreen` and `probeCard` don't record such a sample: no ladder record, no line, no state change.
  - `useCardProbe` also ends its probe at once on hidden, with ran=false (Reviewer.tsx:272).
- **Finding 2 (fixed): a card probe had no cap.**
  - No probe when the active slot's computed `transitionDuration` is 0.
  - Otherwise a timer at 10× the longest computed duration (1 s for the 100 ms fade; fallback 10× `--motion-dur-card`, then 1000 ms; Reviewer.tsx:152, :222, :241). `finish` clears it (:236).
  - At the cap: finish(true) if a `transitionrun`/`transitionstart` for opacity was seen and the card is showing (a fade that slow is what the ladder is for; the master OK'd this refinement); otherwise finish(false).
  - After transitionend the listeners stay (an `ended` flag ignores repeats), so the hidden listener and the cap still cover the extra frame.
  - Reduce Motion doesn't zero `--motion-dur-card` (tokens.css:147, :954-961), so cards are still timed there, as §5.3 says.
- **Tests:**
  - Counts: frame-probe 51 → 56, Reviewer.card-probe 7 → 14, unloaded 1 → 1.
  - Red: 10 of 71 fail at 81fafb89, one per scenario: hidden screen, hidden card, a hidden then late transitionend, no events then cap → false, started and showing then cap → true, 10× the longest duration, unreadable → 1 s, duration 0 → no probe, an end before the cap clears the timer, measureFrames' hidden flag. Green 71; revert-red the same 10.
  - Two guards were proved by mutation: never-hidden samples still record, and the listener is removed at stop.
  - The round-1 tests are unchanged. A file-level beforeEach gives the faded slot a computed "0.1s", because jsdom computes "0s" with no stylesheet.
- **Re-gate (0c3f5bc2):**
  - tsc 0 on both configs.
  - Scoped vitest (design, dev-gallery, app-frame, study, home, deck): **2248/2248**, 147 files.
  - `GATES quick: PASS G0 G1 G8` (150 s).
  - G7 total 2,495,879 B, startup 546,010 B (+583 vs main 1c6f54cd, unchanged by this round).
  - No e2e change, so no slot. card-frames.spec wasn't re-run on this round; it can run in any later slot if you want it.
- Non-test: frame-probe.ts +24/−9, Reviewer.tsx +65/−6.

## For the master (PLAN-OK condition 1): resetting the ladder outside dev builds (decided: new step MOTION-LADDER-RESET, my lane, v1; re-measure after an app update and after a set age; no Settings row in v1; plan after this merges)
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

**Part 2, pictures** (1 worker; load 7.5 → 12):
- Walker: **1178/1178** (9.7 min).
- Full no-update visual pass (`PW_VISUAL=1`): 529 passed, 4 failed (26.1 min). The 4 are **motion-lab light, dark, light-hc and reduced-motion only** (~97k px each), the one planned move. The total is 533 tests: 524 plus the 9 custom-script pictures main gained.
- Before re-shooting I changed one class myself: both MotionLab readouts use `grid-cols-5`, so the card readout's Worst/Median/Frames/Level sit under the screen readout's. m3 had 5 columns against 4, which put them out of line.
- Re-shot with `--grep motion-lab` (`--list`: 4). 4 pictures were written and nothing else in the tree changed.
- Raw diff against main: light 99,106 px, dark 99,124, light-hc 99,106, reduced-motion 99,106. All of it is in rows 548–720 (the readout row and the new card readout); rows 0–547 are identical. I viewed light (before and after) and dark. Committed 76a72edb.
- No contact sheet: one dev-gallery section moved, and the before/after above is the whole story.
- gallery.a11y + axe.screens + keyboard.flows: **576/576** (10.0 min). This includes axe on the lab's new "Card-change probe" region.

**Part 3, measurements** (1 worker; load 6.7–8.9 from other sessions, so not a quiet slot; numbers are the probe's own rounded-up dev lines):

| Change | Chromium 1× | Chromium 4× | WebKit 1× |
|---|---|---|---|
| Study end → Back to Today (5 runs, fresh device each) | all 5: worst 34, median 17, level 3 (on budget) | worst 100–134, median 17–34, level 3 | worst 142–172, median 67–77 |
| today→deck→today, today→decks→today (scratch loops) | worst 50–100, median 34–50; level 0 by the 8th change | throttle row 19: 9 of 9 missed, level 0 (passes) | worst 107–165, median 30–82; level 0 by the 8th |
| 20 card changes (card-frames) | worst 34, median 29.5–34; 3 of 4 lines missed → card level 0 | worst 84–117, median 34; 3 misses → 0 | worst 88–99, median 80–99; → 0 |

- **What this shows:** the headless test browsers here render without a GPU, and under this load their frames come at ~30 Hz (a median of 34 ms means every frame is one 60 Hz frame late). They can't judge the reference budget, which is a T480 running WebKitGTK on Wayland. They do prove the mechanics: both ladders step down after 3 misses in 5, a level-0 change prints no line (an instant swap has nothing to time), and the stored levels match the printed ones.
- **Real WebKitGTK (WEBVIEW-MOTION-PROBE):** no rerun. No worktree has a warm Rust target, so it would have been a cold Tauri build of ~20+ min on a shared machine, and load was 2.64 (over 2) when the Playwright parts ended. This follows the master's rule.
  - Local r1 numbers (WebKitGTK 2.54.3, Wayland), **not clean** (load ~28, window unfocused), p50/p95 ms: blur 17/23, no blur 17/22.
  - CI's probe on main run 50292893847 (5edf2fd8), p50/p95 ms:
    - Linux WebKitGTK 2.52.6 under xvfb, software rendering: blur 48/147, no blur 28/205.
    - macOS: blur 17/19, no blur 17/20.
    - Windows WebView2: 15.6/15.7 for both.
  - **No measured engine shows blur as the cost.** So on a slow Linux device the trial will usually fail: blur comes back and the ladder steps down as before. The price is one window of 5 screen changes with opaque materials. A device where blur does cost frames keeps its motion and loses only the blur, which was the point of m3.
- **No cold-build follow-up proposed.** The trial measures on each user's device. If the owner wants the clean local number, it is a probe run at a quiet hour (load < 2, window focused).

**After the slot, main moved twice** (a56f4937 → ac4c1217 → 1c6f54cd: SEC-IMPORT-HARDEN, UNDO-MENU, BROWSE-EDIT, MENU-ZOOM, MENU-HIDE-DEAD). Both merges were clean (68d2e653, 132b9c17), with no markers on the merged files. Re-gated on the final tree:
- tsc 0 on both configs.
- Vitest: design + dev-gallery + app-frame + study + home + deck **2231/2231** on ac4c1217; app-frame + design + dev-gallery 1567/1567 on 1c6f54cd.
- `GATES quick: PASS G0 G1 G8` (115 s).
- **G7 total 2,494,920 B (+6,288 vs main 1c6f54cd's 2,488,632, measured in c1-head; headroom 493,234), startup 546,010 B (+583 vs 545,427; headroom 39,644).**
- e2e on ac4c1217 (nav + card-frames + reviewer, both projects): 44 passed, 5 skipped (CDP). e2e/nav on 1c6f54cd: 36 passed, 4 skipped (v1-hide now runs in WebKit too).

## Spot-check list for the owner (after merge; not blocking)
He uses the app normally; each item says what he should see and what would be wrong.
1. **Today → a deck → Back, then scroll Today down and up twice.** Should see: the deck name glides into the deck page's title, and Back settles calmly. Tiles below the fold fade up the first time they come into view, and not again. Wrong: a stutter or blank frame, the name jumping, or tiles fading in every time.
2. **Finish a Study session → Back to Today.** Should see: a quick, calm change back to Today with the tiles in place. Wrong: a blank frame, the list jumping, or the tiles rising twice.
3. **Ten cards in a row, at your own pace.** Should see: each next card fades in quickly, in place, with no movement. Wrong: a card that blinks, shows the old card for a moment, or slides. (If, after a slow moment, cards start appearing with no fade at all, that's the new card ladder stepping down; see the gap above.)
4. **The first session of a day, after a day you studied.** Should see: on the end screen, the number in "That makes a N-day streak." rolls up once from yesterday's number, and nothing else in the sentence moves. Wrong: the sentence shifts sideways, two numbers overlap visibly, or the number rolls again when you come back to that screen.
5. **Items 1–4 with Reduce Motion turned on in Jade's settings.** Should see: screens only cross-fade, cards still fade (they don't move), and the streak shows the new number without rolling. Wrong: anything sliding, rising or rolling.

## Later-look list (not built here)
- **The ladder reset outside dev builds** (above). I recommend a follow-up before v1. A persisted step down never comes back by itself, so one busy spell can switch off the card fade, or a motion level, for good.
- NAV-COMMIT-RENDER (from AW-MOTION-b, still open): the incoming screen's commit render runs while painting is paused. The scratch loops' 50–100 ms worst gaps are consistent with it, but headless numbers can't tell, so it needs the real webview.
- `jade.motion-ladder.v1` keeps its name although its shape grew a field. Old saves read fine, so no bump is needed now.
