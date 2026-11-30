# CARD-WRAP: plan (agent a6cd0d19b831ef0ed phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN: CARD-WRAP (read-only phase; nothing edited, no branch)

Skills loaded: break-ui, accessibility-compliance, vitest-v4.

**1. Where the overflow comes from today**
- `app/src/card-frame/frame.html:7-20` is the frame's only base CSS. It sets `html, body { overflow: hidden }`, `body { display: flow-root; color: CanvasText }`. It has no `overflow-wrap`, `word-break` or `min-width` rule anywhere.
- `runtime.ts:125-129` appends the note type's CSS as a `<style id="athena-notetype-css">` in `<head>`, after the `frame.html` style. `runtime.ts:226-236` puts the card HTML in `<div id="qa" class="card cardN ...">`. `runtime.ts:229` gives `body` the same classes.
- `runtime.ts:135-143` measures only `body.scrollHeight`. It never reads the width.
- The host (`CardFrame.tsx:313-314`) renders `<iframe class="block w-full border-0">` with only `height` set from the measurement. The frame's width is its container's width. In the reviewer that is `absolute inset-x-0` (`Reviewer.tsx:321-327`).
- A 600-character unbroken word today:
  - It is one unbreakable line and overflows the body horizontally.
  - `html, body { overflow: hidden }` clips it at the frame's right edge. The word is cut mid-glyph, not scrolled.
  - `scrollWidth` is greater than `clientWidth`.
  - The measured height stays one line, so the frame does not grow.
  - The overflow can still be scrolled by script or by focus, so it is not truly gone.
- This is a clip, which is the failure the owner's answer rules out. I reasoned this from the CSS and have not yet seen it rendered. The first Playwright test will prove it red before the fix.

**2. The CSS**
- Add one rule to `frame.html`'s own `<style>`, in a lowest-priority cascade layer:
```css
@layer athena-base { body, #qa { overflow-wrap: anywhere; } }
```
- `overflow-wrap` is inherited, so it covers everything in the card. It goes on `body` and `#qa`, not on `*`. A `*` selector would override inheritance and make a note type's own `.card { overflow-wrap: ... }` harder to keep.
- **Priority guarantee.** Unlayered author CSS always beats layered CSS, whatever the specificity or source order. The note type's CSS is injected unlayered, so any `overflow-wrap`, `word-break` or `white-space` it sets wins. If it targets `.card`, that is the same element and wins directly. If it targets an inner element, it wins there too. There is a test for it (see 3). Fallback if a target webview lacks `@layer`: `:where(body, #qa)` gives specificity 0 and relies on source order, because `frame.html`'s style comes before the note type's. Both are supported in the Chromium, WebKitGTK and WKWebView versions Tauri targets. I will use the layer and say so in a comment.
- **`anywhere`, not `break-word`.** Both break an overlong word only when it would otherwise overflow, so normal text, URLs and CJK are untouched. The difference is min-content sizing. `anywhere` counts the soft break opportunities in the min-content width, so shrink-to-fit boxes (flex items, grid items, `display: table`, auto-layout `<td>`) can shrink instead of forcing the frame wider. `break-word` does not, so a long word in a table cell would still blow the table out past the frame. `anywhere` is the right choice for tables. `word-break: break-all` is rejected: it splits ordinary words.
- **Per case:**
  - URLs: they break at the edge of the line and stay one anchor. `link.href` is unchanged, so `link:open` still sends the full URL.
  - CJK: unchanged. CJK already breaks per character and `anywhere` adds no new breaks.
  - Tables: the cell shrinks and the word wraps inside it. A table with `table-layout: fixed` or an author width is the author's choice and still wins.
  - `<pre>`: `overflow-wrap` has no effect under `white-space: pre`, so a long `<pre>` line stays clipped by `html { overflow: hidden }`. **Decision for the master:** I recommend an equally low-priority `@layer athena-base { pre { white-space: pre-wrap } }`. Without it a code card loses its line ends invisibly. It changes only cards with `<pre>` lines wider than the frame, and Anki's own `pre` is not `pre-wrap`. If you want strict Anki parity, I leave `<pre>` alone and record it in OPEN_QUESTIONS. Inline `<code>` wraps like normal text.
  - MathJax: the rendered `mjx-container` is an inline-block with `white-space: nowrap`, and its own CSS wins. It is not changed and stays as it is. Long formulas are a separate case.
  - Wide images: not touched. `overflow-wrap` does not affect replaced elements.
  - Right-to-left text: `overflow-wrap` is direction-neutral, so a word wraps in an `rtl` block as it does in `ltr`.

