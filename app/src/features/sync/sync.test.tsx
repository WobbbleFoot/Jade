import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import type { AppError, Progress, SyncOutcome, SyncStatus } from "../../ipc/bindings";
import { newJobId as importJobId } from "../import/api";
import { newJobId as maintenanceJobId } from "../maintenance/api";
import {
  newJobId as syncJobId,
  noop,
  type FullSyncSummary,
  type SyncApi,
  type SyncIdentity,
} from "./api";
import { checkServerUrl, classifyError } from "./logic";
import { SyncButton } from "./SyncButton";
import { SyncPanel } from "./SyncPanel";
import { useSync } from "./useSync";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const FIRST_ISSUED = 2 ** 20;
const err = (e: AppError) => Promise.resolve({ status: "error" as const, error: e });

const SUMMARY: FullSyncSummary = {
  local: { notes: 12, cards: 20, revlog: 300 },
  server: { notes: 1500, cards: 2500, revlog: 40000 },
  localLastSync: null,
  localModified: 1_700_000_000_000,
  serverModified: 1_700_100_000_000,
};

const reason = (kind: AppError["kind"], r: string): AppError => ({
  kind,
  message: "developer text, ignored",
  details: { reason: r },
});

interface Fake extends SyncApi {
  emitProgress: (job: number, p: Progress) => void;
  calls: string[];
}

function fakeApi(over: Partial<SyncApi> = {}, status: SyncStatus = "idle"): Fake {
  const calls: string[] = [];
  let issued = 0;
  let progressCb: ((j: number, p: Progress) => void) | null = null;
  const api: Fake = {
    calls,
    emitProgress: (j, p) => progressCb?.(j, p),
    syncLogin: (e, u) => {
      calls.push(`login ${e} ${u}`);
      return ok(null);
    },
    syncLogout: () => {
      calls.push("logout");
      return ok(null);
    },
    syncStatus: () => ok(status),
    syncWhoami: () => ok<SyncIdentity | null>({ serverUrl: "https://my.host", username: "ada" }),
    syncRegister: (e, u) => {
      calls.push(`register ${e} ${u}`);
      return ok(null);
    },
    syncFullSyncSummary: () => ok<FullSyncSummary>(SUMMARY),
    syncCollection: () => ok<SyncOutcome>("success"),
    syncFull: (d) => {
      calls.push(`full ${d}`);
      return ok(null);
    },
    syncMedia: () => {
      calls.push("media");
      return ok(null);
    },
    jobsCancel: (id) => {
      calls.push(`cancel ${id}`);
      return ok(null);
    },
    // Issues ids the way the core does: from 2^20 up.
    jobsNewId: () => ok(FIRST_ISSUED + issued++),
    listenProgress: (cb) => {
      progressCb = cb;
      return Promise.resolve(noop);
    },
    listenState: () => Promise.resolve(noop),
    ...over,
  };
  const inner = api.syncCollection;
  api.syncCollection = (id) => {
    calls.push("collection");
    return inner(id);
  };
  return api;
}

describe("logic", () => {
  it("classifies by the typed reason, never by the message", () => {
    expect(classifyError(reason("InvalidInput", "serverTooOld"))).toBe("serverTooOld");
    expect(classifyError(reason("SyncAuth", "authFailed"))).toBe("auth");
    expect(classifyError(reason("SyncAuth", "rateLimited"))).toBe("rateLimited");
    expect(classifyError(reason("SyncAuth", "registrationClosed"))).toBe("registrationClosed");
    expect(classifyError(reason("InvalidInput", "weakPassword"))).toBe("weakPassword");
    expect(classifyError(reason("Io", "network"))).toBe("network");
    expect(classifyError(reason("SyncConflict", "busy"))).toBe("conflict");
    expect(classifyError(reason("SyncConflict", "clockSkew"))).toBe("clockSkew");
    expect(classifyError(reason("Interrupted", "cancelled"))).toBe("cancelled");
  });
  it("a message that mentions a version no longer means serverTooOld", () => {
    expect(
      classifyError({ kind: "InvalidInput", message: "unsupported protocol version upgrade 426" }),
    ).toBe("other");
  });
  it("falls back to the error kind when there is no reason", () => {
    expect(classifyError({ kind: "SyncAuth", message: "" })).toBe("auth");
    expect(classifyError({ kind: "Io", message: "" })).toBe("network");
    expect(classifyError({ kind: "Interrupted", message: "" })).toBe("cancelled");
    expect(classifyError({ kind: "Db", message: "" })).toBe("other");
  });
  it("checks server urls", () => {
    expect(checkServerUrl("https://sync.example.com")).toBe("ok");
    expect(checkServerUrl("http://localhost:8080")).toBe("ok");
    expect(checkServerUrl("http://192.168.1.5")).toBe("insecure");
    expect(checkServerUrl("ftp://x.y")).toBe("invalid");
    expect(checkServerUrl("nonsense")).toBe("invalid");
  });
});

