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
const pickType = async (name: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
  await userEvent.click(await screen.findByRole("option", { name }));
};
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

  it.each(["error", "missing", "throw"] as const)(
    "a note type that can't be opened (%s) leaves the typed note on screen, and a close asks",
    async (how) => {
      let gone = false;
      renderAdd({
        notetypesGet: (id) => {
          if (!gone) return commands.notetypesGet(id);
          if (how === "throw") return Promise.reject(new Error("x"));
          return Promise.resolve(
            how === "missing"
              ? { status: "ok", data: null }
              : { status: "error", error: { kind: "Db", message: "x" } },
          );
        },
      });
      await type("Back", "the house");
      gone = true;
      await pickType("Cloze");
      expect((await screen.findAllByText(/couldn’t be opened/)).length).toBeGreaterThan(0);
      expect(await field("Back")).toHaveTextContent("the house");
      expect(screen.getByRole("combobox", { name: "Note type" })).toHaveValue("Basic");
      await held();
      await close();
      expect(await question()).toBeInTheDocument();
      expect(win.closed).toBe(false);
    },
  );

  it("a note that was added is not asked about when the next one can't load", async () => {
    let reads = 0;
    renderAdd({
      notetypesGet: (id) =>
        ++reads === 1
          ? commands.notetypesGet(id)
          : Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    });
    await type("Front", "una casa azul");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByRole("button", { name: "Try Again" }, { timeout: 10_000 });
    await close();
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });
});

describe("image occlusion notes", { timeout: 30_000 }, () => {
  const IO = 9;
  /** The Add window with Basic and an Image Occlusion type, `first` open. */
  async function renderWithOcclusion(first: "Basic" | "Image Occlusion", over = {}) {
    const [names, cloze, blank] = await Promise.all([
      commands.notetypesNames(),
      commands.notetypesGet(1_700_000_000_003),
      commands.notesNew(1_700_000_000_003),
    ]);
    if (names.status !== "ok" || cloze.status !== "ok" || !cloze.data || blank.status !== "ok")
      throw new Error("no fixture");
    const basic = names.data.filter((n) => n.name === "Basic");
    const nt: Notetype = {
      ...cloze.data,
      id: IO,
      name: "Image Occlusion",
      config: { ...cloze.data.config, originalStockKind: "imageOcclusion" },
    };
    const list = [{ id: IO, name: nt.name, useCount: 0 }, ...basic];
    renderAdd({
      notetypesNames: () =>
        Promise.resolve({ status: "ok", data: first === "Basic" ? list.reverse() : list }),
      // No remembered note type or deck: the first in the list opens.
      configGetJson: () => Promise.resolve({ status: "ok", data: null }),
      notetypesGet: (id) =>
        id === IO ? Promise.resolve({ status: "ok", data: nt }) : commands.notetypesGet(id),
      notesNew: (id) =>
        id === IO
          ? Promise.resolve({ status: "ok", data: { ...blank.data, notetypeId: IO } })
          : commands.notesNew(id),
      mediaAddFile: () => Promise.resolve({ status: "ok", data: "cat.png" }),
      ...over,
    });
  }
  const empty = () => screen.findByText("Add an image to start", {}, { timeout: 10_000 });
  const chooseImage = async () => {
    await userEvent.upload(
      screen.getByLabelText("Choose Image…", { selector: "input" }),
      new File([new Uint8Array([1])], "cat.png", { type: "image/png" }),
    );
    await waitFor(() => {
      expect(wouldLose()).toBe(true);
    });
  };

  it("text typed before the switch to Image Occlusion still asks", async () => {
    await renderWithOcclusion("Basic");
    await type("Back", "the house");
    await pickType("Image Occlusion");
    await empty();
    await held();
    await close();
    expect(await question()).toBeInTheDocument();
    expect(win.closed).toBe(false);
  });

  it("another note type asks while an image is there, every time, also with text carried along", async () => {
    await renderWithOcclusion("Basic");
    await type("Back", "the house");
    // Twice: the typed text stays unsaved throughout, and must not switch the question off.
    for (let round = 0; round < 2; round += 1) {
      await pickType("Image Occlusion");
      await empty();
      await chooseImage();
      await pickType("Basic");
      await userEvent.click(within(await question()).getByRole("button", { name: "Keep Editing" }));
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).toBeNull();
      });
      expect(screen.queryByText("Add an image to start")).toBeNull();
      expect(screen.getByRole("combobox", { name: "Note type" })).toHaveValue("Image Occlusion");
      await pickType("Basic");
      await userEvent.click(
        within(await question()).getByRole("button", { name: "Discard Changes" }),
      );
      // No field of the same name on the way back: the text takes the first one.
      expect(await field("Front")).toHaveTextContent("the house");
    }
  });

  it("another note type doesn't ask while only text would go along", async () => {
    await renderWithOcclusion("Basic");
    await type("Back", "the house");
    await pickType("Image Occlusion");
    await empty();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each([true, false])("a close during the save waits (saved: %s)", async (ok) => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const real = commands.notesAddImageOcclusion;
    const add = vi.spyOn(commands, "notesAddImageOcclusion").mockImplementation(async (...args) => {
      await gate;
      return ok ? real(...args) : { status: "error", error: { kind: "Db", message: "x" } };
    });
    await renderWithOcclusion("Image Occlusion");
    await empty();
    await chooseImage();
    await held();
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    await close();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(win.closed).toBe(false);
    act(finish);
    if (ok) {
      await waitFor(() => {
        expect(win.closed).toBe(true);
      });
    } else {
      expect(await question()).toBeInTheDocument();
      expect(win.closed).toBe(false);
    }
    add.mockRestore();
  });
});
