/**
 * CodeMirror 6 template / CSS editor (DESIGN_SYSTEM §5.7). Loaded lazily (React.lazy) like the
 * field HTML view of P11.06b, so CodeMirror stays out of the main bundle.
 *
 * Field autocomplete: after `{{` the matching field names are offered in a suggestion row under
 * the editor; Tab accepts the first one, clicking accepts any. (Uses `fieldCompletions` so the
 * behaviour is unit-tested without CodeMirror's autocomplete package.)
 */
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { htmlSupport } from "../editor/html-language";
import { useEffect, useRef, useState } from "react";
import { TILE } from "../../design/primitives/Tile";
import { fieldCompletions } from "./logic";
import { STRINGS } from "./strings";

export interface TemplateCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of the editing surface. */
  label: string;
  language: "html" | "css";
  /** Names offered after `{{` (fields + special fields). Empty for CSS. */
  completionNames: readonly string[];
}

const theme = EditorView.theme({
  "&": {
    fontSize: "var(--code-text-size)",
    backgroundColor: "var(--color-content)",
    color: "var(--color-label)",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { fontFamily: "var(--font-mono)", caretColor: "var(--color-accent)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--color-fill-2)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--color-content)",
    color: "var(--color-label-3)",
    border: "none",
  },
});

type Completion = { from: number; to: number; options: string[] } | null;

export default function TemplateCodeEditor({
  value,
  onChange,
  label,
  language,
  completionNames,
}: TemplateCodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [completion, setCompletion] = useState<Completion>(null);
  const latest = useRef({ onChange, completionNames, completion });
  useEffect(() => {
    latest.current = { onChange, completionNames, completion };
  });
  const initial = useRef(value);

  const accept = (name: string) => {
    const v = view.current;
    const c = latest.current.completion;
    if (!v || !c) return;
    const after = v.state.sliceDoc(c.to, c.to + 2) === "}}" ? "" : "}}";
    const insert = name + after;
    v.dispatch({
      changes: { from: c.from, to: c.to, insert },
      selection: { anchor: c.from + insert.length },
    });
    v.focus();
  };
  const acceptRef = useRef(accept);
  useEffect(() => {
    acceptRef.current = accept;
  });

  useEffect(() => {
    if (!host.current) return;
    const compute = (state: EditorState): Completion => {
      const names = latest.current.completionNames;
      if (names.length === 0) return null;
      const pos = state.selection.main.head;
      const line = state.doc.lineAt(pos);
      const found = fieldCompletions(state.sliceDoc(line.from, pos), names);
      if (!found || found.options.length === 0) return null;
      return { from: line.from + found.from, to: pos, options: found.options };
    };
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          keymap.of([
            {
              key: "Tab",
              run: () => {
                const first = latest.current.completion?.options[0];
                if (first === undefined) return false;
                acceptRef.current(first);
                return true;
              },
            },
            {
              key: "Escape",
              run: () => {
                if (!latest.current.completion) return false;
                setCompletion(null);
                return true;
              },
            },
          ]),
          // Styling is plain text: without a highlight style a CSS grammar would show nothing.
          language === "css" ? [] : htmlSupport(),
          EditorView.lineWrapping,
          theme,
          EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
            if (u.docChanged || u.selectionSet) setCompletion(compute(u.state));
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, [label, language]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-1">
      <div
        ref={host}
        data-testid="template-source"
        data-tile=""
        className={`${TILE} min-h-0 w-full flex-1 overflow-auto font-mono focus-within:ring-2 focus-within:ring-accent [&_.cm-editor]:min-h-full [&_.cm-scroller]:px-2 [&_.cm-scroller]:py-2`}
      />
      {completion && (
        <div
          role="group"
          aria-label={STRINGS.cards.completions}
          className="flex flex-wrap items-center gap-1 text-ui text-label-2"
        >
          {completion.options.slice(0, 12).map((name, i) => (
            <button
              key={name}
              type="button"
              // Keep focus in the editor so typing continues.
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => {
                accept(name);
              }}
              className={`rounded-sm px-1.5 py-0.5 font-mono focus-visible:ring-2 focus-visible:ring-accent ${
                i === 0 ? "bg-accent text-accent-fg" : "bg-fill-3 text-label"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
