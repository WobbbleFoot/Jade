/**
 * HTML support for the code editors (card templates, a field's HTML source): the Lezer HTML
 * grammar and closing-tag completion, and nothing else (SIZE-2).
 *
 * `@codemirror/lang-html` also bundles the JavaScript, TypeScript, JSX and CSS grammars to parse
 * `<script>` and `<style>` content (~120 KB). Our editors apply no highlight style and install no
 * autocompletion, folding or bracket matching, so the only thing that package did here was close
 * tags as you type. This module keeps exactly that. `<script>` and `<style>` content is plain
 * text to the grammar, as far as tag closing is concerned it always was.
 *
 * `autoCloseTags` is ported from @codemirror/lang-html 6.4.12 (MIT, © Marijn Haverbeke and
 * others), unchanged in behaviour: typing `>` after an opening tag inserts its closing tag, and
 * typing `/` after `<` completes the closing tag of the open element.
 */
import { ensureSyntaxTree, LanguageSupport, LRLanguage, syntaxTree } from "@codemirror/language";
import { EditorSelection, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parser } from "@lezer/html";

/** A node of the syntax tree, as far as this module reads it. */
type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export const htmlLanguage = LRLanguage.define({
  name: "html",
  parser,
  languageData: {
    commentTokens: { block: { open: "<!--", close: "-->" } },
    wordChars: "-_",
  },
});

/** Elements that never take a closing tag. */
const SELF_CLOSERS = new Set(
  "area base br col command embed frame hr img input keygen link meta param source track wbr menuitem".split(
    " ",
  ),
);

function elementName(doc: Text, tree: Node | null, max = doc.length): string {
  const name = tree?.firstChild?.getChild("TagName");
  return name ? doc.sliceString(name.from, Math.min(name.to, max)) : "";
}

function isClosed(doc: Text, element: Node, name: string): boolean {
  let current = element;
  for (;;) {
    if (current.lastChild?.name !== "CloseTag") return false;
    const next = current.parent;
    if (!next || elementName(doc, next) !== name) return true;
    current = next;
  }
}

/**
 * CodeMirror parses each edit with a 20 ms wall-clock budget, so on a busy machine the tag just
 * typed may not be in the tree yet and the completion would be silently missed (FLAKE-HTML-LANG).
 * Wait for the parse up to this long instead. The cap keeps a keystroke responsive on a very large
 * template; when it runs out the completion is skipped (a missed close tag, never a doubled one).
 */
const PARSE_WAIT_MS = 100;

export const autoCloseTags = EditorView.inputHandler.of((view, from, to, text, insert) => {
  if (
    view.composing ||
    view.state.readOnly ||
    from !== to ||
    (text !== ">" && text !== "/") ||
    !htmlLanguage.isActiveAt(view.state, from, -1)
  ) {
    return false;
  }
  const base = insert();
  const { state } = base;
  const closeTags = state.changeByRange((range) => {
    const didType = state.doc.sliceString(range.from - 1, range.to) === text;
    const { head } = range;
    // Most `>` and `/` are typed in plain text: parse only up to the cursor to rule those out.
    const upToCursor = ensureSyntaxTree(state, head, PARSE_WAIT_MS) ?? syntaxTree(state);
    const kind = upToCursor.resolveInner(head, -1).name;
    if (!didType || kind !== (text === ">" ? "EndTag" : "IncompleteCloseTag")) return { range };
    // Whether the element is closed already depends on what follows the cursor, so a real
    // completion needs the whole document (a partial tree would double the closing tag).
    const tree = ensureSyntaxTree(state, state.doc.length, PARSE_WAIT_MS);
    if (!tree) return { range };
    const after = tree.resolveInner(head, -1);
    const skip = state.doc.sliceString(head, head + 1) === ">" ? 1 : 0;
    if (text === ">" && after.name === "EndTag") {
      const element = after.parent?.parent ?? null;
      const name = elementName(state.doc, element, head);
      if (element && name && !SELF_CLOSERS.has(name) && !isClosed(state.doc, element, name)) {
        return { range, changes: { from: head, to: head + skip, insert: `</${name}>` } };
      }
    } else if (text === "/" && after.name === "IncompleteCloseTag") {
      const element = after.parent;
      const name = elementName(state.doc, element, head);
      if (
        element &&
        after.from === head - 2 &&
        element.lastChild?.name !== "CloseTag" &&
        name &&
        !SELF_CLOSERS.has(name)
      ) {
        const completion = `${name}>`;
        return {
          range: EditorSelection.cursor(head + completion.length, -1),
          changes: { from: head, to: head + skip, insert: completion },
        };
      }
    }
    return { range };
  });
  if (closeTags.changes.empty) return false;
  view.dispatch([
    base,
    state.update(closeTags, { userEvent: "input.complete", scrollIntoView: true }),
  ]);
  return true;
});

/** The extension both code editors install for HTML. */
export function htmlSupport(): LanguageSupport {
  return new LanguageSupport(htmlLanguage, [autoCloseTags]);
}
