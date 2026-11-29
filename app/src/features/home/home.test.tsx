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
import { TodayScreen } from "./TodayScreen";

let store: MockStore;
const morning = () => new Date(2026, 10, 25, 9, 0);

function setup(props: Parameters<typeof TodayScreen>[0] = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <TodayScreen now={morning} {...props} />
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

describe("Today screen", () => {
  it("greets, summarises backend counts and lists decks with spoken counts", async () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Good morning" })).toBeInTheDocument();
    await tree();
    const summary = screen.getByRole("region", { name: "Today’s summary" });
    expect(within(summary).getByText(/to review/)).toBeInTheDocument();
    // A-P11.01: the main button studies the whole collection.
    expect(within(summary).getByRole("button", { name: "Study All" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Today’s progress" })).toBeInTheDocument();
    expect(row("Japanese")).toHaveAccessibleName(/new, \d+ learning, \d+ to review/);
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

  it("studies a deck: makes it current, then dispatches studyNow", async () => {
    const { user, dispatched } = setup();
    await tree();
    await user.click(row("Spanish"));
    await waitFor(() => {
      expect(dispatched).toContain("studyNow");
    });
    expect(store.currentDeckId).toBe(1004);
  });

  it("Study All studies the whole collection through the collection scope (A-P11.01)", async () => {
    store.currentDeckId = 1002;
    const onStudy = vi.fn();
    const { user } = setup({ onStudy });
    await tree();
    await user.click(screen.getByRole("button", { name: "Study All" }));
    expect(onStudy).toHaveBeenCalledWith(null);
    expect(peekStudyScope()).toBe("collection");
    // The current deck is not touched, and a deck row goes back to the current-deck scope.
    expect(store.currentDeckId).toBe(1002);
    await user.click(row("Spanish"));
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledWith(1004);
    });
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

  it("shows the welcome state for an empty collection", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    const { user, dispatched } = setup();
    expect(
      await screen.findByText("Start by importing a deck or creating your first one"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import…" }));
    await user.click(screen.getByRole("button", { name: "Try a Sample Deck" }));
    expect(dispatched).toEqual(["import", "showOnboarding"]);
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
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await tree();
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
});
