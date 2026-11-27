# SIZE-2 report: startup size and speed

Two branches, both off main `00c656b`:

- **`agent/research/SIZE-2`**: React kept. Ready for the merge gates.
- **`agent/research/SIZE-2-preact`**: one commit on top that swaps the runtime for Preact. Tested and green here; **the decision to merge it is the owner's** (see "Preact branch").

Run by a side session at the owner's request (LOG 2026-12-01, "SIZE-2 moves to research session"). Owner decisions on 2026-11-27: try Preact only if it is sustainable at no cost; replace the Motion library with CSS springs; build it on a branch.

## Result

| | Startup (gated) | First screen | Total (gated) |
|---|---|---|---|
| main | 688,373 B | 932,458 B | 2,114,105 B |
| `SIZE-2` (React) | **475,509 B** (−31%) | **521,521 B** (−44%) | **1,904,972 B** (−10%) |
| `SIZE-2-preact` | **277,482 B** (−60%) | **321,524 B** (−66%) | **1,676,723 B** (−21%) |
| Owner target | 330,000 B | — | 1,850,000 B |

- With React the targets are not met: react + react-dom are 219 KB and the stylesheet is 90 KB, 309 KB before any app code. With Preact both are met.
- "First screen" is new: startup plus the Today screen's own chunks, which is what must load before the app is usable. The gated startup number stops at the entry's static imports, so it never counted the 244 KB Today pulled. `bundle_budget.py --first-screen` prints it; its default output is unchanged.

## Bundle statistics, before and after

Production builds (`pnpm -C app build`), bytes minified unless marked gzip. "Startup" = entry chunk + its static imports + the CSS `index.html` links (`tools/gates/bundle_budget.py`).

| | main | `SIZE-2` (React) | `SIZE-2-preact` |
|---|---|---|---|
| Startup JS | 598,999 | 385,881 | 187,854 |
| Startup CSS | 89,374 | 89,628 | 89,628 |
| **Startup total (gated)** | **688,373** | **475,509** | **277,482** |
| Startup total, gzip | 216,119 | 142,587 | 84,383 |
| Startup JS files | 16 | 1 | 1 |
| Today's own chunks | 244,085 | 46,012 | 44,042 |
| **First screen total** | **932,458** | **521,521** | **321,524** |
| First screen, gzip | 298,535 | 162,467 | 103,850 |
| Total JS | 2,024,731 | 1,815,344 | 1,587,095 |
| Total CSS | 89,374 | 89,628 | 89,628 |
| **Total JS + CSS (gated)** | **2,114,105** | **1,904,972** | **1,676,723** |
| Total, gzip | 707,096 | 646,509 | 584,416 |
| JS files | 62 | 98 | 98 |
| Largest JS file | 419,728 (CodeMirror) | 385,881 (entry) | 347,692 (rich-text editor) |
| JS not needed for the first screen | 1,181,647 | 1,383,451 | 1,355,199 |
| Fonts (woff2, not gated) | 424,472 | 424,472 | 424,472 |

More files in total (62 → 98) is the price of per-component chunks; the startup itself went from 16 files to 1.

### Where every JS byte comes from

From sourcemap builds (`vite build --sourcemap`; totals are ~0.5% under the gated builds). `tools/gates/bundle_attrib.py` prints the same data per package; its top lines for each build are at the end of this report.

| Family | main | `SIZE-2` (React) | `SIZE-2-preact` |
|---|---|---|---|
| React runtime (react, react-dom, scheduler) | 218,919 | 218,793 | 0 |
| Preact runtime | 0 | 0 | 24,178 |
| Base UI + floating-ui | 288,179 | 287,018 | 277,770 |
| CodeMirror + Lezer | 420,895 | 278,508 | 278,508 |
| TipTap + ProseMirror | 288,680 | 288,733 | 288,716 |
| Motion | 91,376 | 0 | 0 |
| d3 | 45,471 | 45,439 | 45,435 |
| TanStack Query | 33,040 | 33,031 | 32,872 |
| @tauri-apps | 20,324 | 20,278 | 20,278 |
| lucide-react | 16,243 | 16,241 | 16,178 |
| Other packages | 2,757 | 2,757 | 2,757 |
| App: design system | 108,164 | 118,663 | 113,309 |
| App: features | 376,607 | 378,052 | 361,767 |
| App: frame, IPC, platform | 72,128 | 72,761 | 70,383 |
| Bundler glue (unmapped) | 33,101 | 44,613 | 44,495 |
| **Total JS** | **2,015,884** | **1,804,887** | **1,576,646** |

