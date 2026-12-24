/**
 * BROWSE-WIRE a: what the menu does is about the Browser while it is on show: Find is its search
 * box (#18), Card Info is the row under the cursor (#19), and a deck's page opens it on that deck
 * (#23, through the real frame).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppFrame } from "../../app-frame/AppFrame";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { type BrowserMode, commands, type MenuAction } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { MockStore } from "../../ipc/mock/base";
import { type CommandBus, createCommandBus } from "../../platform";
import { Browser } from "./Browser";
import { BROWSER_VIEW_KEY } from "./view-prefs";

// The waits are for a slow machine; what they wait for is quick.
configure({ asyncUtilTimeout: 5000 });

let store: MockStore;
let bus: CommandBus;

beforeAll(async () => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  await Promise.all([
    import("../card-info/CardInfoSheet"),
    import("../deck/DeckOverview"),
    import("./Browser"),
  ]);
});
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  bus = createCommandBus();
});
afterEach(() => {
  clearMocks();
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

const menu = (action: MenuAction) => {
  act(() => {
    bus.dispatch(action, "menu");
  });
};
const browse = (mode: BrowserMode = "cards") =>
  renderThemed(
    <CommandBusContext value={bus}>
      <Browser storage={null} initialMode={mode} initialSearch="" />
    </CommandBusContext>,
  );
async function rows(name: string) {
  const grid = await screen.findByRole("grid", { name });
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return within(grid).getAllByRole("row").slice(1);
}

describe("the menu's actions in Browse", { timeout: 30_000 }, () => {
  it("Find goes to the search box, with its text selected; the palette stays closed", async () => {
    renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          mounts={{}}
          initialRoute={{ screen: "browse", param: "is:due" }}
        />
      </CommandBusContext>,
    );
    const box = await screen.findByRole<HTMLInputElement>("combobox", { name: "Search cards" });
    menu("find");
    expect(box).toHaveFocus();
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, "is:due".length]);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Elsewhere it is the palette again.
    menu("goDecks");
    await screen.findByRole("heading", { level: 1, name: "Decks" });
    menu("find");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("Ctrl+F from a row selects the search too, so typing replaces it", async () => {
    renderThemed(
      <CommandBusContext value={bus}>
        <Browser storage={null} initialMode="cards" initialSearch="is:due" />
      </CommandBusContext>,
    );
    const box = await screen.findByRole<HTMLInputElement>("combobox", { name: "Search cards" });
    screen.getByRole("grid", { name: "Cards" }).focus();
    await userEvent.keyboard("{Control>}f{/Control}");
    expect(box).toHaveFocus();
    await userEvent.keyboard("tag:verb");
    expect(box).toHaveValue("tag:verb");
  });

  it("Card Info shows the card under the cursor, then the next one", async () => {
    const asked = vi.spyOn(commands, "statsCard");
    browse();
    const [first, second] = await rows("Cards");
    if (!first || !second) throw new Error("no rows");
    await userEvent.click(first);
    menu("openCardInfo");
    expect(await screen.findByRole("dialog", { name: "Card Info" })).toBeInTheDocument();
    await waitFor(() => {
      expect(asked).toHaveBeenLastCalledWith(store.cards[0]?.id);
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await userEvent.click(second);
    menu("openCardInfo");
    await waitFor(() => {
      expect(asked).toHaveBeenLastCalledWith(store.cards[1]?.id);
    });
  });

  it("in notes mode it is the note's first card; with no row it says there is no card", async () => {
    const asked = vi.spyOn(commands, "statsCard");
    browse("notes");
    const [first] = await rows("Notes");
    menu("openCardInfo");
    expect(await screen.findByText("No card selected")).toBeInTheDocument();
    expect(asked).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    if (!first) throw new Error("no rows");
    await userEvent.click(first);
    menu("openCardInfo");
    const note = store.notes[0]?.id;
    await waitFor(() => {
      expect(asked).toHaveBeenLastCalledWith(store.cards.find((c) => c.noteId === note)?.id);
    });
  });

  it("Browse Deck on a deck's page opens Browse on that deck", async () => {
    const deck = store.decks.find((d) => d.name === "Spanish");
    if (!deck) throw new Error("mock deck");
    renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          mounts={{}}
          initialRoute={{ screen: "deck", param: String(deck.id) }}
        />
      </CommandBusContext>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Browse Deck" }, { timeout: 10_000 }),
    );
    const built = await commands.searchBuild([{ deck: "Spanish" }], "and");
    const box = await screen.findByRole("combobox", { name: "Search cards" }, { timeout: 10_000 });
    expect(box).toHaveValue(built.status === "ok" ? built.data : "");
    expect(box).toHaveValue("deck:Spanish");
  });
});
