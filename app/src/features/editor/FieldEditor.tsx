/**
 * One note field (P11.06b, DESIGN_SYSTEM §5.4): label row (pin, collapse, HTML toggle), the
 * headless engine mounted with `createFieldEditor`, a format bar while the field is focused, an
 * HTML source view (⌘⇧X), plain-text and RTL fields, and drag & drop / paste of media.
 * Field HTML is rendered by the engine's schema, never injected raw (ADR-0006): element names
 * from fixed lists and presentational attributes only (`engine/display.ts`), links that go
 * nowhere, and nothing a field shows can paint outside the field's own box.
 */
import type { Editor } from "@tiptap/core";
import {
  Bold,
  ChevronDown,
  Code,
  Highlighter,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Palette,
  Pin,
  RemoveFormatting,
  Sigma,
  SquareFunction,
  Subscript,
  Superscript,
  Underline,
  Brackets,
  Mic,
} from "lucide-react";
import {
  type DragEvent,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "../../design/primitives/Button";
import { cx } from "../../design/primitives/cx";
import { Dialog } from "../../design/primitives/Dialog";
import { IconButton } from "../../design/primitives/IconButton";
import { Popover, PopoverClose } from "../../design/primitives/Popover";
import { TextField } from "../../design/primitives/TextField";
import {
  createFieldEditor,
  getFieldHtml,
  insertMediaFile,
  type MediaApi,
  setFieldHtml,
} from "./engine";
import { useAppSettings } from "../settings/AppSettings";
import { editorMediaUrl } from "./media";
import { pasteMode } from "./paste";
import { RecorderDialog } from "./recording/RecorderDialog";
import type { RecorderEnv } from "./recording/recorder";
import { RECORDING_STRINGS } from "./recording/strings";
import { STRINGS } from "./strings";

/** CodeMirror is loaded on first use of the HTML view (keeps it out of the main bundle). */
const HtmlSourceEditor = lazy(() => import("./HtmlSourceEditor"));

export interface FieldEditorProps {
  name: string;
  /** Field HTML (controlled). */
  html: string;
  onChange: (html: string) => void;
  /** Description shown as a placeholder (DESIGN_SYSTEM §5.4). */
  description?: string | undefined;
  plainText?: boolean | undefined;
  rtl?: boolean | undefined;
  /** Font from the note type's field config, e.g. "Arial". */
  font?: string | undefined;
  sticky?: boolean | undefined;
  onStickyChange?: ((sticky: boolean) => void) | undefined;
  collapsed?: boolean | undefined;
  onCollapsedChange?: ((collapsed: boolean) => void) | undefined;
  /** HTML of the note's other fields (cloze numbering). */
  otherFields?: () => readonly string[];
  /** Media filename → shown URL. Default: the media protocol (`editorMediaUrl`). */
  mediaUrl?: ((filename: string) => string) | undefined;
  mediaApi?: MediaApi | undefined;
  /** Test/gallery override of the microphone environment (P12.06). */
  recorderEnv?: RecorderEnv | undefined;
  focusOnMount?: boolean | undefined;
  /** Whether a dialog of this field (link, formula, recorder) is open. Pass a stable function. */
  onDialogChange?: ((open: boolean) => void) | undefined;
  /**
   * Whether this field shows the format bar. The bar stays while its popovers and dialogs have
   * focus, so it follows "last focused field" rather than DOM focus. Uncontrolled by default.
   */
  active?: boolean | undefined;
  onActivate?: (() => void) | undefined;
}

/** Re-renders when the editor's state changes (toolbar pressed states). */
function useEditorTick(editor: Editor | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const bump = () => {
      setTick((t) => t + 1);
    };
    editor.on("transaction", bump);
    return () => {
      editor.off("transaction", bump);
    };
  }, [editor]);
}

const COLORS = Object.keys(STRINGS.format.colors) as (keyof typeof STRINGS.format.colors)[];
const HIGHLIGHTS = Object.keys(
  STRINGS.format.highlights,
) as (keyof typeof STRINGS.format.highlights)[];