- Base UI is all still there (287 KB). What changed is when it loads: 170 KB of it was in the startup chunk and 32 KB is now.
- The design system grew by 10 KB: the lazy-popup gates and their mechanism.
- App code shrinks by ~22 KB under Preact because the React Compiler's output for Preact's runtime is smaller.

### What the startup chunk contains

| | main | `SIZE-2` (React) | `SIZE-2-preact` |
|---|---|---|---|
| React / Preact runtime | 220,416 | 218,793 | 24,178 |
| Base UI + floating-ui | 169,651 | 31,661 | 31,007 |
| Motion | 43,676 | 0 | 0 |
| TanStack Query | 33,040 | 33,031 | 32,872 |
| @tauri-apps | 20,008 | 2,347 | 2,347 |
| lucide-react | 7,056 | 6,943 | 6,870 |
| App code | 90,174 | 82,190 | 79,389 |

And what Today adds on top: Base UI 117,031 → 6,101 B, d3 45,471 → 0 B, app code 77,175 → 35,885 B.

### Time

Chromium headless, production builds, IPC answered at once from a recorded transcript, CPU throttled 4×, 25 runs per build interleaved, median (min–max), ms from navigation start. Machine load average during the run: 4–9 (other agents were running), so compare the columns with each other, not with a stopwatch.

| | Frame painted | Today usable | Main-thread script | JS loaded by then |
|---|---|---|---|---|
| main | 447 (428–467) | 731 (699–776) | 507 (474–547) | 924 KB, 29 files |
| `SIZE-2` (React) | 382 (364–404), −15% | 697 (682–717), −5% | 398 (378–431), −21% | 480 KB, 26 files |
| `SIZE-2-preact` | 256 (240–272), −43% | 507 (482–536), −31% | 294 (278–324), −42% | 280 KB, 26 files |

On React the frame paints sooner, but Today is usable only slightly sooner: 398 ms of main-thread script remain, and most of the JavaScript still to run is React itself plus rendering the frame and the screen. Preact cuts script time by another 104 ms. I did not separate how much of that is compiling 200 KB less and how much is cheaper rendering.

Not measured: WKWebView and WebKitGTK (only Chromium is installed for Playwright on this machine), and the real app with Rust IPC. The app now records `athena:boot`, `athena:frame` and `athena:first-screen` performance marks for that.

## What changed on `agent/research/SIZE-2` (one commit each)

| Commit | Change | Effect |
|---|---|---|
| `build(gates)` | `bundle_budget.py --first-screen` | Measurement only |
| `perf(app)` per-file imports | 65 files import `design/primitives/Button` etc. instead of the barrels; ESLint `no-restricted-imports` keeps it so (tests and the dev gallery may still use the barrels) | First screen −171 KB. Every screen had been loading one 157 KB chunk with every primitive in it |
| `perf(charts)` | Heatmap helpers moved to `charts/grid.ts` (no d3); `messages.ts` sums with `reduce` | Today −26 KB |
| `perf(design)` CSS springs | `motion` removed. Toast, reviewer card slots and the motion lab use CSS transitions with the existing spring tokens; `design/presence.ts` keeps a leaving toast mounted for its exit | Startup −42 KB, total −93 KB |
| `perf(ipc)` | `@tauri-apps/api/webviewWindow` imported inside the listener effect | Startup −18 KB |
| `perf(design)` lazy popups | Tooltip, Menu/ContextMenu, Dialog/Sheet/Alert are each a gate plus the Base UI component in its own chunk; the command palette loads through `palette-chunk.ts` | Startup −154 KB |
| `perf(editor)` | `@codemirror/lang-html` replaced by `features/editor/html-language.ts` (Lezer HTML grammar + tag closing) | Total −141 KB |
| `perf(design)` quiet preload | Popup chunks load 400 ms after paint at an idle moment, or at the first pointer/key/focus event | Today usable sooner |
| `perf(app)` one startup chunk | `codeSplitting` group for the entry's static closure; `modulepreload` links for Today's chunks; Today requested before React starts, Study 1.5 s after paint; no modulepreload polyfill | 16 startup files → 1; total −20 KB |
| `feat(app-frame)` | `athena:boot`, `athena:frame`, `athena:first-screen` performance marks | Measurement only |
| `test(app-frame)` | `frameMounts.test.tsx` imports the frame's lazy modules before its tests; the dev gallery loads popup code before its first render | Two load-sensitive tests and nine screenshots made steady (no assertion, timeout or baseline changed) |
| `fix(design)` | Table refocuses a column header after a keyboard move; the chart's empty live region renders nothing | Found by the Preact run; correct for any renderer |
| `test(e2e)` | A Playwright global setup loads the gallery and the app once before the first test | The dev server is compiled before tests start, so the first pages no longer miss the 5 s ready wait |

