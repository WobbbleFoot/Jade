/** LAST-KEYSTROKE (findings 51, 60): a tag still being typed is added with the note. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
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
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const front = () =>
  screen.findByRole<HTMLElement & { editor?: Editor }>(
    "textbox",
    { name: "Front" },
    { timeout: 10_000 },
  );
const tags = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Tags" });
const chips = () =>
  [...document.querySelectorAll<HTMLElement>("[data-token]")].map((c) => c.dataset["token"]);

/** The Add window with a typed note, and `notes_add` as core saw it. */
async function setUp(over: Partial<AddApi> = {}) {
  const notesAdd = vi.fn(commands.notesAdd);
  renderThemed(
    <>
      <AddWindow api={{ ...commands, notesAdd, ...over }} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
  const box = await front();
  await act(async () => {
    box.editor?.chain().focus().selectAll().insertContent("casa").run();
    await Promise.resolve();
  });
  return notesAdd;
}

describe("a tag still being typed in Add", { timeout: 30_000 }, () => {
  it.each([
    ["a new tag (nothing suggested)", "zzverbs"],
    ["the start of an existing tag (suggestions listed)", "bio"],
  ])("Ctrl+Enter adds the note with %s", async (_, tag) => {
    const notesAdd = await setUp();
    await userEvent.type(tags(), tag);
    if (tag === "bio") expect(await screen.findAllByRole("option")).not.toHaveLength(0);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(notesAdd).toHaveBeenCalledOnce();
    });
    expect(notesAdd.mock.calls[0]?.[0].tags).toEqual([tag]);
    // Tags stay for the next note, this one too; nothing is left half-typed.
    await waitFor(async () => {
      expect(await front()).toHaveTextContent("");
      expect(chips()).toEqual([tag]);
    });
    expect(tags()).toHaveValue("");
  });

  it("goes along once with the tags already there, and a second one isn't added twice", async () => {
    const notesAdd = await setUp();
    await userEvent.type(tags(), "one two");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(notesAdd).toHaveBeenCalledOnce();
    });
    expect(notesAdd.mock.calls[0]?.[0].tags).toEqual(["one", "two"]);
  });

  it("stays on screen when the note can't be added", async () => {
    const notesAdd = vi.fn<typeof commands.notesAdd>(() =>
      Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    );
    await setUp({ notesAdd });
    await userEvent.type(tags(), "bio");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(notesAdd).toHaveBeenCalledOnce();
    });
    expect(notesAdd.mock.calls[0]?.[0].tags).toEqual(["bio"]);
    expect(tags()).toHaveValue("bio");
    expect(chips()).toEqual([]);
    // By text: the open suggestion list hides the rest of the page from role queries.
    expect(screen.getByText("casa")).toBeInTheDocument();
  });
});
