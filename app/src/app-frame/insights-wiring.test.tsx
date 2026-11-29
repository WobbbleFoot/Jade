import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { renderThemed } from "../design/testing";
import { commands, mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import { type CommandBus, createCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { initialNavigation } from "./navigation";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const DECK = buildMockHandlers("typical").store.decks[0] ?? { id: 0, name: "" };

afterEach(() => {
  clearMocks();
});

/** The Insights mount hands its three links to the frame (P18.05c). */
describe("Insights links in the app frame", () => {
  const registry: ScreenRegistry = {
    insights: ({ onBrowse, onOpenStats, onOpenCardInfo }: ScreenContext) => (
      <div>
        <h1>Insights</h1>
        <button
          type="button"
          onClick={() => {
            onBrowse('deck:"Spanish"');
          }}
        >
          browser
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenStats(DECK.id);
          }}
        >
          charts
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenCardInfo(1234);
          }}
        >
          card info
        </button>
      </div>
    ),
    browse: ({ param }: ScreenContext) => <h1>{`browse ${param ?? ""}`}</h1>,
    stats: ({ param }: ScreenContext) => <h1>{`stats ${param ?? ""}`}</h1>,
  };
  const overlays: OverlayRegistry = {
    cardInfo: ({ open, cardId }) => (open ? <p>{`card info for ${String(cardId)}`}</p> : null),
  };

  function renderFrame() {
    const bus: CommandBus = createCommandBus();
    return renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={registry}
          overlays={overlays}
          initialRoute={initialNavigation({ screen: "insights" }).stack[0]}
          insightsEnabled
        />
      </CommandBusContext>,
      { platform: "linux" },
    );
  }

  it("Open in Browser goes to Browse with the search", async () => {
    renderFrame();
    await userEvent.setup().click(await screen.findByRole("button", { name: "browser" }));
    expect(await screen.findByRole("heading", { name: 'browse deck:"Spanish"' })).toBeVisible();
  });

  it("Detailed charts opens Statistics on that deck and runs no collection operation", async () => {
    const { handlers } = buildMockHandlers("typical");
    const called: string[] = [];
    const recorded: Record<string, unknown> = {};
    for (const [name, handler] of Object.entries(handlers) as [string, (a: unknown) => unknown][]) {
      recorded[name] = (args: unknown) => {
        called.push(name);
        return handler(args);
      };
    }
    mockCommands(recorded);
    const before = await commands.collectionUndoStatus();
    const bus: CommandBus = createCommandBus();
    renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={registry}
          overlays={overlays}
          initialRoute={initialNavigation({ screen: "insights" }).stack[0]}
          insightsEnabled
        />
      </CommandBusContext>,
      { platform: "linux" },
    );
    called.length = 0;
    await userEvent.setup().click(await screen.findByRole("button", { name: "charts" }));
    const expected = `deck:"${DECK.name.replace(/[\\"]/g, "\\$&")}"`;
    expect(await screen.findByRole("heading", { name: `stats ${expected}` })).toBeVisible();
    const mutating = called.filter((name) => /Set|Undo|Redo|Add|Remove|Rename|Update/.test(name));
    expect(mutating).toEqual([]);
    expect(await commands.collectionUndoStatus()).toEqual(before);
  });

  it("Full card info opens the Card Info sheet on that card", async () => {
    renderFrame();
    await userEvent.setup().click(await screen.findByRole("button", { name: "card info" }));
    expect(await screen.findByText("card info for 1234")).toBeInTheDocument();
  });
});
