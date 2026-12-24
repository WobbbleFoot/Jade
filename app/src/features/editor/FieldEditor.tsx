/**
 * One note field (P11.06b, DESIGN_SYSTEM §5.4): label row (pin, collapse, HTML toggle), the
 * headless engine mounted with `createFieldEditor`, a format bar while the field is focused, an
 * HTML source view (⌘⇧X), plain-text and RTL fields, and drag & drop / paste of media.
 * Field HTML is rendered by the engine's schema, never injected raw (ADR-0006): element names
 * from fixed lists and presentational attributes only (`engine/display.ts`), links that go
 * nowhere, and nothing a field shows can paint outside the field's own box.
 */
import { Toolbar } from "@base-ui/react/toolbar";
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
  Paperclip,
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
import { IconButton, type IconButtonProps } from "../../design/primitives/IconButton";
import { Popover, PopoverClose } from "../../design/primitives/Popover";
import { TextField } from "../../design/primitives/TextField";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { toast } from "../../design/primitives/toast-store";
import {
  addMediaFile,
  caretToEnd,
  createFieldEditor,
  focusEnd,
  getFieldHtml,
  insertFieldHtml,
  insertMediaFile,
  leaveBlock,
  mediaKind,
  mediaReferenceHtml,
  type MediaApi,
  setFieldHtml,
} from "./engine";
import { useAppSettings } from "../settings/AppSettings";
import { commands, type FilesDroppedEvent, MAX_MEDIA_FILE_BYTES } from "../../ipc/bindings";
import { collectionEpoch } from "../../ipc/collection-epoch";
import { useDroppedFiles } from "./dropped";
import { editorMediaUrl } from "./media";
import { pasteMode, pastesText } from "./paste";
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

/**
 * One button of a field's toolbars: the toolbar is one Tab stop, and arrow keys move inside it.
 * `tabStop` false takes the toolbar out of the Tab order (see `FieldEditor`'s `tabStop`).
 */
