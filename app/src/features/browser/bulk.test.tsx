import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type OpOutput } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import shipped from "../../platform/features.json";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { findDeckId } from "./BulkActions";
import { NotetypeDialog } from "./BulkDialogs";
import { selectionIds, tagList, validDueDays } from "./bulk";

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
    data: { output, changes: {}, op: "updateCard" } as unknown as OpOutput<T>,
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

beforeEach(() => {
  installMockIpc("?dataset=typical");
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});
afterEach(() => {
  clearMocks();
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

  it("converts selections through core searches", async () => {
    const searchNotes = vi.fn(() => Promise.resolve({ status: "ok" as const, data: [9] }));
    const searchCards = vi.fn(() => Promise.resolve({ status: "ok" as const, data: [1, 2] }));
    const api = { ...commands, searchNotes, searchCards };
    expect(await selectionIds(api, "cards", [1, 2], "notes")).toEqual({ status: "ok", data: [9] });
    expect(searchNotes).toHaveBeenCalledWith("cid:1,2", "none");
    expect(await selectionIds(api, "notes", [9], "cards")).toEqual({ status: "ok", data: [1, 2] });
    expect(searchCards).toHaveBeenCalledWith("nid:9", "none");
    expect(await selectionIds(api, "cards", [1], "cards")).toEqual({ status: "ok", data: [1] });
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
    fireEvent.keyDown(grid, { key: "A", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Add Tags" });
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /Tags/ }),
      "  verbs  irregular ",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Add Tags" }));
    await waitFor(() => {
      expect(s.browserAddTags).toHaveBeenCalledWith(expect.any(Array), "verbs irregular");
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

  it("delete asks first, then removes the notes", async () => {
    const { s, api } = spies();
    const grid = await withSelection(api);
    fireEvent.keyDown(grid, { key: "Backspace", ctrlKey: true });
    await userEvent.click(await screen.findByRole("button", { name: "Delete Notes" }));
    await waitFor(() => {
      expect(s.notesRemove).toHaveBeenCalled();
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
