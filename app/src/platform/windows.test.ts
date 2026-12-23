import { clearMocks } from "@tauri-apps/api/mocks";
import { mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import { createCommandBus } from "./bus";
import { installCommandBus, registerDefaultHandlers } from "./index";
import { openWindow, WINDOW_ACTIONS, windowLabel } from "./windows";

afterEach(() => {
  clearMocks();
});

describe("window actions (WIRE-DECKOPTIONS)", () => {
  it("maps Deck Options to its window and label", () => {
    expect(WINDOW_ACTIONS.openDeckOptions).toBe("deckOptions");
    expect(windowLabel("deckOptions")).toBe("deck-options");
  });

  it("opens the Deck Options window from the bus, with no parameter", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    const bus = createCommandBus();
    const off = registerDefaultHandlers(bus);
    expect(bus.handles("openDeckOptions")).toBe(true);
    expect(bus.dispatch("openDeckOptions", "program")).toBe(true);
    await vi.waitFor(() => {
      expect(windowsOpen).toHaveBeenCalledWith({
        window: "deckOptions",
        deck: null,
        suggested: false,
      });
    });
    off();
  });

  // Decision D (master, 2026-11-29): bare "O" opens Deck Options for the current deck from any
  // main-window screen, as bare "I" does for Card Info.
  it("opens Deck Options from the bare O key on any main-window screen", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "o", code: "KeyO", bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(windowsOpen).toHaveBeenCalledWith({
        window: "deckOptions",
        deck: null,
        suggested: false,
      });
    });
    off();
  });

  it("names the deck a window is opened for (OPTIONS-WINDOW b)", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    await openWindow("add", 7);
    expect(windowsOpen).toHaveBeenLastCalledWith({ window: "add", deck: 7, suggested: false });
    await openWindow("add", 7, true);
    expect(windowsOpen).toHaveBeenLastCalledWith({ window: "add", deck: 7, suggested: true });
  });
});