### Lazy popups and accessibility

- Base UI is still the implementation of every menu, tooltip, dialog and context menu. Only its loading moved.
- Before the code arrives, a trigger is the real button with its accessible name, `aria-haspopup` and `aria-expanded="false"`. A closed dialog renders nothing, as before.
- `design/primitives/lazy-popup.ts` makes the swap to the Base UI component invisible: focus is restored to the same element, a resting pointer is replayed, the swap waits while a pointer button or key is held, and a click, ArrowDown/ArrowUp or right-click that comes first loads the code and is then honoured.
- A gate mounted after the code loaded renders the Base UI component from its first render. That is every lazy screen in practice, every existing unit test (`test/setup.ts` preloads the chunks) and the dev gallery. The not-yet-loaded paths have their own tests: `lazy-popup.test.tsx` and `lazy-gates.test.tsx` (22 tests).
- Known edge, by design: text being typed inside a trigger at the instant of the swap would be lost. The swap happens within about half a second of first paint or at the first input event.
- Two bugs those tests caught before commit: a dialog that re-opened itself on close, and a click lost when the code arrived between mouse-down and mouse-up.

### Motion

- Curves are unchanged: `tokens.css` already carried each spring sampled as a CSS `linear()` easing, and those tokens become the 150 ms crossfade under Reduce Motion.
- The tab/segmented-control fade (owner) is untouched.
- One difference: Motion's springs carried velocity when interrupted; a CSS transition reverses from its current value.

## Gates on `agent/research/SIZE-2`

Run on this machine while other agents were working (load average 4–17).

| Gate | Result on the branch head |
|---|---|
| Quick: G0 hygiene, G1 unit tests, G8 brand/licences | PASS. Vitest 1,323 of 1,323 |
| G6 visual + accessibility (720 checks, 3 themes) | PASS, 867 s. No baseline changed |
| G7 bundle | PASS: startup 475,509 B (baseline 685,537), total 1,904,972 B (baseline 2,040,132) |
| G8 licences (merge level) | PASS |
| Functional browser specs (`app-info`, `command-palette`, `card-frame.security`, `custom-scheduling.security`) | 8 of 9 pass. `command-palette.spec.ts` fails its last line: see below |
| G1 merge level (Rust tests), G2–G5 | Not run: no Rust, IPC or contract file changed |

**One failure you will see in G1's browser run, and it is new on this branch.** `command-palette.spec.ts` ends with `expect(page.getByRole("heading", { level: 1 })).toHaveText("Statistics")`. The frame title and the Statistics screen are both `h1` (FRAME-H1, already in your queue). On main the test passes (checked on 00c656b) only because the Statistics chunk arrives after that line has run, while one `h1` exists. On this branch the screen loads sooner, both are present, and Playwright's strict mode rejects the locator. Every palette interaction before that line passes. FRAME-H1 fixes it; I left the heading structure alone because it is a design-system decision.

