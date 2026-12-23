# EDITOR-MARKS report (ui-authoring, 2026-12-23)

## Summary
- Branch `agent/ui-authoring/EDITOR-MARKS` on `lane/base-core`. Field-editor engine only; no Rust, no new dependency, no new text, no existing test changed.
- Findings 43, 47, 48, 49 and C8: all proven, all fixed. None dropped.
- Unit tests: `engine/editor-marks.test.ts` (49). On the base sources 44 fail (5 are controls), with the fix all pass. `src/features/editor` + `src/features/add`: 731 of 731, including the 50 byte-for-byte round-trip snippets. tsc, eslint (touched files) and prettier clean.
- Browser: `app/e2e/editor-marks.spec.ts` (8, Chromium: real keys, clipboard and selection). On the base sources 8 of 8 fail, each for its finding; with the fix 24 of 24 pass (three rounds). `editor-field-display.security.spec.ts`: 5 of 5.

## Per finding
| Finding | Red on the base | Now |
|---|---|---|
| 43 marks never turn off | twice on "world" gives `<b>world</b>`; on, a, off, b gives `<b>ab</b>` | off by button and shortcut, on a selection and while typing; stored `<strong>`, `<em>` and tags with attributes turn off too; a half-bold selection becomes one run |
| 47 plain-text paste | `one<p>two</p><p>  three</p>` | `one<br><br>two<br>&nbsp; three`, at the caret, in the block and formatting it stands in |
| 48 cloze number | `\({{c1::x}}\) and {{c1::y}}` | `{{c2::y}}`; also after a table, and for "same number" |
| 49 Ctrl+A, Cloze | `{{c1::<br>Paris<br>}}` | `{{c1::Paris}}`, caret after it |
| C8 odd tag name | the field opens empty | opens with its content, written back unchanged |

## Decisions
- 43: on or off goes by the mark's type (`isMarkActive` without attributes), the same question the format bar asks for its pressed state. Turning a mark on first removes the others of its type in the selection, so no `<strong><b>` pile-up.
- 47: a `clipboardTextParser` covers Ctrl+V of text, Shift+paste, the "Paste as plain text" setting and dropped text. Spaces and tabs follow Anki's `processText` (data-transfer.ts:308-338). `\(…\)` and `[sound:…]` in pasted text become chips at once, as they would when the field is opened again.
- 49: I ran Anki's `wrapInternal` (wrap.ts:26-50) in Chromium on 11 fields and follow its output: markers around the whole HTML when a field holds blocks or a table, inside the block when there is only one, a last invisible `<br>` outside the cloze. The audit's fix (clamp to the first and last text) would have put them inside the first and last `<div>` and left tables out. One difference: Anki breaks a list up (`<ul><li>{{c1::<li>…`); Jade writes `{{c1::<ul>…</ul>}}`.

## Speed
Nothing new runs per key: the changes act on a format command, a paste, a cloze command and once per element when a field is parsed (an own-key check). Main-thread time of a key in Chromium (median of 40, dev server, busy machine), base then new: after a 40-line paste 69 and 66 ms, 200 lines 67 and 55, 2,000 lines 57 and 57; the same 2,000-line HTML opened 84 and 58. The spread is noise, not a gain; there is no slowdown. Pasting 2,000 lines took 188 ms before and 162 ms now (one run each). An earlier run showed typing after 2,000 lines at 78 ms (base) and 194 ms (new) with a cruder clock; the measurement above, made to check it, didn't repeat that.

## Not run
Whole-app Vitest, full Playwright, gates (master, on GitHub); WebKit and WebView2; `@visual`.

## Follow-ups (other bugs seen, not fixed)
- Cloze on a bold word after plain text writes `{{c1::<b>bold}}</b>`: the end marker takes the bold, the start marker doesn't. Anki writes `{{c1::<b>bold</b>}}`.
- Anki leaves spaces at the ends of the selection outside the cloze (wrap.ts:6-15); Jade takes them in. On Windows a double-click selects the space after a word.
- Bold doesn't turn off text made bold by a style (`<span style="font-weight: bold">`); Anki does (BoldButton.svelte:18-26).
- Anki's default paste turns a pasted web address into a link; Jade pastes it as text.
