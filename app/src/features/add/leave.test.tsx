/** ASK-BEFORE-LOSING #65: closing Add with a typed note asks first. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

let win: FakeWindow;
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
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const withApi = (over: Partial<AddApi>): AddApi => ({ ...commands, ...over });
function renderAdd(over: Partial<AddApi> = {}) {
  renderThemed(
    <>
      <AddWindow api={withApi(over)} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
}
const field = (name: string) =>
  screen.findByRole<HTMLElement & { editor?: Editor }>("textbox", { name }, { timeout: 10_000 });
async function type(name: string, text: string) {
  const { editor } = await field(name);
  if (!editor) throw new Error(`no editor for ${name}`);
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}
const close = async () => {
  await act(async () => {
    win.requestClose();
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};
const held = () =>
  waitFor(() => {
    expect(win.listeners).toBe(1);
  });
const question = () => screen.findByRole("alertdialog", { name: "Discard your changes?" });

describe("closing the Add window", { timeout: 30_000 }, () => {
  it("text in the second field only asks; Keep Editing keeps it; Discard closes", async () => {
    renderAdd();
    await type("Back", "the house");
    await held();
    await close();
    await userEvent.click(within(await question()).getByRole("button", { name: "Keep Editing" }));
    expect(win.closed).toBe(false);
    expect(await field("Back")).toHaveTextContent("the house");
    await close();
    await userEvent.click(
      within(await question()).getByRole("button", { name: "Discard Changes" }),
    );
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  // The real alert reports "closed" after every answer, Discard included.
  it("Escape is Keep Editing and drops a quit; Discard Changes doesn't", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    renderAdd();
    await type("Back", "the house");
    await held();
    await close();
    await question();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(cancelQuit).toHaveBeenCalledTimes(1);
    expect(win.closed).toBe(false);
    expect(await field("Back")).toHaveTextContent("the house");
    await close();
    await userEvent.click(
      within(await question()).getByRole("button", { name: "Discard Changes" }),
    );
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).toHaveBeenCalledTimes(1);
    cancelQuit.mockRestore();
  });

  it("nothing typed closes at once, also with a pin set or a tag added", async () => {
    renderAdd();
    await field("Front");
    await userEvent.click(screen.getByRole("button", { name: "Keep Front after adding" }));
    await userEvent.type(screen.getByRole("combobox", { name: /Tags/ }), "verbs{Enter}");
    expect(wouldLose()).toBe(false);
    await close();
    expect(win.closed).toBe(true);
  });

  it("after Add there is nothing to lose, though a pinned field keeps its text", async () => {
    renderAdd();
    await field("Front");
    await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
    await type("Front", "la casa nueva");
    await type("Back", "the new house");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(
      () => {
        expect(wouldLose()).toBe(false);
      },
      { timeout: 10_000 },
    );
    expect(await field("Back")).toHaveTextContent("the new house");
    await close();
    expect(win.closed).toBe(true);
  });

  it.each([true, false])("a close while the note is being added waits (added: %s)", async (ok) => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    renderAdd({
      notesAdd: async (...args) => {
        await gate;
        return ok
          ? commands.notesAdd(...args)
          : { status: "error", error: { kind: "Db", message: "x" } };
      },
    });
    await type("Front", "un gato negro");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await held();
    await close();
    expect(win.closed).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    act(finish);
    if (ok) {
      await waitFor(
        () => {
          expect(win.closed).toBe(true);
        },
        { timeout: 10_000 },
      );
      expect(screen.queryByRole("alertdialog")).toBeNull();
    } else {
      expect(await question()).toBeInTheDocument();
      expect(win.closed).toBe(false);
    }
  });

  it("Ctrl+Enter in the question doesn't add the note behind it", async () => {
    const add = vi.fn(commands.notesAdd);
    renderAdd({ notesAdd: add });
    await type("Front", "un perro");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await held();
    await close();
    fireEvent.keyDown(within(await question()).getByRole("button", { name: "Keep Editing" }), {
      key: "Enter",
      ctrlKey: true,
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(add).not.toHaveBeenCalled();
  });

  it("an image chosen for an image occlusion note asks", async () => {
    const base = await commands.notetypesGet(1_700_000_000_003);
    if (base.status !== "ok" || !base.data) throw new Error("no cloze fixture");
    const nt: Notetype = {
      ...base.data,
      id: 9,
      name: "Image Occlusion",
      config: { ...base.data.config, originalStockKind: "imageOcclusion" },
    };
    const blank = await commands.notesNew(1_700_000_000_003);
    if (blank.status !== "ok") throw new Error("no blank note");
    renderAdd({
      notetypesNames: () =>
        Promise.resolve({ status: "ok", data: [{ id: 9, name: nt.name, useCount: 0 }] }),
      notetypesGet: () => Promise.resolve({ status: "ok", data: nt }),
      notesNew: () => Promise.resolve({ status: "ok", data: { ...blank.data, notetypeId: 9 } }),
      mediaAddFile: () => Promise.resolve({ status: "ok", data: "cat.png" }),
    });
    await screen.findByText("Add an image to start", {}, { timeout: 10_000 });
    expect(wouldLose()).toBe(false);
    await userEvent.upload(
      screen.getByLabelText("Choose Image…", { selector: "input" }),
      new File([new Uint8Array([1])], "cat.png", { type: "image/png" }),
    );
    await held();
    await close();
    expect(await question()).toBeInTheDocument();
  });
});