Flakes fixed on the way, without changing an assertion, timeout or baseline:
- `frameMounts.test.tsx` failed 2 tests in the first quick gate (cold lazy imports outlasting a 1 s wait under load). Its lazy modules are now imported before the tests.
- G6 failed one axe check per run on a cold dev server (`toggle`, `checkbox` or `icon-button` not ready within 5 s). A Playwright global setup now compiles the app once before the first test.

## Screenshots

No baseline changed. The first G6 run on this branch failed 9 screenshots (`filtered-create`, `filtered-edit-preview`, `filtered-worst` in the three themes): the focus ring had moved from Cancel to Name. Those gallery entries mount a sheet already open, and with the dialog code loading a moment later the sheet took its initial focus after its form had loaded. The gallery now loads popup code before its first render, and the nine match their baselines again. In the app the dialog code is in long before a sheet can be opened, so behaviour there is unchanged.

## Preact branch (`agent/research/SIZE-2-preact`)

One commit on top of `SIZE-2`: React is aliased to `preact/compat` 11.2.0 (MIT) in the build and in the unit tests. The source stays plain React code; reverting the commit goes back to React.

**Test results on that branch**

| Check | Result |
|---|---|
| Unit tests (Vitest) | 1,323 of 1,323, exit code 0, three consecutive full runs |
| Quick gate | PASS G0, G1 (vitest 1323), G8 |
| G7 bundle | PASS: startup 277,482 B, total 1,676,723 B |
| G8 licences | PASS (`preact` is MIT) |
| Browser suite, `PW_VISUAL=1` (functional + axe in 3 themes + all screenshots) | 728 of 729. The one failure is the `toggle` gallery page not ready within 5 s on the first cold request; it passes 3 of 3 alone. Every screenshot matches its React baseline |

**What had to be fixed to get there** (all in the one commit, except the two component fixes, which are on `SIZE-2` too)

| Problem | Cause | Fix |
|---|---|---|
| 293 unit tests failed | Libraries resolved to their CommonJS builds in tests and loaded real React next to Preact | Inline them and prefer their ES module builds (`vitest.config.ts`) |
| Base UI's stores ran on React | `use-sync-external-store` ships CommonJS only | One local module, `src/platform/use-sync-external-store.ts` (60 lines, ported from 1.7.0, MIT), aliased for build and tests |
| Keyboard column move lost focus | Preact moves the focused header's DOM node; React moves its neighbour | Table refocuses the header after the commit |
| Chart live region "not empty" | Preact keeps an empty text node for `""` | Render `null` |
| Two frame tests failed in 2 of 4 runs | Preact runs effects up to ~35 ms after a render outside `act`; a test that pressed Escape or hovered at once beat Base UI's listeners | `test/setup.ts` runs Preact's effects in a microtask. In a browser the gap is real but far below reaction time |
| Vitest exited 1 with all tests passing | My first resolution fix also reached Node's own `require`, and jsdom loaded the ES build of decimal.js | Only the `module` condition is set |

**Is it sustainable at no cost? My assessment: yes on money and licences, not yet proven on upkeep.**

- Free: `preact` is MIT, no service, no fork, no patched package.
- Integration is configuration plus one 60-line module: 8 aliases, 6 inlined libraries and one resolution condition in the test config, and the effect-scheduling line in the test setup.
- It did surface one real behaviour difference (focus after a column move). The test suite caught it, which is the suite working; it also means code that is correct on React can differ on Preact, and every agent writes against React's documentation.
- **Not verified, and needed before merging it:**
  - WKWebView (macOS) and WebKitGTK builds, and Windows: nothing here ran outside Chromium.
  - A pass with a real screen reader. The axe suite and the keyboard tests pass; I cannot drive Orca, VoiceOver or NVDA from this session.
  - Hot reload in `pnpm dev`: `@vitejs/plugin-react`'s Fast Refresh targets React. Pages load and the browser suite runs on the dev server, but I did not test editing a component live. `@preact/preset-vite` (MIT) is the usual answer.
  - Base UI states support for React 17–19, not Preact, although it has shipped Preact-specific fixes.

## Tried and rejected

