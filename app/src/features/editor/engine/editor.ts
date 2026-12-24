/**
 * The headless field-editor engine: a TipTap `Editor` over the field schema, plus helpers to
 * load/save stored field HTML, paste (cleaned or plain) and insert media. No React here; the
 * `FieldEditor` component (P11.06b) mounts it.
 */
import { Editor, Extension } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { leaveBlock } from "./beside";
import { type CarrierLedger, CarrierCheck } from "./carrier-check";
import { FieldCloze } from "./cloze";
import { FieldFormatting } from "./formatting";
import { type MediaApi, addMediaFile, defaultMediaApi } from "./media";
import { cleanPastedHtml, plainTextToHtml } from "./paste";
import { parseFieldBlocks, parseFieldHtml } from "./parse";
import { FieldImage, fieldSchemaExtensions } from "./schema";
import { serializeFieldDoc } from "./serialize";

/**
 * Undo history (ProseMirror's), with the standard shortcuts. A key with nothing left to undo is taken
 * too: the webview's own undo list is shared by all fields and would change another one (UNDO-ROUTE).
 */
export const FieldHistory = Extension.create({
  name: "fieldHistory",
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts: () => ({
    "Mod-z": ({ editor }) => undo(editor.state, editor.view.dispatch) || true,
    "Mod-Shift-z": ({ editor }) => redo(editor.state, editor.view.dispatch) || true,
    "Mod-y": ({ editor }) => redo(editor.state, editor.view.dispatch) || true,
  }),
});

/**
 * Text without HTML (a plain paste, a text-only clipboard, dropped text) goes in at the caret as
 * the field HTML it stands for (`plainTextToHtml`), with the formatting a typed letter would get.
 * ProseMirror's own reading makes a `<p>` per line and drops blank lines.
 */
const PlainTextPaste = Extension.create({
  name: "plainTextPaste",
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        clipboardTextParser(text, $context, _plain, view) {
          const { schema, storedMarks } = view.state;
          const marks = storedMarks ?? $context.marks();
          const nodes = parseFieldBlocks(plainTextToHtml(text)).flatMap((block) =>
            (block.content ?? []).map((node) => schema.nodeFromJSON(node).mark(marks)),
          );
          const line = schema.node("paragraph", null, nodes);
          return new Slice(Fragment.from(line), 1, 1);
        },
      },
    }),
  ],
});

export interface FieldEditorOptions {
  /** Initial field HTML. */
  html?: string;
  /** Element to mount in; omit for a detached (headless) editor. */
  element?: HTMLElement;
  /** Maps a media filename to a displayable URL. */
  mediaUrl?: (filename: string) => string;
  /** HTML of the note's other fields (cloze numbering). */
  otherFields?: () => readonly string[];
  /** Called with the new field HTML after every document change. */
  onChange?: (html: string) => void;
  editable?: boolean;
  /** Where copies note, and pastes ask about, stored link targets (default: the app's ledger). */
  carrierLedger?: CarrierLedger;
}

/** Converts HTML to inline/block content for insertion at the selection. */
function insertableContent(html: string): JSONContent[] {
  const blocks = parseFieldBlocks(html);
  // A single implicit run is inserted inline, so pasting text doesn't create a new block.
  if (blocks.length === 1 && blocks[0]?.type === "paragraph" && blocks[0].attrs?.["tag"] === null) {
    return blocks[0].content ?? [];
  }
  return blocks;
}

export function createFieldEditor(options: FieldEditorOptions = {}): Editor {
  const { onChange } = options;
  return new Editor({
    element: options.element ?? null,
    editable: options.editable ?? true,
    content: parseFieldHtml(options.html ?? ""),
    // It would drop line breaks, formulas and sounds: `CarrierCheck` writes the text of a copy.
    enableCoreExtensions: { clipboardTextSerializer: false },
    extensions: [
      ...fieldSchemaExtensions.map((ext) =>
        ext === FieldImage && options.mediaUrl
          ? FieldImage.configure({ mediaUrl: options.mediaUrl })
          : ext,
      ),
      FieldFormatting,
      FieldCloze.configure({ otherFields: options.otherFields ?? (() => []) }),
      FieldHistory,
      PlainTextPaste,
      // Clipboard HTML is cleaned before ProseMirror parses it. The ledger check acts only on the
      // very slice it parsed: a plugin after it that returns a new slice from `transformPasted`
      // turns the check off (fail-safe: a stored tel:, ftp: or file: target pastes under the
      // strict rules; see carrier-check.test.ts, "a later plugin that replaces the pasted slice").
      options.carrierLedger
        ? CarrierCheck.configure({ ledger: options.carrierLedger })
        : CarrierCheck,
    ],
    ...(onChange
      ? {
          onUpdate: ({ editor }: { editor: Editor }) => {
            onChange(getFieldHtml(editor));
          },
        }
      : {}),
  });
}

/** The editor's content as stored field HTML. */
export function getFieldHtml(editor: Editor): string {
  return serializeFieldDoc(editor.state.doc);
}

/** Replaces the content with `html` (not added to undo history as a user edit). */
export function setFieldHtml(editor: Editor, html: string): void {
  editor.commands.setContent(parseFieldHtml(html), { emitUpdate: false });
}

/** Inserts field HTML at the selection, as-is (no cleaning). */
export function insertFieldHtml(editor: Editor, html: string): boolean {
  return editor.commands.insertContent(insertableContent(html));
}

/** Pastes clipboard HTML with basic formatting kept. */
export function pasteHtml(editor: Editor, html: string): boolean {
  return insertFieldHtml(editor, cleanPastedHtml(html));
}

/** Plain-paste variant (⌥⌘V / ⇧⌘V): text only. */
export function pastePlainText(editor: Editor, text: string): boolean {
  return insertFieldHtml(editor, plainTextToHtml(text));
}

/** Stores a file through `media.add_file` and inserts its reference at the selection. */
export async function insertMediaFile(
  editor: Editor,
  name: string,
  data: Uint8Array,
  api: MediaApi = defaultMediaApi,
): ReturnType<typeof addMediaFile> {
  const result = await addMediaFile(name, data, api);
  if (result.status === "ok") {
    leaveBlock(editor);
    insertFieldHtml(editor, result.html);
  }
  return result;
}
