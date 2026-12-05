/**
 * Focus layout (DESIGN_SYSTEM §5.3, AW-REF-c1; owner 2026-12-04 "Add it now"): while Study is on
 * screen the sidebar is folded away. Leaving Study brings back the sidebar as the user had it.
 * The toggle still opens it during Study, for that visit only; nothing about Study is saved, so
 * the device memory and the "Show sidebar" setting stay as they were.
 *
 * Settings › Study › "Focus mode while studying" (STUDY-CARD-RESTYLE R3; owner: "users can opt out
 * of focus mode and have side and tool bars if they wish to by changing a single setting"): off,
 * Study is a screen like any other: the sidebar as the user saved it and the full toolbar.
 */
import { act, screen, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage, SIDEBAR_COLLAPSED_KEY } from "./AppFrame";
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

const SETTINGS: AppSettings = {
  ui: { ...DEFAULT_UI_PREFS, showSidebar: true },
  prefs: null,
  lastDeckId: null,
  loaded: true,
};

const SCREENS: ScreenRegistry = {
  today: () => <h1>today screen</h1>,
  study: () => <h1>study screen</h1>,
};

let bus: CommandBus;
let uninstall: () => void = () => undefined;

/** Settings with Focus mode while studying on or off. */
const focusMode = (studyFocus: boolean): AppSettings => ({
  ...SETTINGS,
  ui: { ...SETTINGS.ui, studyFocus },
});

function launch(storage = memoryStorage(), settings = SETTINGS) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  let setSettings: (next: AppSettings) => void = () => undefined;
  function Window() {
    const [current, setCurrent] = useState(settings);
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
    /** The setting changes while the window is open (saved in the Settings window). */
    change: (next: AppSettings) => {
      act(() => {
        setSettings(next);
      });
    },
    quit: () => {
      view.unmount();
    },
  };
}

afterEach(() => {
  uninstall();
});

const sidebarShown = () =>
  screen.getByRole("button", { name: "Toggle Sidebar" }).getAttribute("aria-pressed") === "true";

async function openStudy() {
  act(() => {
    bus.dispatch("studyNow", "program");
  });
  await screen.findByRole("heading", { name: "study screen" });
}

async function backToToday() {
  act(() => {
    bus.dispatch("goBack", "program");
  });
  await screen.findByRole("heading", { name: "today screen" });
}

describe("Study folds the sidebar away", () => {
  it("is folded while Study is on screen and comes back on leaving", async () => {
    launch();
    expect(sidebarShown()).toBe(true);
    await openStudy();
    expect(sidebarShown()).toBe(false);
    await backToToday();
    expect(sidebarShown()).toBe(true);
  });

  it("a sidebar the user had hidden stays hidden after Study", async () => {
    const user = userEvent.setup();
    launch();
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarShown()).toBe(false);
    await openStudy();
    expect(sidebarShown()).toBe(false);
    await backToToday();
    expect(sidebarShown()).toBe(false);
  });

  it("the toggle opens it during Study for that visit only, and saves nothing", async () => {
    const user = userEvent.setup();
    const first = launch();
    const before = new Map(first.storage.data);
    await openStudy();
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarShown()).toBe(true);
    await backToToday();
    expect(sidebarShown()).toBe(true);
    await openStudy();
    expect(sidebarShown()).toBe(false);
    expect(first.storage.data).toEqual(before);
  });
});

describe("Focus mode while studying (STUDY-CARD-RESTYLE R3)", () => {
  const barButtons = () =>
    within(screen.getByRole("toolbar", { name: "Toolbar" }))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
  const FULL_BAR = ["Toggle Sidebar", "Back", "Forward", "Search", "Add"];
  const titleHidden = () => {
    const main = screen.getByRole("main", { name: "Study" });
    return document.getElementById(main.getAttribute("aria-labelledby") ?? "")?.className;
  };

  it("on (the default): the sidebar folds and the toolbar is quiet", async () => {
    launch(memoryStorage(), focusMode(true));
    await openStudy();
    expect(sidebarShown()).toBe(false);
    expect(barButtons()).toEqual(["Toggle Sidebar"]);
  });

  it("off: Study keeps the sidebar and the full toolbar, like any other screen", async () => {
    launch(memoryStorage(), focusMode(false));
    await openStudy();
    expect(sidebarShown()).toBe(true);
    expect(barButtons()).toEqual(FULL_BAR);
    expect(titleHidden()).not.toContain("sr-only");
  });

  it("off: a sidebar the user had hidden stays hidden in Study", async () => {
    const user = userEvent.setup();
    launch(memoryStorage(), focusMode(false));
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    await openStudy();
    expect(sidebarShown()).toBe(false);
  });

  it("off: the toggle in Study is saved, as on any other screen", async () => {
    const user = userEvent.setup();
    const first = launch(memoryStorage(), focusMode(false));
    await openStudy();
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebarShown()).toBe(false);
    expect(first.storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("true");
    await backToToday();
    expect(sidebarShown()).toBe(false);
  });

  it("changing it during Study takes effect at once, both ways", async () => {
    const window1 = launch(memoryStorage(), focusMode(true));
    await openStudy();
    expect(sidebarShown()).toBe(false);
    expect(barButtons()).toEqual(["Toggle Sidebar"]);

    window1.change(focusMode(false));
    expect(sidebarShown()).toBe(true);
    expect(barButtons()).toEqual(FULL_BAR);

    window1.change(focusMode(true));
    expect(sidebarShown()).toBe(false);
    expect(barButtons()).toEqual(["Toggle Sidebar"]);
  });
});
