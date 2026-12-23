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
  const customStudy = vi.fn((args: Parameters<typeof handlers.schedulerCustomStudy>[0]) => {
    raised = true;
    return handlers.schedulerCustomStudy(args);
  });
  const windowsOpen = vi.fn(() => null);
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
  });
  const bus: CommandBus = createCommandBus();
  off = installCommandBus(bus, { platform: "linux", tauri: false });
  renderThemed(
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
    </CommandBusContext>,
    { platform: "linux" },
  );
  return { bus, customStudy, windowsOpen };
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
      import("../features/filtered/CustomStudyDialog"),
      import("../features/filtered/FilteredDeckSheet"),
    ]);
  }, 60_000);

  it("increase today's limit on the end screen: the next new card shows", async () => {
    const t = launch(CORE.normalDeck, { screen: "study", param: CORE.normalDeck.name });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Custom Study/ }));
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    await user.click(await within(dialog).findByRole("button", { name: "OK" }));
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
});
