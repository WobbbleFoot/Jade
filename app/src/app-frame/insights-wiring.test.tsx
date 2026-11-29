import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { renderThemed } from "../design/testing";
import { mockCommands } from "../ipc/bindings";
import { type CommandBus, createCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { initialNavigation } from "./navigation";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

afterEach(() => {
  clearMocks();
});

/** The Insights mount hands its three links to the frame (P18.05c). */
describe("Insights links in the app frame", () => {
  const current: number[] = [];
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
            onOpenStats(77);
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
    mockCommands({
      decksSetCurrent: ({ id }) => {
        current.push(id);
        return {} as never;
      },
    });
    return renderThemed(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={registry}
          overlays={overlays}
          initialRoute={initialNavigation({ screen: "insights" }).stack[0]}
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

  it("Detailed charts makes the deck current and opens Statistics on it", async () => {
    renderFrame();
    await userEvent.setup().click(await screen.findByRole("button", { name: "charts" }));
    expect(await screen.findByRole("heading", { name: "stats deck" })).toBeVisible();
    await waitFor(() => {
      expect(current).toContain(77);
    });
  });

  it("Full card info opens the Card Info sheet on that card", async () => {
    renderFrame();
    await userEvent.setup().click(await screen.findByRole("button", { name: "card info" }));
    expect(await screen.findByText("card info for 1234")).toBeInTheDocument();
  });
});
