/**
 * Copy and paste of stored links between fields (SEC-UNSAFE-ATTR-b1).
 *
 * A paste keeps only http, https and mailto targets (`paste.ts`), but a field may store a tel:,
 * ftp: or file: link, and moving it from one field to another must not lose its target. So a copy
 * (or cut, or drag) out of a field tells the process-wide carrier ledger (Rust,
 * `app/src-tauri/src/shell/carriers.rs`) about the carrier of each such link or picture, and a
 * paste that brings one asks the ledger before keeping its target. The ledger answers for this run
 * of the app only, and only for the exact carrier copied: a page that rewrites a carrier's target,
 * or a carrier copied before a restart, gets the strict rules.
 *
 * A paste with no such carrier (anything from a web page or a word processor) goes in at once, as
 * before. One that has some waits for the answer, then goes in at the caret (or the drop point) of
 * that moment; if the ledger cannot answer, it goes in under the strict rules, so no text is lost.
 *
 * A copy that holds more than a web paste may keep (a table, a line, a video, unusual formatting)
 * is moved whole the same way: the ledger vouches for all of it at once (`field-copy.ts`).
 */
import { Extension } from "@tiptap/core";
import { DOMParser, DOMSerializer, Slice } from "@tiptap/pm/model";
import type { Fragment, Node as PMNode, ParseOptions, Schema } from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { commands } from "../../../ipc/bindings";
import { caretAfter, isBlockSelected } from "./beside";
import { CARRIER, CARRIER_MAX_LENGTH, carrierOf } from "./display";
import {
  FIELD_COPY,
  copyPieces,
  copyText,
  encodeFieldCopy,
  needsFieldCopy,
  readFieldCopy,
  withPlainRaws,
} from "./field-copy";
import { type HtmlAttrs, getAttr, isScriptAttr, isUnsafeAttr } from "./html";
import {
  type CleanedPaste,
  LEDGER_BATCH,
  LEDGER_CARRIER_MAX,
  cleanPasted,
  pasteAsText,
} from "./paste";
import { tagOfItem } from "./schema";

/** The carrier ledger, injected like `MediaApi` (tests use one in memory). */
export interface CarrierLedger {
  /** Remembers carriers a field editor put on the clipboard. Fire and forget. */
  remember(carriers: readonly string[]): Promise<void>;
  /** For each carrier, whether a field editor of this run of the app copied it. */
  known(carriers: readonly string[]): Promise<readonly boolean[]>;
}

export const defaultCarrierLedger: CarrierLedger = {
  async remember(carriers) {
    await commands.editorCarriersRemember([...carriers]);
  },
  async known(carriers) {
    const result = await commands.editorCarriersKnown([...carriers]);
    if (result.status === "error") throw new Error(result.error.message);
    return result.data;
  },
};

/** A stored value a paste keeps only on the ledger's word (see `keepsValue` in paste.ts). */
function needsLedger(tag: string, name: string, attrs: HtmlAttrs): boolean {
  const value = getAttr(attrs, name);
  return value !== null && isUnsafeAttr(tag, name, value) && !isScriptAttr(tag, name, value);
}

const htmlAttrs = (item: { attrs: Record<string, unknown> }): HtmlAttrs =>
  (item.attrs["htmlAttrs"] ?? []) as HtmlAttrs;

/** The carriers in `slice` whose target only the ledger can let a paste keep, in order. */
export function carriersToRemember(slice: Slice): string[] {
  const out = new Set<string>();
  const add = (item: Parameters<typeof carrierOf>[0]) => {
    const carrier = carrierOf(item)[CARRIER];
    if (carrier !== undefined && carrier.length <= LEDGER_CARRIER_MAX) out.add(carrier);
  };
  slice.content.descendants((node: PMNode) => {
    if (node.type.name === "image" && needsLedger("img", "src", htmlAttrs(node))) add(node);
    for (const mark of node.marks) {
      if (mark.type.name === "link" && needsLedger("a", "href", htmlAttrs(mark))) add(mark);
    }
  });
  return [...out];
}

/** A copy the ledger could not note pastes later under the strict rules: nothing else to do. */
const ignore = () => undefined;

/** A copy of a whole field part on the clipboard, and the text of the clipboard around it. */
interface FieldCopy {
  value: string;
  text: string;
}

/** A paste waiting for the ledger: the clipboard HTML and what it asks about. */
interface Waiting {
  html: string;
  undecided: readonly string[];
  copy: FieldCopy | null;
}

/** The ledger takes `LEDGER_BATCH` entries per call. */
function batches(entries: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < entries.length; i += LEDGER_BATCH)
    out.push(entries.slice(i, i + LEDGER_BATCH));
  return out;
}

