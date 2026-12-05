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

## Review round 1 (master: CHANGES_REQUESTED → H1, merged `6b0b5a7a`; H1 `3aaad107` tests, `4ad1b8fc` fix)
- **1+2, hold until the settled size:** every reveal pauses at opacity 0; `reportSize` releases it when `drawn` goes out, with the drawn height; it plays once `innerHeight + 1 ≥ drawn height` (then and on each frame `resize`); the 300 ms fallback starts at `drawn`. Owner decision, verbatim choice: "Wait, then show (Recommended)" (§5.3 updated, `273f1b08`). Unit red 3 → green → revert-red. New e2e case "an answer image that loads late" (media routed with an 800 ms delay): on the old code the answer faded in at ~85–110 ms, then the card grew 122 → 297 px ~700 ms later (74 frames, both engines; WebKit also 1 clipped frame) → red on the new "no growth after visible" check; green now, the answer shows at 849–906 ms, once, at full size.
- **3, late resize from the leaving frame:** the direct host write reads refs set in a layout effect; a second layout effect re-asserts the committed height after every commit. Unit red (`expected '500px' to be '89px'`) → green → revert-red. Either half alone passes the test; only removing both turns it red. Both stay on purpose: the gate stops a leaving frame's late `resize` from writing the old card's height at all, and the re-assert repairs any direct write that still slips through (React skips a style prop that did not change, so without it a stray write would stay until the height next changes). Each covers a gap the other can't see: the gate can't help a write made between a commit and its layout effect, the re-assert only runs on a commit.
- **Nits:** `play()` resumes only paused animations; webkit `testMatch` `study[\\/]reveal`; config comment and `console.warn` name the reveal spec; `innerHeight` stubbed with `vi.spyOn` + `restoreAllMocks`; `CardFrame` `applyHeight` sets DOM and state together.
- **RM case:** passes on old and new (guards behaviour): 0 clipped, the fade still runs.
- **5, CI WebKit:** CI sets `CI`, so `WEBKIT` is true, and `.github/actions/linux-setup/action.yml:105` installs `chromium webkit`.
- Final H1 run `reveal.spec` + `card-frame-reveal` `--workers=1`: 9/9; question 0.00 px. Space → visible: slow commit 109–121 / 83–163 ms; no slowdown 61–87 / 65–123 ms; late image 849–877 / 866–906 ms; RM 108–123 / 131–166 ms (Chromium / WebKit).
- **Tests changed, before → after:** runtime.test fake animation `playState` widened + `plays` counter; hold tests stub `innerHeight` via `vi.spyOn` (was `Object.defineProperty` + restore); reveal.spec `revealRounds(page, slow)` → `revealRounds(page, { slow, reduceMotion, slowImage })` + growth-after-visible check. No assertion loosened.
- Checks on `6b0b5a7a`: vitest card-frame + study 32 files 556/556; typecheck clean; quick PASS G0 G1 G8; G7 PASS total 2,441,797 B (+940 B vs main; headroom 546,357 B), startup 542,739 B (unchanged; headroom 42,915 B).
- **Round-1 slot** (2026-12-05 18:30Z, load 1.3 at start, head `faca5d19`): `e2e/study` + `card-frame-reveal` + `a11y/keyboard.flows` (rule 3 excluded) 40/40; rule 3 `--workers=1 --repeat-each=3` 3/3; study walker + a11y 135/135; Study pictures `=all` 54/54, all byte-identical; hold probe (long queue, 8 reveals, 1 worker): Chromium 0 held frames; WebKit held in 2 of 8 reveals, 20 ms and 32 ms (1–2 frames), under the 50 ms rule. No "Maximum update depth" (the researcher's ThemeProvider crash) seen in any run.

**Status:** READY for the owner's `just dev` check at `faca5d19` (or the head after this report commit), then the master's review round 2.

## Review round 2 (master, last; H1 `20b4f6ca` tests, `15840bd6` fix; merged `2332bf9b`)
1. **Stale re-assert:** every `onHeight` records the latest reported height per slot; the layout effect writes `reported[active] ?? height` (latest, not max: a card can shrink). Unit test: the active frame's resize in a `startTransition` (direct write done, `heights` in a lower lane), then an urgent `flushSync` commit: red `expected '89px' to be '300px'` → green → revert-red. (A plain default-lane update batched both in one commit under React 19.3, so it couldn't show the bug.)
2. **Never drawn (zero width):** a ceiling timer from the reveal, `SETTLE_MS + REVEAL_HOLD_MS` = 1800 ms, plays the fade; cleared by play and teardown. Red → green → revert-red; removing only the teardown clear reddens the teardown test.
3. **Gate-only proof:** the late-resize test reads the host's height synchronously after the stray message (`seen === "89px"`); with only the gate reverted (re-assert kept) it fails `expected '500px' to be '89px'`.
4. **Cold late image every round:** unique `?r=` per render; every late-image round asserts Space → visible ≥ 800 ms. Green 856–866 / 868–925 ms; on the pre-round-1 runtime: 80–92 / 94–139 ms (red earlier, on growth after visible / clipped).
- §5.3 known edges (mine, `0fa5337d`): growth after the 1.5 s settle isn't waited for; audio starts at `drawn`, up to 300 ms before the fade; the 1.8 s ceiling.
- **Tests changed, before → after:** runtime.test teardown test advances 1000 → 2000 ms (stricter, past the ceiling); Reviewer.test late-resize adds the synchronous `seen` check (`LateResize` takes `onSent`); reveal.spec image URL unique + regex route, late-image ≥ 800 ms assertion; **RM check** "some reveal caught mid-fade" → "every reveal created 120 ms opacity fades that ran to the end" (sampled via a test-only `Element.prototype.animate` wrapper in the frame), because under load WebKit's frame rAF skipped every mid-fade frame (gaps up to 245 ms). Mid-fade frames still reported.
- H1 run `reveal.spec` + `card-frame-reveal` `--workers=1` (load ~11): 9/9, 0 clipped, 0 dips, no growth after visible, question 0.00 px. Space → visible (Chromium / WebKit): slow commit 106–119 / 119–162; none 60–78 / 62–117; late image 856–866 / 868–925; RM 109–120 / 119–165 ms.
- Checks on `2332bf9b`: vitest card-frame + study 32 files 558/558; typecheck clean; quick PASS G0 G1 G8; G7 PASS total 2,441,997 B (+1,140 B vs main; headroom 546,157 B), startup 542,739 B (unchanged; headroom 42,915 B).
- **Round-2 slot** (18:56Z, load 2.03 at start, rose to ~24 by the end from other work; head `e65e6c5f`, app code = `92927a0f`): `reveal.spec` (chromium + webkit) + `card-frame-reveal` + `reviewer.spec` `--workers=1`: 14/14. Study pictures `=all`: 54/54, all byte-identical.
