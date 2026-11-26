import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import type { AppError, Progress, SyncOutcome, SyncStatus } from "../../ipc/bindings";
import { noop, type SyncApi } from "./api";
import { checkServerUrl, classifyError } from "./logic";
import { SyncButton } from "./SyncButton";
import { SyncPanel } from "./SyncPanel";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const err = (e: AppError) => Promise.resolve({ status: "error" as const, error: e });

interface Fake extends SyncApi {
  emitProgress: (job: number, p: Progress) => void;
  calls: string[];
}

function fakeApi(over: Partial<SyncApi> = {}, status: SyncStatus = "idle"): Fake {
  const calls: string[] = [];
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
  it("classifies errors", () => {
    expect(classifyError({ kind: "SyncAuth", message: "" })).toBe("auth");
    expect(classifyError({ kind: "Io", message: "" })).toBe("network");
    expect(classifyError({ kind: "Interrupted", message: "" })).toBe("cancelled");
    expect(classifyError({ kind: "InvalidInput", message: "unsupported protocol version" })).toBe(
      "serverTooOld",
    );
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
    ["error", "Sync failed. Try again"],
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
    ["Io", "x", "Can't reach the server"],
    ["InvalidInput", "unsupported protocol version", "The server is out of date"],
    ["Db", "x", "Sync failed"],
  ] as const)("shows a %s error with retry", async (kind, message, title) => {
    const api = fakeApi({ syncCollection: () => err({ kind, message }) });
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