| Idea | Why not |
|---|---|
| `codeSplitting` with `entriesAware` merge thresholds, or a global `minSize` | Measured: they pulled lazy code into startup (478 → 756 KB in one variant) or did nothing |
| A startup chunk group while the modulepreload polyfill existed | The card frame shared that one module, so the sandboxed frame imported the whole app chunk. Fixed by dropping the polyfill; `bundle_budget.py` now fails any build where another page reaches the app's entry chunk |
| Loading popup code straight after first paint | The frame painted ~100 ms sooner but Today was usable no sooner: 170 KB of script ran in between |
| Lazy toast viewport | With Motion gone it would save ~5 KB, and its live regions are safer always mounted |
| Lazy `AppFrame` behind a skeleton (approved for SIZE-2) | Lowers the gated number only; it adds a sequential load before the frame |
| First-screen-only stylesheet (61 KB instead of 90 KB, measured) | The full sheet must still ship, so the total grows by 61 KB. With Preact there is room for it; left for a follow-up |
| Real CSS mode in the Styling tab | The editors install no highlight style, so a grammar would show nothing. Needs token colours first (design decision) |
| Window hidden until first paint | Not done: it changes `src-tauri`, Tauri has had white-flash regressions on show, and I cannot verify macOS or Windows from here. Recommended for the platform agent, with a Rust fallback timer |
| Fetching Today's data before React starts | Not done: the mock backend answers at once, so the gain cannot be measured here. Recommended for ui-study, measured with the new marks |
| Replacing TanStack Query (33 KB) or the React Compiler (8.7 KB at startup, 96 KB total, measured) | Both earn their size |

## For the master

- **Docs that now disagree with the code:** the hard rule "Motion springs on transform/opacity" (CLAUDE.md) and DESIGN_SYSTEM's motion section should say CSS springs; `primitives/index.ts` and `charts/index.ts` no longer say "import from here" (their headers explain why).
- **G7 baselines** in `metrics.json` (685,537 / 2,040,132) can drop to the measured values. Consider gating the first-screen number too.
- **`packaging/legal/THIRD_PARTY_NOTICES.md`** still lists `motion`, `framer-motion`, `motion-dom` and the CodeMirror language packages that were removed (generated file; I did not touch it).
- **Dependencies on `SIZE-2`:** removed `motion` and `@codemirror/lang-html` (with 6 transitive packages). Added as direct dependencies, both MIT and already in the lockfile: `@lezer/html` 1.3.13 (the HTML grammar) and `@codemirror/language` 6.13.1 (`LRLanguage`, `syntaxTree`). `pnpm remove` needed registry access once to pass pnpm's supply-chain check; `pnpm install --frozen-lockfile --offline` works afterwards. **On `SIZE-2-preact`:** added `preact` 11.2.0 (MIT), the renderer under trial.
- **Generated `bindings.ts`** is 10 KB of one-line command wrappers at startup; a proxy-based invoker would save about 8 KB (your file, so only a suggestion).
- **FRAME-H1 now blocks a test:** see "Gates". `command-palette.spec.ts` fails on `SIZE-2`. On `SIZE-2-preact` it passed in the full browser run, but only by timing; fixing the duplicate `h1` clears it on both.

## Attribution from `tools/gates/bundle_attrib.py`