**3. Tests first (red before the fix)**
- **Playwright only, because layout needs a real browser.** jsdom has no layout, so Vitest can't prove overflow. New spec: `app/e2e/card-frame-wrap.spec.ts`. It loads the real `frame.html` the way `card-frame-reveal.spec.ts` does, sends `render` messages from the page, and checks inside the frame that `document.documentElement.scrollWidth === clientWidth` and the full text is present in the DOM. Each case runs at a 320 px frame and a typical ~700 px frame.
  - **One 600-character word.** `scrollWidth === clientWidth`, and `#qa.textContent` equals the full word.
  - **Long URL.** A 300-character URL inside an `<a>` in text. Same asserts, and the anchor's `href` is intact.
  - **Long word in a table cell.** A 3-column table, one cell with a 400-character word. The table's right edge is at or below the frame width.
  - **Inside a cloze.** The renderer's `<span class="cloze">` around a 400-character word, question and answer sides.
  - **Right-to-left.** `<div dir="rtl">` with a 500-character Arabic run. No horizontal overflow.
  - **Note type with `nowrap` on purpose.** CSS `.card { white-space: nowrap }`: the word is NOT wrapped, so `scrollWidth > clientWidth`. This proves the layer lets the author win. A second case has the note type set `.card { overflow-wrap: normal }`.
  - **Negative control.** Ordinary text and a short word give a byte-identical measured height before and after (see 4).
- **Vitest (jsdom), in `runtime.test.ts` or a small new file.** A check that the frame's base style contains `overflow-wrap: anywhere` inside `@layer`. That keeps the rule from being deleted in a refactor. It does not claim to prove layout.
- **Host check.** One short Vitest check that the reviewer's frame container still sets no `overflow` that would clip. Nothing host-side needs to change, so I expect no host test.

**4. Visual baselines**
- The existing gallery baselines (`app/e2e/gallery.visual.spec.ts` and `__screenshots__`) change only if a card in them has an unbroken run wider than its frame. For every other card the rule is a no-op: `overflow-wrap: anywhere` changes layout only where a word would overflow its line box.
- I will not rely on reasoning. In the build phase I run the gallery visual spec before and after the change and show the diff is empty. If a baseline does change, I report it as an intended fix and name the card. I will not update baselines myself. apple-designer's AW-PRIM baseline remake is unaffected, because the fix lives in `frame.html`, not in app chrome or tokens.
- The other check is the negative-control test in 3: identical measured height and `scrollWidth` for ordinary text.

**Every place a card renders.** All of them mount `CardFrame` and load the same `frame.html`, so the fix is picked up from one shared source with no per-screen change:
1. Reviewer: `features/study/Reviewer.tsx:328`
2. Browser preview: `features/browser/Inspector.tsx:27`
3. Card-template preview: `features/notetypes/CardsTab.tsx:325`
4. Add window: `features/add/AddWindow.tsx:77`
5. Card Info and Insights card views: `features/insights/CardDetail.tsx:248`
6. The gallery's frames reuse the same component.
Plugin frames use a different document (`__frame.html`) and are out of scope.

