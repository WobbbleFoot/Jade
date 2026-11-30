# Report WARMUP-SCREENS — warm the lazy modules; move the exposed keyboard test to a reused page (R33)
**Agent:** design-system · **Branch:** agent/design-system/WARMUP-SCREENS · **Base:** main@d67e4c3
**Status:** DONE. Phase A (06:07-06:23Z) and the proofs (06:36-07:05Z) ran in quiet slots; no change under `app/src/`.

## Summary
- **Server side (H1):** after global-setup, the four target specs made the dev server compile 5 more modules (`study/StudyScreen`, `study/custom-scheduling/index`, `study/api`, `options/DeckOptionsWindow`, `app-frame/WindowPlaceholder`, about 0.14 s of transform time unthrottled, 0.6 s on the proxy). Now 0. Global-setup imports 34 lazy modules (`app/e2e/lazy-modules.ts`, 39 lines, read from `src/`); it compiles 30 more modules and costs about +1.3 s.
- **Browser side (H2, the real cause of the 6× timeouts):** every fresh gallery context fetches and parses an eager graph of about 494 scripts. Server warm-up cannot reduce that. By the pre-registered rule (CI-like proxy maximum 12.0 s, limit 2.5 s) the decision was (i): the three `deck options` keyboard tests (light, dark, light-hc) now walk a reused page (`galleryWalker`). This removes three exposed loads, not the exposure (see "What is still loaded fresh").
- **Focus equivalence:** Tab visits the same stops on a reused page as on a fresh one (6 tests, 3 themes × 2 leftovers). The check could not be made red by removing the reset (the unmount already resets the starting point), so `resetGallery` is unchanged. It is a guard; it does go red when the reused arm really starts elsewhere (mutation below).
- **Palette "code still loading" at 6×:** `GIVE_UP_MS = 2000` is the cause. 0 of 5 pass at 6× with 2000, 5 of 5 with 10000 (local, reverted). Recorded as a 6× artefact of the held chunk; `type-ahead.ts` and the test are untouched.
- **`gallery-ready-ms` annotation** (CI-PW-TIMES): `openSection`'s fresh path records goto-to-`[data-gallery-ready]` as an annotation; nothing asserts it.
- Full suite, workers=2, `PW_VISUAL=1`, `DEBUG=vite:transform`: 1081 expected, 0 unexpected, 0 flaky, 0 skipped; 0 modules transformed after global-setup.
- Quick gate PASS (G0 76 s, G8). `just check-fast` OK before each commit.

## What changed
- `app/e2e/lazy-modules.ts` (new): `lazyModuleUrls(root?)` returns the sorted, unique `/src/...` URLs of every `import("./x")` target and literal `import.meta.glob([...])` path under `src/`, skipping tests, `dev-gallery` and `bindings.ts`. A path that resolves to nothing throws and names file and specifier (a glob silently skips a missing file; the warm-up must not).
- `app/e2e/lazy-modules.spec.ts` (new, node-only, 4 tests): pins the 13 files of the screens glob, the windows (About, WindowPlaceholder, Add, DeckOptions), the mounts (HeadlessMounts, SyncMount, SyncDialogs, ProfilesSheet, OnboardingHost, PluginRuntime, CommandPalette), the modules inside screens (CardInfoSheet, TemplateCodeEditor, HtmlSourceEditor, OcclusionNoteEditor, EditNoteSheet); no package, Tauri, test or gallery entry; a missing import throws. **Red first:** 4 of 4 failed against an empty stub, 4 of 4 against an Insights-only stub; 4 of 4 pass against the scanner. A rename in a step that owns one of these files (AW-MOTION, AW-REST) updates the lists in that step.
- `app/e2e/global-setup.ts`: after the `/` warm-up, `page.evaluate` imports all URLs; any rejection throws `warm-up import failed:` plus `url: error` lines. No catch-and-continue. **Proof it fails and names the module:** with a throw planted in `WindowPlaceholder.tsx` that fires only at `/`, global-setup fails with `/src/app-frame/WindowPlaceholder.tsx: Error: planted warmup failure` (plant reverted). A throw in a module the gallery also loads (SettingsWindow) fails earlier, at the 120 s gallery wait (old behaviour).
- `app/e2e/a11y/keyboard.flows.spec.ts`: `deck options: change a value and save` uses `walkerTest` + `galleryWalker.open("deck-options", { theme })`; assertions identical.
- `app/e2e/gallery-focus.spec.ts` (new, 6 tests): fresh `deck-options` page vs a walker page that first opened `form` and was left with focus on the last control, or after a click on text low in the section; first 30 Tab stops as `tag|role|accessible name`, more than 8 distinct stops required. Fresh and reused arms use the same theme.
- `app/e2e/gallery-helpers.ts`: the `gallery-ready-ms` annotation only. Read the clock before `goto`, push after the existing ready wait, no new await, no evaluate, no DOM work before `waitUntilSettled`. The `frame` section branch (no `gallery-ready`) and the walker path record nothing. `test.info()` worked in the helper (`base.info()`).

