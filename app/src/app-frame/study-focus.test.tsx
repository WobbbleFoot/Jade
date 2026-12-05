/**
 * Focus layout (DESIGN_SYSTEM §5.3, AW-REF-c1; owner 2026-12-04 "Add it now"): while Study is on
 * screen the sidebar is folded away. Leaving Study brings back the sidebar as the user had it.
 * The toggle still opens it during Study, for that visit only; nothing about Study is saved, so
 * the device memory and the "Show sidebar" setting stay as they were.
 */
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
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

function launch(storage = memoryStorage()) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  const view = renderThemed(
    <AppSettingsContext value={SETTINGS}>
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={storage}
          screens={SCREENS}
          overlays={{}}
        />
      </CommandBusContext>
    </AppSettingsContext>,
    { platform: "linux" },
  );
  return {
    storage,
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
