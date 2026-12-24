/** The caret beside a table or a line (join review J16 and its follow-ups). */
import type { Editor } from "@tiptap/core";
import { redo, undo } from "@tiptap/pm/history";
import { afterEach, describe, expect, it, vi } from "vitest";
import { caretToEnd, createFieldEditor, focusEnd, getFieldHtml } from "./index";

const TABLE = "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>";

let editor: Editor;
afterEach(() => {
  editor.destroy();
});
const open = (html: string, onChange?: (html: string) => void) => {
  editor = createFieldEditor({
    html,
    element: document.createElement("div"),
    ...(onChange ? { onChange } : {}),
  });
};
const type = (text: string) => {
  editor.view.dispatch(editor.state.tr.insertText(text));
};

describe.each([
  ["focusEnd", focusEnd],
  ["caretToEnd", caretToEnd],
])("%s in a field that ends with a table or a line", (_name, toEnd) => {
  it.each([TABLE, `notes${TABLE}`, "<hr>"])(
    "undo never brings the block's place back: %s",
    (html) => {
      open(html);
      toEnd(editor);
      type("word");
      expect(getFieldHtml(editor)).toBe(`${html}word`);
      undo(editor.state, editor.view.dispatch);
      expect(getFieldHtml(editor)).toBe(html);
      undo(editor.state, editor.view.dispatch);
      type("x");
      expect(getFieldHtml(editor)).toBe(`${html}x`);
      undo(editor.state, editor.view.dispatch);
      redo(editor.state, editor.view.dispatch);
      expect(getFieldHtml(editor)).toBe(`${html}x`);
    },
  );

  it("is no edit", () => {
    const onChange = vi.fn();
    open("<table><tr><td>a</td><td>b</td></tr></table>", onChange);
    toEnd(editor);
    expect(onChange).not.toHaveBeenCalled();
    type("x");
    expect(onChange).toHaveBeenLastCalledWith(`${TABLE}x`);
  });
});
