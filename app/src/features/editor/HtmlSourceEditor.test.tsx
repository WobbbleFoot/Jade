/**
 * The field HTML view keeps its own mono size (DESIGN_SYSTEM §5.7 "CodeMirror keeps its mono
 * size"): `--code-text-size`, not a type token (the mono font has no optical-size axis).
 */
import { render, screen } from "@testing-library/react";
import HtmlSourceEditor from "./HtmlSourceEditor";

/** The CSS text of every rule CodeMirror's theme mounted for the editor's own classes. */
function editorRules(editor: Element): string {
  const classes = [...editor.classList].filter((c) => !c.startsWith("cm-"));
  return [...document.querySelectorAll("style")]
    .flatMap((style) => style.textContent.split("}"))
    .filter((rule) => classes.some((c) => rule.includes(`.${c} `) || rule.includes(`.${c}{`)))
    .join("}\n");
}

describe("HtmlSourceEditor theme (§5.7)", () => {
  it("sizes its text with --code-text-size", async () => {
    render(<HtmlSourceEditor value="<b>Front</b>" onChange={vi.fn()} label="HTML of Front" />);
    const content = await screen.findByRole("textbox", { name: "HTML of Front" });
    const editor = content.closest(".cm-editor");
    if (!editor) throw new Error("no CodeMirror editor around the textbox");
    const rules = editorRules(editor);
    expect(rules).toMatch(/font-size:\s*var\(--code-text-size\)/);
    expect(rules).not.toContain("--text-callout");
  });
});
