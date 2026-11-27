/**
 * HTML source view of a field (⌘⇧X, DESIGN_SYSTEM §5.4), on CodeMirror 6. Loaded lazily by
 * `FieldEditor` (React.lazy), so CodeMirror stays out of the main bundle until first use.
 * Colours come from design tokens (CSS variables), never raw values.
 */
import { html as htmlLanguage } from "@codemirror/lang-html";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";

export interface HtmlSourceEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of the editing surface (contains the field name). */
  label: string;
}

const theme = EditorView.theme({
  "&": {
    fontSize: "var(--text-callout)",
    backgroundColor: "var(--color-content)",
    color: "var(--color-label)",
    borderRadius: "var(--radius-md)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { fontFamily: "var(--font-mono)", caretColor: "var(--color-accent)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--color-fill-2)",
  },
  ".cm-gutters": { display: "none" },
});

/** ⌘⇧X is handled by the surrounding field (it bubbles out of CodeMirror). */
export default function HtmlSourceEditor({ value, onChange, label }: HtmlSourceEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange });
  useEffect(() => {
    latest.current = { onChange };
  });
  const initial = useRef(value);

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          htmlLanguage(),
          EditorView.lineWrapping,
          theme,
          EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
  }, [label]);

  // Controlled value: apply outside changes without disturbing local typing.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return (
    <div
      ref={host}
      data-testid="html-source"
      className="min-h-24 w-full rounded-md ring-1 ring-separator focus-within:ring-2 focus-within:ring-accent [&_.cm-editor]:min-h-24 [&_.cm-scroller]:px-1 [&_.cm-scroller]:py-1"
    />
  );
}
