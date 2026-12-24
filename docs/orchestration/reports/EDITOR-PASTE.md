# EDITOR-PASTE: a paste keeps what was copied (audit 44, 45, 46, 50, 52)

Agent: ui-authoring. Branch `agent/ui-authoring/EDITOR-PASTE` on `lane/base-core` (759db5ec); the fix
round is `agent/ui-authoring/EDITOR-PASTE-fix1`, on top of it (the first worktree still held the branch).

| Finding | Result | Red on the base | Green |
|---|---|---|---|
| 44 cut/copy inside the editor destroys unmodelled HTML | proven, fixed | `internal-copy.test.ts` (20 cases), e2e | 25 pass, e2e 1 |
| 45 pasted code block joins its lines | proven, fixed | `web-paste.test.ts` (7 cases), e2e | 8 pass, e2e 1 |
| 46 pasted table runs cells together | proven, fixed with real tables | `web-paste.test.ts` (7 cases), e2e | 9 pass, e2e 1 |
| 50 neighbouring identical tags merge | proven, fixed | `neighbour-tags.test.ts` (10 cases) | 11 pass |
| 52 spreadsheet/Office text pastes as a picture | proven for the clipboard shape, fixed | `paste.test.tsx` (2 cases), e2e | 10 pass, e2e 1 |

Red on the base: 46 of the 63 cases in those four files and 3 of 3 in `e2e/editor-paste.spec.ts` (real
clipboard and keys in Chromium); the other 17 are guards. Counts above are from before the fix round.
Green now: `src/features/editor` (660 tests), tsc, eslint, prettier; Chromium: `editor-paste` 5 tests, three times
each, `editor-field-display.security` 5. Both new browser tests fail on 99d0b9f5 (the table one because of 7).

## What changed
- **44** (`engine/field-copy.ts`, `carrier-check.ts`): a copy that a web paste would damage also carries its
  whole ProseMirror slice, vouched for piece by piece by the Rust carrier ledger (random id per copy). It is
  restored only if every piece is known and its text equals the clipboard's; handlers, script URLs and
  `<script>` go even then. Else the web rules apply, as for copies over 8 MB (no message). No Rust change.
- **45, 46** (`engine/paste.ts`, `schema.ts`): `pre`, `code` and tables (`colspan`/`rowspan` only) are kept.
  A table shows as the existing chip, a row per line; one with a single cell per row pastes as lines.
- **50** (`engine/parse.ts`, `schema.ts`): identical elements of a field are numbered (`run`).
- **52** (`paste.ts`, `FieldEditor.tsx`): a clipboard picture is taken only if the HTML beside it has no text.

## Fix round (review of 99d0b9f5): all six findings hold and are fixed, 27 new cases red first
1. A paste right before an existing line or table no longer adds `<br>` or moves the caret past it: the
   caret goes to the end of the pasted content; only a pasted table or line with no text behind it gets an
   empty line after it, which stores nothing (`carrier-check.ts` `pasteEnd`).
2. Code pasted into a code block joins it (`openEdges`); it was cut in three.
3. Deleting the middle of three identical elements, or the text between two, keeps the outer ones apart.
   Exception: plain `<b> <i> <u> <s> <sub> <sup>` are only told from a direct neighbour, so bold set beside
   or over bold stays one element; merging those is harmless (audit 50, sceptic).
4, 5. Identical elements in an identical parent (`<kbd><kbd>`) are kept. A table in a `pre` becomes one
   code block, a line per row, without line-number cells (empty, or counting up); a tab parts other cells.
6. A one-line `pre` and identical elements beside or in each other travel whole between fields;
   neighbouring `code` and links pasted from the web stay apart.
7. Found by the new browser test: Ctrl+C or Ctrl+X in a field holding only a table did nothing (Chromium
   sends the event to the page's body). Fixed (`carrier-check.ts` `watchCopies`).
- For the owner: any pasted table with two or more cells in a row, layout tables of e-mails included, becomes
a chip edited in the HTML view (Anki keeps such tables too).

## Decisions
- Anki keeps scripts and handlers on an internal paste (`ts/lib/html-filter/element.ts:115-119`); the step
  says pastes stay sanitised, so a moved field loses them, and a `data:` source on a video, audio or iframe.
- Drops are unchanged (the findings are paste only): text with a picture file beside it takes the file, and
  code dropped from another program into a code block splits it.
- Speed (by reading, not measured): typing runs no new code (`run` is counted once, when a field loads); a web paste makes no ledger call (tested).
- `paste.test.tsx`: the `Field` helper gets a `mediaApi`. No existing case was edited.
- Not run: real Excel/Word, WebKitGTK and WKWebView clipboards; whole-app suites (master, CI).

## Other bugs seen (not fixed)
- Ctrl+V over a selected table in a field holding only that table does nothing, for the same reason as 7.
- Pasted HTML with an element named like an object member (`<constructor>`) makes `cleanAttrs`
  throw, so that paste is lost (`KEEP`/`RENAME` in `engine/paste.ts` are plain objects). By reading.
