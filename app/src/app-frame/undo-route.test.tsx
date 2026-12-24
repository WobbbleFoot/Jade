/**
 * UNDO-ROUTE: Undo and Redo belong to the editor with the focus, whichever way they come: the
 * menu (on Linux and macOS it takes the key before the page does), the palette, or the page's own
 * key. Real field editors, the real mask editor and the real collection fallback; the browser's own
 * undo is a mock, since it is shared by all fields and must not be asked for these.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import type { ReactNode } from "react";
import { renderThemed } from "../design/testing";
import { createFieldEditor, getFieldHtml } from "../features/editor/engine";
import { OcclusionEditor } from "../features/editor/occlusion/OcclusionEditor";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform/bus";
import type { Occlusion } from "../ipc/bindings";
import { SecondaryWindow } from "./SecondaryWindow";
import { CommandBusContext } from "./useActionHandlers";

const editUndo = vi.fn<(action: "undo" | "redo") => boolean>();
let bus: CommandBus;
let calls: string[];
let cleanups: (() => void)[];
// jsdom has no `isContentEditable`; this is the browser's rule.
const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "isContentEditable");

beforeEach(() => {
  calls = [];
  cleanups = [];
  editUndo.mockReset().mockReturnValue(true);
  bus = createCommandBus({ editUndo, platform: "linux" });
  mockIPC((cmd) => {
    calls.push(cmd);
    if (cmd === "collection_undo_status") return { undo: "addNote", redo: "addNote" };
    if (cmd === "collection_undo" || cmd === "collection_redo")
      return { output: null, op: "addNote", changes: { card: true, mtime: true } };
    return null;
  });
  // jsdom lays nothing out; undo scrolls to the caret.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[contenteditable="true"]') !== null;
    },
  });
});
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  if (own) Object.defineProperty(HTMLElement.prototype, "isContentEditable", own);
  else Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable");
  document.body.replaceChildren();
  clearMocks();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
const undid = () => calls.filter((c) => c === "collection_undo" || c === "collection_redo");

/** The keyboard layer of `platform`, as `installCommandBus` sets it up. */
function keys(platform: "linux" | "mac" | "win") {
  const nativeMenu = platform !== "win";
  cleanups.push(installKeyboardShortcuts(bus, window, { platform, nativeMenu }));
}

/** The Add window's frame, with its fallback to the collection's undo. */
function inAdd(ui: ReactNode) {
  return renderThemed(
    <QueryClientProvider client={new QueryClient()}>
      <CommandBusContext value={bus}>
        <SecondaryWindow kind="add">{ui}</SecondaryWindow>
      </CommandBusContext>
    </QueryClientProvider>,
  );
}

function field(html: string): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = createFieldEditor({ element, html });
  cleanups.push(() => {
    editor.destroy();
  });
  return editor;
}
/** Empties the field as a cut does: with a change of the editor's own. */
const cut = (editor: Editor) => editor.chain().selectAll().deleteSelection().run();

