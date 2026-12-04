/**
 * The Decks page (DESIGN_SYSTEM §5.1a, AW-REF-a): the deck tree moved here from Today. The tree
 * tests below were on `TodayScreen` until AW-REF-a; their assertions are unchanged (plan 5).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type MenuAction } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { peekStudyScope } from "../study/scope";
import type { HomeApi } from "./api";
import { DecksScreen } from "./DecksScreen";

let store: MockStore;

/**
 * Records every `data-enter` added to, changed on or removed from an element already on screen.
 * A step rises on insertion only (§2.5); one an element gains later restarts its rise under
 * `html[data-nav="forward"]`, so content already visible snaps out and rises again (NAV-JITTER).
 */
function watchLateEnterMarks() {
  const records: MutationRecord[] = [];
  // The callback drains the queue as it runs, so the records are kept here as they arrive.
  const observer = new MutationObserver((batch) => records.push(...batch));
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-enter"],
    attributeOldValue: true,
  });
  return () => {
    records.push(...observer.takeRecords());
    observer.disconnect();
    return records.map((r) => {
      const el = r.target as Element;
      const name = el.getAttribute("aria-label") ?? el.textContent.slice(0, 24);
      return `<${el.tagName.toLowerCase()}> ${name}: ${r.oldValue ?? "none"} -> ${el.getAttribute("data-enter") ?? "none"}`;
    });
  };
}

function setup(props: Parameters<typeof DecksScreen>[0] = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <DecksScreen {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  return { bus, dispatched, user };
}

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

  it("reveals bug: never gives an element already on screen an entrance mark when the data lands", async () => {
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
    const late = watchLateEnterMarks();
    act(() => {
      release();
    });
    await tree();
    expect(late()).toEqual([]);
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

  it("leads with every deck in the collection, subdecks included", async () => {
    setup();
    await tree();
    // The whole tree's count lives here: Today's link says "All decks" with no number
    // (A-HOME-DECKS-LINK), so Today and this page cannot disagree.
    expect(
      screen.getByText(new RegExp(`^${String(store.decks.length)} decks, `)),
    ).toBeInTheDocument();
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
      /permanently deletes the deck’s statistics, review history and per-card statistics/,
    );
    expect(alert).toHaveTextContent(/Undo can bring them back/);
    expect(store.decks.some((d) => d.name === "Spanish")).toBe(true);
    await user.click(within(alert).getByRole("button", { name: /Delete deck/ }));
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

  it("deletes from the context menu, but never the Default deck", async () => {
    const { user } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    expect(within(menu).getByRole("menuitem", { name: /Options/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Export/ })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: /Delete/ }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Delete deck/ }),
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
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Delete deck/ }),
    );
    expect(
      (await screen.findAllByText("Couldn’t delete the deck. Try again.")).length,
    ).toBeGreaterThan(0);
    expect(row("Spanish")).toBeInTheDocument();
  });

  it("offers Add cards on a deck row's menu and opens the Add window", async () => {
    const { user, dispatched } = setup({ onOpenDeck: vi.fn() });
    await tree();
    await user.pointer({ keys: "[MouseRight]", target: row("Japanese") });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Add cards/ }));
    await waitFor(() => {
      expect(dispatched).toEqual(["openAdd"]);
    });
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
    // While it tries again, the error stays (nothing blinks) and the button says it is working.
    let answer: (v: Awaited<ReturnType<HomeApi["studyDeckTree"]>>) => void = () => undefined;
    api.studyDeckTree = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Couldn’t load your decks")).toBeInTheDocument();
    fail = false;
    await act(async () => {
      answer(await commands.studyDeckTree());
    });
    await tree();
  });
});
