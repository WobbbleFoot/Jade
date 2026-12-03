/**
 * WIRE-DECKOPTIONS: the "Options" buttons reach the Deck Options window. These tests use the real
 * bus with the real default handlers (what `main.tsx` installs), so a missing handler fails here.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../design/primitives";
import { renderThemed } from "../design/testing";
import { DeckOverview } from "../features/deck/DeckOverview";
import { DecksScreen } from "../features/home/DecksScreen";
import { mockCommands } from "../ipc/bindings";
import type { MockStore } from "../ipc/mock/base";
import { buildMockHandlers } from "../ipc/mock/install";
import { createCommandBus } from "./bus";
import { registerDefaultHandlers } from "./index";

let store: MockStore;
let calls: string[];
let off: () => void;

beforeEach(() => {
  const built = buildMockHandlers("typical");
  store = built.store;
  calls = [];
  const { handlers } = built;
  mockCommands({
    ...handlers,
    decksSetCurrent: (args) => {
      calls.push(`decksSetCurrent:${args.id}`);
      return handlers.decksSetCurrent(args);
    },
    windowsOpen: (args) => {
      calls.push(`windowsOpen:${args.window}`);
      return handlers.windowsOpen(args);
    },
  });
});
afterEach(() => {
  off();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const japanese = () => {
  const deck = store.decks.find((d) => d.name === "Japanese");
  if (!deck) throw new Error("no Japanese deck");
  return deck;
};

function mount(ui: React.ReactNode) {
  const bus = createCommandBus();
  off = registerDefaultHandlers(bus);
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      {ui}
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  return { user };
}

describe("Deck Options button (WIRE-DECKOPTIONS)", () => {
  it("deck page: Options makes the deck current, then opens the Deck Options window", async () => {
    const deck = japanese();
    const { user } = mount(
      <DeckOverview deckId={deck.id} now={() => new Date(2026, 10, 25, 22)} />,
    );
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    await user.click(screen.getByRole("button", { name: "Options" }));
    await waitFor(() => {
      expect(calls).toEqual([`decksSetCurrent:${deck.id}`, "windowsOpen:deckOptions"]);
    });
  });

  // The deck tree moved from Today to the Decks page (AW-REF-a, plan 5); the flow is the same.
  it("Decks row menu: Options makes the deck current, then opens the window", async () => {
    const deck = japanese();
    const { user } = mount(<DecksScreen onOpenDeck={vi.fn()} />);
    await screen.findByRole("tree", { name: "Decks" });
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("treeitem", { name: /^Japanese/ }),
    });
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /Options/ }));
    await waitFor(() => {
      expect(calls).toEqual([`decksSetCurrent:${deck.id}`, "windowsOpen:deckOptions"]);
    });
  });
});
