/** ASK-FOLLOWUP: what is typed while a note is being added is in the next one, none of it is lost. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

let win: FakeWindow;
let store: MockStore;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  win = fakeWindow();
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
/** Types at the end of a field, as a user, an input method or a paste would. */
const append = (name: string, more: string) => {
  act(() => {
    box(name).editor?.chain().focus("end").insertContent(more).run();
  });
};
const tagField = () => screen.getByRole("combobox", { name: "Tags" });

/** Add with "la casa" / "the house" sent, and an add that waits for `finish`. */
async function adding(over: Partial<AddApi> = {}, before?: () => Promise<void>) {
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
  append("Front", "la casa");
  append("Back", "the house");
  await before?.();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });
  fireEvent.keyDown(box("Back"), { key: "Enter", ctrlKey: true });
  await waitFor(() => {
    expect(notesAdd).toHaveBeenCalledOnce();
  });
  return (worked: boolean) =>
    act(async () => {
      finish(worked);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
}
const added = () => store.notes.at(-1)?.fields;

describe("typed while a note is being added", { timeout: 30_000 }, () => {
  it("each field keeps what was typed in it for the next note; the added one has none of it", async () => {
    const finish = await adding();
    append("Front", "el agua");
    append("Back", "the water");
    await finish(true);
    expect(text()).toEqual(["el agua", "the water"]);
    expect(added()).toEqual(["la casa", "the house"]);
    expect(box("Front")).toHaveFocus();
  });

  it("a new line and a changed word stay as they were typed", async () => {
    const finish = await adding();
    append("Front", "<p>uno</p><p>dos</p>");
    act(() => {
      box("Back").editor?.chain().focus().selectAll().insertContent("a house").run();
    });
    await finish(true);
    expect(text()).toEqual(["unodos", "a house"]);
    expect(box("Front").querySelectorAll("p, br").length).toBeGreaterThan(1);
  });

  it("a pinned field goes on from its text", async () => {
    const finish = await adding({}, async () => {
      await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
    });
    append("Back", " too");
    await finish(true);
    expect(text()).toEqual(["", "the house too"]);
  });

  it("nothing typed: the next note is blank", async () => {
    const finish = await adding();
    await finish(true);
    expect(text()).toEqual(["", ""]);
  });

  it("the note couldn't be added: all of it stays where it is", async () => {
    const finish = await adding();
    append("Back", " too");
    await userEvent.type(tagField(), "verb");
    await finish(false);
    expect(text()).toEqual(["la casa", "the house too"]);
    expect(tagField()).toHaveValue("verb");
    expect(tagField()).toHaveFocus();
  });

  it("a half-typed tag is one of the next note's", async () => {
    const finish = await adding();
    await userEvent.type(tagField(), "verb");
    await finish(true);
    expect(text()).toEqual(["", ""]);
    expect(within(document.body).getByRole("button", { name: /\bverb$/ })).toBeInTheDocument();
  });

  it.each(["loads", "can't load"])(
    "text being composed when the next note %s keeps its field until it is done, and survives",
    async (next) => {
      let reads = 0;
      const finish = await adding({
        notetypesGet: (id) =>
          ++reads === 1 || next === "loads"
            ? commands.notetypesGet(id)
            : Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
      });
      const field = box("Back");
      fireEvent.compositionStart(field);
      append("Back", "に");
      await finish(true);
      // Added, but nothing on screen moves under the input method.
      expect(added()).toEqual(["la casa", "the house"]);
      expect(box("Back")).toBe(field);
      expect(text()).toEqual(["la casa", "the houseに"]);
      append("Back", "ほん");
      fireEvent.compositionEnd(field);
      await waitFor(() => {
        expect(text()).toEqual(["", "にほん"]);
      });
      expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    },
  );

  it("closing the window meanwhile waits for the add, then asks about it", async () => {
    const finish = await adding();
    await waitFor(() => {
      expect(win.listeners).toBe(1);
    });
    append("Front", "el agua");
    await act(async () => {
      win.requestClose();
      await Promise.resolve();
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await finish(true);
    const question = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    expect(win.closed).toBe(false);
    await userEvent.click(within(question).getByRole("button", { name: "Keep Editing" }));
    expect(text()).toEqual(["el agua", ""]);
  });

  it("the next note can't load: what was typed stays, and is all that is added next", async () => {
    let reads = 0;
    const finish = await adding({
      notetypesGet: (id) =>
        ++reads === 1
          ? commands.notetypesGet(id)
          : Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    });
    append("Front", "el agua");
    await finish(true);
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    expect(text()).toEqual(["el agua", ""]);
  });
});
