import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { setLocale } from "../../i18n";
import { commands, type OpOutput } from "../../ipc/bindings";
import { changes, type MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import shipped from "../../platform/features.json";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { findDeckId } from "./BulkActions";
import {
  DeckDialog,
  DueDialog,
  DuplicatesDialog,
  ForgetDialog,
  NotetypeDialog,
  ReplaceDialog,
  RepositionDialog,
  TagsDialog,
} from "./BulkDialogs";
import { ACTIONS } from "./actions-strings";
import { selectionIds, tagList, validDueDays } from "./bulk";
import { BROWSER_VIEW_KEY } from "./view-prefs";

// The build's feature switches (V1-HIDE-c): the shipped values unless a test turns sync on.
const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../../platform/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/features")>()),
  featureEnabled: (feature: "sync" | "plugins") => flags[feature],
}));

const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const op = <T,>(output: T) =>
  Promise.resolve({
    status: "ok" as const,
    data: {
      output,
      changes: changes("cards"),
      op: "updateCard",
      undoStep: 7,
    } as unknown as OpOutput<T>,
  });

/** Mock backend with spies on every bulk command. */
function spies() {
  const s = {
    browserSetDeck: vi.fn(() => op(2)),
    browserAddTags: vi.fn(() => op(2)),
    browserRemoveTags: vi.fn(() => op(2)),
    browserToggleMark: vi.fn(() => op(2)),
    schedulerSetFlag: vi.fn(() => op(2)),
    schedulerBuryOrSuspend: vi.fn(() => op(2)),
    schedulerSetDueDate: vi.fn(() => op(2)),
    schedulerReposition: vi.fn(() => op(2)),
    schedulerForget: vi.fn(() => op(2)),
    notesRemove: vi.fn(() => op(2)),
    collectionUndo: vi.fn(() => op(null)),
  };
  const api: BrowserApi = { ...commands, ...s };
  return { s, api };
}

/** Renders the Browser and selects the first two rows. */
async function withSelection(api: BrowserApi) {
  // Windows mount the toast viewport around the Browser (WindowPlaceholder / AppFrame).
  renderThemed(
    <>
      <Browser api={api} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
  const grid = await screen.findByRole("grid", { name: "Cards" });
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2);
  });
  const row = (i: number): HTMLElement => {
    const el = within(grid).getAllByRole("row")[i + 1];
    if (!el) throw new Error(`row ${String(i)} missing`);
    return el;
  };
  const user = userEvent.setup();
  await user.click(row(0));
  await waitFor(() => {
    expect(row(0)).toHaveAttribute("aria-selected", "true");
  });
  await user.keyboard("{Shift>}");
  await user.click(row(1));
  await user.keyboard("{/Shift}");
  await waitFor(() => {
    expect(screen.getAllByText("2 selected").length).toBeGreaterThan(0);
  });
  return grid;
}

let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
  act(() => {
    toast.dismiss();
  });
  clearMocks();
  // Browse remembers cards or notes: the next test starts on cards again.
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

// A-V1-HIDE-SCOPE: the Change Note Type dialog names a full sync only when the build has sync.
describe("Change Note Type and sync (V1-HIDE-c)", () => {
  /** Opens the dialog from Basic and picks "Basic (and reversed card)". */
  async function pickTarget() {
    const from = await commands.notetypesGet(1_700_000_000_001);
    if (from.status !== "ok") throw new Error("no Basic note type in the mock");
    renderThemed(
      <NotetypeDialog
        api={commands}
        open
        onClose={() => undefined}
        busy={false}
        from={from.data}
        onConfirm={() => undefined}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Change Note Type" });
    await userEvent.click(within(dialog).getByRole("combobox", { name: "New note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Basic (and reversed card)" }));
    await within(dialog).findByRole("heading", { name: "Card types" });
    return dialog;
  }

  it("doesn't mention a full sync when the build has no sync", async () => {
    const dialog = await pickTarget();
    expect(within(dialog).getByText("No cards will be deleted.")).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/sync/i);
  });

  it("says the change needs a full sync when the build has sync", async () => {
    flags.sync = true;
    const dialog = await pickTarget();
    expect(within(dialog).getByText("This change requires a full sync.")).toBeInTheDocument();
  });
});

