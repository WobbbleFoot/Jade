# Plan 24: AW-MOTION-c (P19.06c): motion tuned by measurement

**Source:** the owner's decision via the master (2026-12-17 ~23:45Z, AskUserQuestion: "Automate, I spot-check"): no wait for him at the T480; tune to the measured budgets and the AW-MOTION probe (the `[motion]` dev line, the screen-change and Back-to-Today budgets, card-change timing, the Linux blur fallback by measurement); Reduce Motion fully respected; a short spot-check list after merge; the streak tick belongs here. APPLE_WEB_HANDOFF §9 check 8 (worst ≤ 34 ms, median ≤ 17 ms; the lab and the dev line show the last screen change **and the last card change**), :272 (ladder), :82 (D8: WebKit project for the nav specs). AW-MOTION-b report :49-53, :62. Survey: Explore, 2026-12-17 ~23:50Z. Written by designer [922350].
**Design source:** DESIGN_SYSTEM.md §2.4 :169 (blur "detected once"), §2.5 :213 (ladder; "card changes: not yet, AW-MOTION-c"), §1 :57 and §5.3 :402 (a changing number "may tick once"; "not built yet"), §2.5 Rare (≤ 400 ms, start delay ≤ 100 ms).

## What exists (survey)
- frame-probe.ts: `measureFrames` (rAF gaps), budgets 34/17, window 5, misses 3, ladder in localStorage (`jade.motion-ladder.v1`; 3 of 5 misses → one level down, never up; Linux level ≤ 1 also sets `opaque`). `probeScreen` only; the `[motion] screen …` line in DEV. MotionLab shows the last screen change only.
- Card change: three absolute slots, the next card pre-rendered; SLOT_FADE_IN opacity over `--motion-dur-card` (100 ms). reviewer.spec times it (fade ≤ 120 ms, answer → next card ≤ 50 ms, commit → visible 2 frames), but no frame gaps.
- Blur fallback: a side effect of the screen ladder on Linux (level ≤ 1), not a blur measurement. Last WebKitGTK numbers (WEBVIEW-MOTION-PROBE r1) were taken at load ~28, unfocused: not clean.
- Streak: the number sits inside an ICU plural sentence (study.json:106); no tick helper exists.
- Reduce Motion: one `.reduce-motion` class; screen changes then crossfade and are never timed.

