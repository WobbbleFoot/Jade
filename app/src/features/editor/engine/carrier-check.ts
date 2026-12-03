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
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode, Slice } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { commands } from "../../../ipc/bindings";
import { CARRIER, carrierOf } from "./display";
import { type HtmlAttrs, getAttr, isScriptAttr, isUnsafeAttr } from "./html";
import { LEDGER_BATCH, LEDGER_CARRIER_MAX, cleanPasted } from "./paste";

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

/** A paste waiting for the ledger: the clipboard HTML and the carriers it asks about. */
interface Waiting {
  html: string;
  undecided: readonly string[];
}

/** A waiting paste and the slice ProseMirror made of it (what its paste or drop handler gets). */
interface Parsed extends Waiting {
  slice: Slice;
}

function carrierCheckPlugin(ledger: CarrierLedger): Plugin {
  // Set by `transformPastedHTML`, then tied to its slice by `transformPasted` of the same parse.
  let pending: Waiting | null = null;
  // The last parse's waiting paste, if any. Every parse (a paste, a drop, plain text, a drag in
  // the field) replaces it, and `handlePaste`/`handleDrop` act on it only when they get its very
  // slice, so a paste another handler took is never replayed by a later paste or drop.
  let waiting: Parsed | null = null;
  // While a checked paste is run again: the carriers the ledger vouched for. It never asks twice.
  let rerun: ReadonlySet<string> | null = null;
  // Drop points of pastes being checked, kept up to date with the edits made meanwhile.
  const drops = new Set<{ pos: number }>();

  async function check(view: EditorView, paste: Waiting, event: Event, drop?: { pos: number }) {
    const trusted = new Set<string>();
    try {
      const answers = await ledger.known(paste.undecided);
      paste.undecided.forEach((c, i) => {
        if (answers[i] === true) trusted.add(c);
      });
    } catch {
      // No answer: the paste goes in under the strict rules.
    } finally {
      if (drop) drops.delete(drop);
    }
    if (view.isDestroyed) return;
    if (drop) {
      const { doc } = view.state;
      const pos = Math.max(0, Math.min(drop.pos, doc.content.size));
      view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(pos))));
    }
    rerun = trusted;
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

  return new Plugin({
    state: {
      init: () => null,
      apply(tr, value) {
        if (tr.docChanged) for (const drop of drops) drop.pos = tr.mapping.map(drop.pos);
        return value;
      },
    },
    props: {
      transformCopied(slice) {
        const carriers = carriersToRemember(slice);
        for (let i = 0; i < carriers.length; i += LEDGER_BATCH) {
          ledger.remember(carriers.slice(i, i + LEDGER_BATCH)).catch(ignore);
        }
        return slice;
      },
      transformPastedHTML(html) {
        const cleaned = cleanPasted(html, rerun ?? undefined);
        pending =
          rerun === null && cleaned.undecided.length > 0
            ? { html, undecided: cleaned.undecided }
            : null;
        return cleaned.html;
      },
      transformPasted(slice, view, plain) {
        // Only the end of an HTML parse may take `pending`: that parse ran `transformPastedHTML`
        // just before. Plain text (`plain`) and a drag within the field (`view.dragging`: its own
        // slice, nothing parsed) never do, so a `pending` left by a parse that failed half-way is
        // dropped here, not paired with another paste's slice.
        waiting = pending && !plain && !view.dragging ? { ...pending, slice } : null;
        pending = null;
        return slice;
      },
      handlePaste(view, event, slice) {
        const paste = take(slice);
        if (!paste) return false;
        void check(view, paste, event);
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
    return [carrierCheckPlugin(this.options.ledger)];
  },
});
