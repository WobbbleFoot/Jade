/**
 * MAINTENANCE-MOUNT: the Tools menu's Check Database, Check Media and Empty Cards open the
 * maintenance tools in a sheet over the main window (R29: they were dead actions). Rendered
 * through the real `AppFrame` and its default mount path, on the mock backend.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { StrictMode } from "react";
import { vi } from "vitest";
import { renderThemed } from "../../design/testing";
import { AppFrame, type FrameStorage } from "../../app-frame/AppFrame";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { commands, events, type Progress } from "../../ipc/bindings";
import { NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../../platform";
import type { MaintenanceApi } from "./api";

// The frame loads what it hosts on demand; import it once so each `findBy…` waits for a render
// and not for a cold module load.
beforeAll(async () => {
  await Promise.all([
    import("../../app-frame/HeadlessMounts"),
    import("./MaintenanceMount"),
    import("./MaintenanceSheet"),
  ]);
});

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const withApi = (over: Partial<MaintenanceApi>): MaintenanceApi => ({ ...commands, ...over });

function memoryStorage(): FrameStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

let bus: CommandBus;
let uninstall: () => void;

function renderFrame(api: MaintenanceApi, options: { strict?: boolean } = {}) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  const frame = (
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={memoryStorage()}
        screens={{}}
        overlays={{}}
        mounts={{ maintenance: { api } }}
      />
    </CommandBusContext>
  );
  return renderThemed(options.strict ? <StrictMode>{frame}</StrictMode> : frame, {
    platform: "linux",
  });
}

/** Runs the menu action once the headless mount (a lazy chunk) has registered its handler. */
const dispatch = async (action: "checkDatabase" | "checkMedia" | "emptyCards") => {
  await waitFor(() => {
    expect(bus.handles(action)).toBe(true);
  });
  act(() => {
    bus.dispatch(action, "program");
  });
};

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
  clearMocks();
});

/** Captures the progress listener the job hook registers, so a test can push events. */
function captureProgress() {
  const listeners = new Set<(e: { payload: { jobId: number; progress: Progress } }) => void>();
  vi.spyOn(events.progress, "listen").mockImplementation(((cb: never) => {
    listeners.add(cb);
    return Promise.resolve(() => {
      listeners.delete(cb);
    });
  }) as never);
  return (jobId: number, progress: Progress) => {
    act(() => {
      for (const cb of listeners) cb({ payload: { jobId, progress } });
    });
  };
}

