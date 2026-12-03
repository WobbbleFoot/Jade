/**
 * SEC-UNSAFE-ATTR-b1: a stored tel:, ftp: or file: link keeps its target when it is copied out of
 * a field and pasted back, in any window of this run of the app, because the copy tells the
 * process-wide carrier ledger (Rust, `shell/carriers.rs`) about its carrier and the paste asks it.
 * The carrier itself holds only the node's stored attributes, so nothing on the clipboard lets a
 * web page vouch for a carrier of its own.
 */
import type { Editor } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import ledgerRust from "../../../../src-tauri/src/shell/carriers.rs?raw";
import type { CarrierLedger } from "./carrier-check";
import { createFieldEditor, getFieldHtml } from "./index";
import { LEDGER_BATCH, LEDGER_CARRIER_MAX } from "./paste";

/** One run of the app: what Rust's ledger does, in memory (`fresh` = after a restart). */
function memoryLedger(): CarrierLedger & { remembered: string[][]; asked: string[][] } {
  const tags = new Set<string>();
  const remembered: string[][] = [];
  const asked: string[][] = [];
  return {
    remembered,
    asked,
    remember: (carriers) => {
      remembered.push([...carriers]);
      for (const c of carriers) tags.add(c);
      return Promise.resolve();
    },
    known: (carriers) => {
      asked.push([...carriers]);
      return Promise.resolve(carriers.map((c) => tags.has(c)));
    },
  };
}

/** A ledger whose answers wait until `release` is called. */
function heldLedger(inner: CarrierLedger): CarrierLedger & { release: () => void } {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release: () => {
      release?.();
    },
    remember: (c) => inner.remember(c),
    known: async (c) => {
      await gate;
      return inner.known(c);
    },
  };
}

type Create = typeof createFieldEditor;
let editors: Editor[] = [];
function make(
  html: string,
  carrierLedger: CarrierLedger,
  create: Create = createFieldEditor,
  onChange?: (html: string) => void,
): Editor {
  const editor = create({
    html,
    element: document.createElement("div"),
    carrierLedger,
    ...(onChange ? { onChange } : {}),
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const e of editors) if (!e.isDestroyed) e.destroy();
  editors = [];
});

/** The engine as another window (or a reopened one) loads it: a new JS context, same process. */
async function otherWindow(): Promise<Create> {
  vi.resetModules();
  return (await import("./index")).createFieldEditor;
}

function select(editor: Editor, from: number, to: number): void {
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
  );
}

/** What a cut or copy of the selection puts on the clipboard, as HTML. */
function copySelection(editor: Editor): string {
  return editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
}

/** Copies the text range of a field, as a user's ⌘C would. */
function copyRange(editor: Editor, from: number, to: number): string {
  select(editor, from, to);
  return copySelection(editor);
}

/** jsdom has no `ClipboardEvent`; ProseMirror only needs an event to hand to paste handlers. */
const pasteEvent = (): ClipboardEvent => new Event("paste") as ClipboardEvent;

/** Lets the ledger's answer arrive (it is a promise, as an IPC reply is). */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const TEL = '<a href="tel:+15551234">call</a>';

/** The carriers in clipboard HTML, on `tag` elements only if given. */
function carriersIn(html: string, tag = ""): string[] {
  const box = document.createElement("div");
  box.innerHTML = html;
  return Array.from(box.querySelectorAll(`${tag}[data-jade-attrs]`), (el) =>
    String(el.getAttribute("data-jade-attrs")),
  );
}

const decode = (carrier: string): Record<string, unknown> =>
  JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(carrier), (c) => c.charCodeAt(0))),
  ) as Record<string, unknown>;
const encode = (value: unknown): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));