**5. Accessibility**
- Text is not clipped and nothing needs a sideways scroll. That meets WCAG 1.4.10 Reflow (no two-dimensional scrolling at 320 px width / 400 % zoom) for this case. Text resizing (1.4.4), text spacing (1.4.12) and 200 % zoom all keep working, because wrapping adapts to the width instead of fixing it.
- The largest text size goes through `qa.style.zoom = fontScale` (`runtime.ts:233`). The Playwright cases run at `fontScale` 2 as well, with the same asserts.
- The accessible name, tab order and the content seen by screen readers are unchanged. The wrap is purely visual, and the text is not altered or hyphenated. Selecting and copying a wrapped word gives the whole word, with no inserted characters.
- Per the break-ui skill: wrap rather than truncate, because the user must read the whole word. The one open item is `<pre>`, in the decision above.

**6. Size estimate**
- Source: about 5 lines in `app/src/card-frame/frame.html` (about 8 with the optional `pre` rule).
- Tests: about 120 lines in the new `app/e2e/card-frame-wrap.spec.ts` plus a few lines in `runtime.test.ts`.
- No new dependency, no contract change, no bindings, no manifest edit. One commit.
- Extra paths needed beyond my owned paths: none. `app/e2e/card-frame-wrap.spec.ts` is a new file next to the existing card-frame specs. If the master wants e2e files treated as outside my ownership, say so. Otherwise I treat it as part of the card-frame area.
- Docs: I would add one line to `docs/DESIGN_SYSTEM.md` and no other doc, only if you want it. Report and notes go in `docs/orchestration/reports/CARD-WRAP.md` and `notes/ui-study.md`, and this plan goes to `docs/orchestration/plans/CARD-WRAP.md`.

**Risks and log entries**
- Assumption: the target webviews support `@layer` and `overflow-wrap: anywhere`. This holds for Chromium 99+, Safari 15.4+ and WebKitGTK of a similar age. I will check the minimum webview versions in ARCHITECTURE during the build.
- Surprise to note: today a long word is clipped silently, with no scroll, and the frame's height stays one line, so the host never knows. The fix removes the overflow at the source, so the existing height measurement and `ResizeObserver` need no change.
- Open for the master: the `<pre>` decision above.

## Master's answers (2026-11-30; PLAN-OK is logged after apple-designer's read)
Checked myself: `app/src/card-frame/frame.html:7-20` has `overflow: hidden` on `html, body` and no wrap rule.
1. Approved: `overflow-wrap: anywhere` on `body, #qa` in a cascade layer, so unlayered note-type CSS always wins.
2. Name the layer `card-base`, without the product's old or new name (a rename of the old name is planned; a neutral name needs none).
3. `<pre>`: add `pre { white-space: pre-wrap }` in the same layer. The owner's answer is "never clipped and never scrolled sideways", and the frame clips what Anki would let the user scroll to. A note type that sets its own `white-space` on `pre` still wins. The master records this in OPEN_QUESTIONS for the owner. Add a test for a long `<pre>` line and one for a note type that sets `pre { white-space: pre }`.
4. Do not run `gallery.visual`. The negative-control test is your proof; the master's picture check at integration must show zero differences. Run only your new spec and the existing card-frame specs.
5. Grant: the new file `app/e2e/card-frame-wrap.spec.ts`. No `docs/DESIGN_SYSTEM.md` edit (apple-designer is rewriting that file).
6. Check the minimum webview versions for `@layer` in ARCHITECTURE; if one is too old, use the `:where()` form and say so.
7. Build: fresh agent, effort medium, skills break-ui, accessibility-compliance, vitest-v4.
8. **apple-designer's read (2026-11-30): no objection. PLAN-OK.** The new spec waits with `waitForCardFrameAnimations` before it measures on the answer side. If any picture moves (candidates: `study-reviewer-worst-*`, card previews in `browse-*` and `notetypes-*`), name it in the report; apple-designer regenerates it, not the agent.
