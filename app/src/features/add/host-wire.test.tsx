/** HOST-WIRE: Add's History opens the note it names, and Show Duplicates opens Browse on them. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import App from "../../App";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { askedSearch, openBrowseOn } from "../../platform";
import { AddWindow } from "./AddWindow";
import { type AddApi, duplicatesSearch } from "./api";

const LOAD = { timeout: 15_000 };
let store: MockStore;

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  cleanup();
  act(() => {
    toast.dismiss();
  });
  vi.restoreAllMocks();
  clearMocks();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function renderAdd(over: Partial<AddApi> = {}) {
  renderThemed(
    <>
      <AddWindow api={{ ...commands, ...over }} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
}
async function type(box: HTMLElement, text: string) {
  const { editor } = box as HTMLElement & { editor?: Editor };
  if (!editor) throw new Error("no editor");
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}
const front = () => screen.findByRole("textbox", { name: "Front" }, LOAD);
const browseField = () => screen.findByRole("combobox", { name: "Search cards" }, LOAD);

describe("History", { timeout: 40_000 }, () => {
  it("opens the note in the Edit sheet; Ctrl+Enter there saves it and adds nothing", async () => {
    const add = vi.fn(commands.notesAdd);
    renderAdd({ notesAdd: add });
    await type(await front(), "la casa");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    // The toast still offers Undo.
    expect(await screen.findByRole("button", { name: "Undo" }, LOAD)).toBeInTheDocument();
    const id = store.notes.at(-1)?.id;
    await type(await front(), "next note");

    await userEvent.click(screen.getByRole("button", { name: "History" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "la casa" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Note" }, LOAD);
    const box = await within(sheet).findByRole("textbox", { name: "Front" }, LOAD);
    expect(box).toHaveTextContent("la casa");
    await type(box, "la casa roja");
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Note" })).not.toBeInTheDocument();
    });
    expect(store.notes.find((n) => n.id === id)?.fields[0]).toBe("la casa roja");
    expect(add).toHaveBeenCalledTimes(1);
    expect(await front()).toHaveTextContent("next note");
  });
});

describe("Show Duplicates", { timeout: 40_000 }, () => {
  it("opens the Browse window on the duplicates", async () => {
    const open = vi.spyOn(commands, "windowsOpen");
    renderAdd();
    await type(await front(), "el perro");
    await userEvent.click(await screen.findByRole("button", { name: "Show Duplicates" }, LOAD));
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith("browse", null, false);
    });
    cleanup();

    window.history.replaceState(null, "", "/?window=browse");
    renderThemed(<App />);
    expect(await browseField()).toHaveValue('"dupe:1700000000001,el perro"');
    const grid = await screen.findByRole("grid", undefined, LOAD);
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    });
    // Taken: the next Browse window opens plain.
    expect(askedSearch()).toBeNull();
  });

  it("a Browse window open already takes the search at once", async () => {
    window.history.replaceState(null, "", "/?window=browse");
    renderThemed(<App />);
    expect(await browseField()).toHaveValue("");
    await openBrowseOn("tag:verbs");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage"));
    });
    await waitFor(async () => {
      expect(await browseField()).toHaveValue("tag:verbs");
    });
    expect(askedSearch()).toBeNull();
  });

  it("asked again for the search it opened on, after another search, Browse shows it again", async () => {
    await openBrowseOn("tag:verbs");
    window.history.replaceState(null, "", "/?window=browse");
    renderThemed(<App />);
    const field = await browseField();
    expect(field).toHaveValue("tag:verbs");
    await userEvent.clear(field);
    await userEvent.type(field, "perro{Enter}");
    expect(await browseField()).toHaveValue("perro");
    const search = vi.spyOn(commands, "browserSearchPage");
    await openBrowseOn("tag:verbs");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage"));
    });
    await waitFor(async () => {
      expect(await browseField()).toHaveValue("tag:verbs");
    });
    expect(search.mock.calls.at(-1)?.[0]).toBe("tag:verbs");
  });

  it("an inspector edit that can't be saved stays on screen when a search is asked for", async () => {
    window.history.replaceState(null, "", "/?window=browse");
    renderThemed(<App />);
    const grid = await screen.findByRole("grid", { name: "Cards" }, LOAD);
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    }, LOAD);
    const row = within(grid).getAllByRole("row")[1];
    if (!row) throw new Error("no row");
    await userEvent.click(row);
    vi.spyOn(commands, "notesUpdate").mockResolvedValue({
      status: "error",
      error: { kind: "Internal", message: "x" },
    });
    await type(await front(), "kept text");
    const failed = "The note couldn’t be saved. Your changes are still here.";
    expect(await screen.findByText(failed, undefined, LOAD)).toBeInTheDocument();
    await openBrowseOn("tag:verbs");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage"));
    });
    await waitFor(async () => {
      expect(await browseField()).toHaveValue("tag:verbs");
    });
    expect(await front()).toHaveTextContent("kept text");
    expect(screen.getByText(failed)).toBeInTheDocument();
  });

  it("says so when Browse can't open, and leaves no search behind", async () => {
    vi.spyOn(commands, "windowsOpen").mockResolvedValue({
      status: "error",
      error: { kind: "Internal", message: "x" },
    });
    renderAdd();
    await type(await front(), "el perro");
    await userEvent.click(await screen.findByRole("button", { name: "Show Duplicates" }, LOAD));
    expect((await screen.findAllByText("Couldn’t open Browse. Try again.")).length).toBeGreaterThan(
      0,
    );
    expect(askedSearch()).toBeNull();
  });

  it("writes the searches core's own test runs on a real collection", () => {
    // The same file: `add_window_duplicate_searches_find_their_note` (jade-core).
    const cases = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "../crates/core/tests/fixtures/add_duplicates_search.json"),
        "utf8",
      ),
    ) as { firstField: string; search: string }[];
    expect(cases.length).toBeGreaterThanOrEqual(6);
    for (const { firstField, search } of cases)
      expect(duplicatesSearch(42, firstField)).toBe(search.replace("$NTID", "42"));
  });
});
