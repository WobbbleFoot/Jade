/**
 * The Decks page (DESIGN_SYSTEM §5.1a, AW-REF-a): the deck tree moved here from Today. The tree
 * tests below were on `TodayScreen` until AW-REF-a; their assertions are unchanged (plan 5).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { QueryClient } from "@tanstack/react-query";
import {
  commands,
  type DeckTreeNodeWithCounts,
  type MenuAction,
  type OpChanges,
} from "../../ipc/bindings";
import { applyChanges, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { enterStep, watchLateEnterMarks } from "../../test/enter-marks";
import { peekStudyScope } from "../study/scope";
import type { HomeApi } from "./api";
import { DecksScreen } from "./DecksScreen";
import { TodayScreen } from "./TodayScreen";

let store: MockStore;

function setup(props: Parameters<typeof DecksScreen>[0] = {}, client?: QueryClient) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  const ui = (
    <CommandBusContext.Provider value={bus}>
      <DecksScreen {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>
  );
  const { unmount } = renderThemed(
    client ? <IpcQueryProvider client={client}>{ui}</IpcQueryProvider> : ui,
  );
  return { bus, dispatched, user, unmount };
}

const EMPTY_DECK: DeckTreeNodeWithCounts = {
  deckId: 0,
  name: "",
  level: 0,
  collapsed: false,
  filtered: false,
  newCount: 0,
  learnCount: 0,
  reviewCount: 0,
  estimatedSecs: null,
  totalCards: 0,
  children: [],
};

const tree = () => screen.findByRole("tree", { name: "Decks" });
const row = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("Decks page", () => {
  /**
   * The rise of a forward screen change (§2.5): marks 1, 2 and 3, once each. The header (title
   * block, New Deck) is drawn while loading and carries its marks from the first render.
   */
  const enterMarks = () =>
    [...document.querySelectorAll("[data-enter]")]
      .map((el) => el.getAttribute("data-enter"))
      .sort();

  it("marks its three entrance steps once each when loaded, the header's from the first render", async () => {
    setup();
    expect(enterMarks()).toEqual(["1", "2"]);
    await tree();
    expect(enterMarks()).toEqual(["1", "2", "3"]);
    expect(document.querySelector('[data-enter="1"]')).toContainElement(
      screen.getByRole("heading", { level: 1, name: "Decks" }),
    );
    expect(document.querySelector('[data-enter="3"]')).toContainElement(
      screen.getByRole("tree", { name: "Decks" }),
    );
  });

  it("reveals nothing below the fold: one tile of rows, which rises with the entrance (§2.5 Scroll)", async () => {
    setup();
    await tree();
    expect(document.querySelectorAll("[data-reveal]")).toHaveLength(0);
  });

  it("never gives an element already on screen an entrance mark when the data lands", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: HomeApi = {
      ...commands,
      studyDeckTree: async () => {
        await gate;
        return commands.studyDeckTree();
      },
    };
    setup({ api });
    // Drawn while loading, the header's steps must stay the same nodes: a remount would replay
    // their rise.
    const header = [enterStep(1), enterStep(2)];
    expect(header).not.toContain(null);
    const late = watchLateEnterMarks();
    act(() => {
      release();
    });
    await tree();
    expect(late()).toEqual([]);
    // `toBe`, not `toEqual`: a remounted copy of a node is equal to it, but not the same node.
    expect(enterStep(1), "the same header node, not a remount").toBe(header[0]);
    expect(enterStep(2), "the same header node, not a remount").toBe(header[1]);
  });

  it("opens with its title and lists every deck with spoken counts", async () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Decks" })).toBeInTheDocument();
    await tree();
    expect(row("Japanese")).toHaveAccessibleName(/new, \d+ learning, \d+ to review/);
    // Labelled columns: a number never appears unlabelled (§3 List row).
    for (const label of ["New", "Learning", "To review"]) {
      expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
    }
  });

  it("writes large counts whole, grouped by the locale as on Today", async () => {
    const big = {
      deckId: 5,
      name: "Spanish",
      level: 1,
      collapsed: false,
      filtered: false,
      newCount: 9999,
      learnCount: 0,
      reviewCount: 188_204,
      estimatedSecs: null,
      totalCards: 0,
      children: [],
    };
    const root = { ...big, deckId: 0, name: "", level: 0, children: [big] };
    setup({
      api: {
        ...commands,
        studyDeckTree: () => Promise.resolve({ status: "ok" as const, data: root }),
      },
    });
    await tree();
    expect(within(row("Spanish")).getByText("9,999")).toBeInTheDocument();
    expect(within(row("Spanish")).getByText("188,204")).toBeInTheDocument();
  });

  it("leads with the top-level decks only: the rows the list shows (DECK-COUNT-TOPLEVEL)", async () => {
    setup();
    await tree();
    // Owner, 2026-12-05: "Top-level only". Subdecks are neither counted nor mentioned, so the
    // number matches the rows and does not change when a deck is expanded or collapsed.
    const topLevel = screen
      .getAllByRole("treeitem")
      .filter((el) => el.getAttribute("aria-level") === "1").length;
    const topLevelInStore = store.decks.filter((d) => !d.name.includes("::")).length;
    // The mock has subdecks, so a whole-tree count can't pass by accident.
    expect(topLevelInStore).toBeGreaterThan(0);
    expect(store.decks.length).toBeGreaterThan(topLevelInStore);
    expect(topLevel).toBe(topLevelInStore);
    expect(screen.getByText(new RegExp(`^${String(topLevel)} decks, `))).toBeInTheDocument();
  });

  it('says "1 deck" for one top-level deck with subdecks (DECK-COUNT-TOPLEVEL)', async () => {
    clearMocks();
    installMockIpc("?dataset=typical");
    const leaf = (deckId: number, name: string, level: number) => ({
      deckId,
      name,
      level,
      collapsed: false,
      filtered: false,
      newCount: 1,
      learnCount: 0,
      reviewCount: 0,
      estimatedSecs: null,
      totalCards: 1,
      children: [],
    });
    const biology = {
      ...leaf(1, "Biology", 1),
      children: [leaf(2, "Cells", 2), leaf(3, "Genes", 2)],
    };
    const root = { ...leaf(0, "", 0), children: [biology] };
    setup({
      api: { ...commands, studyDeckTree: () => Promise.resolve({ status: "ok", data: root }) },
    });
    await tree();
    expect(screen.getByText(/^1 deck, /)).toBeInTheDocument();
  });

  it("welcomes an empty collection: Import, or try a sample deck; New Deck stays in the header", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    const { user, dispatched } = setup();
    expect(
      await screen.findByText("Start by importing a deck or creating your first one"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tree", { name: "Decks" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Decks" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import…" }));
    await user.click(screen.getByRole("button", { name: "Try a Sample Deck" }));
    expect(dispatched).toEqual(["import", "showOnboarding"]);
    await user.click(screen.getByRole("button", { name: "New Deck" }));
    expect(await screen.findByRole("textbox", { name: "Name" })).toBeInTheDocument();
  });

  it("lists a Default deck that holds cards with nothing due, rather than the welcome", async () => {
    const holding = {
      deckId: 1,
      name: "Default",
      level: 1,
      collapsed: false,
      filtered: false,
      newCount: 0,
      learnCount: 0,
      reviewCount: 0,
      estimatedSecs: null,
      totalCards: 12,
      children: [],
    };
    const root = { ...holding, deckId: 0, name: "", level: 0, children: [holding] };
    setup({
      api: { ...commands, studyDeckTree: () => Promise.resolve({ status: "ok", data: root }) },
    });
    await tree();
    expect(row("Default")).toBeInTheDocument();
    expect(
      screen.queryByText("Start by importing a deck or creating your first one"),
    ).not.toBeInTheDocument();
  });

  it("tries a sample deck through its own handler when one is given", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    const onTrySample = vi.fn();
    const { user } = setup({ onTrySample });
    await user.click(await screen.findByRole("button", { name: "Try a Sample Deck" }));
    expect(onTrySample).toHaveBeenCalledOnce();
  });

  it("navigates the tree with the keyboard and opens a deck with Space", async () => {
    const onOpenDeck = vi.fn();
    const { user } = setup({ onOpenDeck });
    await tree();
    await user.click(row("Biology"));
    expect(onOpenDeck).toHaveBeenLastCalledWith(1005);
    await user.keyboard("{Home}");
    expect(row("Biology")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Biology::Cells|Cells")).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(row("Biology")).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.queryByRole("treeitem", { name: /^Cells/ })).not.toBeInTheDocument();
    await user.keyboard("{ArrowRight}{ArrowDown}");
    expect(row("Cells")).toHaveFocus();
    await user.keyboard("{End}");
    expect(row("Spanish")).toHaveFocus();
    await user.keyboard(" ");
    expect(onOpenDeck).toHaveBeenLastCalledWith(1004);
  });

  it("remembers collapsing through the backend", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Biology"));
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => {
      expect(store.decks.find((d) => d.id === 1005)?.common.studyCollapsed).toBe(true);
    });
  });

  it("renames inline with Return", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Spanish"));
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Deck name" });
    await user.clear(field);
    await user.type(field, "Español{Enter}");
    expect(await screen.findByRole("treeitem", { name: /^Español/ })).toBeInTheDocument();
    expect(store.decks.some((d) => d.name === "Español")).toBe(true);
  });

  it("renames a subdeck keeping its parent", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Cells"));
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Deck name" });
    await user.clear(field);
    await user.type(field, "Organelles{Enter}");
    await screen.findByRole("treeitem", { name: /^Organelles/ });
    expect(store.decks.some((d) => d.name === "Biology::Organelles")).toBe(true);
  });

  it("deletes with ⌘⌫ and restores with Undo from the toast", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Spanish"));
    await user.keyboard("{Control>}{Backspace}{/Control}");
    const alert = await screen.findByRole("alertdialog");
    expect(alert).toHaveTextContent(
      /deletes its cards and all decks inside it, with their statistics and review history/,
    );
    expect(alert).toHaveTextContent(/Undo can bring them back/);
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(true);
    await user.click(within(alert).getByRole("button", { name: /Delete Deck/ }));
    await waitFor(() => {
      expect(screen.queryByRole("treeitem", { name: /^Spanish/ })).not.toBeInTheDocument();
    });
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(false);
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(screen.getAllByText(/Deleted “Spanish” and \d+ cards/).length).toBeGreaterThan(0);
    await user.click(undo);
    expect(await screen.findByRole("treeitem", { name: /^Spanish/ })).toBeInTheDocument();
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(true);
  });

  it("Undo of a deletion after a newer change undoes nothing and says why (UNDO-STEP)", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Spanish"));
    await user.keyboard("{Control>}{Backspace}{/Control}");
    const alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: /Delete Deck/ }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    await commands.decksAdd("Newer");
    await user.click(undo);
    expect(
      (await screen.findAllByText("Something newer was done since. To undo, use Edit > Undo."))
        .length,
    ).toBeGreaterThan(0);
    expect(store.decks.some((d) => d.name === "Newer")).toBe(true);
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(false);
    expect(store.undo).toEqual(["removeDecks", "addDeck"]);
  });

  it("a move that moved nothing offers no Undo (UNDO-RIGHT)", async () => {
    setup({ onOpenDeck: vi.fn() });
    await tree();
    // Another window has already put Spanish there; this list still shows the old tree.
    const id = (name: string) => store.decks.find((d) => d.name === name)?.id ?? 0;
    await commands.decksReparent([id("Spanish")], id("Japanese"));
    // jsdom has no layout: every row is 28 px tall and the pointer is over the target row.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 200, 28));
    const target = row("Japanese");
    const from = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => target,
    });
    try {
      fireEvent.pointerDown(row("Spanish"), { button: 0, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 5, clientY: 5 });
      fireEvent.pointerMove(window, { clientX: 10, clientY: 14 });
      fireEvent.pointerUp(window);
      expect((await screen.findAllByText(/Moved “Spanish”/)).length).toBeGreaterThan(0);
      expect(store.undo).toEqual(["reparentDecks"]);
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    } finally {
      rect.mockRestore();
      if (from) Object.defineProperty(document, "elementFromPoint", from);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  });

  it("deletes from the context menu, but never the Default deck", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    expect(within(menu).getByRole("menuitem", { name: /Options/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Export/ })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: /Delete/ }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Delete Deck/ }),
    );
    await waitFor(() => {
      expect(store.decks.some((d) => d.name.startsWith("Japanese"))).toBe(false);
    });

    await user.pointer({ keys: "[MouseRight]", target: row("Default") });
    const again = await screen.findByRole("menu", { name: "Deck actions" });
    expect(within(again).getByRole("menuitem", { name: /Delete/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("opens Statistics for a deck from its menu (AW-REF-b)", async () => {
    const onOpenStats = vi.fn();
    const { user } = setup({ onOpenDeck: vi.fn(), onOpenStats });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: "Statistics" }));
    expect(onOpenStats).toHaveBeenCalledWith(store.decks.find((d) => d.name === "Japanese")?.id);
  });

  it("Export… on a deck row opens Export with that deck chosen (DECKS-ROW-EXPORT-SCOPE)", async () => {
    await import("../import/ExportSheet"); // the lazy chunk, so a slow machine doesn't race it
    const { user, dispatched } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Export/ }));
    const sheet = await screen.findByRole("dialog", { name: "Export" });
    expect(await within(sheet).findByRole("radio", { name: "Deck “Japanese”" })).toBeChecked();
    // Not the frame's export: that one has no deck to offer on this page.
    expect(dispatched).not.toContain("export");
  });

  it("choosing from a row's ••• menu does not also open the deck (ROW-MENU-BUBBLE)", async () => {
    await import("../import/ExportSheet");
    const onOpenDeck = vi.fn();
    const { user } = setup({ onOpenDeck });
    await tree();
    await user.click(screen.getByRole("button", { name: "More actions for Japanese" }));
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Export/ }));
    await screen.findByRole("dialog", { name: "Export" });
    expect(onOpenDeck).not.toHaveBeenCalled();
  });

  it("choosing from a row's ••• menu with Enter does not open the deck (ROW-MENU-BUBBLE)", async () => {
    await import("../import/ExportSheet");
    const onOpenDeck = vi.fn();
    const { user } = setup({ onOpenDeck });
    await tree();
    act(() => {
      screen.getByRole("button", { name: "More actions for Japanese" }).focus();
    });
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    const exportItem = within(menu).getByRole("menuitem", { name: /Export/ });
    act(() => {
      exportItem.focus();
    });
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Export" });
    expect(onOpenDeck).not.toHaveBeenCalled();
  });

  it("the frame's Export while a row's export is open adds no second sheet (DECKS-ROW-EXPORT-SCOPE r1)", async () => {
    await import("../import/ExportSheet");
    const { bus, user } = setup({ onOpenDeck: vi.fn() });
    const frameExport = vi.fn(); // stands in for AppFrame's handler, registered before any screen's
    bus.register("export", frameExport);
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Export/ }));
    await screen.findByRole("dialog", { name: "Export" });
    act(() => {
      bus.dispatch("export", "menu");
    });
    expect(frameExport).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("cancelling the delete confirmation keeps the deck", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Spanish"));
    await user.keyboard("{Delete}");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
    );
    expect(row("Spanish")).toBeInTheDocument();
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(true);
  });

  it("studies a deck from its row: makes it current, then dispatches studyNow", async () => {
    const { user, dispatched } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.click(screen.getByRole("button", { name: "Study Spanish" }));
    await waitFor(() => {
      expect(dispatched).toContain("studyNow");
    });
    expect(store.currentDeckId).toBe(1004);
    expect(peekStudyScope()).toBe("currentDeck");
  });

  it("the toast names the deck as core saved it, not as it was typed (M8)", async () => {
    const decksGet: HomeApi["decksGet"] = async (id) => {
      const r = await commands.decksGet(id);
      return r.status === "ok" && r.data
        ? { ...r, data: { ...r.data, name: `${r.data.name}+` } }
        : r;
    };
    const { user } = setup({ api: { ...commands, decksGet } });
    await tree();
    await user.click(screen.getByRole("button", { name: "New Deck" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "Italian{Enter}");
    expect((await screen.findAllByText("Created “Italian+”")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Created “Italian”")).toBeNull();
  });

  it("creates a deck from ⌘⇧N (newDeck) and nests with ::", async () => {
    const { user, bus } = setup();
    await tree();
    act(() => {
      bus.dispatch("newDeck", "keyboard");
    });
    const field = await screen.findByRole("textbox", { name: "Name" });
    await user.type(field, "Spanish::Verbs{Enter}");
    await screen.findAllByText("Created “Spanish::Verbs”");
    expect(store.decks.some((d) => d.name === "Spanish::Verbs")).toBe(true);
  });

  it("reports a failed delete without changing the list", async () => {
    const api: HomeApi = {
      ...commands,
      decksRemove: () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    };
    const { user } = setup({ api, onOpenDeck: vi.fn() });
    await tree();
    await user.click(row("Spanish"));
    await user.keyboard("{Delete}");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Delete Deck/ }),
    );
    expect(
      (await screen.findAllByText("Couldn’t delete the deck. Try again.")).length,
    ).toBeGreaterThan(0);
    expect(row("Spanish")).toBeInTheDocument();
  });

  it.each(["works", "never answers"])(
    "Add cards on a deck row's menu: the Add window opens for that deck at once, and it becomes current (%s)",
    async (how) => {
      const open = vi.spyOn(commands, "windowsOpen");
      const setCurrent = vi.fn<HomeApi["decksSetCurrent"]>((id) =>
        how === "works" ? commands.decksSetCurrent(id) : new Promise(() => undefined),
      );
      const { user } = setup({
        api: { ...commands, decksSetCurrent: setCurrent },
        onOpenDeck: vi.fn(),
      });
      await tree();
      await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
      const menu = await screen.findByRole("menu", { name: "Deck actions" });
      await user.click(within(menu).getByRole("menuitem", { name: /Add Cards/ }));
      await waitFor(() => {
        expect(open.mock.calls).toEqual([["add", 1001, false]]);
      });
      expect(setCurrent.mock.calls).toEqual([[1001]]);
      if (how === "works")
        await waitFor(() => {
          expect(store.currentDeckId).toBe(1001);
        });
      open.mockRestore();
    },
  );

  it("says so when the Add window can't open", async () => {
    const open = vi
      .spyOn(commands, "windowsOpen")
      .mockResolvedValue({ status: "error", error: { kind: "Internal", message: "x" } });
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Add Cards/ }));
    expect((await screen.findAllByText("Couldn’t open the Add window.")).length).toBeGreaterThan(0);
    open.mockRestore();
  });

  it("shows an error with retry", async () => {
    let fail = true;
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.studyDeckTree(),
    };
    const { user } = setup({ api });
    expect(await screen.findByText("Couldn’t load your decks")).toBeInTheDocument();
    // The one filled button: New Deck in the header stays quiet (§3).
    expect(
      [...document.querySelectorAll('[data-variant="primary"]')].map((el) => el.textContent),
    ).toEqual(["Try Again"]);
    // While it tries again, the error stays (nothing blinks) and the button says it is working.
    let answer: (v: Awaited<ReturnType<HomeApi["studyDeckTree"]>>) => void = () => undefined;
    api.studyDeckTree = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Couldn’t load your decks")).toBeInTheDocument();
    fail = false;
    await act(async () => {
      answer(await commands.studyDeckTree());
    });
    await tree();
  });
});

