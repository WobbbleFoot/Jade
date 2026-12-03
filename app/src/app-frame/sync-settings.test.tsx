/**
 * Settings › Sync reaches the sync button's controller: "Sync when opening and closing" starts a
 * sync when the window opens, and "Sync media" decides whether media follows the collection.
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS, type UiPrefs } from "../features/settings/model";
import type { SyncApi } from "../features/sync/api";
import type { CloseRequest } from "../features/sync/closeWindow";
import SyncMount from "./SyncMount";

// The main window, as Tauri would give it (SYNC-ON-CLOSE): one close handler at most.
const mainWindow = vi.hoisted(() => {
  const w = {
    handler: null as ((e: CloseRequest) => void) | null,
    destroyed: 0,
  };
  return w;
});
vi.mock("../features/sync/closeWindow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/sync/closeWindow")>()),
  loadCloseWindow: () =>
    Promise.resolve({
      label: "main",
      onCloseRequested: (h: (e: CloseRequest) => void) => {
        mainWindow.handler = h;
        return Promise.resolve(() => {
          mainWindow.handler = null;
        });
      },
      destroy: () => {
        mainWindow.destroyed += 1;
        return Promise.resolve();
      },
    }),
}));
beforeEach(() => {
  mainWindow.handler = null;
  mainWindow.destroyed = 0;
});

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const noop = () => undefined;

function syncApi(over: Partial<SyncApi> = {}) {
  const api = {
    syncLogin: () => ok(null),
    syncLogout: () => ok(null),
    syncStatus: () => ok("idle" as const),
    syncWhoami: () => ok({ serverUrl: "https://sync.example.com", username: "ada" }),
    syncRegister: () => ok(null),
    syncFullSyncSummary: () => ok(null),
    syncCollection: vi.fn(() => ok("success" as const)),
    syncFull: () => ok(null),
    syncMedia: vi.fn(() => ok(null)),
    jobsCancel: () => ok(null),
    jobsNewId: () => ok(2 ** 20),
    listenProgress: () => Promise.resolve(noop),
    listenState: () => Promise.resolve(noop),
    ...over,
  };
  return api as typeof api & SyncApi;
}

function open(api: SyncApi, ui: Partial<UiPrefs>, loaded = true) {
  const settings: AppSettings = {
    ui: { ...DEFAULT_UI_PREFS, ...ui },
    prefs: null,
    lastDeckId: null,
    loaded,
  };
  return renderThemed(
    <AppSettingsContext value={settings}>
      <SyncMount api={api} />
    </AppSettingsContext>,
  );
}

/** Lets the account check and any sync it starts run to the end. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
});

describe("Sync when opening and closing", () => {
  it("on: a signed-in user's collection syncs once when the window opens", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: true });
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(api.syncCollection).toHaveBeenCalledTimes(1);
  });

  it("off: nothing syncs until the user asks", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: false });
    await settle();
    expect(api.syncCollection).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(1);
    });
  });

  it("on, but signed out: nothing syncs", async () => {
    const api = syncApi({ syncWhoami: () => ok(null) });
    open(api, { autoSyncOnOpenClose: true });
    await settle();
    expect(api.syncCollection).not.toHaveBeenCalled();
  });

  it("on: closing the window syncs first, then closes it", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: true });
    await waitFor(() => {
      expect(mainWindow.handler).not.toBeNull();
    });
    await settle();
    let prevented = false;
    act(() => {
      mainWindow.handler?.({
        preventDefault: () => {
          prevented = true;
        },
      });
    });
    expect(prevented).toBe(true);
    await waitFor(() => {
      expect(mainWindow.destroyed).toBe(1);
    });
    // Once when the window opened, once before it closed.
    expect(api.syncCollection).toHaveBeenCalledTimes(2);
  });

  it("off: closing is left to the platform (no close handler)", async () => {
    open(syncApi(), { autoSyncOnOpenClose: false });
    await settle();
    expect(mainWindow.handler).toBeNull();
  });

  it("does nothing before the saved settings have arrived", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: true }, false);
    await settle();
    expect(api.syncCollection).not.toHaveBeenCalled();
  });
});

describe("Sync media", () => {
  it("on: media follows the collection", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: false, syncMedia: true });
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => {
      expect(api.syncMedia).toHaveBeenCalledTimes(1);
    });
  });

  it("off: the collection syncs and media is left alone", async () => {
    const api = syncApi();
    open(api, { autoSyncOnOpenClose: false, syncMedia: false });
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(api.syncMedia).not.toHaveBeenCalled();
    // The sync still finishes: the button is ready for the next one.
    await userEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(2);
    });
  });
});
