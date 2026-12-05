# STUDY-REVEAL-JITTER — report (Apple Designer)

**Status:** PARTIAL — built, gates and slot run green; the owner's `just dev` check pending.
**Branch:** `agent/apple-designer/STUDY-REVEAL-JITTER` from origin/main `9be53901`. Helper H1 (Opus) on `STUDY-REVEAL-JITTER-h1` (`ae7f656c` spec, `8042715e` fix), merged as `f0550f4c`; §5.3 doc commit mine.
**Owner report (verbatim, 2026-12-05):** "after the user clicks space, the answer appears jittery for about a quarter of a second before it settles down and looks correct" / "Jitter is still there on the app after just dev on /home/wobbblefoot/Projects/jade-latest."

## Root cause (two bugs)
1. **The answer showed clipped, then the card jumped.** `render()` swaps `#qa` to the answer at once and posts `drawn`; the host set the iframe and tile height only at React's later commit. WebKit paints the frame's new content before that commit lands. Throwaway rAF sampler, 3 reveals, base `9be53901`:
   - WebKit: content 89 px in a 33 px frame for 1 frame (31→52 ms), ~4 frames (11→88 ms, 77 ms), 0 frames; then iframe + tile +56 px. Text rects moved 0 px, no scroll, fonts loaded.
   - Chromium: content and height in the same frame every round (47/44/43 ms) — why no Chromium spec saw it.
   - On the T480 the commit is slower, so the clipped window stretches.
2. **The fade ran backwards (found by H1).** `el.animate([{ opacity: 0 }])`: a lone keyframe without `offset` sits at offset 1 (Web Animations, compute missing keyframe offsets), so the answer appeared at opacity 1, faded OUT over 120 ms, then snapped back to 1. Sampled in both engines: WebKit 1 → 0.149 → 0.006 → 1; Chromium 1 → 0.58 → 0.13 → 1. A visible flicker on every reveal, likely most of what the owner saw.

## Fix
- `card-frame/runtime.ts`: keyframe `[{ opacity: 0, offset: 0 }]` (a real fade-in). While `body.scrollHeight > innerHeight` the reveal animations wait paused at opacity 0 and play on the frame's `resize` once the content fits, or after `REVEAL_HOLD_MS = 300`; if the answer already fits they play at once. Teardown removes the listener and timer. The question is never hidden; Reduce Motion unchanged (§5.3).
- `card-frame/CardFrame.tsx`: on `drawn`/`resize` the iframe's `style.height` is set in the message task (React's commit writes the same value).
- `features/study/Reviewer.tsx`: CardStage sets `[data-card-host]`'s height in the active slot's `onHeight`, so the tile grows in the same frame.
- `docs/DESIGN_SYSTEM.md` §5.3: the reveal clause says how.
- Card HTML and note-type CSS untouched (ADR-0006). Transform/opacity only.

## Tests
- New `app/e2e/study/reveal.spec.ts`, chromium + webkit (webkit `testMatch` extended). Late-commit model: a capture listener on `drawn` posts a MessageChannel task that busy-waits 60 ms (the host's handler is not blocked). rAF sampler in the frame, 400 ms, 5 reveals; existence checks first; asserts 0 clipped frames, no opacity dip, question box ≤ 0.5 px. A second test without the slowdown.
- Red on the base in WebKit 3/3 (`clipped frames 1 (89>33)` every reveal). Revert-red with tests kept: vitest 6 red, webkit e2e red; teardown lines removed alone → teardown test red.
- Per variant (5 reveals, Space → answer first visible, webkit / chromium):

  | Variant | Slow commit | No slowdown |
  |---|---|---|
  | A only (old keyframe) | red (opacity dips) | red (1 clipped, dips) |
  | A + keyframe | green, 70–102 / 122–168 ms | green, 39–100 / 81–163 ms |
  | B only + keyframe | green, 197–411 / 128–217 ms | green, 108–316 / 95–208 ms |
  | A + B + keyframe (shipped) | green, 121–195 / 103–109 ms | green, 68–183 / 61–76 ms |

  The question moved 0.00 px in every run. Base times are not comparable (the base showed the answer at opacity 1 at once, often clipped).
- **Changed test, before → after:** `runtime.test.ts` keyframe assertion `toEqual([{ opacity: 0 }])` → `toEqual([{ opacity: 0, offset: 0 }])` (it pinned the bug). Unit-test `animate` fake gained `playState`/`pause`/`play`. No other existing test changed.

## Checks
- vitest `src/card-frame src/features/study`: 32 files, 552/552. typecheck clean; eslint/prettier clean on changed files (H1).
- Quick gate PASS G0 G1 G8. G7 PASS: total 2,441,395 B (+538 B; headroom 546,759 B), startup 542,739 B (unchanged; headroom 42,915 B).
- Slot run (2026-12-05, started at load 3.2; other work pushed it to 7–11 at times):
  - `e2e/study` (reviewer rules 1–5, reveal.spec chromium + webkit), `card-frame-reveal.spec`, `a11y/keyboard.flows`: 36/37 on the rerun; the one red is reviewer rule 3's "time to press the keys < 1000 ms" under parallel workers. Proven load, not this change: interleaved base (main sources) vs fix, 4 workers at load 7–8: base 4/4 red (1098–1432 ms), fix 4/4 red (1238–1507 ms); `--workers=1` at load ~4: base 6/6 green, fix 6/6 green.
  - **A real interaction found and fixed:** `card-frame-reveal.spec` (the wait helper must see a fade held at 60 ms) went red 1 of 10: the runtime now plays a reveal it held for the height, which resumed the spec's paused fade. The spec's patched animation now ignores `play()`, so it stays held as intended. Old spec 1/10 red, new 10/10 green (`--repeat-each=10`). **Changed test, before → after:** the init script pauses at 60 ms → pauses at 60 ms and sets `animation.play = () => {}`.
  - Study walker + a11y study (`gallery-walker`, `gallery.a11y`, `-g study`): 135/135.
  - Study pictures `PW_VISUAL=1 --update-snapshots=all -g study`: 54/54, every file byte-identical (git shows no change). No picture moved.
  - **Hold duration** (throwaway rAF probe, `?studyQueue=long`, 8 reveals, one worker): Chromium never shows a held frame; WebKit held 1 frame in 1 of 8 reveals (21 ms), 0 in the other 7. Well under the 50 ms owner rule.
- Owner `just dev` check: _pending_.

## Follow-ups
- None new. The rAF sampler stays out of the merge (throwaway, scratchpad).
