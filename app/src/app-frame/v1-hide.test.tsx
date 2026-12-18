/**
 * V1-HIDE-b (A-V1-NO-SYNC-PLUGINS): with the shipped flags (`platform/features.json`: sync and
 * plugins off) the main window's frame has no way into either. Nothing calls a sync or plugin
 * command at launch (a refused `sync_whoami` would otherwise count as signed in, sync at launch
 * and hold the window on close), and the toolbar, ⌘⇧Y, the palette and the Windows ••• menu show
 * no Sync. With a flag on, the mounts and the menu item come back: the gate follows the flag.
 */
import { invoke as coreInvoke } from "@tauri-apps/api/core";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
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

const flags = vi.hoisted(() => ({ sync: false, plugins: false, help: false, shortcuts: false }));
vi.mock("../platform/features", async (importOriginal) => {
  const real = await importOriginal<typeof import("../platform/features")>();
  const featureEnabled = (feature: keyof typeof flags) => flags[feature];
  return {
    ...real,
    featureEnabled,
    // The bus asks `actionShipped`, which in the real module reads the real flags.
    actionShipped: (action: MenuAction) => real.actionShipped(action, featureEnabled),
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

/** The calls this test's app made: recording opens when `renderApp` renders it. */
let calls: string[];
/** Calls made before that (a finished test's tree calling late), kept apart (V1-HIDE-CALLS-LEAK). */
let stray: string[];
let recording: boolean;
/**
 * This test's command calls not yet settled, by call number (event plumbing `plugin:event|*` not
 * counted). Each test gets its own map, held by its own wrapper, so a call of an earlier test
 * that settles late cannot change this test's count.
 */
let pending: Map<number, string>;
let bus: CommandBus;
let uninstall: () => void;
let mockIpc: ReturnType<typeof installMockIpc>;

/** Lets queued promise callbacks run (microtasks only, no timer). */
async function flushMicrotasks() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
  flags.help = shipped.help;
  flags.shortcuts = shipped.shortcuts;
  closeWindow.loads = 0;
  closeWindow.handlers = 0;
  uninstall = () => undefined;
  mockIpc = installMockIpc("?dataset=typical");
  // Every IPC call the page makes goes through this one function (`@tauri-apps/api/core`).
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => unknown };
    }
  ).__TAURI_INTERNALS__;
  const invoke = internals.invoke.bind(internals);
  calls = [];
  stray = [];
  recording = false;
  const mine = new Map<number, string>();
  pending = mine;
  let next = 0;
  internals.invoke = (cmd, ...rest) => {
    (recording ? calls : stray).push(cmd);
    const result = invoke(cmd, ...rest);
    if (!cmd.startsWith("plugin:event|")) {
      const id = next;
      next += 1;
      mine.set(id, cmd);
      const settle = () => {
        mine.delete(id);
      };
      void Promise.resolve(result).then(settle, settle);
    }
    return result;
  };
});
// Runs before the setup file's `cleanup` (after-hooks run in reverse order of registration).
afterEach(async () => {
  recording = false;
  const mine = pending;
  // Unmount while the mock IPC is still installed, then wait until every command this test's
  // wrapper started has settled. This only narrows the leak: a call this test's tree starts later
  // (a timer, a lazy chunk) still reaches the next test's mock IPC. Only the record is split: it
  // goes to that test's `stray` if it comes before its `renderApp()`, and to its `calls` after.
  try {
    act(() => {
      cleanup();
    });
    await waitFor(
      () => {
        if (mine.size > 0) {
          throw new Error(`commands still pending after unmount: ${[...mine.values()].join(", ")}`);
        }
      },
      { timeout: 20_000, onTimeout: (error) => error },
    );
    await flushMicrotasks();
  } finally {
    uninstall();
    act(() => {
      toast.dismiss();
    });
    clearMocks();
  }
}, 30_000);

/** The main window as `App.tsx` renders it: default screens and default mounts. */
function renderApp() {
  recording = true;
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
  await flushMicrotasks();
}

function menuActions(entries: readonly MenuEntry[]): MenuAction[] {
  return entries.flatMap((entry) =>
    entry === "-" ? [] : typeof entry === "object" ? menuActions(entry.items) : [entry],
  );
}

