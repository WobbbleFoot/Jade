/**
 * Settings › General in the main window's frame: "Show sidebar" and "On launch, show".
 * The settings come from `useAppSettings` (the collection); the frame also remembers on this
 * device what the user last did with the sidebar toggle.
 */
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS, type UiPrefs } from "../features/settings/model";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage } from "./AppFrame";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

function memoryStorage(): FrameStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const settings = (
  ui: Partial<UiPrefs>,
  rest: Partial<Omit<AppSettings, "ui">> = {},
): AppSettings => ({
  ui: { ...DEFAULT_UI_PREFS, ...ui },
  prefs: null,
  lastDeckId: null,
  loaded: true,
  ...rest,
});

const SCREENS: ScreenRegistry = {
  today: () => <p>today screen</p>,
  deck: ({ param }) => <p>{`deck screen ${param ?? ""}`}</p>,
  stats: () => <p>stats screen</p>,
};

let bus: CommandBus;
let uninstall: () => void = () => undefined;

/** One launch of the main window: the same `storage` across calls is the same device. */
function launch(value: AppSettings, storage = memoryStorage()) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  let setSettings: (next: AppSettings) => void = () => undefined;
  function Window() {
    const [current, setCurrent] = useState(value);
    setSettings = setCurrent;
    return (
      <AppSettingsContext value={current}>
        <CommandBusContext value={bus}>
          <AppFrame
            platform="linux"
            tauri={false}
            storage={storage}
            screens={SCREENS}
            overlays={{}}
          />
        </CommandBusContext>
      </AppSettingsContext>
    );
  }
  const view = renderThemed(<Window />, { platform: "linux" });
  return {
    storage,
    /** The settings change while the window is open (saved in Settings, or synced in). */
    change: (next: AppSettings) => {
      act(() => {
        setSettings(next);
      });
    },
    quit: () => {
      view.unmount();
      uninstall();
    },
  };
}

afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
});

const sidebarShown = () =>
  screen.getByRole("button", { name: "Toggle Sidebar" }).getAttribute("aria-pressed") === "true";

describe("Show sidebar", () => {
  it("is shown by default", () => {
    launch(settings({}));
    expect(sidebarShown()).toBe(true);
  });

  it("turned off in Settings: hidden at once, and hidden on the next launch", () => {
    const first = launch(settings({ showSidebar: true }));
    expect(sidebarShown()).toBe(true);
    first.change(settings({ showSidebar: false }));
    expect(sidebarShown()).toBe(false);
    first.quit();

    launch(settings({ showSidebar: false }), first.storage);
    expect(sidebarShown()).toBe(false);
  });

  it("a setting that arrives already off (first launch on this device) is applied", () => {
    launch(settings({ showSidebar: false }));
    expect(sidebarShown()).toBe(false);
  });

  it("waits for the saved settings before acting on them", () => {
    const window1 = launch(settings({ showSidebar: true }, { loaded: false }));
    expect(sidebarShown()).toBe(true);
    window1.change(settings({ showSidebar: false }));
    expect(sidebarShown()).toBe(false);
  });

  it("the toolbar toggle is remembered on this device; the unchanged setting does not undo it", async () => {
    const user = userEvent.setup();
    const first = launch(settings({ showSidebar: true }));
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarShown()).toBe(false);
    first.quit();

    const second = launch(settings({ showSidebar: true }), first.storage);
    expect(sidebarShown()).toBe(false);
    // Changing the setting afterwards wins again: it is the most recent choice.
    second.change(settings({ showSidebar: false }));
    second.change(settings({ showSidebar: true }));
    expect(sidebarShown()).toBe(true);
  });

  it("hidden in Settings, then shown with the toggle: stays shown on the next launch", async () => {
    const user = userEvent.setup();
    const first = launch(settings({ showSidebar: false }));
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarShown()).toBe(true);
    first.quit();

    launch(settings({ showSidebar: false }), first.storage);
    expect(sidebarShown()).toBe(true);
  });
});

describe("On launch, show", () => {
  it("Decks (the default): the Today screen", () => {
    launch(settings({ startupView: "home" }, { lastDeckId: 7 }));
    expect(screen.getByText("today screen")).toBeInTheDocument();
  });

  it("Last studied deck: that deck's screen", () => {
    launch(settings({ startupView: "lastDeck" }, { lastDeckId: 7 }));
    expect(screen.getByText("deck screen 7")).toBeInTheDocument();
  });

  it("Last studied deck, once the saved settings arrive", () => {
    const window1 = launch(settings({}, { loaded: false }));
    expect(screen.getByText("today screen")).toBeInTheDocument();
    window1.change(settings({ startupView: "lastDeck" }, { lastDeckId: 7 }));
    expect(screen.getByText("deck screen 7")).toBeInTheDocument();
  });

  it("falls back to Today when no deck is known", () => {
    launch(settings({ startupView: "lastDeck" }, { lastDeckId: null }));
    expect(screen.getByText("today screen")).toBeInTheDocument();
  });

  it("does not move a user who has already gone somewhere", () => {
    const window1 = launch(settings({}, { loaded: false }));
    act(() => {
      bus.dispatch("openStats", "program");
    });
    expect(screen.getByText("stats screen")).toBeInTheDocument();
    window1.change(settings({ startupView: "lastDeck" }, { lastDeckId: 7 }));
    expect(screen.getByText("stats screen")).toBeInTheDocument();
  });

  it("only at launch: changing the setting later does not navigate", () => {
    const window1 = launch(settings({ startupView: "home" }, { lastDeckId: 7 }));
    window1.change(settings({ startupView: "lastDeck" }, { lastDeckId: 7 }));
    expect(screen.getByText("today screen")).toBeInTheDocument();
  });
});
