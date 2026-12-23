/**
 * OPTIONS-WINDOW-a across the seam: the app's own screens and sheets, answered by what the core
 * really returned (`app_fixture.json`, kept true by core's `the_app_fixture_is_cores_own_answers`),
 * so the mock's idea of a filtered deck or a queue decides nothing here.
 */
import { readFileSync } from "node:fs";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import {
  type CustomStudyDefaults,
  type Deck,
  type FilteredDeckForUpdate,
  mockCommands,
  type QueuedCards,
} from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import { IpcQueryProvider } from "../ipc/queries";
import { studySummaryHandlers } from "../ipc/mock/scenarios/study-summary";
import { fakeRendered } from "../features/study/test-fixtures";
import { type CommandBus, createCommandBus, installCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import type { Route } from "./navigation";
import { DEFAULT_OVERLAYS, DEFAULT_SCREENS } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const CORE = JSON.parse(
  readFileSync("../crates/core/src/scheduler/filtered/app_fixture.json", "utf8"),
) as {
  normalDeck: Deck;
  customStudyDefaults: CustomStudyDefaults;
  queueAtLimit: QueuedCards;
  queueAfterRaise: QueuedCards;
  filteredDeck: Deck;
  filteredForUpdate: FilteredDeckForUpdate;
};

let off: () => void = () => undefined;

function launch(current: Deck, initialRoute: Route) {
  const { handlers } = buildMockHandlers("typical");
  let raised = false;
  let filteredName = CORE.filteredForUpdate.name;
  const customStudy = vi.fn((args: Parameters<typeof handlers.schedulerCustomStudy>[0]) => {
    raised = true;
    return handlers.schedulerCustomStudy(args);
  });
  const windowsOpen = vi.fn(() => null);
  const save = vi.fn(async (args: Parameters<typeof handlers.schedulerFilteredSave>[0]) => {
    filteredName = args.deck.name;
    return { ...(await handlers.schedulerFilteredSave(args)), output: args.deck.id };
  });
  mockCommands({
    ...handlers,
    // Nothing answered: the end screen with the Custom Study link.
    ...studySummaryHandlers("empty"),
    windowsOpen,
    configGetJson: (args) => (args.key === "curDeck" ? current.id : handlers.configGetJson(args)),
    decksGet: ({ id }) =>
      [CORE.normalDeck, CORE.filteredDeck].find((deck) => deck.id === id) ?? null,
    renderCard: ({ cardId }) => fakeRendered(cardId),
    studyQueuedCards: () => (raised ? CORE.queueAfterRaise : CORE.queueAtLimit),
    schedulerCustomStudyDefaults: () => CORE.customStudyDefaults,
    schedulerCustomStudy: customStudy,
    schedulerFilteredGet: () => CORE.filteredForUpdate,
    schedulerFilteredSave: save,
    // The mock's tree, plus core's filtered deck under the name it has now.
    studyDeckTree: async () => {
      const tree = await handlers.studyDeckTree();
      const [node] = tree.children;
      if (!node) throw new Error("the mock tree has no deck");
      const cram = { ...node, deckId: CORE.filteredDeck.id, name: filteredName, filtered: true };
      return { ...tree, children: [...tree.children, { ...cram, children: [] }] };
    },
  });
  const bus: CommandBus = createCommandBus();
  off = installCommandBus(bus, { platform: "linux", tauri: false });
  renderThemed(
    <IpcQueryProvider>
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={DEFAULT_SCREENS}
          overlays={DEFAULT_OVERLAYS}
          mounts={{}}
          initialRoute={initialRoute}
        />
      </CommandBusContext>
    </IpcQueryProvider>,
    { platform: "linux" },
  );
  return { bus, customStudy, save, windowsOpen };
}

afterEach(() => {
  off();
  clearMocks();
});

describe("on the core's own answers", { timeout: 60_000 }, () => {
  // Lazy chunks: loaded up front so a busy machine can't race them.
  beforeAll(async () => {
    await Promise.all([
      import("../features/study/StudyScreen"),
      import("../features/deck/DeckOverview"),
      import("../features/filtered/CustomStudyDialog"),
      import("../features/filtered/FilteredDeckSheet"),
    ]);
  }, 60_000);

  it("increase today's limit on the end screen: the next new card shows", async () => {
    const t = launch(CORE.normalDeck, { screen: "study", param: CORE.normalDeck.name });
    const user = userEvent.setup();
    // The whole app starts here, so a busy machine gets more than the usual second.
    const link = await screen.findByRole("button", { name: /^Custom Study/ }, { timeout: 15_000 });
    await user.click(link);
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    await user.click(await within(dialog).findByRole("button", { name: "Change Limit" }));
    expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(t.customStudy).toHaveBeenCalledTimes(1);
    expect(t.customStudy.mock.calls[0]?.[0]).toMatchObject({ deckId: CORE.normalDeck.id });
    expect(screen.queryByRole("dialog", { name: "Custom Study" })).toBeNull();
  });

  it("Options on a filtered deck: its sheet, holding that deck's settings", async () => {
    const t = launch(CORE.filteredDeck, { screen: "decks" });
    act(() => {
      t.bus.dispatch("openDeckOptions", "menu");
    });
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(within(sheet).getByDisplayValue(CORE.filteredForUpdate.name)).toBeInTheDocument();
    });
    expect(
      within(sheet).getByDisplayValue(CORE.filteredForUpdate.config.searchTerms[0]?.search ?? "?"),
    ).toBeInTheDocument();
    expect(t.windowsOpen).not.toHaveBeenCalled();
  });

  it("saved from Options over that deck's own page: the page shows the new name", async () => {
    const { id, name } = CORE.filteredDeck;
    const t = launch(CORE.filteredDeck, { screen: "deck", param: String(id) });
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
    act(() => {
      t.bus.dispatch("openDeckOptions", "menu");
    });
    const sheet = await screen.findByRole("dialog");
    const field = await within(sheet).findByDisplayValue(name);
    await user.clear(field);
    await user.type(field, "Evening Cram");
    await user.click(within(sheet).getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByRole("heading", { name: "Evening Cram" })).toBeInTheDocument();
    expect(t.save).toHaveBeenCalledTimes(1);
    expect(t.save.mock.calls[0]?.[0].deck.id).toBe(id);
    expect(screen.queryByRole("heading", { name })).toBeNull();
  });
});