## Proofs
### 1. Transform count after global-setup (the primary mechanism count)
Vite with `DEBUG=vite:transform DEBUG_COLORS=no`; a mark file holds global-setup's start and end; lines logged within 50 ms after the end are the card-frame transforms of the last Insights step (logged just after the mark), not real.
| Arm | Transforms up to the end of global-setup | Real transforms after |
|---|---|---|
| Before, 4 target specs, unthrottled, workers=4 (06:09Z) | 518 | **5** (StudyScreen, custom-scheduling/index, study/api, DeckOptionsWindow, WindowPlaceholder) |
| Before, same on the CI-like proxy (old global-setup + old keyboard spec) | 518 | 5 (same five) |
| After, 4 target specs, unthrottled, workers=4 | 548 | **0** |
| After, CI-like proxy | 550 | 0 |
| After, full suite (below) | 548 | **0** |
The four target specs: `a11y/axe.screens` (42 tests: `--grep "app axe"`), `a11y/palette-type-ahead` ("code still loading"), `a11y/keyboard.flows` (`deck options`), `gallery.visual` (`deck-options*` and `insights-grid*`, `PW_VISUAL=1`): 67 tests.

### 2. Global-setup time, unthrottled, optimiser cache removed before each run, alternating
| Run | Old | New |
|---|---|---|
| 1 | 13.73 s | 16.16 s |
| 2 | 14.21 s | 15.00 s |
| 3 | 13.47 s | 14.21 s |
| Mean | 13.81 s | 15.12 s (+1.31 s, +9.5 %) |
Load average 2.3 to 3.8 at the starts (partly my own earlier runs); never above 4 from something else. 518-520 modules compiled in global-setup before, 548-550 after.

### 3. CI-like proxy (`nice -n 19 taskset -c 0,1`, workers=4, optimiser cache removed), 4 target specs, 67 tests
| | Passed | Wall | `gallery-ready-ms` (goto to ready), n / median / max |
|---|---|---|---|
| Before | 67 / 67 | 175.9 s | 24 / 6639 / 8399 ms |
| After | 67 / 67 | 176.2 s | 21 / 7221 / 9195 ms |
Both arms pass although goto-to-ready reaches 8-9 s: the 5 s default `expect` wait only starts after `goto` returns (the load event), so most of that time sits before the wait. The proxy is much harsher than CI (below). It cannot show a gain here: the fixed cost is the browser's, and the moved tests (3 of 67) are 3 fewer fresh loads. Load average was 10 to 15 during the arms: my own four Chromium processes and Vite on 2 cores.