function fieldCopyIn(source: CleanedPaste["source"]): FieldCopy | null {
  const value = source.querySelector(`[${FIELD_COPY}]`)?.getAttribute(FIELD_COPY) ?? "";
  if (value === "" || value.length > CARRIER_MAX_LENGTH) return null;
  return { value, text: source.textContent };
}

/** Writes copies as the editor shows them, with the whole copy (if any) on the first element. */
class CopySerializer extends DOMSerializer {
  copy: string | null = null;
  constructor(schema: Schema) {
    super(DOMSerializer.nodesFromSchema(schema), DOMSerializer.marksFromSchema(schema));
  }
  override serializeFragment(
    fragment: Fragment,
    options?: { document?: Document },
    target?: HTMLElement | DocumentFragment,
  ): HTMLElement | DocumentFragment {
    const { copy } = this;
    this.copy = null; // The calls for nested content must not write it again.
    const out = super.serializeFragment(fragment, options, target);
    if (copy !== null) out.firstElementChild?.setAttribute(FIELD_COPY, copy);
    return out;
  }
}

/**
 * Reads the field back after each key, and a paste a field editor copied (`exact`), with every space
 * and line end as it is. ProseMirror's own reading makes a line end in text a space, and drops the
 * last line break of a paste.
 */
class FieldParser extends DOMParser {
  exact = false;
  constructor(schema: Schema) {
    super(schema, DOMParser.fromSchema(schema).rules);
  }
  override parse(dom: Node, options: ParseOptions = {}): PMNode {
    return super.parse(dom, { ...options, preserveWhitespace: "full" });
  }
  override parseSlice(dom: Node, options: ParseOptions = {}): Slice {
    if (!this.exact) return super.parseSlice(dom, options);
    const { context } = options;
    return super.parseSlice(dom, {
      preserveWhitespace: "full",
      ...(context ? { context } : {}),
    });
  }
}

/**
 * Whether the block at an edge of a pasted slice is open, so that it joins the line it is pasted
 * into. A bare run always does. A code block of several lines never does: a plain line would show
 * them as one. Anything else as it is.
 */
function withEdges(slice: Slice): Slice {
  const open = (node: PMNode | null, depth: number): number => {
    if (node?.type.name !== "paragraph") return depth;
    if (tagOfItem(node) === null) return Math.max(depth, 1);
    return tagOfItem(node) === "pre" && node.textContent.includes("\n") ? 0 : depth;
  };
  const start = open(slice.content.firstChild, slice.openStart);
  const end = open(slice.content.lastChild, slice.openEnd);
  if (start === slice.openStart && end === slice.openEnd) return slice;
  return new Slice(slice.content, start, end);
}

/** `slice` with its blocks of text at the edges open, so that they join the one it goes into. */
function openEdges(slice: Slice): Slice {
  const open = (node: PMNode | null, depth: number) =>
    node?.type.name === "paragraph" ? Math.max(depth, 1) : depth;
  const start = open(slice.content.firstChild, slice.openStart);
  const end = open(slice.content.lastChild, slice.openEnd);
  if (start === slice.openStart && end === slice.openEnd) return slice;
  return new Slice(slice.content, start, end);
}

/** `slice` with a code block at an edge closed: one line of code stays a block, too. */
function closeCode(slice: Slice): Slice {
  const depth = (node: PMNode | null, open: number) =>
    node && tagOfItem(node) === "pre" ? 0 : open;
  return new Slice(
    slice.content,
    depth(slice.content.firstChild, slice.openStart),
    depth(slice.content.lastChild, slice.openEnd),
  );
}

const inEmptyLine = ({ selection: { $from, empty } }: EditorState): boolean =>
  empty && $from.parent.isTextblock && $from.parent.content.size === 0;

const inCodeBlock = ({ selection }: EditorState): boolean =>
  [selection.$from, selection.$to].every(({ parent }) => tagOfItem(parent) === "pre");

/** Where the content the last paste among `transactions` put in ends now; `null` without one. */
function pasteEnd(transactions: readonly Transaction[]): number | null {
  let end: number | null = null;
  for (const tr of transactions) {
    if (end !== null) end = tr.mapping.map(end);
    const map = tr.mapping.maps.at(-1);
    if (tr.getMeta("paste") !== true || !map) continue;
    // The first range, as ProseMirror takes it: a second one is text moved behind the paste.
    const ends: number[] = [];
    map.forEach((_from, _to, _newFrom, newTo) => ends.push(newTo));
    end = ends[0] ?? end;
  }
  return end;
}

/** A waiting paste and the slice ProseMirror made of it (what its paste or drop handler gets). */
interface Parsed extends Waiting {
  slice: Slice;
}