```
## main (00c656b)
TOTAL JS 2,010,169 B
  253,023   12.6%  pkg:@base-ui/react
  207,207   10.3%  pkg:react-dom
  150,835    7.5%  pkg:@codemirror/view
   98,162    4.9%  pkg:prosemirror-view
   80,559    4.0%  pkg:@tiptap/core
   77,786    3.9%  pkg:@lezer/javascript
   73,686    3.7%  app:design/primitives
   72,351    3.6%  pkg:motion-dom
   54,626    2.7%  app:features/browser
   53,393    2.7%  app:features/editor
   46,323    2.3%  pkg:@codemirror/state
   44,728    2.2%  pkg:prosemirror-model
  …
BIGGEST CHUNKS
  419,770  dist-BobSj_Gj.js: pkg:@codemirror/view 150k, pkg:@lezer/javascript 77k, pkg:@codemirror/state 46k, pkg:@lezer/common 28k
  388,114  main-Dxugzs-m.js: pkg:react-dom 203k, pkg:@base-ui/react 72k, pkg:@tanstack/query-core 31k, app:design/primitives 24k
  338,322  EditNoteSheet-DixS0ksa.js: pkg:prosemirror-view 98k, pkg:@tiptap/core 80k, pkg:prosemirror-model 44k, app:features/editor 40k
  157,504  primitives-DGGb7Yv4.js: pkg:@base-ui/react 115k, app:design/primitives 37k, (unmapped) 1k, pkg:@base-ui/utils 1k
  102,130  IconButton-CXKnfwQ_.js: pkg:@base-ui/react 61k, pkg:@base-ui/utils 7k, pkg:@floating-ui/dom 7k, pkg:@floating-ui/core 6k

## agent/research/SIZE-2
TOTAL JS 1,800,333 B
  252,021   14.0%  pkg:@base-ui/react
  207,061   11.5%  pkg:react-dom
  150,816    8.4%  pkg:@codemirror/view
   98,212    5.5%  pkg:prosemirror-view
   82,672    4.6%  app:design/primitives
   80,560    4.5%  pkg:@tiptap/core
   54,711    3.0%  app:features/editor
   54,688    3.0%  app:features/browser
   46,295    2.6%  pkg:@codemirror/state
   44,728    2.5%  pkg:prosemirror-model
   40,569    2.3%  app:features/notetypes
   40,059    2.2%  (unmapped)
  …
BIGGEST CHUNKS
  385,923  main-CDevxA1A.js: pkg:react-dom 207k, app:design/primitives 33k, pkg:@tanstack/query-core 31k, pkg:@base-ui/react 24k
  349,344  EditNoteSheet-Bu6hVQIv.js: pkg:prosemirror-view 98k, pkg:@tiptap/core 80k, pkg:prosemirror-model 44k, app:features/editor 40k
  278,576  html-language-TN_jjyzG.js: pkg:@codemirror/view 150k, pkg:@codemirror/state 46k, pkg:@lezer/lr 26k, pkg:@lezer/common 20k
   66,594  Browser-rd02se8f.js: app:features/browser 54k, app:design/primitives 10k, (unmapped) 1k, pkg:lucide-react 0k
   56,359  StudyScreen-CPhmqTwP.js: app:features/study 39k, app:features/editor 11k, pkg:lucide-react 0k, (unmapped) 0k

## agent/research/SIZE-2-preact
TOTAL JS 1,572,532 B
  244,270   15.5%  pkg:@base-ui/react
  150,816    9.6%  pkg:@codemirror/view
   98,178    6.2%  pkg:prosemirror-view
   80,560    5.1%  pkg:@tiptap/core
   78,463    5.0%  app:design/primitives
   52,892    3.4%  app:features/editor
   52,430    3.3%  app:features/browser
   46,295    2.9%  pkg:@codemirror/state
   44,728    2.8%  pkg:prosemirror-model
   40,381    2.6%  (unmapped)
   38,698    2.5%  app:features/notetypes
   38,524    2.4%  app:features/study
  …
BIGGEST CHUNKS
  347,743  EditNoteSheet-CT2YImpZ.js: pkg:prosemirror-view 98k, pkg:@tiptap/core 80k, pkg:prosemirror-model 44k, app:features/editor 39k
  278,576  html-language-TN_jjyzG.js: pkg:@codemirror/view 150k, pkg:@codemirror/state 46k, pkg:@lezer/lr 26k, pkg:@lezer/common 20k
  187,896  main-B1B4aoLp.js: app:design/primitives 32k, pkg:@tanstack/query-core 31k, pkg:preact 24k, pkg:@base-ui/react 23k
   63,864  Browser-CemFouIO.js: app:features/browser 52k, app:design/primitives 9k, (unmapped) 1k, pkg:lucide-react 0k
   54,720  StudyScreen-DgVmsOfu.js: app:features/study 38k, app:features/editor 10k, pkg:lucide-react 0k, (unmapped) 0k
```
