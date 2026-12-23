/** LAST-KEYSTROKE (findings 51, 60): the Edit Note sheet saves a tag still being typed. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { EditNoteSheet } from "./EditNoteSheet";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(() => {
  clearMocks();
});

/** The open sheet of a note tagged `old`, with `text` typed in its tag field. */
async function setUp(text: string) {
  const notesUpdate = vi.fn(commands.notesUpdate);
  const notesGet: typeof commands.notesGet = async (id) => {
    const r = await commands.notesGet(id);
    return r.status === "ok" && r.data ? { ...r, data: { ...r.data, tags: ["old"] } } : r;
  };
  const onClose = vi.fn();
  renderThemed(
    <EditNoteSheet
      noteId={1_790_000_000_000}
      api={{ ...commands, notesGet, notesUpdate }}
      onClose={onClose}
    />,
  );
  await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
  await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), text);
  return { notesUpdate, onClose };
}

describe("a tag still being typed in the Edit Note sheet", { timeout: 30_000 }, () => {
  it.each([
    ["a new tag (nothing suggested)", "zzverbs"],
    ["the start of an existing tag (suggestions listed)", "bio"],
  ])("Ctrl+Enter saves %s as the only change", async (_, tag) => {
    const { notesUpdate, onClose } = await setUp(tag);
    if (tag === "bio") expect(await screen.findAllByRole("option")).not.toHaveLength(0);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(notesUpdate.mock.calls[0]?.[0].tags).toEqual(["old", tag]);
  });

  it("a tag the note already has is no change: the sheet closes without a save", async () => {
    const { notesUpdate, onClose } = await setUp("old");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(notesUpdate).not.toHaveBeenCalled();
  });

  it("closing the window asks about it", async () => {
    await setUp("zzverbs");
    await waitFor(() => {
      expect(win.listeners).toBe(1);
    });
    act(() => {
      win.requestClose();
    });
    expect(
      await screen.findByRole("alertdialog", { name: "Discard your changes?" }),
    ).toBeInTheDocument();
    expect(win.closed).toBe(false);
  });
});