describe("a rich field with the focus", () => {
  it.each(["menu", "palette"] as const)("the %s's undo and redo are its own", (source) => {
    inAdd(null);
    const front = field("front");
    const back = field("back");
    cut(front);
    cut(back);
    back.view.dom.focus();
    expect(bus.dispatch("undo", source)).toBe(true);
    expect([front, back].map(getFieldHtml)).toEqual(["", "back"]);
    expect(bus.dispatch("redo", source)).toBe(true);
    expect([front, back].map(getFieldHtml)).toEqual(["", ""]);
    expect(editUndo).not.toHaveBeenCalled();
  });

  it("one menu undo is one step, also where the keyboard layer reads the keys", () => {
    keys("win");
    const back = field("one");
    cut(back);
    back.view.dispatch(back.state.tr.insertText("two").setMeta("addToHistory", true));
    back.view.dom.focus();
    const steps: string[] = [];
    back.on("update", () => steps.push(getFieldHtml(back)));
    bus.dispatch("undo", "menu");
    expect(steps).toHaveLength(1);
  });

  it("with nothing left to undo it still takes the action: nothing else is undone", async () => {
    inAdd(null);
    const back = field("back");
    back.view.dom.focus();
    for (const action of ["undo", "redo"] as const) expect(bus.dispatch(action, "menu")).toBe(true);
    await settle();
    expect(editUndo).not.toHaveBeenCalled();
    expect(undid()).toEqual([]);
  });

  it("the page's own key does the same (Windows, which has no native menu)", async () => {
    inAdd(null);
    keys("win");
    const front = field("front");
    const back = field("back");
    cut(front);
    cut(back);
    const z = { key: "z", code: "KeyZ", keyCode: 90, ctrlKey: true };
    expect(fireEvent.keyDown(back.view.dom, z)).toBe(false);
    expect([front, back].map(getFieldHtml)).toEqual(["", "back"]);
    // Nothing left: taken all the same, or the webview would run its own undo.
    expect(fireEvent.keyDown(back.view.dom, z)).toBe(false);
    expect([front, back].map(getFieldHtml)).toEqual(["", "back"]);
    expect(fireEvent.keyDown(back.view.dom, { ...z, key: "y", code: "KeyY", keyCode: 89 })).toBe(
      false,
    );
    expect([front, back].map(getFieldHtml)).toEqual(["", ""]);
    await settle();
    expect(editUndo).not.toHaveBeenCalled();
    expect(undid()).toEqual([]);
  });

  it("an editor without a history of its own (the HTML view) keeps the browser's undo", () => {
    const source = document.createElement("div");
    source.setAttribute("contenteditable", "true"); // jsdom doesn't reflect the property
    source.tabIndex = 0;
    document.body.append(source);
    source.focus();
    expect(bus.dispatch("undo", "menu")).toBe(true);
    expect(editUndo).toHaveBeenCalledExactlyOnceWith("undo");
  });
});