### 4. Full suite, one pass, not timed (1004 s at workers=2), `PW_VISUAL=1`, `DEBUG=vite:transform`, no `--update-snapshots`
- 31 spec files, 1081 tests: **1081 expected, 0 unexpected, 0 flaky, 0 skipped**. The one result with status `failed` is `the screenshot gate itself > fails when a light-theme row disappears`, which is `test.fail()` and must fail.
- `gallery.a11y`: 402 passed (399 walker sections + 3 cold-boot tests), same as before the change (399 section results were all passing in GALLERY-AXE-FAST); the walker's `resetGallery` is unchanged, so no violation was added or lost.
- `gallery.visual`: 416 tests, 415 + the expected failure; **zero screenshot differences** against the committed baselines (the standing rule for `openSection` changes). BATCH-16's app tree is byte-identical to the code this pass ran on, so this run satisfies the rule and no further run is owed (master correction, 2026-11-30, at apple-designer's note).
- Modules transformed after global-setup: **0** (3 lines within 16 ms of the mark: `card-frame/runtime`, `image-occlusion`, `audio-queue`, logged just after the setup ended). Nothing is left to explain.
- `gallery-ready-ms` over the whole suite (434 fresh gallery loads, workers=2, 8 cores): **median 1583 ms, max 2482 ms** (`gallery.visual`). That is the realistic margin against the 5 s wait: about 2×.

### 5. Mutation: can `gallery-focus.spec.ts` go red? Yes
Local, uncommitted: after the reused page showed `deck-options` and settled, focus the 5th button in the section before tabbing. Result: **6 of 6 red** (the reused sequence starts at `BUTTON||About New/review order` where the fresh one starts at `A||Deck options`). Reverted; `git diff` clean.
Also, with the `blur()` line of `resetGallery` removed, the check stays green (2 of 2, light): the unmount of the old section already resets the sequential-focus starting point. Not forced; `resetGallery` unchanged.

## Phase A raw tables (06:07-06:23Z, machine otherwise quiet, load 1.5 to 5)
Hypotheses: H1 server cold compile; H2 browser fetch+parse of the eager gallery graph; H3 Vite re-optimisation (second navigation); H4 contention.
| | Verdict | Evidence |
|---|---|---|
| H1 | No (negligible) | 5 modules, about 0.14 s of transform time unthrottled (0.6 s on the proxy), after global-setup across 67 tests |
| H2 | Yes | 494 script requests per fresh load; at 6× long tasks 4.7-5.3 s, ready 8.9-9.4 s |
| H3 | No | `framenavigated` on the main frame = 1 in all 172 probe loads |
| H4 | No | at 6× the 1-minute load average fell 9.3 to 2.3 across the loads while ready stayed 9.1 s |

Time to `[data-gallery-ready]` in a fresh context (goto + wait, ms), raw:
- **6× throttle, workers=1, warm server**
  - deck-options: 9226, 9355, 9261, 9146, 9204, 9169, 9105, 9411, 9162, 9219.
  - insights-grid: 9015, 9343, 8927, 8948, 8946, 8949, 9073, 9043, 9011, 9049.
- **CI-like proxy** (`nice -n 19 taskset -c 0,1`, workers=4, no CPU throttle)
  - deck-options ×10, sorted: 8054, 8282, 9481, 9658, 9723, 9802, 9922, 9944, 10097, 10336.
  - insights-grid ×10, sorted: 5814, 5889, 7277, 7611, 7799, 7874, 7954, 8288, 9942, 10006.
  - All 132 gallery sections once each: min 4277 (`onboarding`), median 6204, max 12042 (`deck-options-empty`); 132 of 132 over 2.5 s, 122 of 132 over 5 s.
- **Unthrottled, 8 cores, workers=4** (reference): deck-options 4212, 4456, 4539, 4766, 3811; insights-grid 4509, 4578, 4305, 4211, 3819; toggle (lightest) 2746, 2569, 2495, 2560, 2313.
- **H2 rule** (fixed before the data): the proxy maximum is 12.0 s (10.3 s over the two target sections); 2.5 s or more, so (i).
- **Proxy caveat (as given to the master):** the proxy cannot tell the cases apart. Even `toggle` takes 2.3-2.7 s on 8 free cores, so any fresh gallery load exceeds 2.5 s. At 2 cores shared by 4 workers, 122 of 132 loads exceed the 5 s wait window measured from navigation start, yet real CI passes at 5 s. The proxy is harsher than CI. The rule's number mostly says "every fresh gallery load is slow", not "CI is at risk". Also note these times include `page.goto`; the `expect` wait that fails at 5 s only starts after the load event.

