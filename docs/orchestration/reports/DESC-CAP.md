# Report DESC-CAP: an imported deck description never freezes the window
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/DESC-CAP-fix2 (DESC-CAP plus the fix round) · **Base:** lane/base-core (759db5ec5) · **Status:** DONE

## Summary
- C5 proven and fixed. The deck page reads the first 50,000 characters of a description and adds "…" when it cuts; the editor and the stored text keep everything. Every pattern in `features/deck/markdown.tsx` is linear.
- The HTML path had a worse case than C5 names: formatting that is never closed. In Chromium 5,000 characters took 3.5 s and 10,000 took more than 20 s, so a cap alone would not have helped. Formatting tags are now parsed under a neutral name; only the text is read, and it stays the same.
- The editor's token pattern is a linear scan with the same results.
- Designer's A5 done: both sentences word for word, the count in its own span at the end side.

## Findings, red and green
Time tests use `app/src/test/linear.ts`: one text against one eight times as long, bound = three times linear growth plus 50 ms, best of three tries. Red = the old code under the new tests (15 failed of 191, then 1 of 2). Green = 674 of 674 in the touched areas, then 91 of 91 in `features/deck` after the last change.

| Finding | Red, over the bound | Result |
|---|---|---|
| Links in Markdown (2 shapes) | yes | `linksAsText`, equal to the old pattern on 20,000 generated texts |
| Heading and list item with a wide gap | yes | linear pattern |
| Plain text with a wide gap | yes | linear pattern |
| Formatting never closed (HTML) | yes, 14.5 s | neutral names, same text as before on 2,000 generated descriptions |
| Description over the limit | yes (shown in full) | cut at 50,000, "…" at the end; exactly 50,000 is shown whole |
| Editor tokens (`engine/parse.ts`) | yes, 3 of 4 shapes | linear scan, equal to the old pattern on 5,000 generated texts |
| Colour or highlight change on a span with a wide gap in its style (`formatting.ts`) | yes | linear pattern |
| Tag suggestions with many tags on both sides (`NoteEditor.tsx`) | yes | a set |
| Search suggestions of an imported filtered deck (`filtered/model.ts`) | yes | split on spaces |
| Suggested export file name of an imported deck (`import/logic.ts`) | yes | loop |
| A5 copy and count span | yes | done |

Guards only (passed on the old code too): closing brackets, stars, backticks, and the `[sound:` shape alone.

## Fix round (review of d1ccd8b9a)
All three findings were right. Red = the new tests on the code of d1ccd8b9a.

| Finding | Red | Result |
|---|---|---|
| Formatting completed by a break or a closing tag (`deck/markdown.tsx`) | yes, about 8.5 s over the bound for both shapes | the neutral names go in last, right before the parse |
| Unclosed formatting in a field (`engine/html.ts`) | yes, 5 shapes, 3.5 to 36 s | `reopensTooMuch` reads the tags in linear time before any parse; such a field opens as one raw block, stored text unchanged, edited in the HTML view |
| The cut at a plain "<" (`deck/markdown.tsx`) | yes, "If a …" | only a "<" that starts a tag is cut; over the limit, embedded `data:` pictures are dropped first, so the text after one shows (red: yes) |

- The count is built to be too high rather than too low: a closing tag counts only when nothing between could hide it (comment, attribute value, table cell). Checked against the parser on 3,000 generated texts in the suite and once on 60,000 with more tags.
- A field changes only with more than 8 different formatting tags open at once and tags times open over 20,000. Links, colours and pictures in long ordinary fields, and `<b>` typed for `</b>`, stay below (tested).
- Browsers (one run each, Chromium / WebKit, opening the editor on a field): never-closed formatting of 10,000 characters 5 / 9 ms, 400,000 characters 101 / 59 ms; the longest field of that shape still parsed (1,190 characters) 128 / 315 ms. An ordinary 60,000-character field takes 252 / 324 ms, of which the check is 2 / 4 ms. A 60,000-character description of the two new shapes: at most 34 / 93 ms.
- Still slow: 8 unclosed tags before 5,000 short paragraphs (20,000 characters) are below the limit and take 3.6 / 1.6 s. The extra work is at most 8 times the text there, not quadratic, but a longer field of that kind takes longer. A lower limit would turn ordinary, heavily formatted fields into one block.
- Two new engine tests (ordinary fields, the count against the parser) call the new functions, so they have no real red. Green: 974 of 974 in `deck`, `editor`, `browser`, `add` and `options/extras`; tsc, eslint and prettier clean.

## Speed
- Chromium, `DOMParser` step alone, 50,000 characters, 12 shapes under the neutral names: slowest 652 ms, plain words 1 ms. This timed the parse in a script, not the whole deck page.
- The deck page now parses a description once per text, not on every render (`DeckOverview.tsx`, `useMemo`).
- Typing, scrolling and card flips: not measured. The editor change replaces one scan per text node with one linear scan.

## Checked and left alone, tests
- Cell text and search in the Browser (`browser/model.ts:213`), cloze numbers, the shown-style checks (`engine/display.ts`) and the template field completion are linear by reading. The card frame was not reviewed: card scripts can already loop there.
- Tests: no existing test changed. Added to: `markdown.test.tsx`, `engine.test.ts`, `editor-ui.test.tsx`, `filtered/model.test.ts`, `import/logic.test.ts`, `extras.test.tsx`. New helper: `app/src/test/linear.ts`.

## Not run
A Playwright test of the deck page, whole-app Vitest, the quick gate. No Rust touched.

## Follow-ups (outside this step)
- The gallery pictures `deck-description-editor-*` and `deck-description-editor-worst-*` in `app/e2e/__screenshots__` still show the old hint line, so the visual run will differ until they are taken again. I did not update them. When the hint wraps, the count sits on its own row at the end side.
- `design/primitives/TagInput.tsx:139`, `editor/engine/paste.ts:276` and `add/api.ts:196` have quadratic patterns over typed or pasted text, and `paste.ts:278` parses clipboard HTML without the unclosed-formatting check; neither is an import.
- `engine/parse.ts` `hasBlockDescendant` walks the subtree again at each nesting level; a deeply nested field costs depth times size. By reading only.
- Assumption: no real descriptions were sampled. 50,000 characters is my number, and so are the 8 and the 20,000 of the field check.
