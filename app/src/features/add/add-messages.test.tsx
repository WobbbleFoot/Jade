// The Add window's messages stay clear of its Add button: the room its bar reports for them.
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FakeResizeObserver } from "../../design/primitives/test-resize-observer";
import { TOAST_ROOM } from "../../design/primitives/toast-room";
import { renderThemed } from "../../design/testing";
import { commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
  FakeResizeObserver.all = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  clearMocks();
});

const CLOZE_ID = 1_700_000_000_003;
const IO_ID = 1_700_000_000_099;
const rootStyle = document.documentElement.style;
const room = () => rootStyle.getPropertyValue(TOAST_ROOM);

/** The bar that holds Add, once the window has its note type and decks. */
async function addBar(): Promise<HTMLElement> {
  const add = await screen.findByRole("button", { name: "Add" }, { timeout: 10_000 });
  const bar = add.parentElement;
  if (!bar) throw new Error("Add has no bar");
  return bar;
}

/** The mock's note types and the stock Image Occlusion one, as core reports it. */
async function withOcclusion(): Promise<AddApi> {
  const cloze = await commands.notetypesGet(CLOZE_ID);
  if (cloze.status !== "ok" || !cloze.data) throw new Error("no cloze fixture");
  const io: Notetype = {
    ...cloze.data,
    id: IO_ID,
    name: "Image Occlusion",
    config: { ...cloze.data.config, originalStockKind: "imageOcclusion" },
  };
  return {
    ...commands,
    notetypesNames: async () => {
      const names = await commands.notetypesNames();
      if (names.status !== "ok") return names;
      return { ...names, data: [...names.data, { id: IO_ID, name: io.name, useCount: 0 }] };
    },
    notetypesGet: (id) =>
      id === IO_ID ? Promise.resolve({ status: "ok", data: io }) : commands.notetypesGet(id),
    notesNew: async (id) => {
      const note = await commands.notesNew(id === IO_ID ? CLOZE_ID : id);
      return note.status === "ok" ? { ...note, data: { ...note.data, notetypeId: id } } : note;
    },
  };
}

const pickType = async (name: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
  await userEvent.click(await screen.findByRole("option", { name }));
};

describe("the room the Add window keeps for its bar", { timeout: 30_000 }, () => {
  it("is the bar's height, stays while the preview opens and closes, and goes with the window", async () => {
    const { unmount } = renderThemed(<AddWindow />);
    const bar = await addBar();
    expect(room()).toBe("");
    act(() => {
      FakeResizeObserver.report(bar, 57);
    });
    expect(room()).toBe("57px");
    const set = vi.spyOn(rootStyle, "setProperty");
    const remove = vi.spyOn(rootStyle, "removeProperty");
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("complementary", { name: "Preview" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide Preview" }));
    expect(screen.queryByRole("complementary", { name: "Preview" })).not.toBeInTheDocument();
    expect(await addBar()).toBe(bar);
    expect(set.mock.calls.filter(([name]) => name === TOAST_ROOM)).toEqual([]);
    expect(remove.mock.calls.filter(([name]) => name === TOAST_ROOM)).toEqual([]);
    set.mockRestore();
    remove.mockRestore();
    // A larger text size.
    act(() => {
      FakeResizeObserver.report(bar, 65.5);
    });
    expect(room()).toBe("65.5px");
    unmount();
    expect(room()).toBe("");
    expect(FakeResizeObserver.watching(bar)).toBe(0);
  });

  it("goes with image occlusion, which has no bar, and comes back with the other note types", async () => {
    const { unmount } = renderThemed(<AddWindow api={await withOcclusion()} />);
    FakeResizeObserver.report(await addBar(), 57);
    expect(room()).toBe("57px");
    await pickType("Image Occlusion");
    expect(
      await screen.findByText("Add an image to start", {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument();
    expect(room()).toBe("");
    await pickType("Basic");
    FakeResizeObserver.report(await addBar(), 57);
    expect(room()).toBe("57px");
    unmount();
    expect(room()).toBe("");
  });
});
