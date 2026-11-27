/**
 * Closing-tag completion in the code editors (SIZE-2): the one thing the HTML language does for
 * them. The expected results were checked against @codemirror/lang-html 6.4.12's own `html()`
 * (all nine cases identical) before that package was removed.
 */
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { htmlSupport } from "./html-language";

/** Types `text` at `at` the way the editor's DOM input path does, and returns doc + cursor. */
function typed(language: Extension, doc: string, at: number, text: string): string {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: at }, extensions: [language] }),
  });
  const insert = () =>
    view.state.update({
      changes: { from: at, to: at, insert: text },
      selection: { anchor: at + text.length },
      userEvent: "input.type",
    });
  const handled = view.state
    .facet(EditorView.inputHandler)
    .some((handler) => handler(view, at, at, text, insert));
  if (!handled) view.dispatch(insert());
  const result = view.state.doc.toString();
  const cursor = view.state.selection.main.head;
  view.destroy();
  return `${result.slice(0, cursor)}|${result.slice(cursor)}`;
}

const CASES: [name: string, doc: string, at: number, text: string, expected: string][] = [
  ["closes an element when its opening tag is finished", "<b", 2, ">", "<b>|</b>"],
  [
    "keeps attributes out of the closing tag",
    '<span class="x"',
    15,
    ">",
    '<span class="x">|</span>',
  ],
  ["does not close a void element", "<br", 3, ">", "<br>|"],
  ["does not close an element that is closed already", "<i</i>", 2, ">", "<i>|</i>"],
  ["completes a closing tag after </", "<div>text<", 10, "/", "<div>text</div>|"],
  ["closes the innermost open element", "<div><b>x<", 10, "/", "<div><b>x</b>|"],
  ["leaves > alone in text", "a ", 2, ">", "a >|"],
  [
    "leaves > alone inside a style element",
    "<style>a </style>",
    9,
    ">",
    "<style>a ></style>".replace("></", ">|</"),
  ],
  ["leaves a field reference alone", "{{Front}}<", 10, "/", "{{Front}}</|"],
];

describe("closing-tag completion", () => {
  for (const [name, doc, at, text, expected] of CASES) {
    it(name, () => {
      expect(typed(htmlSupport(), doc, at, text)).toBe(expected);
    });
  }
});