describe("SyncButton", () => {
  it.each([
    ["idle", "Sync"],
    ["syncing", "Syncing…"],
    ["error", "Sync didn't finish. Check your connection and try again."],
    ["needsFullSync", "Sync needs your choice"],
    ["signedOut", "Sign in to sync"],
  ] as const)("%s has a text label", (state, label) => {
    renderThemed(<SyncButton state={state} onClick={noop} />);
    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });
});

describe("SyncPanel", () => {
  it("shows the signed-out state and signs in with a custom server", async () => {
    const api = fakeApi({
      syncStatus: () => err({ kind: "SyncAuth", message: "no token" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in…" }));
    await userEvent.type(await screen.findByLabelText("Server address"), "https://my.host");
    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "hunter2");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Signed in")).toBeInTheDocument();
    expect(api.calls).toContain("login https://my.host ada");
    expect(screen.getByText("ada on https://my.host")).toBeInTheDocument();
  });

  it("rejects a malformed server address without calling core", async () => {
    const api = fakeApi({ syncStatus: () => err({ kind: "SyncAuth", message: "" }) });
    renderThemed(<SyncPanel api={api} startWithSheetOpen />);
    await userEvent.type(await screen.findByLabelText("Server address"), "nonsense");
    await userEvent.type(screen.getByLabelText("Username"), "a");
    await userEvent.type(screen.getByLabelText("Password"), "b");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/full address/)).toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it("runs collection then media sync and reports success", async () => {
    const api = fakeApi();
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByText("Sync finished")).toBeInTheDocument();
    expect(api.calls).toEqual(["collection", "media"]);
  });

  it("shows progress and cancels the running job", async () => {
    let release: (v: SyncOutcome) => void = noop;
    let job = -1;
    const api = fakeApi({
      syncCollection: (id) => {
        job = id;
        return new Promise((res) => {
          release = (v) => {
            res({ status: "ok", data: v });
          };
        });
      },
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await waitFor(() => {
      expect(job).toBeGreaterThan(0);
    });
    act(() => {
      api.emitProgress(job, { label: "sync-download-chunk", current: 1, total: 4 });
    });
    expect(await screen.findByText("Downloading changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.calls.some((c) => c.startsWith("cancel "))).toBe(true);
    release("success");
  });

  it("returns to idle quietly when the job is cancelled", async () => {
    const api = fakeApi({ syncCollection: () => err({ kind: "Interrupted", message: "x" }) });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByText("Sync cancelled")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["Io", "network", "Can't reach the server"],
    ["InvalidInput", "serverTooOld", "The server is out of date"],
    ["SyncConflict", "clockSkew", "Check this device's clock"],
    ["SyncConflict", "busy", "Another sync is running"],
    ["Db", "x", "Sync didn't finish"],
  ] as const)("shows a %s error (%s) with retry", async (kind, why, title) => {
    const api = fakeApi({ syncCollection: () => err(reason(kind, why)) });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(title);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("asks to sign in again on an auth error", async () => {
    const api = fakeApi({ syncCollection: () => err({ kind: "SyncAuth", message: "x" }) });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByText("Sign in again")).toBeInTheDocument();
  });

  it("full sync: nothing is chosen by default and a destructive confirmation is required", async () => {
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "firstSync" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("first sync");
    const next = screen.getByRole("button", { name: "Continue" });
    expect(next).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Keep the server" }));
    await userEvent.click(next);
    const alert = await screen.findByRole("alertdialog");
    expect(alert).toHaveTextContent("Replace this device's collection?");
    expect(api.calls).toEqual(["collection"]);
    await userEvent.click(screen.getByRole("button", { name: "Replace this device" }));
    await waitFor(() => {
      expect(api.calls).toEqual(["collection", "full download", "media"]);
    });
  });

  it("full sync: upload names what is lost, and cancelling does nothing", async () => {
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "schemaChanged" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Keep this device" }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("can't be undone");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.calls).toEqual(["collection"]);
  });

  it("dismissing the choice keeps a way back to it", async () => {
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "firstSync" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await userEvent.click(await screen.findByRole("button", { name: "Choose what to keep…" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("signs out", async () => {
    const api = fakeApi();
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(api.calls).toEqual(["logout"]);
  });
});

describe("SYNC-API (CCR-27)", () => {
  it("shows who is signed in from whoami, not from the session", async () => {
    renderThemed(<SyncPanel api={fakeApi()} />);
    expect(await screen.findByText("ada on https://my.host")).toBeInTheDocument();
  });

  it("whoami null means signed out without asking for status", async () => {
    const api = fakeApi({
      syncWhoami: () => ok<SyncIdentity | null>(null),
      syncStatus: () => {
        throw new Error("status must not be called when signed out");
      },
    });
    renderThemed(<SyncPanel api={api} />);
    expect(await screen.findByRole("button", { name: "Sign in…" })).toBeInTheDocument();
  });

  it("creates an account and is signed in on success", async () => {
    const api = fakeApi({ syncWhoami: () => ok<SyncIdentity | null>(null) });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in…" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Create account" }));
    await userEvent.type(await screen.findByLabelText("Server address"), "https://my.host");
    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Signed in")).toBeInTheDocument();
    expect(api.calls).toContain("register https://my.host ada");
    expect(api.calls.some((c) => c.startsWith("login"))).toBe(false);
  });

  it("explains a rejected registration using the typed reason", async () => {
    const api = fakeApi({
      syncWhoami: () => ok<SyncIdentity | null>(null),
      syncRegister: () => err(reason("InvalidInput", "weakPassword")),
    });
    renderThemed(<SyncPanel api={api} startWithSheetOpen />);
    await userEvent.click(await screen.findByRole("radio", { name: "Create account" }));
    await userEvent.type(await screen.findByLabelText("Server address"), "https://my.host");
    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("at least 10 characters");
  });

  it("the full-sync dialog shows what each side holds", async () => {
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "firstSync" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("12 notes, 20 cards, 300 reviews")).toBeInTheDocument();
    expect(
      within(dialog).getByText("1,500 notes, 2,500 cards, 40,000 reviews"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Never synced")).toBeInTheDocument();
  });

  it("the full-sync dialog still lets the user choose when counts are unavailable", async () => {
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "firstSync" }),
      syncFullSyncSummary: () => err({ kind: "Io", message: "x" }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByText(/Couldn't load the comparison/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Keep the server" })).toBeInTheDocument();
  });
});

describe("job ids", () => {
  it("sync, import and maintenance share the one helper", () => {
    expect(syncJobId).toBe(maintenanceJobId);
    expect(importJobId).toBe(maintenanceJobId);
  });

  it("collection and media sync run under ids the core issued; Cancel uses them (T8)", async () => {
    const media: number[] = [];
    let release: (v: SyncOutcome) => void = noop;
    let job = -1;
    const api = fakeApi({
      syncCollection: (id) => {
        job = id;
        return new Promise((res) => {
          release = (v) => {
            res({ status: "ok", data: v });
          };
        });
      },
      syncMedia: (id) => {
        media.push(id);
        return ok(null);
      },
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await waitFor(() => {
      expect(job).toBe(FIRST_ISSUED);
    });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.calls).toContain(`cancel ${String(FIRST_ISSUED)}`);
    release("success");
    await waitFor(() => {
      expect(media).toEqual([FIRST_ISSUED + 1]);
    });
  });

  it("two rapid clicks start one sync (T8)", async () => {
    const jobsNewId = vi.fn(() => ok(FIRST_ISSUED));
    const api = fakeApi({ jobsNewId, syncCollection: () => new Promise(noop) });
    const { result } = renderHook(() => useSync(api));
    act(() => {
      void result.current.syncNow();
      void result.current.syncNow();
    });
    await waitFor(() => {
      expect(api.calls.filter((c) => c === "collection")).toHaveLength(1);
    });
    expect(jobsNewId).toHaveBeenCalledTimes(1);
  });

  it("a failed id request fails the round; nothing is synced (T8)", async () => {
    const api = fakeApi({ jobsNewId: () => Promise.reject(new Error("bridge gone")) });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sync didn't finish");
    expect(api.calls).not.toContain("collection");
  });

  it("Cancel before the id arrives never starts the sync (T8)", async () => {
    let issue: (id: number) => void = noop;
    const api = fakeApi({
      jobsNewId: () =>
        new Promise((res) => {
          issue = (data) => {
            res({ status: "ok", data });
          };
        }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    act(() => {
      issue(FIRST_ISSUED);
    });
    expect(await screen.findByText("Sync cancelled")).toBeInTheDocument();
    expect(api.calls).not.toContain("collection");
    expect(api.calls.some((c) => c.startsWith("cancel "))).toBe(false);
  });

  it("reveals bug: Cancel, then a failed id request, reads as cancelled, not as an error (JOBID-UI-r1)", async () => {
    let refuse: () => void = noop;
    const api = fakeApi({
      jobsNewId: () =>
        new Promise((res) => {
          refuse = () => {
            res({ status: "error", error: { kind: "Db", message: "locked" } });
          };
        }),
    });
    renderThemed(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    act(() => {
      refuse();
    });
    expect(await screen.findByText("Sync cancelled")).toBeInTheDocument();
    expect(screen.queryByText("Sync didn't finish")).not.toBeInTheDocument();
    expect(api.calls).not.toContain("collection");
  });
});