function BarButton({ tabStop, ...props }: IconButtonProps & { tabStop: boolean }) {
  return (
    <Toolbar.Button
      // Only set when leaving the Tab order: otherwise the toolbar picks its one stop.
      {...(tabStop ? {} : { tabIndex: -1 })}
      render={<IconButton size="sm" {...props} />}
    />
  );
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
  tabStop,
}: {
  editor: Editor;
  name: string;
  tabStop: boolean;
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
    <BarButton
      tabStop={tabStop}
      label={label}
      pressed={pressed}
      shortcut={shortcut}
      // Keep the text selection: don't move focus out of the field on press.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={onClick}
    >
      {icon}
    </BarButton>
  );
  const c = editor.commands;
  return (
    <Toolbar.Root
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
          <BarButton tabStop={tabStop} label={f.color}>
            <Palette aria-hidden />
          </BarButton>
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
          <BarButton tabStop={tabStop} label={f.highlight}>
            <Highlighter aria-hidden />
          </BarButton>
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
    </Toolbar.Root>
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
    leaveBlock(editor);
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
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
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
  const [mediaError, setMediaError] = useState<string | null>(null);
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
  // The buttons before a field are Tab stops only while focus is in that field, so Tab goes from
  // one field's text to the next and Shift+Tab goes from the text to its own buttons. A collapsed
  // field has nothing else to stop on.
  const [within, setWithin] = useState(false);
  const tabStop = within || collapsed;
  const fileInput = useRef<HTMLInputElement>(null);
  // What a dropped file may land on: the text, the HTML view or a plain-text field's box.
  const dropTarget = useRef<HTMLDivElement>(null);
  // Whether the field has had focus, so its caret is one the user placed.
  const visited = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Pressed states in the format bar follow the selection.
  useEditorTick(editor);

  // The value the engine shows: as it was given, or as the engine last reported it. The engine's own
  // HTML can differ from a given one without an edit (it writes a table's <tbody>).
  const shown = useRef(html);
  // Mount the engine once per field (rich-text fields only).
  useEffect(() => {
    if (plainText || !host.current) return;
    shown.current = latest.current.html;
    const ed = createFieldEditor({
      element: host.current,
      html: latest.current.html,
      mediaUrl,
      otherFields: () => latest.current.otherFields?.() ?? [],
      onChange: (next) => {
        shown.current = next;
        latest.current.html = next;
        latest.current.onChange(next);
      },
    });
    ed.view.dom.setAttribute("aria-labelledby", labelId);
    ed.view.dom.setAttribute("aria-multiline", "true");
    ed.view.dom.setAttribute("role", "textbox");
    if (description) ed.view.dom.setAttribute("aria-placeholder", description);
    ed.view.dom.setAttribute("dir", rtl ? "rtl" : "auto");
    visited.current = false;
    const onFocus = () => {
      visited.current = true;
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
    if (focusOnMount) focusEnd(ed);
    return () => {
      ed.destroy();
      setEditor(null);
    };
    // The engine is created once; later prop changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plainText]);

  // Controlled value: apply outside changes (e.g. sticky reset after Add, HTML view edits).
  useEffect(() => {
    if (!editor || shown.current === html) return;
    shown.current = html;
    if (getFieldHtml(editor) !== html) setFieldHtml(editor, html);
  }, [editor, html]);

  useEffect(() => {
    editor?.view.dom.setAttribute("dir", rtl ? "rtl" : "auto");
  }, [editor, rtl]);

  /** Says why a file was not added: at the field, or in a toast when the field is gone. */
  const failed = (message: string) => {
    if (mounted.current) setMediaError(message);
    else toast.show({ title: message, kind: "error" });
  };
  /** Puts references to stored files in the field, or says that the field is gone by now. */
  const insertStored = (refs: string) => {
    if (!mounted.current || editor?.isDestroyed) {
      toast.show({ title: s.mediaLate, kind: "error" });
    } else if (editor) {
      leaveBlock(editor);
      insertFieldHtml(editor, refs);
    } else {
      latest.current.html += refs;
      latest.current.onChange(latest.current.html);
    }
  };
  const onFiles = async (files: readonly File[]) => {
    if (!editor) return;
    setMediaError(null);
    // The files are for the note on screen: none goes into another collection's media folder.
    const collection = collectionEpoch();
    for (const file of files) {
      if (collectionEpoch() !== collection) return;
      if (file.size > MAX_MEDIA_FILE_BYTES) {
        setMediaError(s.mediaTooLarge);
        continue;
      }
      try {
        const r = await addMediaFile(file.name, new Uint8Array(await file.arrayBuffer()), mediaApi);
        if (r.status === "ok") insertStored(r.html);
        else failed(s.mediaFailed);
        if (r.status === "error" && isForAnotherCollection(r.error)) return;
      } catch {
        failed(s.mediaFailed); // unreadable, or the call itself failed: go on with the rest
      }
    }
  };
  const onDrop = (e: DragEvent) => {
    if (e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    if (editor) focusEnd(editor);
    void onFiles(Array.from(e.dataTransfer.files));
  };
  // In the app the shell takes the drop and stores the files; the names say which ones to ask for.
  // They go after the field's content, in the rich text, as in the reference editor (focusIfField,
  // ts/routes/editor/NoteEditor.svelte:639-643; refocus, RichTextInput.svelte:125-130).
  const onDropped = async ({ dropId, names }: FilesDroppedEvent) => {
    const indexes = names.flatMap((n, i) => (mediaKind(n) === null ? [] : [i]));
    const unsupported = indexes.length < names.length;
    setMediaError(unsupported ? s.mediaFailed : null);
    setSource(false);
    if (editor) focusEnd(editor);
    if (indexes.length === 0) return;
    const r = await commands
      .editorAddDroppedMedia(dropId, indexes)
      .catch(() => ({ status: "error" as const }));
    if (r.status === "error") {
      failed(s.mediaFailed);
      return;
    }
    const tooLarge = r.data.flatMap((file, i) => {
      const name = names[indexes[i] ?? -1];
      return file.kind === "tooLarge" && name !== undefined ? [name] : [];
    });
    const problems = [
      ...(tooLarge.length > 0 ? [s.dropTooLarge(tooLarge)] : []),
      ...(unsupported || r.data.some((file) => file.kind === "failed") ? [s.mediaFailed] : []),
    ];
    if (problems.length > 0) failed(problems.join(" "));
    const refs = r.data.flatMap((file) =>
      file.kind === "stored" ? [mediaReferenceHtml(file.name)] : [],
    );
    if (refs.length === 0) return;
    // Text selected while the files were stored is not replaced either.
    if (editor && !editor.isDestroyed) {
      editor.commands.setTextSelection(editor.state.selection.to);
    }
    insertStored(refs.join(""));
  };
  useDroppedFiles(dropTarget, (drop) => void onDropped(drop));

  const toggleSource = () => {
    setSource((v) => !v);
  };

  return (
    // ⌘⇧X toggles the HTML view for this field.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className="flex flex-col gap-1"
      onFocus={() => {
        setWithin(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setWithin(false);
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "x") {
          e.preventDefault();
          toggleSource();
        }
      }}
    >
      <Toolbar.Root aria-label={s.toolbar(name)} className="flex min-h-7 items-center gap-1">
        <BarButton
          label={collapsed ? s.expand(name) : s.collapse(name)}
          tabStop={tabStop}
          tooltip={false}
          onClick={() => onCollapsedChange?.(!collapsed)}
        >
          <ChevronDown aria-hidden className={collapsed ? "-rotate-90 rtl:rotate-90" : undefined} />
        </BarButton>
        <span id={labelId} className="min-w-0 flex-1 truncate text-ui text-label-2">
          {name}
        </span>
        {!plainText && (
          <>
            <BarButton
              label={s.addMedia(name)}
              tabStop={tabStop}
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip aria-hidden />
            </BarButton>
            <input
              ref={fileInput}
              type="file"
              accept="image/*,audio/*,video/*"
              hidden
              tabIndex={-1}
              aria-label={s.addMedia(name)}
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                // At the user's caret; a field never visited has none, so after its content.
                if (visited.current) editor?.commands.focus();
                else if (editor) focusEnd(editor);
                void onFiles(files);
              }}
            />
          </>
        )}
        {!plainText && (
          <BarButton
            label={RECORDING_STRINGS.record(name)}
            tabStop={tabStop}
            onClick={() => {
              setRecordOpen(true);
            }}
          >
            <Mic aria-hidden />
          </BarButton>
        )}
        {!plainText && (
          <BarButton
            label={s.html(name)}
            tabStop={tabStop}
            pressed={source}
            shortcut="Mod+Shift+X"
            onClick={toggleSource}
          >
            <Code aria-hidden />
          </BarButton>
        )}
        {onStickyChange && (
          <BarButton
            label={s.pin(name)}
            tabStop={tabStop}
            pressed={sticky}
            onClick={() => {
              onStickyChange(!sticky);
            }}
          >
            <Pin aria-hidden className={sticky ? "fill-current" : undefined} />
          </BarButton>
        )}
      </Toolbar.Root>
      {showBar && editor && !collapsed && !source && (
        <FormatBar
          editor={editor}
          name={name}
          tabStop={tabStop}
          onLink={() => {
            setLinkOpen(true);
          }}
          onMath={setMath}
        />
      )}
      <div ref={dropTarget} className={cx(collapsed && "hidden")}>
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
                if (
                  e.clipboardData.files.length > 0 &&
                  !pastesText(e.clipboardData.getData("text/html"))
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  void onFiles(Array.from(e.clipboardData.files));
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
            setMediaError(null);
            if (!visited.current) caretToEnd(editor);
            const r = await insertMediaFile(editor, rec.filename, rec.bytes, mediaApi);
            return r.status === "ok";
          }}
        />
      )}
      {mediaError !== null && (
        <p role="alert" className="text-ui break-words text-danger-text">
          {mediaError}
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