describe("the mask editor", () => {
  const two: Occlusion[] = [
    { ordinal: 1, shapes: [{ rect: { left: 0.1, top: 0.1, width: 0.2, height: 0.2 } }] },
    { ordinal: 2, shapes: [{ ellipse: { left: 0.6, top: 0.6, rx: 0.1, ry: 0.1 } }] },
  ];
  const editor = (
    <>
      <OcclusionEditor
        imageSrc="/x.png"
        initial={two}
        occludeInactive
        onOccludeInactiveChange={() => undefined}
        onChange={() => undefined}
      />
      <input aria-label="Header" />
      <button type="button">Outside</button>
    </>
  );
  const masks = () => screen.queryAllByRole("button", { name: /, group \d/ }).length;
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const focus = (el: HTMLElement) => {
    act(() => {
      el.focus();
    });
  };
  const add = () => {
    focus(button("Add Rectangle"));
    fireEvent.click(button("Add Rectangle"));
  };
  const dispatch = (action: "undo" | "redo") => {
    let taken = false;
    act(() => {
      taken = bus.dispatch(action, "menu");
    });
    return taken;
  };

  it("takes the menu's undo and redo, on a mask, on its buttons and with the focus gone", async () => {
    inAdd(editor);
    add();
    add();
    expect(masks()).toBe(4);
    expect(dispatch("undo")).toBe(true);
    expect(masks()).toBe(3);
    dispatch("redo");
    expect(masks()).toBe(4);
    focus(button(/, group 1,/));
    dispatch("undo");
    expect(masks()).toBe(3);
    // macOS gives a clicked button no focus, and a removed mask leaves it on the page.
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    dispatch("undo");
    expect(masks()).toBe(2);
    dispatch("undo");
    expect(masks()).toBe(2);
    await settle();
    expect(undid()).toEqual([]);
  });

  /** A press on something that takes no focus: what had it loses it. */
  const pressBlank = (at: HTMLElement) => {
    fireEvent.pointerDown(at);
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
  };

  it("keeps undo after a press on the blank space beside it", async () => {
    inAdd(
      <>
        <div data-testid="margin">Tags</div>
        {editor}
      </>,
    );
    add();
    add();
    pressBlank(screen.getByTestId("margin"));
    dispatch("undo");
    expect(masks()).toBe(3);
    await settle();
    expect(undid()).toEqual([]);
  });

  it("keeps undo after a press on the blank space of the Edit Masks sheet, which takes the focus", () => {
    renderThemed(
      <CommandBusContext value={bus}>
        <div role="dialog" aria-label="Edit Masks" tabIndex={-1}>
          <div role="region" aria-label="Scrolls">
            {editor}
          </div>
        </div>
      </CommandBusContext>,
    );
    const scroller = screen.getByRole("region");
    scroller.tabIndex = 0;
    add();
    add();
    const sheet = screen.getByRole("dialog");
    pressBlank(sheet);
    focus(sheet);
    expect(dispatch("undo")).toBe(true);
    expect(masks()).toBe(3);
    pressBlank(scroller);
    focus(scroller);
    expect(dispatch("undo")).toBe(true);
    expect(masks()).toBe(2);
  });

  it("gives undo up to a question in front that takes the focus itself", () => {
    inAdd(editor);
    add();
    const question = document.createElement("div");
    question.setAttribute("role", "alertdialog");
    question.tabIndex = -1;
    document.body.append(question);
    focus(question);
    expect(dispatch("undo")).toBe(false);
    expect(masks()).toBe(3);
  });

  it("has undo back after a question in front, also when the focus can't return to the mask", async () => {
    inAdd(editor);
    add();
    focus(button(/, group 1,/));
    const question = document.createElement("div");
    question.setAttribute("role", "alertdialog");
    const keep = question.appendChild(document.createElement("button"));
    document.body.append(question);
    fireEvent.pointerDown(keep);
    focus(keep);
    expect(dispatch("undo")).toBe(false);
    expect(masks()).toBe(3);
    act(() => {
      question.remove();
    });
    expect(document.body).toHaveFocus();
    expect(dispatch("undo")).toBe(true);
    expect(masks()).toBe(2);
    await settle();
    expect(undid()).toEqual([]);
  });

  it("a page key undoes one step (Windows)", async () => {
    inAdd(editor);
    keys("win");
    add();
    add();
    const z = { key: "z", code: "KeyZ", ctrlKey: true };
    fireEvent.keyDown(button("Add Rectangle"), z);
    expect(masks()).toBe(3);
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    fireEvent.keyDown(document.body, z);
    expect(masks()).toBe(2);
    await settle();
    expect(undid()).toEqual([]);
  });

  it("changes nothing while its note is being saved", () => {
    const { container } = inAdd(editor);
    add();
    container.setAttribute("inert", "");
    dispatch("undo");
    expect(masks()).toBe(3);
  });

  it("works in the Edit Masks sheet, and not under a dialog in front of it", () => {
    renderThemed(
      <CommandBusContext value={bus}>
        <div role="dialog" aria-label="Edit Masks">
          {editor}
        </div>
      </CommandBusContext>,
    );
    add();
    expect(dispatch("undo")).toBe(true);
    expect(masks()).toBe(2);
    dispatch("redo");
    const question = document.createElement("div");
    question.setAttribute("role", "alertdialog");
    const keep = question.appendChild(document.createElement("button"));
    document.body.append(question);
    focus(keep);
    expect(dispatch("undo")).toBe(false);
    expect(masks()).toBe(3);
  });

  it("a text field in it or beside it keeps its own undo, and beside it the collection has it", async () => {
    inAdd(editor);
    add();
    focus(screen.getByRole("textbox", { name: "Header" }));
    editUndo.mockReturnValue(false); // nothing typed
    dispatch("undo");
    await settle();
    expect(undid()).toEqual([]);
    expect(masks()).toBe(3);
    focus(button("Outside"));
    dispatch("undo");
    await waitFor(() => {
      expect(undid()).toEqual(["collection_undo"]);
    });
    expect(masks()).toBe(3);
  });
});