describe("bulk helpers", () => {
  it("validates due-date input loosely and normalises tags", () => {
    for (const ok of ["0", "1!", "3-7", " 3 - 7 ! "]) expect(validDueDays(ok)).toBe(true);
    for (const bad of ["", "x", "-1", "3-", "1!!"]) expect(validDueDays(bad)).toBe(false);
    expect(tagList("  a  b::c ")).toBe("a b::c");
  });

  it("converts selections through core", async () => {
    const searchNotes = vi.fn(() => Promise.resolve({ status: "ok" as const, data: [9] }));
    const searchCards = vi.fn(() => Promise.resolve({ status: "ok" as const, data: [1, 2] }));
    const browserCardIdsOfNotes = vi.fn(() =>
      Promise.resolve({ status: "ok" as const, data: [1, 2] }),
    );
    const api = { ...commands, searchNotes, searchCards, browserCardIdsOfNotes };
    expect(await selectionIds(api, "cards", [1, 2], "notes")).toEqual({ status: "ok", data: [9] });
    expect(searchNotes).toHaveBeenCalledWith("cid:1,2", "none");
    expect(await selectionIds(api, "notes", [9], "cards")).toEqual({ status: "ok", data: [1, 2] });
    expect(browserCardIdsOfNotes).toHaveBeenCalledWith([9]);
    expect(await selectionIds(api, "cards", [1], "cards")).toEqual({ status: "ok", data: [1] });
  });

  it("converts notes to cards in table order, as Anki's card_ids_of_notes", async () => {
    // REPOSITION-NOTES-ORDER: a `nid:` search returns cards in database order, so notes-mode
    // Reposition and Forget lost the table order. Core keeps the given note order.
    const searchCards = vi.fn(() => Promise.resolve({ status: "ok" as const, data: [30, 90] }));
    const browserCardIdsOfNotes = vi.fn(() =>
      Promise.resolve({ status: "ok" as const, data: [90, 30] }),
    );
    const api = { ...commands, searchCards, browserCardIdsOfNotes };
    expect(await selectionIds(api, "notes", [9, 3], "cards")).toEqual({
      status: "ok",
      data: [90, 30],
    });
    expect(browserCardIdsOfNotes).toHaveBeenCalledWith([9, 3]);
    expect(searchCards).not.toHaveBeenCalled();
  });

  it("finds deck ids by full name", () => {
    const leaf = {
      deckId: 5,
      name: "ES",
      level: 2,
      collapsed: false,
      filtered: false,
      children: [],
    };
    const root = {
      deckId: 0,
      name: "",
      level: 0,
      collapsed: false,
      filtered: false,
      children: [
        { deckId: 4, name: "Lang", level: 1, collapsed: false, filtered: false, children: [leaf] },
      ],
    };
    expect(findDeckId(root, "Lang::ES")).toBe(5);
    expect(findDeckId(root, "Nope")).toBeNull();
  });
});