describe("a stored link copied in one window keeps its target in another", () => {
  it.each([["another window"], ["a reopened window"]])("pasted into %s", async (where) => {
    const ledger = memoryLedger();
    const from = make(`${TEL} me`, ledger);
    const html = copyRange(from, 1, 5);
    if (where === "a reopened window") from.destroy();
    const to = make("", ledger, await otherWindow());
    expect(to.view.pasteHTML(html, pasteEvent())).toBe(true);
    await settle();
    expect(getFieldHtml(to)).toBe(TEL);
  });

  it("the copy holds only the stored attributes: its carrier is exactly {n, a}", () => {
    const from = make(`${TEL} me`, memoryLedger());
    const [carrier] = carriersIn(copyRange(from, 1, 5), "a");
    expect(carrier).toBeDefined();
    const value = decode(carrier ?? "");
    expect(Object.keys(value).sort()).toEqual(["a", "n"]);
    expect(value["n"]).toBe("link");
  });

  it("a copied carrier given a new target by a page is refused", async () => {
    const ledger = memoryLedger();
    const from = make(`${TEL} me`, ledger);
    const html = copyRange(from, 1, 5);
    const [carrier = ""] = carriersIn(html, "a");
    const value = decode(carrier);
    const a = value["a"] as Record<string, unknown>;
    const forged = encode({
      ...value,
      a: { ...a, htmlAttrs: [["href", "ms-msdt:/id PCWDiagnostic"]] },
    });
    const to = make("", ledger);
    to.view.pasteHTML(html.replace(carrier, forged), pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("call");
  });

  it("after a restart only a web target is kept", async () => {
    const before = memoryLedger();
    const from = make(`${TEL} <a href="https://e.example/">web</a>`, before);
    const html = copyRange(from, 1, from.state.doc.content.size - 1);
    const to = make("", memoryLedger(), await otherWindow());
    to.view.pasteHTML(html, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe('call <a href="https://e.example/">web</a>');
  });

  it("when the ledger cannot answer, the paste goes in under the strict rules", async () => {
    const ledger = memoryLedger();
    ledger.known = () => Promise.reject(new Error("IPC down"));
    const from = make(`${TEL} <a href="https://e.example/">web</a>`, ledger);
    const html = copyRange(from, 1, from.state.doc.content.size - 1);
    const to = make("", ledger);
    to.view.pasteHTML(html, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe('call <a href="https://e.example/">web</a>');
  });
});

describe("what is asked and remembered", () => {
  it("a paste from a web page or a word processor never asks and goes in at once", () => {
    const ledger = memoryLedger();
    const to = make("", ledger);
    const web =
      '<!--StartFragment--><a href="tel:+15551234">a</a> <a href="https://e.example/">b</a>' +
      '<img src="file:///C:/x/clip_image001.png" alt="pic"><!--EndFragment-->';
    expect(to.view.pasteHTML(web, pasteEvent())).toBe(true);
    expect(getFieldHtml(to)).toBe('a <a href="https://e.example/">b</a> pic');
    expect(ledger.asked).toEqual([]);
  });

  it("a copy remembers only the carriers the strict rules would refuse", () => {
    const ledger = memoryLedger();
    const from = make(
      `${TEL} <a href="https://e.example/">w</a> <a href="javascript:alert(1)">j</a>` +
        '<img src="data:image/png;base64,AAAA"><img src="file:///x.png"><img src="dog.jpg">',
      ledger,
    );
    const html = copyRange(from, 1, from.state.doc.content.size - 1);
    expect(ledger.remembered).toHaveLength(1);
    const remembered = ledger.remembered[0] ?? [];
    expect(remembered.map((c) => (decode(c)["a"] as Record<string, unknown>)["htmlAttrs"])).toEqual(
      [[["href", "tel:+15551234"]], [["src", "file:///x.png"]]],
    );
    for (const c of remembered) expect(carriersIn(html)).toContain(c);
  });
});

describe("the paste waits for the answer", () => {
  /** jsdom has no `DataTransfer`. */
  const transfer = (html: string) => ({
    getData: (type: string) => (type === "text/html" ? html : ""),
    files: [],
  });

  it("a stored tel: link dropped from another window keeps its target at the drop point", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("ab", ledger, await otherWindow());
    to.view.posAtCoords = () => ({ pos: 2, inside: -1 });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: transfer(html) });
    to.view.dom.dispatchEvent(drop);
    await settle();
    expect(getFieldHtml(to)).toBe(`a${TEL}b`);
  });

  it("the drop point follows text typed before it while the drop is checked", async () => {
    const ledger = heldLedger(memoryLedger());
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("ab", ledger);
    to.view.posAtCoords = () => ({ pos: 2, inside: -1 });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: transfer(html) });
    to.view.dom.dispatchEvent(drop);
    to.commands.insertContentAt(1, "Z");
    ledger.release();
    await settle();
    expect(getFieldHtml(to)).toBe(`Za${TEL}b`);
  });

  it("text typed while the paste is checked is kept, and the paste lands at the caret", async () => {
    const ledger = heldLedger(memoryLedger());
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("ab", ledger);
    select(to, 2, 2);
    to.view.pasteHTML(html, pasteEvent());
    to.commands.setTextSelection(3);
    to.commands.insertContent("Z");
    ledger.release();
    await settle();
    expect(getFieldHtml(to)).toBe(`abZ${TEL}`);
  });

  it("a field closed during the check gets nothing and nothing throws", async () => {
    const ledger = heldLedger(memoryLedger());
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const onChange = vi.fn();
    const to = make("", ledger, createFieldEditor, onChange);
    const { view } = to;
    view.pasteHTML(html, pasteEvent());
    expect(getFieldHtml(to)).toBe("");
    to.destroy();
    ledger.release();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(view.state.doc.textContent).toBe("");
  });
});