describe("warm return visit (SCREEN-DATA-WARM)", () => {
  const changes = (over: Partial<OpChanges>): OpChanges => ({
    cards: false,
    notes: false,
    decks: false,
    tags: false,
    notetypes: false,
    config: false,
    deckConfig: false,
    studyQueues: false,
    browserTable: false,
    noteText: false,
    mtime: false,
    ...over,
  });

  it("shows the last deck list on the first frame of a return visit, then refreshes it", async () => {
    const client = createQueryClient();
    let calls = 0;
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => {
        calls += 1;
        // The return visit's refresh never answers: what shows is the remembered list.
        return calls === 1 ? commands.studyDeckTree() : new Promise(() => undefined);
      },
    };
    const first = setup({ api }, client);
    await tree();
    first.unmount();
    setup({ api }, client);
    expect(screen.getByRole("tree", { name: "Decks" })).toBeInTheDocument();
    expect(row("Japanese")).toBeInTheDocument();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    await waitFor(() => {
      expect(calls).toBe(2);
    });
  });

  it("shows the remembered list on a revisit's first frame, and its refresh replays no rise", async () => {
    // §2.5: a revisit whose data is kept shows it on its first frame, and data landing never
    // replays a rise on a part already on screen (SCREEN-DATA-WARM on NAV-JITTER).
    const client = createQueryClient();
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: HomeApi = {
      ...commands,
      studyDeckTree: async () => {
        calls += 1;
        if (calls > 1) await gate;
        return commands.studyDeckTree();
      },
    };
    const first = setup({ api }, client);
    await tree();
    first.unmount();
    setup({ api }, client);
    // The first frame: the list and every step, before the refresh has answered.
    expect(row("Spanish")).toBeInTheDocument();
    const steps = [enterStep(1), enterStep(2), enterStep(3)];
    expect(steps).not.toContain(null);
    expect(document.querySelectorAll("[data-enter]")).toHaveLength(3);
    const late = watchLateEnterMarks();
    // The refresh brings different data, so the screen really renders again when it lands.
    const spanish = store.decks.find((d) => d.name === "Spanish");
    if (!spanish) throw new Error("no Spanish deck");
    await commands.decksRename(spanish.id, "Español");
    act(() => {
      release();
    });
    expect(await screen.findByRole("treeitem", { name: /^Español/ })).toBeInTheDocument();
    expect(late()).toEqual([]);
    steps.forEach((node, i) => {
      expect(enterStep(i + 1), `step ${String(i + 1)} is the same node, not a remount`).toBe(node);
    });
  });

  it("refreshes the list when a deck change makes it stale", async () => {
    const client = createQueryClient();
    setup({}, client);
    await tree();
    const spanish = store.decks.find((d) => d.name === "Spanish");
    if (!spanish) throw new Error("no Spanish deck");
    await commands.decksRename(spanish.id, "Español");
    await act(async () => {
      await applyChanges(client, changes({ decks: true }));
    });
    expect(await screen.findByRole("treeitem", { name: /^Español/ })).toBeInTheDocument();
  });

  it("keeps the list, with no error, when a refresh fails", async () => {
    const client = createQueryClient();
    let fail = false;
    let calls = 0;
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => {
        calls += 1;
        return fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.studyDeckTree();
      },
    };
    const { user } = setup({ api, onOpenDeck: vi.fn() }, client);
    await tree();
    fail = true;
    // A rename refreshes the list; that refresh fails.
    await user.click(row("Spanish"));
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Deck name" });
    await user.clear(field);
    await user.type(field, "Español{Enter}");
    await waitFor(() => {
      expect(calls).toBe(2);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByRole("tree", { name: "Decks" })).toBeInTheDocument();
    expect(screen.queryByText("Couldn’t load your decks")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
  });
});

