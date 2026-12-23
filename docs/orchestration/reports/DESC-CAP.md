# Report DESC-CAP: an imported deck description never freezes the window
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/DESC-CAP · **Base:** lane/base-core (759db5ec5) · **Status:** DONE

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

These tests passed on the old code too and are guards only: closing brackets, stars, backticks, and the `[sound:` shape alone.

## Speed
- Chromium, `DOMParser` step alone, 50,000 characters, 12 shapes under the neutral names: slowest 652 ms, plain words 1 ms. This timed the parse in a script, not the whole deck page.
- The deck page now parses a description once per text, not on every render (`DeckOverview.tsx`, `useMemo`).
- Typing, scrolling and card flips: not measured. The editor change replaces one scan per text node with one linear scan.

## Checked and left alone
Cell text and search in the Browser (`browser/model.ts:213`), cloze numbers, the shown-style checks (`engine/display.ts`) and the template field completion are linear by reading. The card frame was not reviewed: card scripts can already loop there.

## Tests changed
No existing test changed. Added to: `markdown.test.tsx`, `engine.test.ts`, `editor-ui.test.tsx`, `filtered/model.test.ts`, `import/logic.test.ts`, `extras.test.tsx`. New helper: `app/src/test/linear.ts`.

## Not run
WebKit, a Playwright test of the deck page, whole-app Vitest, the quick gate. No Rust touched.

## Follow-ups (outside this step)
- The gallery pictures `deck-description-editor-*` and `deck-description-editor-worst-*` in `app/e2e/__screenshots__` still show the old hint line, so the visual run will differ until they are taken again. I did not update them.
- When the hint wraps, as in the 32 rem gallery frame, the count sits on its own row at the end side.
- `design/primitives/TagInput.tsx:139`, `editor/engine/paste.ts:276` and `add/api.ts:196` have quadratic patterns over typed or pasted text, not over an import.
- `engine/parse.ts` `hasBlockDescendant` walks the subtree again at each nesting level; a deeply nested field costs depth times size. By reading only.

## Assumption
50,000 characters is my number. No real descriptions were sampled.