function Swatches<K extends string>({
  keys,
  names,
  onPick,
  onNone,
}: {
  keys: readonly K[];
  names: Readonly<Record<K, string>>;
  onPick: (key: K) => void;
  onNone: () => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      {keys.map((k) => (
        <PopoverClose key={k}>
          <Button
            variant="plain"
            size="sm"
            onClick={() => {
              onPick(k);
            }}
          >
            {names[k]}
          </Button>
        </PopoverClose>
      ))}
      <PopoverClose>
        <Button variant="plain" size="sm" onClick={onNone}>
          {STRINGS.format.none}
        </Button>
      </PopoverClose>
    </div>
  );
}

function FormatBar({
  editor,
  name,
  onLink,
  onMath,
}: {
  editor: Editor;
  name: string;
  onLink: () => void;
  onMath: (display: boolean) => void;
}) {
  const f = STRINGS.format;
  const run = (fn: () => void) => () => {
    fn();
  };
  const btn = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    pressed?: boolean,
    shortcut?: string,
  ) => (
    <IconButton
      label={label}
      size="sm"
      pressed={pressed}
      shortcut={shortcut}
      // Keep the text selection: don't move focus out of the field on press.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={onClick}
    >
      {icon}
    </IconButton>
  );
  const c = editor.commands;
  return (
    <div
      role="toolbar"
      aria-label={f.toolbar(name)}
      className="flex flex-wrap items-center gap-0.5 rounded-full bg-fill-3 p-0.5"
    >
      {btn(
        f.bold,
        <Bold aria-hidden />,
        run(() => c.toggleBold()),
        editor.isActive("bold"),
        "Mod+B",
      )}
      {btn(
        f.italic,
        <Italic aria-hidden />,
        run(() => c.toggleItalic()),
        editor.isActive("italic"),
        "Mod+I",
      )}
      {btn(
        f.underline,
        <Underline aria-hidden />,
        run(() => c.toggleUnderline()),
        editor.isActive("underline"),
        "Mod+U",
      )}
      {btn(
        f.superscript,
        <Superscript aria-hidden />,
        run(() => c.toggleSuperscript()),
        editor.isActive("superscript"),
        "Mod+Shift+=",
      )}
      {btn(
        f.subscript,
        <Subscript aria-hidden />,
        run(() => c.toggleSubscript()),
        editor.isActive("subscript"),
        "Mod+=",
      )}
      <Popover
        label={f.color}
        trigger={
          <IconButton label={f.color} size="sm">
            <Palette aria-hidden />
          </IconButton>
        }
      >
        <Swatches
          keys={COLORS}
          names={f.colors}
          onPick={(k) => c.setTextColor(k)}
          onNone={() => c.unsetTextColor()}
        />
      </Popover>
      <Popover
        label={f.highlight}
        trigger={
          <IconButton label={f.highlight} size="sm">
            <Highlighter aria-hidden />
          </IconButton>
        }
      >
        <Swatches
          keys={HIGHLIGHTS}
          names={f.highlights}
          onPick={(k) => c.setHighlight(k)}
          onNone={() => c.unsetHighlight()}
        />
      </Popover>
      {btn(
        f.clear,
        <RemoveFormatting aria-hidden />,
        run(() => c.clearFormatting()),
        undefined,
        "Mod+R",
      )}
      {btn(
        f.bulletList,
        <List aria-hidden />,
        run(() => c.toggleBulletList()),
        editor.isActive("bulletList"),
      )}
      {btn(
        f.orderedList,
        <ListOrdered aria-hidden />,
        run(() => c.toggleOrderedList()),
        editor.isActive("orderedList"),
      )}
      {btn(f.link, <LinkIcon aria-hidden />, onLink, editor.isActive("link"))}
      {btn(
        f.cloze,
        <Brackets aria-hidden />,
        run(() => c.wrapCloze()),
        undefined,
        "Mod+Shift+C",
      )}
      {btn(
        f.clozeSame,
        <Brackets aria-hidden className="opacity-70" />,
        run(() => c.wrapCloze({ same: true })),
        undefined,
        "Mod+Alt+Shift+C",
      )}
      {btn(f.mathInline, <Sigma aria-hidden />, () => {
        onMath(false);
      })}
      {btn(f.mathBlock, <SquareFunction aria-hidden />, () => {
        onMath(true);
      })}
    </div>
  );
}