describe("warm return visit, review round 1 (SCREEN-DATA-WARM r1)", () => {
  const REFRESH_FAILED = "Couldn’t refresh. Showing the last data.";

  it("tells the user once when a refresh fails, and keeps the list", async () => {
    const client = createQueryClient();
    let fail = false;
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.studyDeckTree(),
    };
    const show = vi.spyOn(toast, "show");
    setup({ api }, client);
    await tree();
    fail = true;
    await act(async () => {
      await applyChanges(client, {
        cards: true,
        notes: false,
        decks: false,
        tags: false,
        notetypes: false,
        config: false,
        deckConfig: false,
        studyQueues: false,
        browserTable: false,
        noteText: false,
        mtime: false,
      });
    });
    expect((await screen.findAllByText(REFRESH_FAILED)).length).toBeGreaterThan(0);
    expect(row("Spanish")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
    // Once per failed refresh, not on every render.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(show.mock.calls.filter(([o]) => o.title === REFRESH_FAILED)).toHaveLength(1);
  });

  /** IMPORT-LIMITS: 99 levels is the deepest tree the core sends (`MAX_NESTING`). */
  it("shows every level of the deepest tree the core sends", async () => {
    let deck: DeckTreeNodeWithCounts[] = [];
    for (let level = 98; level >= 0; level--) {
      const name = `Level ${String(level + 1)}`;
      deck = [{ ...EMPTY_DECK, deckId: 5000 + level, name, level, children: deck }];
    }
    const root = { ...EMPTY_DECK, children: deck };
    setup({
      api: { ...commands, studyDeckTree: () => Promise.resolve({ status: "ok", data: root }) },
    });
    await tree();
    expect(screen.getAllByRole("treeitem")).toHaveLength(99);
    expect(row("Level 99")).toHaveAttribute("aria-level", "99");
  });

  /** IMPORT-LIMITS: a deck past the limit is shown with every level below its parent's row. */
  it("renames a deck shown with several levels, keeping its parent", async () => {
    const deck = (deckId: number, name: string, children: DeckTreeNodeWithCounts[] = []) => ({
      ...EMPTY_DECK,
      deckId,
      name,
      children,
    });
    const root = deck(0, "", [deck(1, "P", [deck(2, "B"), deck(3, "B::A")])]);
    const decksRename = vi.fn<typeof commands.decksRename>(() =>
      Promise.resolve({ status: "error", error: { kind: "InvalidInput", message: "stop here" } }),
    );
    const { user } = setup({
      api: {
        ...commands,
        decksRename,
        studyDeckTree: () => Promise.resolve({ status: "ok", data: root }),
      },
    });
    await tree();
    await user.click(row("B::A"));
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Deck name" });
    await user.clear(field);
    await user.type(field, "B::Z{Enter}");
    await waitFor(() => {
      expect(decksRename).toHaveBeenCalledWith(3, "P::B::Z");
    });
  });

  it("refreshes Today's kept page after a delete here, so its next visit never shows the deck", async () => {
    const client = createQueryClient();
    const today = renderThemed(
      <IpcQueryProvider client={client}>
        <TodayScreen />
      </IpcQueryProvider>,
    );
    await screen.findByRole("button", { name: "Study Spanish" });
    today.unmount();

    const decks = setup({ onOpenDeck: vi.fn() }, client);
    await tree();
    await decks.user.click(row("Spanish"));
    await decks.user.keyboard("{Delete}");
    await decks.user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Delete Deck/ }),
    );
    // The delete is settled (its toast is up) before the user can leave.
    expect((await screen.findAllByText(/Deleted “Spanish”/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("treeitem", { name: /^Spanish/ })).not.toBeInTheDocument();
    decks.unmount();

    renderThemed(
      <IpcQueryProvider client={client}>
        <TodayScreen />
      </IpcQueryProvider>,
    );
    expect(screen.queryByRole("button", { name: "Study Spanish" })).not.toBeInTheDocument();
  });
});