// Above settled()'s own budgets (10 s + 20 s), so its clearer failure comes first.
describe("v1 ships without sync and plugins (shipped flags)", { timeout: 60_000 }, () => {
  it("the shipped flags are off", () => {
    expect(shipped).toEqual({ sync: false, plugins: false, help: false, shortcuts: false });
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

  // AW-CLEAN-c1: opened and typed into for real (palette-v1-hide.test.tsx), with a control that
  // finds a listed action first; without them this passed with sync switched on.
  it("the palette lists no Sync", async () => {
    // A returning user: the welcome flow would open over the palette and hide it from the queries.
    mockIpc.config.set("onboardingDone", true);
    renderApp();
    await settled();
    act(() => {
      bus.dispatch("commandPalette", "menu");
    });
    // Not hidden behind another modal: the queries below would then find no option and pass.
    await screen.findByRole("dialog", { name: "Command Palette" });
    const input = screen.getByRole("combobox", { name: "Search actions and screens" });
    await waitFor(() => {
      expect(input).toHaveFocus();
    });
    const optionNames = () =>
      within(screen.getByRole("listbox"))
        .queryAllByRole("option")
        .map((option) => option.textContent);
    const user = userEvent.setup();
    await user.type(input, "check database");
    expect(optionNames().some((name) => /check database/i.test(name))).toBe(true);
    await user.clear(input);
    await user.type(input, "sync");
    expect(optionNames().filter((name) => /sync/i.test(name))).toEqual([]);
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

  // A-V1-GAPS: Help and Keyboard Shortcuts have no screen in v1.
  it("the Windows ••• menu has neither Help nor Keyboard Shortcuts, but keeps the rest of Help", () => {
    const help = windowsMenu().find((section) => section.menu === "help");
    expect(menuActions(help?.items ?? [])).toEqual(["showOnboarding", "about"]);
    for (const section of windowsMenu()) {
      expect(menuActions(section.items)).not.toContain("openHelp");
      expect(menuActions(section.items)).not.toContain("showShortcuts");
    }
  });

  it("F1 and Ctrl+/ open nothing, and the bus has no way into either", async () => {
    renderApp();
    await settled();
    expect(bus.handles("openHelp")).toBe(false);
    expect(bus.handles("showShortcuts")).toBe(false);
    const user = userEvent.setup();
    const dialogs = screen.queryAllByRole("dialog").length;
    await user.keyboard("{F1}");
    await user.keyboard("{Control>}/{/Control}");
    expect(screen.queryAllByRole("dialog")).toHaveLength(dialogs);
    // Even a handler registered later (a screen, a plugin) cannot bring them back.
    const ran = vi.fn();
    bus.register("openHelp", ran);
    bus.register("showShortcuts", ran);
    expect(bus.handles("openHelp")).toBe(false);
    expect(bus.dispatch("openHelp", "menu")).toBe(false);
    expect(bus.dispatch("showShortcuts", "palette")).toBe(false);
    expect(ran).not.toHaveBeenCalled();
  });

  it("the palette lists neither Help nor Keyboard Shortcuts", async () => {
    mockIpc.config.set("onboardingDone", true);
    renderApp();
    await settled();
    // Handlers exist (a screen could register them): the gate, not their absence, hides the rows.
    bus.register("openHelp", () => undefined);
    bus.register("showShortcuts", () => undefined);
    act(() => {
      bus.dispatch("commandPalette", "menu");
    });
    await screen.findByRole("dialog", { name: "Command Palette" });
    const input = screen.getByRole("combobox", { name: "Search actions and screens" });
    await waitFor(() => {
      expect(input).toHaveFocus();
    });
    const optionNames = () =>
      within(screen.getByRole("listbox"))
        .queryAllByRole("option")
        .map((option) => option.textContent);
    const user = userEvent.setup();
    await user.type(input, "keyboard shortcuts");
    expect(optionNames().filter((name) => /keyboard shortcuts/i.test(name))).toEqual([]);
    await user.clear(input);
    await user.type(input, "help");
    expect(optionNames().filter((name) => /\bhelp\b/i.test(name))).toEqual([]);
    // Control: an action that is shipped is listed.
    await user.clear(input);
    await user.type(input, "check database");
    expect(optionNames().some((name) => /check database/i.test(name))).toBe(true);
  });

  it("the default mounts hold neither the sync button nor the plugin runtime", () => {
    expect(DEFAULT_MOUNTS.sync).toBeUndefined();
    expect(DEFAULT_MOUNTS.plugins).toBeUndefined();
  });
});

describe("the gate follows the flag", () => {
  it("a build with Help and Keyboard Shortcuts on lists each once in the Windows menu", async () => {
    flags.help = true;
    flags.shortcuts = true;
    vi.resetModules();
    const { windowsMenu: menuOn } = await import("./windows-menu");
    const help = menuOn().find((section) => section.menu === "help");
    const actions = menuActions(help?.items ?? []);
    expect(actions.filter((a) => a === "openHelp")).toHaveLength(1);
    expect(actions.filter((a) => a === "showShortcuts")).toHaveLength(1);
  });

  it("a flag on lets the bus reach the action again", async () => {
    flags.help = true;
    vi.resetModules();
    const { createCommandBus: make } = await import("../platform/bus");
    const onBus = make();
    const ran = vi.fn();
    onBus.register("openHelp", ran);
    expect(onBus.handles("openHelp")).toBe(true);
    expect(onBus.dispatch("openHelp", "menu")).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
    // Shortcuts stayed off.
    onBus.register("showShortcuts", ran);
    expect(onBus.handles("showShortcuts")).toBe(false);
  });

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

/** A tree whose `sync_whoami` waits on `gate`: it calls after it is gone. */
function Leaker({ gate }: { gate: Promise<void> }) {
  useEffect(() => {
    void gate.then(() => coreInvoke("sync_whoami")).catch(() => undefined);
  }, [gate]);
  return null;
}

// A call a tree that is gone makes late (a mount effect waiting on a promise or a lazy chunk) must
// not land in the record of the app rendered after it: across tests, that made "calls no sync or
// plugin command at launch" flaky (V1-HIDE-CALLS-LEAK). The test mounts and unmounts its own
// leaking tree, so it runs alone (`-t`) or in any order.
describe("the call recorder", { timeout: 60_000 }, () => {
  it("does not record a late call of a tree unmounted before the app rendered", async () => {
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    render(<Leaker gate={gate} />);
    act(() => {
      cleanup();
    });
    openGate();
    // Let the late call reach the IPC before the app renders.
    await flushMicrotasks();
    renderApp();
    await settled();
    expect(calls.filter((cmd) => FEATURE_COMMAND.test(cmd))).toEqual([]);
    // The late call did happen: the recorder kept it apart instead of missing it.
    expect(stray).toContain("sync_whoami");
  });
});