## GIVE_UP_MS: a 6× artefact
`app-frame/type-ahead.ts` disarms the type-ahead buffer 2 s after arming. At 6× with the palette chunk held by the test (`page.route(/CommandPalette/)`), typing took 1.1-1.3 s and the chunk plus its render then needed more than the 0.7-0.9 s left. Palette "code still loading" test copy at 6× CDP throttle, workers=1:
- `GIVE_UP_MS = 2000`: **0 of 5** pass (input empty, keys given back).
- `GIVE_UP_MS = 10000` (local, uncommitted): **5 of 5** pass.
- Reverted; `type-ahead.ts` and the test unchanged. 2 s is right for the real app; at 6× this is the held chunk, not a defect. This failure is not an R33 case.

## What is still loaded fresh in the CI suite after (i)
From the 434 `gallery-ready-ms` annotations of the full run (one per fresh gallery load; each is a new browser context):
| Spec | Fresh gallery loads | Sections |
|---|---|---|
| `gallery.visual.spec.ts` | 412 | every section × 3 themes (screenshots need a fresh page), insights-card, reduced-motion, segmented, insights extras (4 more `frame`-section loads are not annotated) |
| `a11y/keyboard.flows.spec.ts` | 9 | `onboarding`, `study-reviewer`, `add-window` × 3 themes |
| `gallery-focus.spec.ts` | 6 | `deck-options` × 3 themes × 2 leftovers (the fresh half of each comparison) |
| `gallery.a11y.spec.ts` | 3 | `button` × 3 themes (the cold-boot tests) |
| `insights/card-map-height.spec.ts` | 3 | `insights-map`, `insights-map-worst`, `insights-deck` |
| `occlusion-editor.spec.ts` | 1 | `occlusion-filled` |
| Walker boots | one per worker per walker user | the first `galleryWalker.open` of `gallery.a11y`, `gallery-reuse` (3 tests), `keyboard.flows` `deck options` (3), `gallery-focus` (6) |
So (i) removes three exposed loads (the `deck options` tests) and adds six in `gallery-focus` (the fresh half of the guard); the exposure remains in the visual suite. R33 should name this list. The CI margin is now a number per run: `gallery-ready-ms`.

## Suggested R33 text (for the master)
"The 6× and 2-core timeouts at the 5 s `[data-gallery-ready]` wait are not a cold server chunk (global-setup now leaves 0 modules to transform). They come from the browser fetching and parsing the eager gallery graph (about 494 scripts) in every fresh context: 2.3-2.7 s for the lightest section on 8 free cores, median 1.6 s and max 2.5 s over 434 loads at workers=2. Mitigation: heavy keyboard tests walk a reused page. Real fix (out of scope, `src/features/dev-gallery/`): lazy gallery sections. Watch `gallery-ready-ms` in the CI report."

## Honest notes
- Global-setup is 1.3 s slower (+9.5 %) for the warm-up it buys; on CI the saving is the 5 first-touch compiles (0.6 s of server time spread over tests) plus no cold-chunk surprises on screens no walk reaches.
- The proxy proof cannot show a before/after gain (67 of 67 both); the primary evidence is the transform count and the full suite.
- The `gallery-focus` guard costs about 60 s of CPU across workers in CI (6 tests of 6-14 s).
- Heredocs into `python3 -I -` worked; `git show A:path > file` and `git diff` chained after other commands were refused, so they ran as separate calls.
- Phase A started about 3 minutes before the booked 06:10Z because the machine was already quiet; the first Part 1 run used the wrong log format and was repeated.
- Never `--update-snapshots`; no baseline, `vite.config.ts`, `playwright.config.ts`, `src/` or existing spec changed other than `keyboard.flows.spec.ts` (the moved test) and `gallery-helpers.ts` (annotation).
