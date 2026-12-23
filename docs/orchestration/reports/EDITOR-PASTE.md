# EDITOR-PASTE: a paste keeps what was copied (audit 44, 45, 46, 50, 52)

Agent: ui-authoring. Branch `agent/ui-authoring/EDITOR-PASTE` on `lane/base-core` (759db5ec).

## Summary
| Finding | Result | Red on the base | Green |
|---|---|---|---|
| 44 cut/copy inside the editor destroys unmodelled HTML | proven, fixed | `internal-copy.test.ts` (20 cases), e2e | 25 pass, e2e 1 |
| 45 pasted code block joins its lines | proven, fixed | `web-paste.test.ts` (7 cases), e2e | 8 pass, e2e 1 |
| 46 pasted table runs cells together | proven, fixed with real tables | `web-paste.test.ts` (7 cases), e2e | 9 pass, e2e 1 |
| 50 neighbouring identical tags merge | proven, fixed | `neighbour-tags.test.ts` (10 cases) | 11 pass |
| 52 spreadsheet/Office text pastes as a picture | proven for the clipboard shape, fixed | `paste.test.tsx` (2 cases), e2e | 10 pass, e2e 1 |

Red: 46 of the 63 cases in those four files fail on the base source, and 3 of 3 in `e2e/editor-paste.spec.ts`
(real Ctrl+A, Ctrl+X, Ctrl+V in Chromium). The other 17 are guards that hold before and after.
Green: all of `src/features/editor` (16 files, 629 tests), tsc, eslint, prettier, and Chromium
`editor-paste` + `editor-field-display.security` (8 tests).

## What changed
- **44** (`engine/field-copy.ts`, `carrier-check.ts`): a copy that a web paste would damage also puts its
  whole ProseMirror slice in one clipboard attribute and tells the existing Rust carrier ledger. A paste
  restores it only when the ledger knows every piece of exactly that copy (each piece names a per-copy
  id, the count and its index, so pieces of two copies never mix) and its text still equals the
  clipboard's (another program may have edited it). Handlers, script URLs and `<script>` are removed
  even then. Otherwise the paste follows the web rules, as before. No Rust change: pieces fit the
  ledger's 64 KB limit; copies over 8 MB take the web rules.
- **45, 46** (`engine/paste.ts`, `schema.ts`): `pre`, `code` and tables (`colspan`/`rowspan` only) are kept.
  A table shows as the editor's existing chip, now with `Paris | France` per row instead of joined
  words; its cells are edited in the HTML view, like any stored table. A table with one cell per row
  pastes as lines, as before. A spreadsheet's fragment that starts inside `<table>` is parsed as one.
  After a paste that ends on a block, an empty line follows (stores nothing), so typing can't replace it.
- **50** (`engine/parse.ts`, `schema.ts`): a mark gets `run` 1 when an identical element ends right
  before it, else 0, so the serializer closes and reopens the tag.
- **52** (`paste.ts`, `FieldEditor.tsx`): a clipboard picture file is taken only if the HTML beside it
  holds no text. A picture copied from a web page (HTML with only an `<img>`) is still stored as a file.

## Decisions
- Anki keeps scripts and handlers on an internal paste (`ts/lib/html-filter/element.ts:115-119`); the step
  says pastes stay sanitised, so a moved field loses them. The same rule drops a `data:` source on a
  video, audio or iframe (judged a script URL today, `engine/html.ts` `judgeAttr`).
- Text dropped onto a field with a picture file beside it still takes the file (finding is paste only).

## Speed
Typing runs no new code (`run` is one number per mark, computed when a field is loaded). A paste from
outside parses the HTML once, as before, and goes in at once with no ledger call (tested). Copying walks the
selection once; only a copy with such content is encoded. No new import at start-up beyond `field-copy.ts`.
By reading, not measured.

## Tests changed
- `paste.test.tsx`: the shared `Field` helper gets a `mediaApi`; existing cases are unchanged. No other
  existing test was edited.

## Not run
- Real Excel/Word on Windows or macOS, WebKitGTK and WKWebView clipboards. Whole-app suites (master, CI).

## Other bugs seen (not fixed)
- Pasted HTML with an element named like an object member (`<constructor>`) makes `cleanAttrs`
  throw, so that paste is lost (`KEEP`/`RENAME` in `engine/paste.ts` are plain objects). By reading.