function carrierCheckPlugin(ledger: CarrierLedger, schema: Schema): Plugin {
  const serializer = new CopySerializer(schema);
  const parser = new FieldParser(schema);
  // Set by `transformPastedHTML`, then tied to its slice by `transformPasted` of the same parse.
  let pending: Waiting | null = null;
  // The last parse's waiting paste, if any. Every parse (a paste, a drop, plain text, a drag in
  // the field) replaces it, and `handlePaste`/`handleDrop` act on it only when they get its very
  // slice, so a paste another handler took is never replayed by a later paste or drop.
  let waiting: Parsed | null = null;
  // While a checked paste is run again: what the ledger vouched for. It never asks twice.
  let rerun: { trusted: ReadonlySet<string>; copy: Slice | null } | null = null;
  // Drop points of pastes being checked, kept up to date with the edits made meanwhile.
  const drops = new Set<{ pos: number }>();

  async function check(view: EditorView, paste: Waiting, event: Event, drop?: { pos: number }) {
    const trusted = new Set<string>();
    const pieces = paste.copy ? copyPieces(paste.copy.value) : [];
    try {
      for (const batch of batches([...pieces, ...paste.undecided])) {
        const answers = await ledger.known(batch);
        batch.forEach((c, i) => {
          if (answers[i] === true) trusted.add(c);
        });
      }
    } catch {
      // No answer: the paste goes in under the strict rules.
    } finally {
      if (drop) drops.delete(drop);
    }
    if (view.isDestroyed) return;
    const copy =
      paste.copy && pieces.every((piece) => trusted.has(piece))
        ? readFieldCopy(view.state.schema, paste.copy.value, paste.copy.text)
        : null;
    if (drop) {
      const { doc } = view.state;
      const pos = Math.max(0, Math.min(drop.pos, doc.content.size));
      view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(pos))));
    }
    rerun = { trusted, copy };
    // The run again goes through ProseMirror's paste, and TipTap's core handlers run before ours.
    // A checked paste fires TipTap's `paste` event twice: first with the strict slice, then for the
    // run again. A checked drop fires `drop` once (strict slice), then `paste` for the run again,
    // with the original DragEvent passed as the paste event. No part of the app listens to either;
    // a listener added later should treat that last `paste` as what went in.
    try {
      view.pasteHTML(paste.html, event as ClipboardEvent);
    } finally {
      rerun = null;
    }
  }

  const take = (slice: Slice): Waiting | null => {
    const paste = waiting;
    waiting = null;
    return paste?.slice === slice ? paste : null;
  };

  /**
   * In a field that holds nothing but a table the browser has no text to select, so Chromium sends
   * the copy or cut to the page's body, not the field: without this it would do nothing.
   */
  function watchCopies(view: EditorView) {
    const page = view.dom.ownerDocument;
    const onCopy = (event: ClipboardEvent) => {
      const { selection } = view.state;
      const inField = event.target instanceof Node && view.dom.contains(event.target);
      if (inField || !event.clipboardData || selection.empty || !view.hasFocus()) return;
      if (page.getSelection()?.isCollapsed === false) return; // Text elsewhere is copied.
      const { dom, text } = view.serializeForClipboard(selection.content());
      event.preventDefault();
      event.clipboardData.clearData();
      event.clipboardData.setData("text/html", dom.innerHTML);
      event.clipboardData.setData("text/plain", text);
      if (event.type === "cut" && view.editable) {
        view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
      }
    };
    page.addEventListener("copy", onCopy);
    page.addEventListener("cut", onCopy);
    return () => {
      page.removeEventListener("copy", onCopy);
      page.removeEventListener("cut", onCopy);
    };
  }

  /** The browser never pastes or drops by itself: a paste ProseMirror leaves to it goes in as text. */
  function watchPastes(view: EditorView) {
    // Runs after ProseMirror's handler, which was there first.
    const stop = (event: Event, data: DataTransfer | null) => {
      if (event.defaultPrevented || !view.editable || !data) return null;
      const text = data.getData("text/plain");
      if (text === "" && data.getData("text/html") === "") return null;
      event.preventDefault();
      return text;
    };
    const onPaste = (event: ClipboardEvent) => {
      const text = stop(event, event.clipboardData);
      if (text !== null) view.pasteText(text, event);
    };
    const onDrop = (event: DragEvent) => {
      stop(event, event.dataTransfer);
    };
    // The browser says so just before it inserts anything, whatever led to it.
    const onInput = (event: InputEvent) => {
      if (/^insertFrom(?:Paste|Drop|Yank)/.test(event.inputType)) event.preventDefault();
    };
    view.dom.addEventListener("paste", onPaste);
    view.dom.addEventListener("drop", onDrop);
    view.dom.addEventListener("beforeinput", onInput);
    return () => {
      view.dom.removeEventListener("beforeinput", onInput);
      view.dom.removeEventListener("paste", onPaste);
      view.dom.removeEventListener("drop", onDrop);
    };
  }

  return new Plugin({
    view(view) {
      const stops = [watchCopies(view), watchPastes(view)];
      return {
        destroy() {
          for (const stop of stops) stop();
        },
      };
    },
    // After a paste ProseMirror selects a table or a line if that is what it finds next: the pasted
    // one, or an older one right after it. Typing would replace it, so the caret goes to the end of
    // the pasted text instead, or after a pasted table to an empty line, which stores nothing
    // there: what follows it is no text (the caret would be in that text).
    appendTransaction(transactions, _before, state) {
      const { doc, selection, tr } = state;
      const end = isBlockSelected(selection) ? pasteEnd(transactions) : null;
      if (end === null) return null;
      const last = Selection.near(doc.resolve(end), -1);
      return isBlockSelected(last) ? caretAfter(tr, last.to) : tr.setSelection(last);
    },
    state: {
      init: () => null,
      apply(tr, value) {
        if (tr.docChanged) for (const drop of drops) drop.pos = tr.mapping.map(drop.pos);
        return value;
      },
    },
    props: {
      transformCopied(copied) {
        const slice = withPlainRaws(copied);
        const copy = needsFieldCopy(slice) ? encodeFieldCopy(slice) : null;
        serializer.copy = copy;
        const entries = [...carriersToRemember(slice), ...(copy === null ? [] : copyPieces(copy))];
        for (const batch of batches(entries)) ledger.remember(batch).catch(ignore);
        return slice;
      },
      clipboardSerializer: serializer,
      clipboardTextSerializer: copyText,
      clipboardParser: parser,
      domParser: parser,
      transformPastedHTML(html) {
        parser.exact = false;
        let paste: CleanedPaste;
        try {
          paste = cleanPasted(html, rerun?.trusted);
        } catch {
          // What can't be cleaned goes in as text.
          pending = null;
          return pasteAsText(html);
        }
        const { html: cleaned, undecided, source } = paste;
        // ProseMirror's mark on every copy it makes. In a page's HTML, space is layout.
        parser.exact = source.querySelector("[data-pm-slice]") !== null;
        const copy = rerun === null ? fieldCopyIn(source) : null;
        pending =
          rerun === null && (undecided.length > 0 || copy !== null)
            ? { html, undecided, copy }
            : null;
        return cleaned;
      },
      transformPasted(parsed, view, plain) {
        if (plain) parser.exact = false;
        if (view.dragging) {
          waiting = pending = null;
          return parsed;
        }
        const slice = withEdges(rerun?.copy ?? parsed);
        // Only the end of an HTML parse may take `pending`: that parse ran `transformPastedHTML`
        // just before. Plain text (`plain`) and a drag within the field (`view.dragging`: its own
        // slice, nothing parsed) never do, so a `pending` left by a parse that failed half-way is
        // dropped here, not paired with another paste's slice.
        waiting = pending && !plain ? { ...pending, slice } : null;
        pending = null;
        return slice;
      },
      handlePaste(view, event, slice) {
        const paste = take(slice);
        if (paste) {
          void check(view, paste, event);
          return true;
        }
        // Inside a code block, pasted code joins it: a block of its own would cut it in two. In an
        // empty line there is nothing for a page's code to join (a word copied from a code block
        // in a field stays a word).
        const { state } = view;
        const joined = inCodeBlock(state)
          ? openEdges(slice)
          : inEmptyLine(state) && !parser.exact
            ? closeCode(slice)
            : slice;
        if (joined.openStart === slice.openStart && joined.openEnd === slice.openEnd) return false;
        const tr = state.tr.replaceSelection(joined).scrollIntoView();
        view.dispatch(tr.setMeta("paste", true).setMeta("uiEvent", "paste"));
        return true;
      },
      handleDrop(view, event, slice) {
        const paste = take(slice);
        if (!paste) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const drop = { pos: at?.pos ?? view.state.selection.from };
        drops.add(drop);
        void check(view, paste, event, drop);
        return true;
      },
    },
  });
}

export interface CarrierCheckOptions {
  ledger: CarrierLedger;
}

/** Cleans every paste and drop (`paste.ts`) and asks the ledger about stored targets. */
export const CarrierCheck = Extension.create<CarrierCheckOptions>({
  name: "carrierCheck",
  addOptions: () => ({ ledger: defaultCarrierLedger }),
  addProseMirrorPlugins() {
    return [carrierCheckPlugin(this.options.ledger, this.editor.schema)];
  },
});