## Parts
| Part | Who | Files | What |
|---|---|---|---|
| m1 | helper | design/frame-probe.ts (+ test), dev-gallery/MotionLab.tsx, e2e/nav/throttle.spec.ts | `probeCard()`: frame gaps from the slot switch to the end of the fade (+ one frame), recorded only if the fade ran. DEV line `[motion] card worst N ms median N ms` (same rounding as the screen line, but rounded up so a 34.4 ms miss can't print as 34). MotionLab shows the last card change beside the last screen change (check 8). throttle.spec imports the key and budgets from frame-probe instead of copying them. |
| m2 | helper, after AW-CLEAN-b and -c merge (Reviewer.tsx overlap) | features/study/Reviewer.tsx (+ test) | Call `probeCard` at the slot switch (captured when the change starts, lesson 4). **Card ladder (design call, needs your OK):** 3 of the last 5 card changes over budget → the next card appears without the fade (instant swap), stored beside the screen ladder; never steps up; Reset ladder in the lab resets both. Under Reduce Motion the card fade stays as it is (it has no movement, §2.5) and is still timed. |
| m3 | helper | design/frame-probe.ts (blur part), app-frame/AppFrame.tsx if the hook needs it, appearance-boot.js only if the stored flag changes shape | **Blur by measurement (Linux only):** when the screen ladder would drop a level, first run the next window of changes with materials opaque. If that window passes, blur was the cost: keep `opaque`, and leave the motion level where it was. If it still misses, restore blur and drop the level as today. Logged in the `[motion]` line (`blur: on/off`). Reduce Motion users: screen changes aren't timed, so the fallback can't trigger for them; the report and §2.4 say so. |
| m4 | helper | features/study/StudyEnd.tsx, study/strings.ts, i18n en study.json (same text, number as its own placeholder), a small tick in design/ only if reused | **The streak number ticks once:** only when this session extended the streak (the old value comes from Today's cached data, like the ring's `sweepFrom`). The old number moves up and fades out while the new one comes in from below, one line, transform/opacity only, ≤ 400 ms, starting ≤ 100 ms after the ring. Tabular figures with the width reserved, so nothing reflows. Reduce Motion: the final number, no motion. The sentence stays one translated string, with the number as a placeholder element; screen readers get only the final sentence (aria-hidden on the moving copies). |
| m5 | helper | design/reveal.ts (+ tests) | AW-MOTION-b leftovers: a revealed tile doesn't replay when it re-enters; after scroll restore or a resize, a tile across the fold is revealed at once, not left half-shown; the reveal drops `will-change` when it ends (no lingering compositor layer). |
| m6 | me | playwright.config.ts | **D8:** the WebKit project also runs `e2e/nav/` (the screen-change specs that don't need CDP; throttle.spec stays Chromium-only). If a nav spec fails on WebKit for an engine reason, it gets a named skip with the reason, or comes to you. |
| docs | me | DESIGN_SYSTEM §2.4 :169, §2.5 :213, §5.3 :402; my handoff :16, :33 | Card changes are timed and laddered; blur is decided by measurement; the streak tick is built; AW-MOTION-c no longer waits for the owner. |

## Order and overlap
- m1, m3, m4 and m5 don't touch the AW-CLEAN b/c files (Reviewer.tsx, session.ts, Progress.tsx, Kbd.tsx, Radio.tsx, ExportSheet.tsx, FieldsTab.tsx), but m4 touches study/strings.ts, which c changes (the two op labels; a small merge). They can build now, from main after AW-CLEAN-a merges.
- m2 builds after AW-CLEAN-b and -c merge.
- One step branch `agent/apple-designer/AW-MOTION-c`; one merge.

## Tests (red first; red → green → revert-red in the bodies)
- frame-probe: `probeCard` records only a fade that ran; the card ladder steps down after 3 of 5 misses and never up; Reset clears both; the blur A/B keeps `opaque` and the level when the opaque window passes, and drops the level when it doesn't (fake frames, like the screen tests).
- Reviewer: the slot switch calls the probe once per card; at card level 0 the next card has no fade class.
- StudyEnd: the tick runs only when the streak went up this session; Reduce Motion shows the final number with no animation; the accessible text is the plain final sentence.
- reveal: no replay on re-entry; across-the-fold reveal after a restore; no `will-change` after the end.

## Measurements (the slot; numbers in the report)
- Chromium, 1× and 4× CPU throttle (throttle.spec plus a new card-change frame spec in e2e/study/): screen today→deck→today, today→decks→today, Study → Back to Today, and 20 card changes. Worst/median per change type, against 34/17.
- WebKit (Playwright webkit project): the same nav specs (D8) and the card-change spec.
- WebKitGTK desktop (the real webview), re-running WEBVIEW-MOTION-PROBE in a quiet slot (load < 2, window focused), blur vs no blur. This is the number the Linux blur rule is checked against.
- If a budget fails on the reference engine, the ladder's first step is what users get, and the report says which step.

## Spot-check list for the owner (after merge; not blocking)
Five short items: today → deck → Back, Study → Back to Today, ten cards in a row, the end screen with a streak that went up, and the same with Reduce Motion on. Each says what he should see and what would count as wrong.

## Rules, gates, slot
- As plan 23 (COMMON copied to .claude/tmp/aw-motion-c/). No ipc/mock/base.ts, card-frame/runtime.ts or card iframe. A new string only if the streak split needs one (then I ask you first; the plan is to keep the same text with a placeholder).
- G7: the card probe runs in the Study chunk (lazy), and frame-probe is already lazy; startup must not grow > 1 KB.
- Slot: the specs above, the walker, the visual pass (no picture should move except the motion lab), gallery.a11y, keyboard.flows, reviewer.spec rules 1–5.

## Risks
- Under heavy machine load a card-change spec is a timing spec: one rerun, then judge (lesson 7). The verdict uses a quiet slot.
- The blur A/B costs one window of changes (5) with materials opaque on a struggling Linux machine. That is cheaper than dropping motion straight away.
- D8 may surface WebKit-only nav bugs. Each gets a named skip or comes to you; none is silent.

## PLAN-OK (master [d69ce4], 2026-12-17T23:50Z)
(1) Card ladder as written; the report says where a user can reset the persisted ladder outside DEV (Settings or a version bump), or names the gap for a follow-up (not built here). (2) Blur A/B: opaque = the existing Reduce Transparency materials, no new tokens; [motion] line shows blur on/off; the Reduce Motion gap into §2.4. (3) D8 in this step; a WebKit-only nav failure goes to the master before any skip (skip = his OK + an OPEN_QUESTIONS line). m4: same text with a placeholder; a new string needs the master first. Order: m1, m3, m4, m5 after AW-CLEAN-a merges; m2 after b and c.
