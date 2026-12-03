/** SHELL-WIRE-1: what the main window's frame hosts (welcome flow, plugins, profiles, sync). */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { vi } from "vitest";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { commands } from "../ipc/bindings";
import { installMockIpc } from "../ipc/mock/install";
import type { OnboardingApi } from "../features/onboarding/api";
import type { PluginsApi } from "../features/plugins/api";
import type { ProfilesApi } from "../features/profiles/api";
import type { SyncApi } from "../features/sync/api";
import {
  actionShortcut,
  type CommandBus,
  createCommandBus,
  installKeyboardShortcuts,
} from "../platform";
import { AppFrame, type FrameStorage } from "./AppFrame";
import { announceRestore, type FrameMounts } from "./FrameMounts";
import { CommandBusContext } from "./useActionHandlers";

// The frame loads everything it hosts on demand (`React.lazy`). Import those modules once before
// the tests, so each `findBy…` waits for a render and not for a cold module load: under load the
// first import alone took longer than the 1 s wait (SIZE-2; the assertions are unchanged).
beforeAll(async () => {
  await Promise.all([
    import("./HeadlessMounts"),
    import("./SyncMount"),
    import("./SyncDialogs"),
    import("./ProfilesSheet"),
    import("../features/onboarding/OnboardingHost"),
    import("../features/plugins/PluginRuntime"),
  ]);
});

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const noop = () => undefined;

function memoryStorage(): FrameStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function syncApi(over: Partial<SyncApi> = {}): SyncApi {
  return {
    syncLogin: () => ok(null),
    syncLogout: () => ok(null),
    syncStatus: () => ok("idle" as const),
    syncWhoami: () => ok({ serverUrl: "https://sync.example.com", username: "ada" }),
    syncRegister: () => ok(null),
    syncFullSyncSummary: () => ok(null),
    syncCollection: () => ok("success" as const),
    syncFull: () => ok(null),
    syncMedia: () => ok(null),
    jobsCancel: () => ok(null),
    jobsNewId: () => ok(2 ** 20),
    listenProgress: () => Promise.resolve(noop),
    listenState: () => Promise.resolve(noop),
    ...over,
  } as SyncApi;
}

const pluginsApi = (): PluginsApi => ({
  pickPackage: () => Promise.resolve(null),
  list: vi.fn(() => ok([])),
  inspect: vi.fn(),
  install: vi.fn(),
  approve: vi.fn(),
  setEnabled: vi.fn(),
  uninstall: vi.fn(),
});

let bus: CommandBus;
let uninstall: () => void;

function renderFrame(mounts: FrameMounts) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={memoryStorage()}
        screens={{}}
        overlays={{}}
        mounts={mounts}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
}

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("welcome flow and plugin runtime", () => {
  it("shows the welcome flow on first launch and starts the plugin runtime", async () => {
    const onboarding = { ...commands, configGetJson: () => ok(null) } as OnboardingApi;
    const plugins = pluginsApi();
    renderFrame({ onboarding: { api: onboarding }, plugins: { api: plugins } });
    expect(
      await screen.findByRole("dialog", { name: "Remember more, review less" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(plugins.list).toHaveBeenCalled();
    });
  });

  it("stays out of the way once onboarding is done", async () => {
    const configGetJson = vi.fn(() => ok(true));
    renderFrame({ onboarding: { api: { ...commands, configGetJson } } });
    await waitFor(() => {
      expect(configGetJson).toHaveBeenCalled();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("loads the welcome flow on demand when Help asks for it again", async () => {
    const configGetJson = vi.fn(() => ok(true));
    renderFrame({ onboarding: { api: { ...commands, configGetJson } } });
    await waitFor(() => {
      expect(configGetJson).toHaveBeenCalled();
    });
    act(() => {
      bus.dispatch("showOnboarding", "program");
    });
    expect(
      await screen.findByRole("dialog", { name: "Remember more, review less" }, { timeout: 5000 }),
    ).toBeInTheDocument();
  });
});

describe("Profiles and Backups sheet", () => {
  const api = {
    ...commands,
    profilesList: () => ok([{ name: "User 1", lastOpened: null }]),
    profilesCurrent: () => ok<string | null>("User 1"),
    exportListBackups: () => ok([]),
  } as ProfilesApi;

  it("opens on Profiles from Switch Profile and on Backups from Create Backup", async () => {
    renderFrame({ profiles: { api } });
    act(() => {
      bus.dispatch("switchProfile", "program");
    });
    expect(await screen.findByRole("tab", { name: "Profiles", selected: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("tab", { name: "Profiles" })).toBeNull();
    });
    act(() => {
      bus.dispatch("createBackup", "program");
    });
    expect(await screen.findByRole("tab", { name: "Backups", selected: true })).toBeVisible();
  });

  it("a restore announces a profile switch to every window (CCR-15)", async () => {
    mockWindows("main");
    mockIPC(() => null, { shouldMockEvents: true });
    const seen = vi.fn();
    const off = await listen("profile_switched", (event) => {
      seen(event.payload);
    });
    await announceRestore(api);
    await waitFor(() => {
      expect(seen).toHaveBeenCalledWith({ profile: "User 1" });
    });
    off();
  });
});

describe("sync button (A-Q18)", () => {
  it("shows the sync action's own accelerator, never Ctrl+Y (Redo)", async () => {
    renderFrame({ sync: { api: syncApi() } });
    const button = await screen.findByRole("button", { name: "Sync" });
    await userEvent.hover(button);
    // The tooltip lists the keys of the sync action's accelerator: Ctrl, Shift and Y.
    expect(await screen.findByText("Y", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Shift")).toBeInTheDocument();
    expect(screen.getByText("Ctrl")).toBeInTheDocument();
    // And the table agrees: Sync does not take Redo's Ctrl+Y.
    expect(actionShortcut("sync", "linux")).toMatchObject({ key: "Y", shift: true });
  });

  it("runs a sync from the button and from the action", async () => {
    const syncCollection = vi.fn(() => ok("success" as const));
    renderFrame({ sync: { api: syncApi({ syncCollection }) } });
    await userEvent.click(await screen.findByRole("button", { name: "Sync" }));
    await waitFor(() => {
      expect(syncCollection).toHaveBeenCalledTimes(1);
    });
    act(() => {
      bus.dispatch("sync", "keyboard");
    });
    await waitFor(() => {
      expect(syncCollection).toHaveBeenCalledTimes(2);
    });
  });

  it("asks to sign in when there is no account", async () => {
    renderFrame({
      sync: { api: syncApi({ syncWhoami: () => ok(null) }) },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Sign in to sync" }));
    expect(await screen.findByRole("dialog", { name: "Sign in to sync" })).toBeInTheDocument();
  });
});
