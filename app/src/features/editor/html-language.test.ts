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

/**
 * FLAKE-HTML-LANG. CodeMirror parses an edit with a 20 ms wall-clock budget; on a loaded machine
 * the budget runs out before the new tag is in the syntax tree and the completion was silently
 * missed. The handler now waits for the tree (`ensureSyntaxTree`). Here the clock advances 10 ms
 * per read, so the budget always runs out after a step or two, which is the loaded-machine case
 * made deterministic: every case must still complete.
 */
describe("closing-tag completion on a large template", () => {
  const filler = "<p>lorem ipsum</p>\n".repeat(4000);
  it("does not double a closing tag that follows far below the cursor", () => {
    const doc = `<div><b${filler}</b></div>`;
    expect(typed(htmlSupport(), doc, 7, ">").slice(0, 12)).toBe("<div><b>|<p>");
  });
});

describe("closing-tag completion when the parse is too slow", () => {
  afterEach(() => vi.restoreAllMocks());
  it("skips the completion instead of blocking or doubling the tag", () => {
    let clock = 0;
    // Every clock read costs 1 s, so no parse can finish inside the cap.
    vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
    const doc = `<div><b${"<p>lorem ipsum</p>\n".repeat(4000)}</b></div>`;
    expect(typed(htmlSupport(), doc, 7, ">").slice(0, 12)).toBe("<div><b>|<p>");
  });
});

describe("closing-tag completion on a starved parser", () => {
  let clock = 0;
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (clock += 10));
  });
  afterEach(() => vi.restoreAllMocks());

  for (const [name, doc, at, text, expected] of CASES) {
    it(name, () => {
      expect(typed(htmlSupport(), doc, at, text)).toBe(expected);
    });
  }
});
