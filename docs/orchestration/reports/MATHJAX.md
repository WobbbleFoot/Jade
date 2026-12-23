# MATHJAX: formulas on cards show as formulas

Agent ui-study, branch `agent/ui-study/MATHJAX`, base `lane/MATHJAX-base` (99faf692). Plan: `notes/MATHJAX-build-brief.md` (record).
## What changed
- `card-frame/mathjax.ts` (new): loads MathJax 3.2.2 (`tex-svg-full`) once per frame, on the first card with `\( \)` or `\[ \]`, with
  Anki's configuration. The URL is relative to the module, never to `<base>`. `\require` takes only extensions inside the file.
- `runtime.ts`: the first formula card waits for the load with the old card in place; after that, scripts, typeset, reveal and
  `drawn` happen in one task, so no frame shows TeX source. If the load fails or takes over 5 s, the source shows and the card is still drawn.
- `protocol.ts`, `CardFrame.tsx`: optional `mathAhead` flag, so an answer-only formula loads MathJax while the question is up.
- `frame.html`: a display formula wider than the card scrolls (with a tab stop, for WebKit).
- Study, Add, Browse and the template editor share the frame. Study mock: `?math=1`.
- Fix round (branch `agent/ui-study/MATHJAX-FIX`, on 16dba71b): the Add and Browse previews keep one frame and give it each new card.
  They mounted a new one per change or row, and each loaded MathJax again. `CardFrame` has `keepPrevious` (Add only: no blank while typing).
  A click on a `\href` link (SVG) reaches the http/https filter. A failed preview still shows its error, not the old card.
- Master-owned, as granted: notices regenerated, G7 line and cap, ARCHITECTURE stack row, playwright `testMatch`.
## Differences from the plan
- Detection is not Anki's regex: that one is quadratic on untrusted HTML full of unclosed `\(`. Same result, linear.
- Equation labels are forgotten before each typeset, so a card with `\label` can be shown twice. A formula that needs an async step (first `\require{physics}`) goes through `typesetPromise`, and `drawn` waits for it.
## Red and green
- Red (new tests, the five frame sources from the base): Vitest 17 failed of 183 in three files; Playwright 18 failed, 2 passed of 20 (guards).
- Green: Vitest card-frame, study and mock 806/806; typecheck, eslint and prettier clean. Playwright (study, card media, card frame,
  occlusion review; both engines): 73 passed, 2 skipped, 4 failed, all 20 MATHJAX tests among the passes.
- Those 4 (occlusion palette, WebKit card-frames, type-answer light, late reveal image), rerun 3 times each under load: 2 failed with this
  change, 8 with the base's sources. WebKit `card-frames.spec.ts:177` failed 2 of 3 here, 3 of 3 on the base: CI has to decide.
- Seam: `e2e/study/mathjax.spec.ts` runs the real MathJax in the real frame page under the shipped CSP; its cloze line is core's own output. Pictures: `assets/MATHJAX/webkit-{light,dark}.png`.
- Fix round, red: Vitest 4 failed of 356; Playwright 6 failed of 6 (3 tests, both engines). Typing 10 characters in Add made 11 frames and
  7 (Chromium) or 8 (WebKit) MathJax loads; two Browse rows made 2 and 2. Green: 1 and 1. Vitest (card-frame, add, browser, study)
  1058/1058, `mathjax.spec.ts` 26/26; typecheck, eslint and prettier clean.
  Playwright on the card frame, card media, reveal, type-answer and window specs: 41 passed, 1 skipped, 1 failed: WebKit `reveal.spec.ts:363`
  (late image), a 30 s timeout. It is one of the 4 above; I did not rerun it on the base.
## Times (built bundle, shipped CSP, headless, machine load about 22; budget 50 ms for the next card)
| | Chromium | WebKit |
|---|---|---|
| First formula, load included | 172 to 198 ms | 226 to 248 ms |
| First formula after `mathAhead` | 19, 20 ms | 97, 106 ms |
| Ordinary card, p50 / p95 | 0.2 / 0.4 ms | 1.0 / 4.0 ms |
| Two formulas, p50 / p95 | 5.5 / 9.3 ms | 15 / 26 ms |
| 20 display formulas, p50 / p95 | 38.8 / 50.5 ms | 101 / 152 ms |

Over budget: the first formula in each frame (once), and very dense cards in WebKit. The reviewer draws the next card ahead in a hidden
frame. When that card becomes the active one, `autoplay` changes and its formulas are typeset once more, after it is already on screen.
Real reviewer, Good to next card shown (dev server, mock IPC, loaded machine, 8 runs, median and range): Chromium 59 ms (34 to 74) to a
formula card, 74 (52 to 111) to an ordinary one, so no visible cost. WebKit 305 (151 to 569) against 57 (46 to 454); an earlier run
of 6 gave about 86 (50 to 192) for the formula card. Too noisy to call: in WebKit it is not shown that drawing ahead hides the cost.
## Sizes
MathJax 2,275,113 B (cap 2,300,000), not counted in the app total 2,520,635 B (cap 2,988,154) or startup 552,337 B (cap 585,654). First round's
build; not rebuilt. The new G7 lines, run alone, pass on the real file and fail on a missing one and on 2,300,001 B.
## Tests changed
- `runtime.test.ts` "typesets with MathJax before reporting size when available" (approved): replaced by the "formulas (MATHJAX)" group,
  which expects a synchronous typeset before `drawn`, and `typesetPromise` awaited when it is needed.
- Fix round: only new tests (add, inspector-edit, CardFrame, runtime, 3 in `mathjax.spec.ts`). Added before: `mathjax.test.ts`, `e2e/study/mathjax.spec.ts`, cases in `protocol.test.ts` and `CardFrame.test.tsx`.
## Not run
- The packaged app over `jade-card://` (the plan's smoke check; read in code only: `protocols/card.rs` serves flat `/assets/*` files), WebView2, WKWebView, WebKitGTK.
- Screen readers. Full gates, G7 as a whole, `@visual`, Rust tests (no Rust changed).
## Known limits
- Deck CSS for Anki's CHTML internals (`mjx-c`) does not match the SVG output. `\href` links reach the host, which opens none yet (STUDY-WIRE B wires `onLinkOpen`). A wide formula gets its tab stop when typeset, not on a resize.
- `\newcommand` on one card stays defined only in that frame; the reviewer has three, so a deck that relies on it can vary.
- Preview frames now outlive a card, as the reviewer's do: a template script's top-level `let` fails on its second run there.
- The notices also pick up version bumps that were already stale (serde, serde_json, pin-project-lite).
