/**
 * V1-HIDE-b (A-V1-NO-SYNC-PLUGINS): with the shipped flags (`platform/features.json`: sync and
 * plugins off) the main window's frame has no way into either. Nothing calls a sync or plugin
 * command at launch (a refused `sync_whoami` would otherwise count as signed in, sync at launch
 * and hold the window on close), and the toolbar, ⌘⇧Y, the palette and the Windows ••• menu show
 * no Sync. With a flag on, the mounts and the menu item come back: the gate follows the flag.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { installMockIpc } from "../ipc/mock/install";
import type { MenuAction } from "../ipc/bindings";
import shipped from "../platform/features.json";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { DEFAULT_MOUNTS } from "./FrameMounts";
import { CommandBusContext } from "./useActionHandlers";
import { type MenuEntry, windowsMenu } from "./windows-menu";

const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../platform/features", async (importOriginal) => {
  const real = await importOriginal<typeof import("../platform/features")>();
  return {
    ...real,
    featureEnabled: (feature: "sync" | "plugins") => flags[feature],
  };
});

const closeWindow = vi.hoisted(() => ({ loads: 0, handlers: 0 }));
vi.mock("../features/sync/closeWindow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/sync/closeWindow")>()),
  loadCloseWindow: () => {
    closeWindow.loads += 1;
    return Promise.resolve({
      label: "main",
      onCloseRequested: () => {
        closeWindow.handlers += 1;
        return Promise.resolve(() => undefined);
      },
      destroy: () => Promise.resolve(),
    });
  },
}));

/** Commands of a switched-off feature (`features.rs` `Feature::of_command`). */
const FEATURE_COMMAND = /^(sync_|plugins_)|^windows_close_sync_background$/;

// The frame's post-paint mounts are lazy chunks: load them first, so a slow import cannot pass the
// "nothing was called" checks by arriving after them.
beforeAll(async () => {
  await Promise.all([
    import("./HeadlessMounts"),
    import("./SyncMount"),
    import("../features/plugins/PluginRuntime"),
    import("../features/onboarding/OnboardingHost"),
    import("../features/maintenance/MaintenanceMount"),
  ]);
});

let calls: string[];
let bus: CommandBus;
let uninstall: () => void;

beforeEach(() => {
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
  closeWindow.loads = 0;
  closeWindow.handlers = 0;
  uninstall = () => undefined;
  installMockIpc("?dataset=typical");
  // Every IPC call the page makes goes through this one function (`@tauri-apps/api/core`).
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => unknown };
    }
  ).__TAURI_INTERNALS__;
  const invoke = internals.invoke.bind(internals);
  calls = [];
  internals.invoke = (cmd, ...rest) => {
    calls.push(cmd);
    return invoke(cmd, ...rest);
  };
});
afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

/** The main window as `App.tsx` renders it: default screens and default mounts. */
function renderApp() {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame platform="win" storage={null} />
    </CommandBusContext>,
    { platform: "win" },
  );
}

/**
 * Waits until the frame has painted its first heading (the loading placeholder counts) and its
 * post-paint mounts have started.
 */
async function settled() {
  expect(await screen.findByRole("heading", { level: 1 }, { timeout: 10_000 })).toBeVisible();
  // A state, not a clock (TEST-WAITS-1): every default mount has started. The welcome flow's
  // first check is the headless chunk; the Profiles sheet and maintenance register their actions
  // as they mount (maintenance is a lazy chunk of its own, preloaded like the rest in beforeAll).
  // A sync or plugin mount would have called the core in the same mount effects.
  // This is the real wait (the heading above matches the loading placeholder at once), so it gets
  // its own budget: the default 1 s ran out under a loaded gate before the lazy mount chain
  // (HeadlessMounts -> config_get_json -> Profiles sheet -> maintenance) finished (FLAKE-V1-HIDE).
  await waitFor(
    () => {
      expect(calls).toContain("config_get_json");
      expect(bus.handles("switchProfile")).toBe(true);
      expect(bus.handles("checkDatabase")).toBe(true);
    },
    { timeout: 20_000 },
  );
  // Let the effects of that commit and any settled lazy chunk run (microtasks only, no timer).
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

function menuActions(entries: readonly MenuEntry[]): MenuAction[] {
  return entries.flatMap((entry) =>
    entry === "-" ? [] : typeof entry === "object" ? menuActions(entry.items) : [entry],
  );
}

describe("v1 ships without sync and plugins (shipped flags)", { timeout: 30_000 }, () => {
  it("the shipped flags are off", () => {
    expect(shipped).toEqual({ sync: false, plugins: false });
  });

  it("calls no sync or plugin command at launch and arms no close sync", async () => {
    renderApp();
    await settled();
    expect(calls.filter((cmd) => FEATURE_COMMAND.test(cmd))).toEqual([]);
    expect(closeWindow.handlers).toBe(0);
  });

  it("shows no Sync button, and ⌘⇧Y / Ctrl+Shift+Y does nothing", async () => {
    renderApp();
    await settled();
    expect(screen.queryByRole("button", { name: /^Sync\b/ })).toBeNull();
    expect(bus.handles("sync")).toBe(false);
    const user = userEvent.setup();
    // The welcome flow is open on a first launch: the key must add nothing to it.
    const dialogs = screen.queryAllByRole("dialog").length;
    await user.keyboard("{Control>}{Shift>}Y{/Shift}{/Control}");
    expect(screen.queryAllByRole("dialog")).toHaveLength(dialogs);
    expect(screen.queryByRole("dialog", { name: "Sign in to sync" })).toBeNull();
    expect(screen.queryByText(/Sync isn.t available/)).toBeNull();
  });

  it("the palette lists no Sync", async () => {
    renderApp();
    await settled();
    act(() => {
      bus.dispatch("find", "menu");
    });
    await screen.findByRole("combobox", { name: "Search actions and screens" });
    const user = userEvent.setup();
    await user.keyboard("sync");
    const titles = screen.queryAllByRole("option").map((option) => option.textContent);
    expect(titles.some((text) => text.startsWith("Sync"))).toBe(false);
  });

  it("the Windows ••• menu has no Sync and no doubled or edge separator", () => {
    const menu = windowsMenu();
    for (const section of menu) {
      expect(menuActions(section.items)).not.toContain("sync");
      section.items.forEach((entry, index) => {
        if (entry !== "-") return;
        expect(index, `${section.menu}: separator at an edge`).toBeGreaterThan(0);
        expect(index, `${section.menu}: separator at an edge`).toBeLessThan(
          section.items.length - 1,
        );
        expect(section.items[index + 1], `${section.menu}: doubled separator`).not.toBe("-");
      });
    }
  });

  it("the default mounts hold neither the sync button nor the plugin runtime", () => {
    expect(DEFAULT_MOUNTS.sync).toBeUndefined();
    expect(DEFAULT_MOUNTS.plugins).toBeUndefined();
  });
});

describe("the gate follows the flag", () => {
  it("a build with sync and plugins on mounts both and lists Sync in the Windows menu once", async () => {
    flags.sync = true;
    flags.plugins = true;
    vi.resetModules();
    const { DEFAULT_MOUNTS: on } = await import("./FrameMounts");
    expect(on.sync).toEqual({});
    expect(on.plugins).toEqual({});
    const { windowsMenu: menuOn } = await import("./windows-menu");
    const file = menuOn().find((section) => section.menu === "file");
    expect(menuActions(file?.items ?? []).filter((action) => action === "sync")).toHaveLength(1);
  });
});