describe("before any action", () => {
  it("has no sheet code in the DOM", async () => {
    renderFrame(commands);
    // The frame and its headless mounts are up (the handler is registered), yet nothing of the
    // maintenance tools is rendered until the first action.
    await waitFor(() => {
      expect(bus.handles("checkDatabase")).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Tools" })).toBeNull();
  });
});

describe("Check Database", () => {
  it("opens on its tab and runs without a click", async () => {
    const maintenanceCheckDatabase = vi.fn(commands.maintenanceCheckDatabase);
    renderFrame(withApi({ maintenanceCheckDatabase }));
    await dispatch("checkDatabase");
    expect(await screen.findByRole("dialog", { name: "Maintenance" })).toBeVisible();
    expect(
      await screen.findByRole("tab", { name: "Check Database", selected: true }),
    ).toBeVisible();
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(maintenanceCheckDatabase).toHaveBeenCalledTimes(1);
    expect(maintenanceCheckDatabase).toHaveBeenCalledWith(expect.any(Number));
    expect(screen.queryByRole("button", { name: "Check Database" })).toBeNull();
    expect(screen.getByRole("button", { name: "Check Again" })).toBeVisible();
  });

  it("runs once under StrictMode (the mount effect runs twice there)", async () => {
    const maintenanceCheckDatabase = vi.fn(commands.maintenanceCheckDatabase);
    renderFrame(withApi({ maintenanceCheckDatabase }), { strict: true });
    await dispatch("checkDatabase");
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(maintenanceCheckDatabase).toHaveBeenCalledTimes(1);
  });

  it("shows the live phase, and Cancel stops it and says nothing changed", async () => {
    const push = captureProgress();
    let finish: () => void = () => undefined;
    let id = 0;
    const jobsCancel = vi.fn(() => {
      finish();
      return ok(null);
    });
    const maintenanceCheckDatabase: MaintenanceApi["maintenanceCheckDatabase"] = (jobId) =>
      new Promise((resolve) => {
        id = jobId;
        finish = () => {
          resolve({ status: "error", error: { kind: "Interrupted", message: "cancelled" } });
        };
      });
    renderFrame(withApi({ maintenanceCheckDatabase, jobsCancel }));
    await dispatch("checkDatabase");

    expect(
      await screen.findByRole("progressbar", { name: "Checking file integrity…" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(id).toBeGreaterThan(0);
    });
    push(id + 1, { label: "dbcheck.progress.tags", current: 1, total: 2 }); // another job: ignored
    push(id, { label: "dbcheck.progress.cards", current: 30, total: 120 });
    expect(await screen.findByRole("progressbar", { name: "Checking cards…" })).toBeVisible();
    expect(screen.getByText("30 of 120")).toBeVisible();
    expect(document.body.textContent).not.toContain("dbcheck.");

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(jobsCancel).toHaveBeenCalledWith(id);
    expect(await screen.findByText("Check cancelled")).toBeVisible();
    expect(screen.getByText("Your collection was not changed.")).toBeVisible();
    // Cancelled is not an error: no alert, no "something went wrong".
    expect(within(screen.getByRole("dialog")).queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Something went wrong")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Run Again" }));
    expect(
      await screen.findByRole("progressbar", { name: "Checking file integrity…" }),
    ).toBeVisible();
  });

  it("shows an error with Try again, without developer text", async () => {
    const maintenanceCheckDatabase = vi
      .fn<MaintenanceApi["maintenanceCheckDatabase"]>()
      .mockResolvedValueOnce({
        status: "error",
        error: { kind: "Db", message: "SQLITE boom 0x1f" },
      })
      .mockImplementation(commands.maintenanceCheckDatabase);
    renderFrame(withApi({ maintenanceCheckDatabase }));
    await dispatch("checkDatabase");
    expect(await screen.findByText("Something went wrong")).toBeVisible();
    expect(document.body.textContent).not.toContain("SQLITE");
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(maintenanceCheckDatabase).toHaveBeenCalledTimes(2);
  });

  it("warns when the integrity check failed", async () => {
    const maintenanceCheckDatabase = () =>
      ok({
        output: { problems: [], integrityOk: false, rawCopyPath: null, noCopyCause: null },
        op: "checkDatabase" as const,
        undoStep: null,
        changes: {} as never,
      });
    renderFrame(withApi({ maintenanceCheckDatabase }));
    await dispatch("checkDatabase");
    expect(await screen.findByText(/database file is damaged/)).toBeVisible();
  });

  it("reports an unknown problem key as a generic sentence, never the key", async () => {
    const maintenanceCheckDatabase = () =>
      ok({
        output: {
          problems: [["dbcheck.fromTheFuture", 7] as [string, number]],
          integrityOk: true,
          rawCopyPath: null,
          noCopyCause: null,
        },
        op: "checkDatabase" as const,
        undoStep: null,
        changes: {} as never,
      });
    renderFrame(withApi({ maintenanceCheckDatabase }));
    await dispatch("checkDatabase");
    expect(await screen.findByText("Fixed 7 problems")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("fromTheFuture");
  });

  it("keeps a running check when the user visits another tab and returns", async () => {
    let finish: () => void = () => undefined;
    const maintenanceCheckDatabase = vi.fn<MaintenanceApi["maintenanceCheckDatabase"]>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            void commands.maintenanceCheckDatabase(1).then(resolve);
          };
        }),
    );
    renderFrame(withApi({ maintenanceCheckDatabase }));
    await dispatch("checkDatabase");
    await screen.findByRole("progressbar", { name: "Checking file integrity…" });
    await userEvent.click(screen.getByRole("tab", { name: "Tags" }));
    await userEvent.click(screen.getByRole("tab", { name: "Check Database" }));
    expect(screen.getByRole("progressbar", { name: "Checking file integrity…" })).toBeVisible();
    expect(maintenanceCheckDatabase).toHaveBeenCalledTimes(1);
    finish();
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
  });
});

