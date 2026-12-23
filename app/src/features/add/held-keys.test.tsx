/** ASK-FOLLOWUP: keys pressed while a note is being added go into the next one, none is lost. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";
import { holdKeys } from "./held-keys";

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

type Box = HTMLElement & { editor?: Editor };
const box = (name: string) => screen.getByRole<Box>("textbox", { name });
const text = () => ["Front", "Back"].map((name) => box(name).textContent);
/** A key as the browser sends it to the focused field: jsdom inserts nothing itself. */
function press(key: string) {
  const el = document.activeElement ?? document.body;
  if (!fireEvent.keyDown(el, { key })) return;
  if (key.length !== 1 || !fireEvent.keyPress(el, { key, charCode: key.charCodeAt(0) })) return;
  const event = new InputEvent("beforeinput", {
    inputType: "insertText",
    data: key,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    el.dispatchEvent(event);
  });
}

/** Add open with both fields typed, focus in Back, and an add that waits for `finish`. */
async function adding(over: Partial<AddApi> = {}) {
  let finish: (worked: boolean) => void = () => undefined;
  const notesAdd = vi.fn<AddApi["notesAdd"]>(async (...args) => {
    const worked = await new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    return worked
      ? commands.notesAdd(...args)
      : { status: "error", error: { kind: "Db", message: "x" } };
  });
  renderThemed(<AddWindow api={{ ...commands, notesAdd, ...over }} />);
  await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
  for (const [name, value] of [
    ["Front", "la casa"],
    ["Back", "the house"],
  ] as const)
    act(() => {
      box(name).editor?.chain().focus().selectAll().insertContent(value).run();
    });
  act(() => {
    box("Back").focus();
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });
  const addNow = () => {
    fireEvent.keyDown(box("Back"), { key: "Enter", ctrlKey: true });
  };
  addNow();
  await waitFor(() => {
    expect(notesAdd).toHaveBeenCalledOnce();
  });
  return {
    notesAdd,
    addNow,
    finish: (worked: boolean) =>
      act(async () => {
        finish(worked);
        await Promise.resolve();
      }),
  };
}

describe("typing while a note is being added", { timeout: 30_000 }, () => {
  it("goes into the next note's first field; focus never leaves the fields meanwhile", async () => {
    const w = await adding();
    const field = box("Back");
    for (const key of ["e", "l", "x", "Backspace", " ", "<", "p"]) press(key);
    expect(field).toHaveFocus();
    // The note being added is not touched.
    expect(text()).toEqual(["la casa", "the house"]);
    await w.finish(true);
    await waitFor(() => {
      expect(text()).toEqual(["el <p", ""]);
    });
    expect(box("Front")).toHaveFocus();
    expect(w.notesAdd.mock.calls[0]?.[0].fields).toEqual(["la casa", "the house"]);
    // The hold is over: a key reaches the field again.
    expect(fireEvent.keyDown(box("Front"), { key: "a" })).toBe(true);
  });

  it("goes in at the caret when the note could not be added", async () => {
    const w = await adding();
    act(() => {
      box("Back").editor?.commands.setTextSelection(4);
    });
    for (const key of ["b", "i", "g", " "]) press(key);
    await w.finish(false);
    await waitFor(() => {
      expect(text()).toEqual(["la casa", "thebig  house"]);
    });
    expect(box("Back")).toHaveFocus();
  });

  it("a paste goes along as text, and Ctrl+Enter again adds nothing twice", async () => {
    const w = await adding();
    fireEvent.paste(box("Back"), {
      clipboardData: { files: [], types: ["text/plain"], getData: () => "el agua" },
    });
    w.addNow();
    await w.finish(true);
    await waitFor(() => {
      expect(text()).toEqual(["el agua", ""]);
    });
    expect(w.notesAdd).toHaveBeenCalledOnce();
  });

  it("typed text counts as unsaved in the new note", async () => {
    const w = await adding();
    press("x");
    await w.finish(true);
    await waitFor(() => {
      expect(text()).toEqual(["x", ""]);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
  });
});

describe("holdKeys", () => {
  it("fills a plain text field at its caret, and leaves other fields and Ctrl keys alone", () => {
    const root = document.createElement("div");
    const outside = document.createElement("input");
    const area = document.createElement("textarea");
    root.append(area);
    document.body.append(root, outside);
    const onInput = vi.fn();
    area.addEventListener("input", onInput);
    area.value = "ac";
    area.focus();
    area.setSelectionRange(1, 1);
    const keys = holdKeys(root);
    press("b");
    expect(fireEvent.keyDown(area, { key: "p", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(area, { key: "Enter" })).toBe(false);
    expect(fireEvent.keyDown(outside, { key: "Enter" })).toBe(true);
    expect(area.value).toBe("ac");
    keys.release();
    expect(area.value).toBe("abc");
    expect(area.selectionStart).toBe(2);
    expect(onInput).toHaveBeenCalledOnce();
    expect(fireEvent.keyDown(area, { key: "Enter" })).toBe(true);
    root.remove();
    outside.remove();
  });

  it("drop puts nothing anywhere", () => {
    const root = document.createElement("div");
    const area = document.createElement("textarea");
    root.append(area);
    document.body.append(root);
    area.focus();
    const keys = holdKeys(root);
    press("b");
    keys.drop();
    expect(area.value).toBe("");
    root.remove();
  });
});