describe("a paste another handler took is never replayed", () => {
  /**
   * A handler that runs before the carrier check (another extension, a future feature) and takes
   * pastes while `swallow` is on, as ProseMirror lets the first handler that returns true do.
   */
  function swallowFirst(editor: Editor): { swallow: boolean } {
    const state = { swallow: true };
    editor.registerPlugin(
      new Plugin({ props: { handlePaste: () => state.swallow, handleDrop: () => state.swallow } }),
      (plugin, plugins) => [plugin, ...plugins],
    );
    return state;
  }

  it("a later plain-text paste pastes its own text, not the paste taken before", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("", ledger);
    const first = swallowFirst(to);
    to.view.pasteHTML(html, pasteEvent());
    first.swallow = false;
    to.view.pasteText("x", pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("x");
  });

  // A clipboard with neither text nor HTML (only a picture file) is never parsed, so this paste's
  // handlers run without a parse in between.
  it("a later paste with no text or HTML brings nothing, not the paste taken before", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("", ledger);
    const first = swallowFirst(to);
    to.view.pasteHTML(html, pasteEvent());
    first.swallow = false;
    to.view.pasteText("", pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("");
  });

  it("a later drag within the field moves its own text, not the paste taken before", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("ab", ledger);
    const first = swallowFirst(to);
    to.view.pasteHTML(html, pasteEvent());
    first.swallow = false;
    select(to, 1, 2);
    to.view.dragging = { slice: to.state.selection.content(), move: true };
    to.view.posAtCoords = () => ({ pos: 3, inside: -1 });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: { getData: () => "", files: [] },
    });
    to.view.dom.dispatchEvent(drop);
    await settle();
    expect(getFieldHtml(to)).toBe("ba");
  });
});

describe("a paste whose parsing failed half-way is never replayed", () => {
  /**
   * A plugin after the carrier check whose `transformPastedHTML` throws once: the check has cleaned
   * the HTML, and ProseMirror never finishes the parse (no `transformPasted`, no paste handler).
   */
  function failOnce(editor: Editor): void {
    let failed = false;
    editor.registerPlugin(
      new Plugin({
        props: {
          transformPastedHTML: (html) => {
            if (failed) return html;
            failed = true;
            throw new Error("parse failed");
          },
        },
      }),
    );
  }

  it("a later plain-text paste pastes its own text", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("", ledger);
    failOnce(to);
    expect(() => to.view.pasteHTML(html, pasteEvent())).toThrow("parse failed");
    to.view.pasteText("x", pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("x");
  });

  it("a later drag within the field moves its own text", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("ab", ledger);
    failOnce(to);
    expect(() => to.view.pasteHTML(html, pasteEvent())).toThrow("parse failed");
    select(to, 1, 2);
    to.view.dragging = { slice: to.state.selection.content(), move: true };
    to.view.posAtCoords = () => ({ pos: 3, inside: -1 });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: { getData: () => "", files: [] },
    });
    to.view.dom.dispatchEvent(drop);
    await settle();
    expect(getFieldHtml(to)).toBe("ba");
  });

  it("the next paste of the same copy is still checked and keeps its target", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("", ledger);
    failOnce(to);
    expect(() => to.view.pasteHTML(html, pasteEvent())).toThrow("parse failed");
    to.view.pasteHTML(html, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe(TEL);
  });
});

/**
 * Fail-safe: the check pairs a waiting paste with the very slice it parsed. A plugin after it that
 * returns a new slice from `transformPasted` turns the ledger check off, so a stored tel: link
 * pastes under the strict rules (see the note at the extension list in `editor.ts`).
 */
describe("a later plugin that replaces the pasted slice", () => {
  it("turns the ledger check off: the paste keeps only what any paste may keep", async () => {
    const ledger = memoryLedger();
    const html = copyRange(make(`${TEL} me`, ledger), 1, 5);
    const to = make("", ledger);
    to.registerPlugin(
      new Plugin({
        props: {
          transformPasted: (slice) => new Slice(slice.content, slice.openStart, slice.openEnd),
        },
      }),
    );
    to.view.pasteHTML(html, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("call");
    expect(ledger.asked).toEqual([]);
  });
});

describe("the editor and the ledger agree on the limits", () => {
  /** A `pub const NAME: usize = …;` of the Rust ledger, a product of integers such as `64 * 1024`. */
  function rustLimit(name: string): number {
    const match = new RegExp(`pub const ${name}: usize = ([\\d\\s*_]+);`).exec(ledgerRust);
    expect(match, `${name} in carriers.rs`).not.toBeNull();
    const factors = (match?.[1] ?? "").split("*").map((f) => Number(f.replace(/[\s_]/g, "")));
    for (const f of factors) {
      expect(Number.isSafeInteger(f) && f > 0, `${name}: factors ${String(factors)}`).toBe(true);
    }
    return factors.reduce((product, f) => product * f, 1);
  }

  it("carriers per call", () => {
    expect(LEDGER_BATCH).toBe(rustLimit("MAX_BATCH"));
  });

  // The editor counts UTF-16 units and Rust counts bytes: the same for a carrier, which is base64.
  it("the longest carrier", () => {
    expect(LEDGER_CARRIER_MAX).toBe(rustLimit("MAX_CARRIER_LEN"));
  });
});