function LinkDialog({
  open,
  onClose,
  editor,
}: {
  open: boolean;
  onClose: () => void;
  editor: Editor;
}) {
  const s = STRINGS.link;
  const [url, setUrl] = useState<string>(s.urlPrefill);
  const [invalid, setInvalid] = useState(false);
  const submit = () => {
    if (editor.chain().focus().setLink(url).run()) onClose();
    else setInvalid(true);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={s.title}
      footer={
        <>
          {editor.isActive("link") && (
            <Button
              variant="secondary"
              onClick={() => {
                editor.chain().focus().unsetLink().run();
                onClose();
              }}
            >
              {s.remove}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {s.cancel}
          </Button>
          <Button variant="primary" onClick={submit}>
            {s.confirm}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-ui text-label-2">
        {s.url}
        <TextField
          value={url}
          type="url"
          invalid={invalid}
          onValueChange={(v) => {
            setUrl(v);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
      </label>
      {invalid && (
        <p role="alert" className="pt-1 text-ui text-danger-text">
          {s.invalid}
        </p>
      )}
    </Dialog>
  );
}

function MathDialog({
  display,
  onClose,
  editor,
}: {
  display: boolean | null;
  onClose: () => void;
  editor: Editor;
}) {
  const s = STRINGS.math;
  const [latex, setLatex] = useState("");
  const source = display ? `\\[${latex}\\]` : `\\(${latex}\\)`;
  const submit = () => {
    if (latex.trim() === "") return;
    editor
      .chain()
      .focus()
      .insertContent({ type: "mathjax", attrs: { latex, display: display === true } })
      .run();
    onClose();
  };
  return (
    <Dialog
      open={display !== null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="md"
      title={s.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {s.cancel}
          </Button>
          <Button variant="primary" disabled={latex.trim() === ""} onClick={submit}>
            {s.confirm}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-ui text-label-2">
        {s.latex}
        <textarea
          value={latex}
          spellCheck={false}
          rows={3}
          onChange={(e) => {
            setLatex(e.target.value);
          }}
          className="field-editor rounded-sm bg-content p-2 font-mono text-reading text-label ring-1 ring-control-border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        />
      </label>
      {/* Source preview; typeset rendering happens in the card frame (MathJax is not in the app DOM). */}
      <p className="pt-2 text-fine text-label-2">
        {s.preview}: <code className="font-mono text-label">{source}</code>
      </p>
    </Dialog>
  );
}

export function FieldEditor({
  name,
  html,
  onChange,
  description,
  plainText = false,
  rtl = false,
  font,
  sticky = false,
  onStickyChange,
  collapsed = false,
  onCollapsedChange,
  otherFields,
  mediaUrl = editorMediaUrl,
  mediaApi,
  recorderEnv,
  focusOnMount,
  onDialogChange,
  active,
  onActivate,
}: FieldEditorProps) {
  const s = STRINGS.field;
  const labelId = useId();
  const host = useRef<HTMLDivElement>(null);
  // Settings › Editing › "When pasting", as saved in the collection.
  const { pasteBehavior } = useAppSettings().ui;
  // Whether Shift is held, for a paste: the paste event itself does not say.
  const shiftHeld = useRef(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [focused, setFocused] = useState(false);
  const [source, setSource] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [math, setMath] = useState<boolean | null>(null);
  const [mediaError, setMediaError] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const dialogOpen = linkOpen || math !== null || recordOpen;
  useEffect(() => {
    if (!dialogOpen) return;
    onDialogChange?.(true);
    return () => onDialogChange?.(false);
  }, [dialogOpen, onDialogChange]);
  const latest = useRef({ onChange, otherFields, html, onActivate });
  useEffect(() => {
    latest.current = { onChange, otherFields, html, onActivate };
  });
  const showBar = active ?? focused;
  // Pressed states in the format bar follow the selection.
  useEditorTick(editor);

  // Mount the engine once per field (rich-text fields only).
  useEffect(() => {
    if (plainText || !host.current) return;
    const ed = createFieldEditor({
      element: host.current,
      html: latest.current.html,
      mediaUrl,
      otherFields: () => latest.current.otherFields?.() ?? [],
      onChange: (next) => {
        latest.current.html = next;
        latest.current.onChange(next);
      },
    });
    ed.view.dom.setAttribute("aria-labelledby", labelId);
    ed.view.dom.setAttribute("aria-multiline", "true");
    ed.view.dom.setAttribute("role", "textbox");
    if (description) ed.view.dom.setAttribute("aria-placeholder", description);
    ed.view.dom.setAttribute("dir", rtl ? "rtl" : "auto");
    const onFocus = () => {
      setFocused(true);
      latest.current.onActivate?.();
    };
    ed.on("focus", onFocus);
    // Drives the visible placeholder (`data-empty` + `aria-placeholder`).
    const markEmpty = () => {
      ed.view.dom.toggleAttribute("data-empty", ed.isEmpty);
    };
    markEmpty();
    ed.on("update", markEmpty);
    ed.on("transaction", markEmpty);
    setEditor(ed);
    if (focusOnMount) ed.commands.focus("end");
    return () => {
      ed.destroy();
      setEditor(null);
    };
    // The engine is created once; later prop changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plainText]);

  // Controlled value: apply outside changes (e.g. sticky reset after Add, HTML view edits).
  useEffect(() => {
    if (editor && getFieldHtml(editor) !== html) setFieldHtml(editor, html);
  }, [editor, html]);

  useEffect(() => {
    editor?.view.dom.setAttribute("dir", rtl ? "rtl" : "auto");
  }, [editor, rtl]);

  const onFiles = async (files: FileList) => {
    if (!editor) return;
    setMediaError(false);
    for (const file of Array.from(files)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = await insertMediaFile(editor, file.name, bytes, mediaApi);
      if (r.status === "error") setMediaError(true);
    }
  };
  const onDrop = (e: DragEvent) => {
    if (e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    void onFiles(e.dataTransfer.files);
  };

  const toggleSource = () => {
    setSource((v) => !v);
  };

  return (
    // ⌘⇧X toggles the HTML view for this field.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className="flex flex-col gap-1"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "x") {
          e.preventDefault();
          toggleSource();
        }
      }}
    >
      <div className="flex min-h-7 items-center gap-1">
        <IconButton
          label={collapsed ? s.expand(name) : s.collapse(name)}
          size="sm"
          tooltip={false}
          onClick={() => onCollapsedChange?.(!collapsed)}
        >
          <ChevronDown aria-hidden className={collapsed ? "-rotate-90 rtl:rotate-90" : undefined} />
        </IconButton>
        <span id={labelId} className="min-w-0 flex-1 truncate text-ui text-label-2">
          {name}
        </span>
        {!plainText && (
          <IconButton
            label={RECORDING_STRINGS.record(name)}
            size="sm"
            onClick={() => {
              setRecordOpen(true);
            }}
          >
            <Mic aria-hidden />
          </IconButton>
        )}
        {!plainText && (
          <IconButton
            label={s.html(name)}
            size="sm"
            pressed={source}
            shortcut="Mod+Shift+X"
            onClick={toggleSource}
          >
            <Code aria-hidden />
          </IconButton>
        )}
        {onStickyChange && (
          <IconButton
            label={s.pin(name)}
            size="sm"
            pressed={sticky}
            onClick={() => {
              onStickyChange(!sticky);
            }}
          >
            <Pin aria-hidden className={sticky ? "fill-current" : undefined} />
          </IconButton>
        )}
      </div>
      {showBar && editor && !collapsed && !source && (
        <FormatBar
          editor={editor}
          name={name}
          onLink={() => {
            setLinkOpen(true);
          }}
          onMath={setMath}
        />
      )}
      <div className={cx(collapsed && "hidden")}>
        {plainText ? (
          <textarea
            aria-labelledby={labelId}
            value={html}
            placeholder={description}
            dir={rtl ? "rtl" : "auto"}
            onChange={(e) => {
              onChange(e.target.value);
            }}
            className="field-editor min-h-9 w-full resize-y rounded-sm bg-content px-3 py-2 text-reading text-label ring-1 ring-control-border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            style={font ? { fontFamily: font } : undefined}
          />
        ) : (
          <>
            {/* Drop target for media files; keyboard users paste them instead. */}
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
            <div
              ref={host}
              onDrop={onDrop}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) e.preventDefault();
              }}
              onKeyDownCapture={(e) => {
                shiftHeld.current = e.shiftKey;
              }}
              onKeyUpCapture={(e) => {
                shiftHeld.current = e.shiftKey;
              }}
              onPasteCapture={(e) => {
                if (e.clipboardData.files.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  void onFiles(e.clipboardData.files);
                  return;
                }
                const mode = pasteMode(pasteBehavior, shiftHeld.current);
                if (mode === "engine" || !editor) return;
                e.preventDefault();
                e.stopPropagation();
                const html = e.clipboardData.getData("text/html");
                if (mode === "rich" && html !== "") editor.view.pasteHTML(html, e.nativeEvent);
                else editor.view.pasteText(e.clipboardData.getData("text/plain"), e.nativeEvent);
              }}
              className={cx(
                "field-editor rounded-sm bg-content text-reading text-label ring-1 ring-control-border focus-within:ring-2 focus-within:ring-accent [&_.ProseMirror]:min-h-9 [&_.ProseMirror]:px-3 [&_.ProseMirror]:py-2 [&_.ProseMirror]:outline-none",
                // Whatever a field shows stays inside the field's box (SEC-S03).
                "overflow-auto contain-paint [&_img]:max-w-full",
                // Links are shown as links but go nowhere (no href); the tooltip shows the target.
                "[&_a]:text-accent-text [&_a]:underline",
                // The field description as a visible placeholder while the field is empty.
                "[&_.ProseMirror[data-empty]]:before:pointer-events-none [&_.ProseMirror[data-empty]]:before:float-start [&_.ProseMirror[data-empty]]:before:h-0 [&_.ProseMirror[data-empty]]:before:text-label-3 [&_.ProseMirror[data-empty]]:before:content-[attr(aria-placeholder)]",
                // Sound, MathJax and unmodelled HTML are atoms: show them as quiet chips.
                "[&_[data-jade-sound]]:rounded-xs [&_[data-jade-sound]]:bg-fill-3 [&_[data-jade-sound]]:px-1 [&_[data-jade-mathjax]]:rounded-xs [&_[data-jade-mathjax]]:bg-fill-3 [&_[data-jade-mathjax]]:px-1 [&_[data-jade-mathjax]]:font-mono [&_[data-jade-raw]]:rounded-xs [&_[data-jade-raw]]:bg-fill-3 [&_[data-jade-raw]]:px-1",
                source && "hidden",
              )}
              style={font ? { fontFamily: font } : undefined}
            />
            {source && (
              <Suspense
                fallback={<p className="px-3 py-2 text-fine text-label-2">{s.htmlLoading}</p>}
              >
                <HtmlSourceEditor
                  value={html}
                  label={s.htmlEditor(name)}
                  onChange={(v) => {
                    onChange(v);
                  }}
                />
              </Suspense>
            )}
          </>
        )}
      </div>
      {collapsed && <p className="ps-8 text-fine text-label-2">{s.collapsed}</p>}
      {!plainText && editor && (
        <RecorderDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          env={recorderEnv}
          onInsert={async (rec) => {
            setMediaError(false);
            const r = await insertMediaFile(editor, rec.filename, rec.bytes, mediaApi);
            return r.status === "ok";
          }}
        />
      )}
      {mediaError && (
        <p role="alert" className="text-ui text-danger-text">
          {s.mediaFailed}
        </p>
      )}
      {editor && (
        <LinkDialog
          key={String(linkOpen)}
          open={linkOpen}
          onClose={() => {
            setLinkOpen(false);
          }}
          editor={editor}
        />
      )}
      {editor && (
        <MathDialog
          key={String(math)}
          display={math}
          onClose={() => {
            setMath(null);
          }}
          editor={editor}
        />
      )}
    </div>
  );
}