describe("bulk actions", { timeout: 30_000 }, () => {
  it("disables selection actions until something is selected", async () => {
    renderThemed(<Browser />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: /Change Deck/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: /Find Duplicates/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("flags with ⌘1 and shows an undo toast that undoes through core", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    await waitFor(() => {
      expect(s.schedulerSetFlag).toHaveBeenCalledWith(expect.any(Array), "red");
    });
    const calls = s.schedulerSetFlag.mock.calls as unknown as [number[], string][];
    expect(calls[0]?.[0]).toHaveLength(2);
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(s.collectionUndo).toHaveBeenCalled();
  });

  it("r2 (a) the toast Undo in Browse passes answerCard and says answers are undone from the main window when refused", async () => {
    const { s, api } = spies();
    s.collectionUndo.mockImplementation(((refuseOp: string | null) =>
      Promise.resolve(
        refuseOp === "answerCard"
          ? {
              status: "error" as const,
              error: {
                kind: "Conflict",
                message: "undo refused for this op",
                details: { reason: "refusedOp" },
              },
            }
          : { status: "ok" as const, data: { output: null, changes: {}, op: "answerCard" } },
      )) as never);
    window.history.replaceState(null, "", "/?window=browse");
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(s.collectionUndo).toHaveBeenCalledWith("answerCard", 7);
    expect(
      (await screen.findAllByText("Answers are undone from the main window.")).length,
    ).toBeGreaterThan(0);
  });

  it("r2 (c) Browse inside the main window passes no refuseOp, so the toast Undo undoes an answer", async () => {
    const { s, api } = spies();
    window.history.replaceState(null, "", "/");
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(s.collectionUndo).toHaveBeenCalledWith(null, 7);
    expect(screen.queryByText("Answers are undone from the main window.")).toBeNull();
  });

  it("r2 (b) another Conflict from the toast Undo does not claim an answer was refused", async () => {
    const { s, api } = spies();
    s.collectionUndo.mockImplementation((() =>
      Promise.resolve({
        status: "error" as const,
        error: { kind: "Conflict", message: "stale" },
      })) as never);
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(s.collectionUndo).toHaveBeenCalled();
    });
    expect(screen.queryByText("Answers are undone from the main window.")).toBeNull();
  });

  describe("Find and Replace after another change (UNDO-RIGHT)", () => {
    /** Flags the selection (the earlier change), then replaces `find` with "zz" in it. */
    async function flagThenReplace(find: string) {
      const grid = await withSelection(commands);
      fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
      await screen.findByRole("button", { name: "Undo" });
      act(() => {
        toast.dismiss();
      });
      await userEvent.click(screen.getByRole("button", { name: "Actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: /Find and Replace/ }));
      const dialog = await screen.findByRole("dialog", { name: "Find and Replace" });
      await userEvent.type(within(dialog).getByRole("textbox", { name: "Find" }), find);
      await userEvent.type(within(dialog).getByRole("textbox", { name: "Replace with" }), "zz");
      await userEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
      return screen.findAllByText(/^Updated \d+ notes?$/);
    }

    it("offers no Undo when nothing matched: it would undo the flag", async () => {
      const [said] = await flagThenReplace("no such text");
      expect(said).toHaveTextContent("Updated 0 notes");
      expect(store.undo.at(-1)).toBe("setFlag");
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    it("offers Undo when something was replaced, and it puts the text back", async () => {
      const before = structuredClone(store.notes);
      await flagThenReplace("a");
      expect(store.notes).not.toEqual(before);
      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() => {
        expect(store.notes).toEqual(before);
      });
      expect(store.undo.at(-1)).toBe("setFlag");
    });
  });

  it("suspends with ⌘J and toggles mark with ⌘⇧K (notes via core conversion)", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "j", ctrlKey: true });
    await waitFor(() => {
      expect(s.schedulerBuryOrSuspend).toHaveBeenCalledWith(expect.any(Array), "suspend");
    });
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(s.browserToggleMark).toHaveBeenCalled();
    });
  });

  it("adds tags through the dialog", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    // The notes of the two selected rows: fewer than all, so a selection that grew shows.
    const page = await commands.browserSearchPage("", "cards", "sortField", false, 0, 1000);
    if (page.status !== "ok") throw new Error("no search results in the mock");
    expect(grid).toHaveAttribute("aria-rowcount", String(page.data.total + 1));
    const notesOf = async (cards: number[]) => {
      const notes = await commands.searchNotes(`cid:${cards.join(",")}`, "none");
      if (notes.status !== "ok") throw new Error("no notes in the mock");
      return notes.data;
    };
    const selected = await notesOf(page.data.ids.slice(0, 2));
    expect(selected.length).toBeGreaterThan(0);
    expect((await notesOf(page.data.ids)).length).toBeGreaterThan(selected.length);
    fireEvent.keyDown(grid, { key: "A", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Add Tags" });
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /Tags/ }),
      "  verbs  irregular ",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Add Tags" }));
    await waitFor(() => {
      expect(s.browserAddTags).toHaveBeenCalledWith(selected, "verbs irregular");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add Tags" })).not.toBeInTheDocument();
    });
  });

  it("set due date validates input before calling core", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "D", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Set Due Date" });
    const box = within(dialog).getByRole("textbox", { name: /Due in/ });
    await userEvent.clear(box);
    await userEvent.type(box, "soon");
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Set Due Date" })).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.type(box, "3-7");
    await userEvent.click(within(dialog).getByRole("button", { name: "Set Due Date" }));
    await waitFor(() => {
      expect(s.schedulerSetDueDate).toHaveBeenCalledWith(expect.any(Array), "3-7");
    });
  });

  // A-I18N-DIGITS: core takes the days as text with Western digits only.
  it.each(["٣-٧!", "۳-۷!", "৩-৭!"])("set due date typed as %s sends 3-7!", async (typed) => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "D", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Set Due Date" });
    const box = within(dialog).getByRole("textbox", { name: /Due in/ });
    await userEvent.clear(box);
    await userEvent.type(box, typed);
    await userEvent.click(within(dialog).getByRole("button", { name: "Set Due Date" }));
    await waitFor(() => {
      expect(s.schedulerSetDueDate).toHaveBeenCalledWith(expect.any(Array), "3-7!");
    });
  });

  /** The two selected cards are of one note, or of two notes, the second of another type. */
  const noteApi = (ids: number[], mixed = false) => {
    const { s, api } = spies();
    const searchNotes = vi.fn<BrowserApi["searchNotes"]>((text) =>
      Promise.resolve({
        status: "ok",
        data: text.startsWith("cid:") ? ids : mixed ? ids.slice(1) : [],
      }),
    );
    const notesGet: BrowserApi["notesGet"] = (id) => {
      const note = store.notes[0];
      return Promise.resolve({ status: "ok", data: note ? { ...note, id } : null });
    };
    return { s, api: { ...api, searchNotes, notesGet } };
  };

  it("two cards of one note: the question and Find and Replace say one note (G27)", async () => {
    const { s, api } = noteApi([77]);
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "Backspace", ctrlKey: true });
    const question = await screen.findByRole("alertdialog", { name: "Delete 1 note?" });
    await userEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(question).not.toBeInTheDocument();
    });
    fireEvent.keyDown(grid, { key: "f", code: "KeyF", ctrlKey: true, altKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Find and Replace" });
    expect(dialog).toHaveAccessibleDescription("In 1 note selected");
    expect(s.notesRemove).not.toHaveBeenCalled();
  });

  /** Opens Change Note Type from the Actions menu. */
  const changeType = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Change Note Type/ }));
    return screen.findByRole("dialog", { name: "Change Note Type" });
  };
  const MIXED = "The selected notes use different note types. Select notes of one type.";

  it("Change Note Type: notes of two types are told apart before any mapping (G28)", async () => {
    await withSelection(noteApi([77, 78], true).api);
    const dialog = await changeType();
    await waitFor(() => {
      expect(dialog).toHaveAccessibleDescription(MIXED);
    });
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Change Note Type" })).toBeDisabled();
  });

  it("Change Note Type: loading or a failed read isn't called two types; Try Again reads again (G28)", async () => {
    const { api } = noteApi([77, 78]);
    const real = api.notesGet;
    let fail: () => void = () => undefined;
    api.notesGet = () =>
      new Promise((resolve) => {
        fail = () => {
          resolve({ status: "error", error: { kind: "Db", message: "x" } });
        };
      });
    await withSelection(api);
    const dialog = await changeType();
    expect(dialog).not.toHaveAccessibleDescription(MIXED);
    expect(await within(dialog).findByText("Loading note…")).toBeInTheDocument();
    act(() => {
      fail();
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("couldn’t be loaded");
    api.notesGet = real;
    await userEvent.click(within(dialog).getByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(dialog).toHaveAccessibleDescription(/^From “/);
    });
  });

  it("Find Duplicates: a search that can't be read says so, not that a change failed (G28)", async () => {
    const { api } = spies();
    api.notesFindDuplicates = () =>
      Promise.resolve({ status: "error", error: { kind: "SearchError", message: "x" } });
    await withSelection(api);
    await userEvent.click(screen.getByRole("button", { name: "Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Find Duplicates/ }));
    const dialog = await screen.findByRole("dialog", { name: "Find Duplicates" });
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Note type" }));
    const [type] = await screen.findAllByRole("option");
    if (!type) throw new Error("no note types");
    await userEvent.click(type);
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Search" })).toBeEnabled();
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Search" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This search couldn’t be understood.",
    );
  });

  it("delete asks first, then removes the notes", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "Backspace", ctrlKey: true });
    await userEvent.click(await screen.findByRole("button", { name: "Delete Notes" }));
    await waitFor(() => {
      expect(s.notesRemove).toHaveBeenCalled();
    });
  });

  // KEYS-GUARD (#63): the keys bubble to the window's root from everywhere in it, and from its
  // dialogs through React's tree.
  it.each([
    ["Backspace", { key: "Backspace", ctrlKey: true }],
    ["J", { key: "j", code: "KeyJ", ctrlKey: true }],
    ["1", { key: "1", code: "Digit1", ctrlKey: true }],
    ["Shift+K", { key: "K", code: "KeyK", ctrlKey: true, shiftKey: true }],
  ] as const)("Ctrl+%s in a text field or a dialog leaves the cards alone", async (_, press) => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    const nothingRan = () => {
      for (const command of Object.values(s)) expect(command).not.toHaveBeenCalled();
    };
    // `false` from fireEvent means the key was taken.
    expect(fireEvent.keyDown(screen.getByRole("combobox", { name: "Search cards" }), press)).toBe(
      true,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    nothingRan();
    fireEvent.keyDown(grid, { key: "A", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Add Tags" });
    expect(fireEvent.keyDown(within(dialog).getByRole("textbox", { name: /Tags/ }), press)).toBe(
      true,
    );
    expect(fireEvent.keyDown(within(dialog).getByRole("button", { name: "Add Tags" }), press)).toBe(
      true,
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    nothingRan();
  });

  it("Ctrl+F and Ctrl+Alt+T in a dialog do nothing to the list behind it (KEYS-GUARD)", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "A", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Add Tags" });
    const box = within(dialog).getByRole("textbox", { name: /Tags/ });
    await userEvent.type(box, "verb");
    // Taken all the same, or WebView2 opens its own Find bar (KEYS-FOLLOWUP).
    expect(fireEvent.keyDown(box, { key: "f", code: "KeyF", ctrlKey: true })).toBe(false);
    expect(box).toHaveFocus();
    expect(fireEvent.keyDown(box, { key: "t", code: "KeyT", ctrlKey: true, altKey: true })).toBe(
      true,
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Add Tags" }));
    await waitFor(() => {
      expect(s.browserAddTags).toHaveBeenCalledWith(expect.any(Array), "verb");
    });
    // From the list they still work.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    fireEvent.keyDown(grid, { key: "f", code: "KeyF", ctrlKey: true });
    expect(screen.getByRole("combobox", { name: "Search cards" })).toHaveFocus();
    fireEvent.keyDown(grid, { key: "t", code: "KeyT", ctrlKey: true, altKey: true });
    expect(await screen.findByRole("grid", { name: "Notes" })).toBeInTheDocument();
  });

  it("Ctrl+F reaches the search box where the layout types no Latin letter (KEYS-FOLLOWUP)", async () => {
    const { api } = spies();
    const grid = await withSelection(api);
    const search = screen.getByRole("combobox", { name: "Search cards" });
    // Dvorak's F key types u: another chord.
    expect(fireEvent.keyDown(grid, { key: "u", code: "KeyF", ctrlKey: true })).toBe(true);
    expect(search).not.toHaveFocus();
    // Russian, then Greek.
    for (const key of ["а", "φ"]) {
      grid.focus();
      expect(fireEvent.keyDown(grid, { key, code: "KeyF", ctrlKey: true })).toBe(false);
      expect(search).toHaveFocus();
    }
  });

  it("a key something in the window already took is not a bulk action too (KEYS-GUARD)", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    const take = (e: Event) => {
      e.preventDefault();
    };
    grid.addEventListener("keydown", take);
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    grid.removeEventListener("keydown", take);
    expect(s.schedulerSetFlag).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: "1", code: "Digit1", ctrlKey: true });
    await waitFor(() => {
      expect(s.schedulerSetFlag).toHaveBeenCalled();
    });
  });

  it("reports failures and leaves the selection", async () => {
    const api: BrowserApi = {
      ...commands,
      schedulerSetFlag: () =>
        Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "x" } }),
    };
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "2", code: "Digit2", ctrlKey: true });
    // Toast text plus its live-region announcement.
    // The failed op round-trips the mock IPC before the toast renders; allow for slow CI runners.
    expect(
      (await screen.findAllByText(/couldn’t be made/, undefined, { timeout: 5000 })).length,
    ).toBeGreaterThan(0);
  });

  it("every menu item's accessible name contains its visible text", async () => {
    const { api } = spies();
    await withSelection(api);
    await userEvent.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menuitem", { name: /Change Deck/ });
    for (const el of screen.getAllByRole("menuitem")) {
      // The label is the first text; a shortcut hint may follow (decorative).
      const first = el.firstElementChild?.textContent.trim() ?? "";
      const label = first !== "" ? first : el.textContent.trim();
      if (label !== "") expect(el).toHaveAccessibleName(containing(label));
    }
  });
});

