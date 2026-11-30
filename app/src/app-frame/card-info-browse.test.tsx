// CARDINFO-BROWSE: Card Info's Browse, opened from a screen in the frame, goes to Browse on that
// card (route param `cid:<id>`) and closes the overlay. The Study screen's own sheet gets the same
// handler through the frame's Study adapter.
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { installMockIpc } from "../ipc/mock/install";
import { type CommandBus, createCommandBus, installCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { initialNavigation } from "./navigation";
import {
  DEFAULT_OVERLAYS,
  DEFAULT_SCREENS,
  type ScreenContext,
  type ScreenRegistry,
} from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const REVIEW_CARD = 1_790_000_001_001;

beforeEach(() => {
  const store = installMockIpc("?dataset=typical");
  // Study the deck that holds the review card, so the queue has a card to open Card Info on.
  const deckId = store.cards.find((c) => c.id === REVIEW_CARD)?.deckId;
  if (deckId !== undefined) store.currentDeckId = deckId;
});
afterEach(() => {
  clearMocks();
});

describe("Card Info Browse in the app frame", { timeout: 30_000 }, () => {
  // The overlay and its sheet are lazy chunks; load them up front so a loaded machine cannot race.
  beforeAll(async () => {
    await import("./CardInfoOverlay");
  });

  const screens: ScreenRegistry = {
    insights: ({ onOpenCardInfo }: ScreenContext) => (
      <div>
        <h1>Insights</h1>
        <button
          type="button"
          onClick={() => {
            onOpenCardInfo(REVIEW_CARD);
          }}
        >
          card info
        </button>
      </div>
    ),
    browse: ({ param }: ScreenContext) => <h1>{`browse ${param ?? ""}`}</h1>,
  };

  it("opens Browse on that card and closes the overlay", async () => {
    const bus: CommandBus = createCommandBus();
    renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={screens}
          overlays={DEFAULT_OVERLAYS}
          initialRoute={initialNavigation({ screen: "insights" }).stack[0]}
          insightsEnabled
        />
      </CommandBusContext>,
      { platform: "linux" },
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "card info" }));
    await user.click(await screen.findByRole("button", { name: "Browse" }, { timeout: 10_000 }));
    expect(await screen.findByRole("heading", { name: `browse cid:${REVIEW_CARD}` })).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Card Info" })).not.toBeInTheDocument();
    });
  });
});

describe("the frame's Study adapter", { timeout: 30_000 }, () => {
  // The sheet is a lazy chunk; load it up front so a slow gate machine cannot race the dialog.
  beforeAll(async () => {
    await import("../features/card-info/CardInfoSheet");
  });

  it("forwards onBrowse to the Study screen's Card Info sheet", async () => {
    const Study = DEFAULT_SCREENS.study;
    if (!Study) throw new Error("no study screen in the tree");
    const onBrowse = vi.fn();
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <Study
          param="Spanish"
          onExit={() => undefined}
          onBrowse={onBrowse}
          onOpenDeck={() => undefined}
          onStudy={() => undefined}
          onOpenStats={() => undefined}
          onOpenCardInfo={() => undefined}
        />
      </CommandBusContext.Provider>,
    );
    const user = userEvent.setup();
    await screen.findByRole("button", { name: /show answer/i }, { timeout: 10_000 });
    await user.keyboard("i");
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    expect(onBrowse).toHaveBeenCalledTimes(1);
    expect(onBrowse.mock.calls[0]?.[0]).toMatch(/^cid:\d+$/);
    off();
  });
});