describe("Check Media", () => {
  it("opens on its tab, scans, trashes unused files and rescans", async () => {
    const mediaCheck = vi.fn(commands.mediaCheck);
    const mediaTrashUnused = vi.fn(commands.mediaTrashUnused);
    renderFrame(withApi({ mediaCheck, mediaTrashUnused }));
    await dispatch("checkMedia");
    expect(await screen.findByRole("tab", { name: "Check Media", selected: true })).toBeVisible();
    expect(await screen.findByText("1 unused file")).toBeInTheDocument();
    // Only the active tab's tool ran: Check Database waits for Start.
    expect(screen.queryByText("Fixed 4 problems")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Move Unused to Trash" }));
    await waitFor(() => {
      expect(mediaTrashUnused).toHaveBeenCalledWith(["old-diagram.png"]);
    });
    await waitFor(() => {
      expect(mediaCheck).toHaveBeenCalledTimes(2);
    });
  });

  it("shows the live phase and offers no Cancel (a stop could strand a renamed file)", async () => {
    const push = captureProgress();
    let id = 0;
    const mediaCheck: MaintenanceApi["mediaCheck"] = (jobId) =>
      new Promise(() => {
        id = jobId;
      });
    renderFrame(withApi({ mediaCheck }));
    await dispatch("checkMedia");
    expect(
      await screen.findByRole("progressbar", { name: "Scanning the media folder…" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(id).toBeGreaterThan(0);
    });
    push(id, { label: "media.check.notes", current: 500, total: 2000 });
    expect(
      await screen.findByRole("progressbar", { name: "Checking your notes for media…" }),
    ).toBeVisible();
    expect(screen.getByText("500 of 2,000")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows a long file name truncated, not wrapped over the list", async () => {
    const name = `${"very-long-name-".repeat(12)}.jpg`;
    const mediaCheck = () =>
      ok({
        output: { missing: [], unused: [name], renamed: [], missingMediaNotes: [], trashCount: 0 },
        changes: NO_CHANGES,
        op: "checkMedia" as const,
        undoStep: null,
      });
    renderFrame(withApi({ mediaCheck }));
    await dispatch("checkMedia");
    expect(await screen.findByText(name)).toHaveClass("truncate");
  });
});

describe("Empty Cards", () => {
  it("opens on its tab, confirms, deletes and reloads", async () => {
    const maintenanceEmptyCardsReport = vi.fn(commands.maintenanceEmptyCardsReport);
    const maintenanceRemoveEmptyCards = vi.fn(commands.maintenanceRemoveEmptyCards);
    renderFrame(withApi({ maintenanceEmptyCardsReport, maintenanceRemoveEmptyCards }));
    await dispatch("emptyCards");
    expect(await screen.findByRole("tab", { name: "Empty Cards", selected: true })).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: /^Delete \d+ Cards?$/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(maintenanceRemoveEmptyCards).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(maintenanceEmptyCardsReport).toHaveBeenCalledTimes(2);
    });
  });

  it("copes with a huge list: rows are capped, the summary counts them all", async () => {
    const notes = Array.from({ length: 5000 }, (_, i) => ({
      noteId: i + 1,
      cardIds: [i * 2 + 1, i * 2 + 2],
      willDeleteNote: false,
    }));
    renderFrame(withApi({ maintenanceEmptyCardsReport: () => ok(notes) }));
    await dispatch("emptyCards");
    expect(await screen.findByText(/10000 empty cards in 5000 notes/)).toBeVisible();
    expect(screen.getByText("and 4500 more")).toBeVisible();
  });

  it("shows the empty state", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    renderFrame(commands);
    await dispatch("emptyCards");
    expect(await screen.findByText("No empty cards")).toBeVisible();
  });
});

describe("the sheet", () => {
  it("re-targets when a second action arrives, and runs that tool", async () => {
    renderFrame(commands);
    await dispatch("checkMedia");
    await screen.findByText("1 unused file");
    await dispatch("checkDatabase");
    expect(
      await screen.findByRole("tab", { name: "Check Database", selected: true }),
    ).toBeVisible();
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await dispatch("emptyCards");
    expect(await screen.findByRole("tab", { name: "Empty Cards", selected: true })).toBeVisible();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("closes on Escape and gives focus back to where it was", async () => {
    renderFrame(commands);
    const before = document.createElement("button");
    before.textContent = "Before";
    document.body.append(before);
    before.focus();
    await dispatch("checkDatabase");
    await screen.findByText("Fixed 4 problems");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(before).toHaveFocus();
    });
    before.remove();
  });
});