// AW-WORK-b2: the dialogs in the new look (DESIGN_SYSTEM §2.2 type map, §3 Tile "On a sheet or
// dialog", grouped form, dialog rules).
describe("bulk dialogs in the new look (AW-WORK-b2)", () => {
  const OLD =
    /(^|\s)(text-(body|callout|footnote|headline|subheadline|large-title|title-\d)|shadow-raised)(\s|$)/;
  const noop = () => undefined;
  const base = { open: true, onClose: noop, busy: false };

  /** Old type tokens, exactly one primary pill and, where asked, every group a sheet tile. */
  function expectNewLook(dialog: HTMLElement, groups: number) {
    const old = [...dialog.querySelectorAll("[class]")].filter((el) =>
      OLD.test(el.getAttribute("class") ?? ""),
    );
    expect(old.map((el) => el.getAttribute("class"))).toEqual([]);
    expect(dialog.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    const tiles = [...dialog.querySelectorAll("[data-tile]")];
    expect(tiles).toHaveLength(groups);
    for (const tile of tiles) {
      expect(tile).toHaveClass("bg-fill-3");
      expect(tile.querySelector("[data-tile]")).toBeNull();
    }
    // No outlined box (`border border-separator`); a control's own inner divider is not a box.
    expect(dialog.querySelectorAll(".border.border-separator")).toHaveLength(0);
  }

  it("Change Deck: one field, no group", async () => {
    renderThemed(<DeckDialog api={commands} {...base} onConfirm={noop} />);
    expectNewLook(await screen.findByRole("dialog", { name: ACTIONS.deckDialog.title }), 0);
  });

  it("Add Tags: label and hint on the map", async () => {
    renderThemed(<TagsDialog {...base} remove={false} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.tagsDialog.addTitle });
    expectNewLook(dialog, 0);
    expect(within(dialog).getByText(ACTIONS.tagsDialog.help)).toHaveClass("text-fine");
    expect(within(dialog).getByText(ACTIONS.tagsDialog.label)).toHaveClass("text-ui");
  });

  it("Set Due Date: the help explains a plain number before the ! form", async () => {
    renderThemed(<DueDialog {...base} onConfirm={noop} />);
    expect(await screen.findByText(/^0 = today, 1 = tomorrow, 1! = /)).toBeInTheDocument();
  });

  it("Set Due Date: the error is ui", async () => {
    renderThemed(<DueDialog {...base} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.dueDialog.title });
    const box = within(dialog).getByRole("textbox");
    await userEvent.clear(box);
    await userEvent.type(box, "soon");
    expect(within(dialog).getByRole("alert")).toHaveClass("text-ui");
    expectNewLook(dialog, 0);
  });

  it("Forget: the two options are one sheet group", async () => {
    renderThemed(<ForgetDialog {...base} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.forgetDialog.title });
    expectNewLook(dialog, 1);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    for (const c of within(dialog).getAllByRole("checkbox"))
      expect(c.closest("[data-tile]")).not.toBeNull();
  });

  it("Reposition: steppers and options are one sheet group", async () => {
    renderThemed(<RepositionDialog {...base} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.repositionDialog.title });
    expectNewLook(dialog, 1);
    expect(
      within(dialog).getByText(ACTIONS.repositionDialog.start).closest("[data-tile]"),
    ).not.toBeNull();
  });

  it("Reposition: each number field is named by its visible label (P15.04e)", () => {
    renderThemed(<RepositionDialog {...base} onConfirm={noop} />);
    for (const name of [ACTIONS.repositionDialog.start, ACTIONS.repositionDialog.step]) {
      expect(screen.getByRole("textbox", { name })).toBeInTheDocument();
    }
  });

  it("Reposition: the stepper buttons' names come from the messages (G36)", () => {
    const names = () => screen.getAllByRole("button", { name: /Start/ }).map((b) => b.ariaLabel);
    const { unmount } = renderThemed(<RepositionDialog {...base} onConfirm={noop} />);
    expect(names()).toEqual(["Decrease Start position", "Increase Start position"]);
    unmount();
    setLocale("xx", {
      "browser.actions.repositionDialog.decrement": "{label} -",
      "browser.actions.repositionDialog.increment": "{label} +",
    });
    try {
      renderThemed(<RepositionDialog {...base} onConfirm={noop} />);
      expect(names()).toEqual(["Start position -", "Start position +"]);
    } finally {
      setLocale("en");
    }
  });

  it("Find and Replace: the match options are a sheet group", async () => {
    renderThemed(<ReplaceDialog {...base} noteCount={2} fieldNames={["Front"]} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.replaceDialog.title });
    expectNewLook(dialog, 1);
    expect(
      within(dialog)
        .getByRole("checkbox", { name: ACTIONS.replaceDialog.regex })
        .closest("[data-tile]"),
    ).not.toBeNull();
  });

  it("Change Note Type: each mapping is a sheet group under its own heading", async () => {
    const from = await commands.notetypesGet(1_700_000_000_001);
    if (from.status !== "ok") throw new Error("no Basic note type in the mock");
    renderThemed(<NotetypeDialog api={commands} {...base} from={from.data} onConfirm={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.notetypeDialog.title });
    await userEvent.click(
      within(dialog).getByRole("combobox", { name: ACTIONS.notetypeDialog.to }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Basic (and reversed card)" }));
    const heading = await within(dialog).findByRole("heading", {
      name: ACTIONS.notetypeDialog.templates,
    });
    expect(heading).toHaveClass("text-ui");
    expectNewLook(dialog, 2);
    expect(within(dialog).getByRole("status")).toHaveClass("text-reading");
  });

  it("Find Duplicates: Search is the one primary, the results a sheet list", async () => {
    const api = {
      ...commands,
      notesFindDuplicates: vi.fn(() =>
        Promise.resolve({
          status: "ok" as const,
          data: [{ text: "hola", noteIds: [1, 2] }],
        }),
      ),
    };
    renderThemed(<DuplicatesDialog api={api} {...base} onShow={noop} onTag={noop} />);
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.duplicatesDialog.title });
    await userEvent.click(
      within(dialog).getByRole("combobox", { name: ACTIONS.duplicatesDialog.notetype }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Basic" }));
    const run = within(dialog).getByRole("button", { name: ACTIONS.duplicatesDialog.run });
    await waitFor(() => {
      expect(run).toBeEnabled();
    });
    expect(run).toHaveAttribute("data-variant", "primary");
    await userEvent.click(run);
    const list = await within(dialog).findByRole("list", {
      name: ACTIONS.duplicatesDialog.results,
    });
    expect(list).toHaveAttribute("data-tile");
    expectNewLook(dialog, 1);
  });
});
