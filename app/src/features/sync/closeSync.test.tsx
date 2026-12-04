/**
 * Sync on close (SYNC-ON-CLOSE, SYNC_PROTOCOL §6 "Sync on open/close"). Seams: the controller's
 * `closeSync()` (useSync), the close sequence `runCloseSync` (timers injected), `useSyncOnClose`
 * over an injected `CloseWindowApi`, the record the next launch reads, and the overlay.
 */
import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { vi } from "vitest";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  mockCommands,
  type Progress,
  type SyncOutcome,
  type SyncStatus,
} from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { syncScenarioFor } from "../../ipc/mock/scenarios/sync";
import { defaultApi, noop, type SyncApi } from "./api";
import {
  type CloseRecord,
  type CloseRecordStore,
  memoryCloseRecord,
  storageCloseRecord,
} from "./closeRecord";
import { loadCloseWindow } from "./closeWindow";
import {
  CLOSE_SYNC_FULL_POLL_MS,
  CLOSE_SYNC_GRACE_MS,
  CLOSE_SYNC_HIDE_ANSWER_MS,
  CLOSE_SYNC_LIMIT_MS,
  type CloseSyncDeps,
  type CloseWindowApi,
  type ClosePhase,
  runCloseSync,
  type Timers,
  useSyncOnClose,
} from "./closeSync";
import { CloseSyncOverlay } from "./CloseSyncOverlay";
import { type CloseSyncOutcome, useSync } from "./useSync";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const err = (e: AppError) => Promise.resolve({ status: "error" as const, error: e });
const NETWORK: AppError = { kind: "Io", message: "x", details: { reason: "network" } };
const CANCELLED: AppError = { kind: "Interrupted", message: "x", details: { reason: "cancelled" } };
const ACCOUNT = "https://my.host|ada";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve: (v: T) => void = noop;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface Fake extends SyncApi {
  calls: string[];
  emitProgress: (job: number, p: Progress) => void;
}

function fakeApi(over: Partial<SyncApi> = {}, status: SyncStatus = "idle"): Fake {
  const calls: string[] = [];
  let issued = 0;
  let progressCb: ((j: number, p: Progress) => void) | null = null;
  const api: Fake = {
    calls,
    emitProgress: (j, p) => progressCb?.(j, p),
    jobsNewId: () => ok(2 ** 20 + issued++),
    syncLogin: () => ok(null),
    syncLogout: () => ok(null),
    syncStatus: () => ok(status),
    syncWhoami: () => ok({ serverUrl: "https://my.host", username: "ada" }),
    syncRegister: () => ok(null),
    syncFullSyncSummary: () =>
      ok({
        local: { notes: 1, cards: 1, revlog: 1 },
        server: { notes: 1, cards: 1, revlog: 1 },
        localLastSync: null,
        localModified: 0,
        serverModified: 0,
      }),
    syncCollection: () => ok<SyncOutcome>("success"),
    syncFull: () => ok(null),
    syncMedia: () => ok(null),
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
  for (const name of ["syncCollection", "syncMedia", "syncFull"] as const) {
    const inner = api[name] as (...a: never[]) => unknown;
    (api as unknown as Record<string, unknown>)[name] = (...a: never[]) => {
      calls.push(name);
      return inner(...a);
    };
  }
  return api;
}

/** Lets the account check (and anything it starts) run. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};

async function signedIn(api: SyncApi, record = memoryCloseRecord(), media = true) {
  const hook = renderHook(() => useSync(api, { media, closeRecord: record }));
  await waitFor(() => {
    expect(hook.result.current.state.account).toBe("signedIn");
  });
  return hook;
}

describe("closeSync (the controller)", () => {
  it("syncs the collection then media and reports done, clearing the record", async () => {
    const api = fakeApi();
    const record = memoryCloseRecord({
      outcome: "failed",
      reason: null,
      error: "network",
      account: ACCOUNT,
    });
    const { result } = await signedIn(api, record);
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("done");
    expect(api.calls).toEqual(["syncCollection", "syncMedia"]);
    expect(record.read()).toBeNull();
  });

  it("reports noChanges", async () => {
    const { result } = await signedIn(
      fakeApi({ syncCollection: () => ok<SyncOutcome>("noChanges") }),
    );
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("noChanges");
  });

  it("skips media when Sync media is off", async () => {
    const api = fakeApi();
    const { result } = await signedIn(api, memoryCloseRecord(), false);
    await act(async () => {
      await result.current.closeSync();
    });
    expect(api.calls).toEqual(["syncCollection"]);
  });

  it("a full sync required never opens the choice and is recorded for the next launch", async () => {
    const record = memoryCloseRecord();
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "schemaChanged" }),
    });
    const { result } = await signedIn(api, record);
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("fullRequired");
    expect(result.current.state.fullOpen).toBe(false);
    expect(api.calls).toEqual(["syncCollection"]);
    expect(record.read()).toEqual({
      outcome: "fullRequired",
      reason: "schemaChanged",
      error: null,
      account: ACCOUNT,
    });
  });

  it("an error closes quietly (no error state shown) and is recorded as failed", async () => {
    const record = memoryCloseRecord();
    const { result } = await signedIn(fakeApi({ syncCollection: () => err(NETWORK) }), record);
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("failed");
    expect(record.read()).toEqual({
      outcome: "failed",
      reason: null,
      error: "network",
      account: ACCOUNT,
    });
  });

  it("a media failure is a failed close sync", async () => {
    const record = memoryCloseRecord();
    const { result } = await signedIn(fakeApi({ syncMedia: () => err(NETWORK) }), record);
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("failed");
    expect(record.read()?.outcome).toBe("failed");
  });

  it("a close sync that never finishes leaves a failed record (written before it starts)", async () => {
    const record = memoryCloseRecord();
    const { result } = await signedIn(fakeApi({ syncCollection: () => new Promise(noop) }), record);
    act(() => {
      void result.current.closeSync();
    });
    await settle();
    expect(record.read()).toEqual({
      outcome: "failed",
      reason: null,
      error: "other",
      account: ACCOUNT,
    });
  });

  it("a cancelled close sync is failed", async () => {
    const { result } = await signedIn(fakeApi({ syncCollection: () => err(CANCELLED) }));
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("failed");
  });

  it("signed out: skipped, nothing runs", async () => {
    const api = fakeApi({ syncWhoami: () => ok(null) });
    const { result } = renderHook(() => useSync(api, { closeRecord: memoryCloseRecord() }));
    await waitFor(() => {
      expect(result.current.state.account).toBe("signedOut");
    });
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("skipped");
    expect(api.calls).toEqual([]);
  });

  it("already waiting for the user's full-sync choice: fullRequired without syncing", async () => {
    let n = 0;
    const api = fakeApi({
      syncCollection: () => {
        n += 1;
        return ok<SyncOutcome>({ fullSyncRequired: "firstSync" });
      },
    });
    const record = memoryCloseRecord();
    const { result } = await signedIn(api, record);
    await act(async () => {
      await result.current.syncNow();
    });
    expect(result.current.state.status).toBe("needsFullSync");
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("fullRequired");
    expect(n).toBe(1);
    expect(record.read()?.reason).toBe("firstSync");
  });

  it("waits for a sync already running, then runs its own round", async () => {
    const first = deferred<{ status: "ok"; data: SyncOutcome }>();
    let n = 0;
    const api = fakeApi({
      syncCollection: () => {
        n += 1;
        return n === 1 ? first.promise : ok<SyncOutcome>("noChanges");
      },
    });
    const { result } = await signedIn(api);
    act(() => {
      void result.current.syncNow();
    });
    let out: CloseSyncOutcome | undefined;
    let settled = false;
    act(() => {
      void result.current.closeSync().then((o) => {
        out = o;
        settled = true;
      });
    });
    await settle();
    expect(n).toBe(1);
    expect(settled).toBe(false);
    await act(async () => {
      first.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(n).toBe(2);
    expect(out).toBe("noChanges");
  });

  it("leaves a failed record while still waiting for a sync already running", async () => {
    const record = memoryCloseRecord();
    const api = fakeApi({ syncCollection: () => new Promise(noop) });
    const { result } = await signedIn(api, record);
    act(() => {
      void result.current.syncNow();
    });
    act(() => {
      void result.current.closeSync();
    });
    await settle();
    expect(record.read()).toEqual({
      outcome: "failed",
      reason: null,
      error: "other",
      account: ACCOUNT,
    });
  });

  it("the record stays pessimistic after a waited-for sync succeeds, until its own round ends", async () => {
    const first = deferred<{ status: "ok"; data: SyncOutcome }>();
    let n = 0;
    const record = memoryCloseRecord();
    const api = fakeApi({
      syncCollection: () => {
        n += 1;
        return n === 1 ? first.promise : new Promise(noop);
      },
    });
    const { result } = await signedIn(api, record);
    act(() => {
      void result.current.syncNow();
    });
    act(() => {
      void result.current.closeSync();
    });
    await act(async () => {
      first.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(n).toBe(2);
    expect(record.read()?.outcome).toBe("failed");
  });

  it("knows when a full sync is running: one the user chose, or one core runs inside a sync", async () => {
    const full = deferred<{ status: "ok"; data: null }>();
    const api = fakeApi({ syncFull: () => full.promise });
    const { result } = await signedIn(api);
    expect(result.current.isFullRunning()).toBe(false);
    act(() => {
      void result.current.chooseFull("upload");
    });
    expect(result.current.isFullRunning()).toBe(true);
    await act(async () => {
      full.resolve({ status: "ok", data: null });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(result.current.isFullRunning()).toBe(false);

    // Core turns a sync into a full download when this device is empty (progress label).
    const inner = deferred<{ status: "ok"; data: SyncOutcome }>();
    let job = 0;
    const api2 = fakeApi({
      syncCollection: (id) => {
        job = id;
        return inner.promise;
      },
    });
    const two = await signedIn(api2);
    act(() => {
      void two.result.current.syncNow();
    });
    // The job starts once the core has issued its id.
    await waitFor(() => {
      expect(job).toBeGreaterThan(0);
    });
    act(() => {
      api2.emitProgress(job, { label: "sync-full-download", current: 0, total: null });
    });
    expect(two.result.current.isFullRunning()).toBe(true);
    await act(async () => {
      inner.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(two.result.current.isFullRunning()).toBe(false);
  });
});

describe("closeSync cancelled by a reopen (SYNC-CLOSE-BG-b-r2 item 6)", () => {
  it("leaves no close record, and a full sync it finds required opens the choice", async () => {
    const record = memoryCloseRecord();
    const round = deferred<{ status: "ok"; data: SyncOutcome }>();
    const { result } = await signedIn(fakeApi({ syncCollection: () => round.promise }), record);
    let out: Promise<CloseSyncOutcome> | undefined;
    act(() => {
      out = result.current.closeSync();
    });
    await settle();
    expect(record.read()?.outcome).toBe("failed");
    act(() => {
      result.current.closeCancelled();
    });
    // The close is cancelled: its pessimistic record goes too.
    expect(record.read()).toBeNull();
    await act(async () => {
      round.resolve({ status: "ok", data: { fullSyncRequired: "schemaChanged" } });
      await out;
    });
    await expect(out).resolves.toBe("fullRequired");
    expect(record.read()).toBeNull();
    expect(result.current.state.fullOpen).toBe(true);
  });

  it("a failure after the reopen shows in the window and leaves no record", async () => {
    const record = memoryCloseRecord();
    const round = deferred<{ status: "error"; error: AppError }>();
    const { result } = await signedIn(fakeApi({ syncCollection: () => round.promise }), record);
    let out: Promise<CloseSyncOutcome> | undefined;
    act(() => {
      out = result.current.closeSync();
    });
    await settle();
    act(() => {
      result.current.closeCancelled();
    });
    await act(async () => {
      round.resolve({ status: "error", error: NETWORK });
      await out;
    });
    expect(record.read()).toBeNull();
    expect(result.current.state.status).toBe("error");
  });

  it("cancelled while waiting for a sync that ends needing a choice: no record", async () => {
    const record = memoryCloseRecord();
    const running = deferred<{ status: "ok"; data: SyncOutcome }>();
    const { result } = await signedIn(fakeApi({ syncCollection: () => running.promise }), record);
    act(() => {
      void result.current.syncNow();
    });
    let out: Promise<CloseSyncOutcome> | undefined;
    act(() => {
      out = result.current.closeSync();
    });
    await settle();
    act(() => {
      result.current.closeCancelled();
    });
    await act(async () => {
      running.resolve({ status: "ok", data: { fullSyncRequired: "schemaChanged" } });
      await out;
    });
    await expect(out).resolves.toBe("fullRequired");
    expect(record.read()).toBeNull();
  });

  it("the next close sync is a close sync again", async () => {
    const record = memoryCloseRecord();
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "schemaChanged" }),
    });
    const { result } = await signedIn(api, record);
    act(() => {
      result.current.closeCancelled();
    });
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe("fullRequired");
    expect(record.read()?.outcome).toBe("fullRequired");
    expect(result.current.state.fullOpen).toBe(false);
  });
});

describe("the next launch reads what the close sync left (master change 4)", () => {
  it("fullRequired: the toolbar shows 'needs your choice' with the dialog closed", async () => {
    const record = memoryCloseRecord({
      outcome: "fullRequired",
      reason: "sanityFailed",
      error: null,
      account: ACCOUNT,
    });
    const { result } = await signedIn(fakeApi(), record);
    await waitFor(() => {
      expect(result.current.state.status).toBe("needsFullSync");
    });
    expect(result.current.state.fullReason).toBe("sanityFailed");
    expect(result.current.state.fullOpen).toBe(false);
  });

  it("a restored fullRequired asks the server again before offering the choice", async () => {
    const record = memoryCloseRecord({
      outcome: "fullRequired",
      reason: "sanityFailed",
      error: null,
      account: ACCOUNT,
    });
    // Another device has since synced: the server now takes a normal sync.
    const api = fakeApi();
    const { result } = await signedIn(api, record);
    await waitFor(() => {
      expect(result.current.state.status).toBe("needsFullSync");
    });
    await act(async () => {
      result.current.reopenFull();
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(api.calls).toEqual(["syncCollection", "syncMedia"]);
    expect(result.current.state.status).toBe("idle");
    expect(result.current.state.fullOpen).toBe(false);
    expect(record.read()).toBeNull();
  });

  it("when the server still needs a full sync, the choice opens with its fresh reason", async () => {
    const record = memoryCloseRecord({
      outcome: "fullRequired",
      reason: "sanityFailed",
      error: null,
      account: ACCOUNT,
    });
    const api = fakeApi({
      syncCollection: () => ok<SyncOutcome>({ fullSyncRequired: "schemaChanged" }),
    });
    const { result } = await signedIn(api, record);
    await waitFor(() => {
      expect(result.current.state.status).toBe("needsFullSync");
    });
    await act(async () => {
      result.current.reopenFull();
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(result.current.state.fullOpen).toBe(true);
    expect(result.current.state.fullReason).toBe("schemaChanged");
    // Now the choice is current: reopening it after a dismiss doesn't sync again.
    act(() => {
      result.current.dismissFull();
      result.current.reopenFull();
    });
    expect(result.current.state.fullOpen).toBe(true);
    expect(api.calls).toEqual(["syncCollection"]);
  });

  it("a full sync is never run straight from a restored record (no upload over newer reviews)", async () => {
    const record = memoryCloseRecord({
      outcome: "fullRequired",
      reason: "sanityFailed",
      error: null,
      account: ACCOUNT,
    });
    const api = fakeApi();
    const { result } = await signedIn(api, record);
    await waitFor(() => {
      expect(result.current.state.status).toBe("needsFullSync");
    });
    await act(async () => {
      await result.current.chooseFull("upload");
    });
    expect(api.calls).not.toContain("syncFull");
    expect(api.calls).toEqual(["syncCollection", "syncMedia"]);
  });

  it("failed: the toolbar shows the error", async () => {
    const record = memoryCloseRecord({
      outcome: "failed",
      reason: null,
      error: "network",
      account: ACCOUNT,
    });
    const { result } = await signedIn(fakeApi(), record);
    await waitFor(() => {
      expect(result.current.state.status).toBe("error");
    });
    expect(result.current.state.error).toBe("network");
  });

  it("a record left by another account is ignored", async () => {
    const record = memoryCloseRecord({
      outcome: "failed",
      reason: null,
      error: "network",
      account: "https://other|bob",
    });
    const { result } = await signedIn(fakeApi(), record);
    await settle();
    expect(result.current.state.status).toBe("idle");
  });

  it("a later successful sync clears it", async () => {
    const record = memoryCloseRecord({
      outcome: "failed",
      reason: null,
      error: "network",
      account: ACCOUNT,
    });
    const { result } = await signedIn(fakeApi(), record);
    await act(async () => {
      await result.current.syncNow();
    });
    expect(record.read()).toBeNull();
  });

  it("is kept in storage across launches and survives a corrupt value", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    } as unknown as Storage;
    const rec: CloseRecord = { outcome: "failed", reason: null, error: "other", account: ACCOUNT };
    storageCloseRecord(storage).write(rec);
    expect(storageCloseRecord(storage).read()).toEqual(rec);
    for (const k of mem.keys()) mem.set(k, "{nonsense");
    expect(storageCloseRecord(storage).read()).toBeNull();
    for (const k of mem.keys()) mem.set(k, JSON.stringify({ outcome: "boom" }));
    expect(storageCloseRecord(storage).read()).toBeNull();
    expect(storageCloseRecord(null).read()).toBeNull();
  });
});

// ─────────────────────────────── runCloseSync ───────────────────────────────

class FakeTimers implements Timers {
  now = 0;
  private next = 1;
  private pending = new Map<number, { at: number; fn: () => void }>();
  set(fn: () => void, ms: number): number {
    const id = this.next;
    this.next += 1;
    this.pending.set(id, { at: this.now + ms, fn });
    return id;
  }
  clear(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  /**
   * Advances time, running due timers in order. Work already queued (resolved promises) runs
   * first, as it does before any real timer fires: an answer that is already there is never
   * beaten by a timer (r2 item 8's hide-answer bound).
   */
  async tick(ms: number): Promise<void> {
    await flush();
    const end = this.now + ms;
    for (;;) {
      const due = [...this.pending.entries()]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.pending.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
      await flush();
    }
    this.now = end;
    await flush();
  }
}

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

/**
 * `hides`: what the shell answers `background(true)` (SYNC-CLOSE-BG-b). Off by default, as on an
 * OS that keeps the overlay, so the overlay tests above run unchanged; when on, every background
 * call also goes into `log` (`bg:true` / `bg:false`) to check the order.
 */
function deps(over: Partial<CloseSyncDeps> = {}, hides = false) {
  const sync = deferred<CloseSyncOutcome>();
  const log: string[] = [];
  const bg: boolean[] = [];
  const phases: ClosePhase[] = [];
  let full = false;
  const timers = new FakeTimers();
  const cancelled = { count: 0 };
  const d: CloseSyncDeps = {
    closeCancelled: () => {
      cancelled.count += 1;
    },
    background: (on) => {
      bg.push(on);
      if (hides) log.push(`bg:${String(on)}`);
      return Promise.resolve(hides);
    },
    closeSync: () => {
      log.push("sync");
      return sync.promise;
    },
    cancel: () => {
      log.push("cancel");
      return Promise.resolve();
    },
    isFullRunning: () => full,
    destroy: () => {
      log.push("destroy");
      return Promise.resolve();
    },
    timers,
    onPhase: (p) => phases.push(p),
    ...over,
  };
  return {
    d,
    sync,
    log,
    bg,
    phases,
    timers,
    cancelled,
    setFull: (v: boolean) => {
      full = v;
    },
  };
}

describe("runCloseSync", () => {
  it("closes the window as soon as the sync finishes", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    // The overlay shows once the shell answers that it keeps the window (finding 6).
    await flush();
    expect(t.phases).toEqual(["syncing"]);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log).toEqual(["sync", "destroy"]);
  });

  it("is bounded: at 30 s it cancels, then closes after a 2 s grace even if the sync hangs", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS - 1);
    expect(t.log).toEqual(["sync"]);
    await t.timers.tick(1);
    expect(t.log).toEqual(["sync", "cancel"]);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS - 1);
    expect(t.log).toEqual(["sync", "cancel"]);
    await t.timers.tick(1);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("timedOut");
  });

  it("a cancelled sync that stops within the grace closes at once", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS);
    t.sync.resolve("failed");
    await flush();
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("timedOut");
  });

  it("a full sync is never cut off at 30 s: it waits for it to finish (master change 3)", async () => {
    const t = deps();
    t.setFull(true);
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 4);
    expect(t.log).toEqual(["sync"]);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log).toEqual(["sync", "destroy"]);
  });

  it("after a long full sync ends, what follows is bounded by the grace", async () => {
    const t = deps();
    t.setFull(true);
    runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS + 5_000);
    t.setFull(false);
    await t.timers.tick(1_000);
    expect(t.log).toEqual(["sync", "cancel"]);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
  });

  it("Close now cancels and closes", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    session.closeNow();
    await flush();
    expect(t.log).toEqual(["sync", "cancel"]);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("forced");
  });

  it("Close now during a full sync asks first; Keep waiting goes back", async () => {
    const t = deps();
    t.setFull(true);
    const session = runCloseSync(t.d);
    session.closeNow();
    expect(t.phases.at(-1)).toBe("confirmAbandon");
    expect(t.log).toEqual(["sync"]);
    session.keepWaiting();
    expect(t.phases.at(-1)).toBe("syncing");
    session.closeNow();
    session.confirmAbandon();
    await flush();
    expect(t.log).toEqual(["sync", "cancel"]);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    // The Alert reports "closed" after a confirm: that must not reopen the overlay.
    session.keepWaiting();
    expect(t.phases.at(-1)).not.toBe("syncing");
  });

  it("a second close request cancels the sync and closes at once", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    // Held, so the platform doesn't destroy behind our back: we destroy, and see if it fails.
    expect(session.closeAgain()).toBe(true);
    await flush();
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("forced");
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 2);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
  });

  it("a second close whose destroy is refused gives the window back (no stuck overlay)", async () => {
    const t = deps({ destroy: () => Promise.reject(new Error("not allowed")) });
    const session = runCloseSync(t.d);
    session.closeAgain();
    await expect(session.done).resolves.toBe("destroyFailed");
    expect(t.phases.at(-1)).toBe("idle");
  });

  it("a second close during a full sync asks first; a third goes through", async () => {
    const t = deps();
    t.setFull(true);
    const session = runCloseSync(t.d);
    expect(session.closeAgain()).toBe(true);
    expect(t.phases.at(-1)).toBe("confirmAbandon");
    expect(t.log).toEqual(["sync"]);
    session.closeAgain();
    await flush();
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("forced");
  });

  it("a close after the window is being destroyed is let through", async () => {
    const t = deps();
    const session = runCloseSync(t.d);
    t.sync.resolve("noChanges");
    await session.done;
    expect(session.closeAgain()).toBe(false);
  });

  it("if the window can't be destroyed, it gives up and hides the overlay", async () => {
    const t = deps({ destroy: () => Promise.reject(new Error("not allowed")) });
    const session = runCloseSync(t.d);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("destroyFailed");
    expect(t.phases.at(-1)).toBe("idle");
  });
});

describe("runCloseSync behind a hidden window (SYNC-CLOSE-BG-b)", () => {
  it("T1: an incremental close hides the window instead of the overlay and destroys it when done", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await flush();
    // The sync starts first: its pessimistic "failed" record is written before the window hides.
    expect(t.log).toEqual(["sync", "bg:true"]);
    // No overlay: it would flash for a frame before the window hides (r1 finding 6).
    expect(t.phases).toEqual([]);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log).toEqual(["sync", "bg:true", "destroy"]);
  });

  it("T2: a full sync at close keeps the overlay and never hides", async () => {
    const t = deps({}, true);
    t.setFull(true);
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 2);
    expect(t.bg).toEqual([]);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log).toEqual(["sync", "destroy"]);
  });

  it("T3: a full sync starting while hidden shows the window within one poll, never hides again, and is not cut off", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await t.timers.tick(3_000);
    expect(t.bg).toEqual([true]);
    t.setFull(true);
    await t.timers.tick(CLOSE_SYNC_FULL_POLL_MS);
    expect(t.bg).toEqual([true, false]);
    // The 30 s limit waits for the full sync, as with the overlay.
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 2);
    expect(t.log).toEqual(["sync", "bg:true", "bg:false"]);
    t.setFull(false);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS);
    expect(t.bg).toEqual([true, false]);
    expect(t.log).toEqual(["sync", "bg:true", "bg:false", "destroy"]);
  });

  it("T4: when the shell does not hide (false), the overlay flow is unchanged", async () => {
    const t = deps({}, false);
    const session = runCloseSync(t.d);
    await flush();
    expect(t.bg).toEqual([true]);
    // Not hidden, so nothing to show again when a full sync starts.
    t.setFull(true);
    await t.timers.tick(CLOSE_SYNC_FULL_POLL_MS * 3);
    expect(t.bg).toEqual([true]);
    t.setFull(false);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS);
    expect(t.log).toEqual(["sync", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("timedOut");
  });

  it("T4: a refused or failing background call counts as not hidden", async () => {
    const t = deps({ background: () => Promise.reject(new Error("not allowed")) });
    const session = runCloseSync(t.d);
    await flush();
    expect(t.phases).toEqual(["syncing"]);
    t.sync.resolve("noChanges");
    await expect(session.done).resolves.toBe("noChanges");
    expect(t.log).toEqual(["sync", "destroy"]);
  });

  it("T5: while hidden, the page's 30 s bound still cancels and closes after the grace", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS - 1);
    expect(t.log).toEqual(["sync", "bg:true"]);
    await t.timers.tick(1);
    expect(t.log).toEqual(["sync", "bg:true", "cancel"]);
    await t.timers.tick(CLOSE_SYNC_GRACE_MS);
    expect(t.log).toEqual(["sync", "bg:true", "cancel", "destroy"]);
    await expect(session.done).resolves.toBe("timedOut");
  });

  it("T6: a refused destroy while hidden shows the window again, then gives up", async () => {
    const shared: { log: string[] } = { log: [] };
    const t = deps(
      {
        destroy: () => {
          shared.log.push("destroy");
          return Promise.reject(new Error("not allowed"));
        },
      },
      true,
    );
    shared.log = t.log;
    const session = runCloseSync(t.d);
    await flush();
    void session.done.then((r) => t.log.push(`done:${r}`));
    t.sync.resolve("done");
    await t.timers.tick(10);
    expect(t.log).toEqual(["sync", "bg:true", "destroy", "bg:false", "done:destroyFailed"]);
    expect(t.phases.at(-1)).toBe("idle");
  });
});

describe("runCloseSync fix round 1 (SYNC-CLOSE-BG-b-r1)", () => {
  it("D1: reopened while hidden cancels the close: the sync finishes in the window, never destroyed", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await flush();
    expect(t.log).toEqual(["sync", "bg:true"]);
    expect(session.cancelOnReopen()).toBe(true);
    expect(t.phases.at(-1)).toBe("idle");
    // The page's close bound no longer applies: nothing is cancelled, nothing destroyed.
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 2);
    t.sync.resolve("done");
    await flush();
    expect(t.log).toEqual(["sync", "bg:true"]);
    await expect(session.done).resolves.toBe("reopened");
    expect(t.phases.at(-1)).toBe("idle");
    expect(session.cancelOnReopen()).toBe(false);
    expect(t.bg).toEqual([true]);
  });

  it("D1: a reopen while the hide is still being asked for cancels the close too", async () => {
    const answer = deferred<boolean>();
    const t = deps({
      background: (on) => {
        t.bg.push(on);
        return on ? answer.promise : Promise.resolve(false);
      },
    });
    const session = runCloseSync(t.d);
    await flush();
    expect(t.bg).toEqual([true]);
    expect(session.cancelOnReopen()).toBe(true);
    answer.resolve(true);
    t.setFull(true);
    await t.timers.tick(CLOSE_SYNC_LIMIT_MS * 2);
    t.sync.resolve("done");
    await flush();
    // Not shown again by the page (the shell already did), not destroyed, no overlay.
    expect(t.bg).toEqual([true]);
    expect(t.log).toEqual(["sync"]);
    expect(t.phases).not.toContain("syncing");
  });

  it("D1: a reopen is ignored when the window is not hidden, or the page showed it itself", async () => {
    const shown = deps({}, false);
    const visible = runCloseSync(shown.d);
    await flush();
    expect(visible.cancelOnReopen()).toBe(false);
    shown.sync.resolve("done");
    await expect(visible.done).resolves.toBe("done");
    expect(shown.log).toEqual(["sync", "destroy"]);

    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await flush();
    t.setFull(true);
    await t.timers.tick(CLOSE_SYNC_FULL_POLL_MS);
    expect(t.bg).toEqual([true, false]);
    // The shell reports the page's own show too: it is not the user coming back.
    expect(session.cancelOnReopen()).toBe(false);
    t.setFull(false);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log.at(-1)).toBe("destroy");
  });

  it("D2: the page never asks to hide once the window is being destroyed", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    expect(session.closeAgain()).toBe(true);
    await flush();
    expect(t.bg).toEqual([]);
    await expect(session.done).resolves.toBe("forced");
  });

  it("finding 6: no overlay while the hide is asked for; it shows when the shell keeps the window", async () => {
    const t = deps({}, false);
    runCloseSync(t.d);
    expect(t.phases).toEqual([]);
    await flush();
    expect(t.phases).toEqual(["syncing"]);
  });

  it("finding 6: a full sync starting while hidden shows the overlay before the window", async () => {
    const t = deps({}, true);
    t.d.onPhase = (p) => {
      t.phases.push(p);
      t.log.push(`phase:${p}`);
    };
    runCloseSync(t.d);
    await flush();
    expect(t.phases).toEqual([]);
    t.setFull(true);
    await t.timers.tick(CLOSE_SYNC_FULL_POLL_MS);
    expect(t.log).toEqual(["sync", "bg:true", "phase:syncing", "bg:false"]);
  });

  it("finding 7: a refused destroy of a visible window still gives it back (drops a pending quit)", async () => {
    const t = deps({ destroy: () => Promise.reject(new Error("not allowed")) }, false);
    const session = runCloseSync(t.d);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("destroyFailed");
    expect(t.bg).toEqual([true, false]);
    expect(t.phases.at(-1)).toBe("idle");
  });
});

describe("runCloseSync fix round 2 (SYNC-CLOSE-BG-b-r2)", () => {
  it("item 6: a reopen that cancels the close tells the sync, once; one that does not, never", async () => {
    const t = deps({}, true);
    const session = runCloseSync(t.d);
    await flush();
    expect(session.cancelOnReopen()).toBe(true);
    expect(t.cancelled.count).toBe(1);
    expect(session.cancelOnReopen()).toBe(false);
    expect(t.cancelled.count).toBe(1);

    const shown = deps({}, false);
    const visible = runCloseSync(shown.d);
    await flush();
    expect(visible.cancelOnReopen()).toBe(false);
    expect(shown.cancelled.count).toBe(0);
  });

  it("item 8: a hide answer that never comes counts as refused after 2 s: overlay, then the visible close", async () => {
    const t = deps({
      background: (on) => {
        t.bg.push(on);
        return on ? new Promise<boolean>(noop) : Promise.resolve(false);
      },
    });
    const session = runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_HIDE_ANSWER_MS - 1);
    expect(t.phases).toEqual([]);
    await t.timers.tick(1);
    expect(t.phases).toEqual(["syncing"]);
    t.sync.resolve("done");
    await expect(session.done).resolves.toBe("done");
    expect(t.log).toEqual(["sync", "destroy"]);
  });

  it("item 8: a hung hide answer does not block a refused destroy from giving the window back", async () => {
    const t = deps({
      background: (on) => {
        t.bg.push(on);
        return on ? new Promise<boolean>(noop) : Promise.resolve(false);
      },
      destroy: () => Promise.reject(new Error("not allowed")),
    });
    const session = runCloseSync(t.d);
    let result: string | null = null;
    void session.done.then((r) => {
      result = r;
    });
    t.sync.resolve("done");
    await t.timers.tick(CLOSE_SYNC_HIDE_ANSWER_MS);
    expect(result).toBe("destroyFailed");
    expect(t.bg).toEqual([true, false]);
    expect(t.phases.at(-1)).toBe("idle");
  });

  it("item 8: a 'hidden' answer after the bound shows the window again, under the overlay", async () => {
    const answer = deferred<boolean>();
    const t = deps({
      background: (on) => {
        t.bg.push(on);
        return on ? answer.promise : Promise.resolve(false);
      },
    });
    runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_HIDE_ANSWER_MS);
    expect(t.phases).toEqual(["syncing"]);
    answer.resolve(true);
    await flush();
    expect(t.bg).toEqual([true, false]);
    expect(t.phases).toEqual(["syncing"]);
  });

  it("item 8: an answer within the bound is used as before", async () => {
    const answer = deferred<boolean>();
    const t = deps({
      background: (on) => {
        t.bg.push(on);
        return on ? answer.promise : Promise.resolve(false);
      },
    });
    runCloseSync(t.d);
    await t.timers.tick(CLOSE_SYNC_HIDE_ANSWER_MS - 1);
    answer.resolve(true);
    await t.timers.tick(CLOSE_SYNC_HIDE_ANSWER_MS * 2);
    expect(t.phases).toEqual([]);
    expect(t.bg).toEqual([true]);
  });
});

// ─────────────────────────────── useSyncOnClose ───────────────────────────────

interface FakeWindow extends CloseWindowApi {
  listeners: number;
  destroyed: number;
  /** Every `background(on)` call, in order. */
  bg: boolean[];
  /** Runs at each `background(on)` call (to look at the state at that moment). */
  onBackground: (on: boolean) => void;
  /** Fires a close request; resolves to whether it was prevented. */
  requestClose: () => boolean;
  /** The shell showed the window again while hidden (`close_sync_reopened`). */
  reopen: () => void;
}

/**
 * `refuseDestroy`: destroying fails, as it does without `core:window:allow-destroy`.
 * `hides`: what the shell answers `background(true)` (false: this OS keeps the overlay).
 */
function fakeWindow(label = "main", refuseDestroy = false, hides = false): FakeWindow {
  let handler: ((e: { preventDefault: () => void }) => void) | null = null;
  const reopenHandlers = new Set<() => void>();
  const w: FakeWindow = {
    onReopened: (h) => {
      reopenHandlers.add(h);
      return Promise.resolve(() => {
        reopenHandlers.delete(h);
      });
    },
    reopen: () => {
      for (const h of reopenHandlers) h();
    },
    label,
    listeners: 0,
    destroyed: 0,
    bg: [],
    onBackground: noop,
    background: (on) => {
      w.bg.push(on);
      w.onBackground(on);
      return Promise.resolve(on && hides);
    },
    onCloseRequested: (h) => {
      handler = h;
      w.listeners += 1;
      return Promise.resolve(() => {
        handler = null;
        w.listeners -= 1;
      });
    },
    destroy: () => {
      if (refuseDestroy) return Promise.reject(new Error("not allowed"));
      w.destroyed += 1;
      return Promise.resolve();
    },
    requestClose: () => {
      if (!handler) return false;
      const req = { prevented: false };
      handler({
        preventDefault: () => {
          req.prevented = true;
        },
      });
      // Like Tauri's onCloseRequested: a request the handler doesn't prevent destroys the window.
      if (!req.prevented) w.destroy().catch(noop);
      return req.prevented;
    },
  };
  return w;
}

function OnClose({
  api,
  armed,
  win,
  store,
}: {
  api: SyncApi;
  armed: boolean;
  win: CloseWindowApi | null | undefined;
  store?: CloseRecordStore;
}) {
  const [record] = useState(() => store ?? memoryCloseRecord());
  const sync = useSync(api, { closeRecord: record });
  const closing = useSyncOnClose(sync, { armed, window: win });
  return <CloseSyncOverlay {...closing} />;
}

describe("useSyncOnClose", () => {
  it("listens only while armed, on the main window", async () => {
    const win = fakeWindow();
    const api = fakeApi();
    const view = renderThemed(<OnClose api={api} armed={false} win={win} />);
    await settle();
    expect(win.listeners).toBe(0);
    view.rerender(<OnClose api={api} armed win={win} />);
    await settle();
    expect(win.listeners).toBe(1);
    view.rerender(<OnClose api={api} armed={false} win={win} />);
    await settle();
    expect(win.listeners).toBe(0);

    const other = fakeWindow("browse");
    renderThemed(<OnClose api={api} armed win={other} />);
    await settle();
    expect(other.listeners).toBe(0);
  });

  describe("through the real window loader and a mocked Tauri close event", () => {
    let invoked: string[] = [];
    // The close listeners registered with the mocked event plugin right now (by callback id).
    // The hook registers asynchronously (a dynamic import of the window module, then a listen
    // call); an emit before that reaches no handler, and settle() is no proof it has happened
    // (FIX-CLOSESYNC-CI: under CI load the import outlasts settle() and the close was lost).
    let closeListeners = new Set<unknown>();
    beforeEach(() => {
      invoked = [];
      closeListeners = new Set();
      mockWindows("main");
      mockIPC(
        (cmd) => {
          invoked.push(cmd);
          return cmd === "jobs_new_id" ? 2 ** 20 : null;
        },
        { shouldMockEvents: true },
      );
      // The mocked event plugin answers listen/unlisten itself, never through the handler above:
      // observe them at the IPC entry point instead (removed again by clearMocks).
      const internals = Reflect.get(window, "__TAURI_INTERNALS__") as {
        invoke: (
          cmd: string,
          args?: { event?: unknown; handler?: unknown; eventId?: unknown },
          options?: unknown,
        ) => Promise<unknown>;
      };
      const inner = internals.invoke;
      internals.invoke = (cmd, args, options) => {
        if (args?.event === "tauri://close-requested") {
          if (cmd === "plugin:event|listen") closeListeners.add(args.handler);
          if (cmd === "plugin:event|unlisten") closeListeners.delete(args.eventId);
        }
        return inner(cmd, args, options);
      };
    });
    afterEach(() => {
      // Unmount (unlisten through the mocked event plugin) before the mocks go.
      cleanup();
      vi.unstubAllGlobals();
      clearMocks();
    });

    const closeAndWait = async () => {
      await act(async () => {
        await emit("tauri://close-requested");
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
    };

    it("D1: the real loader's onReopened listens for close_sync_reopened", async () => {
      vi.stubGlobal("isTauri", true);
      const win = await loadCloseWindow();
      let reopened = 0;
      const off = await win?.onReopened(() => {
        reopened += 1;
      });
      await emit("close_sync_reopened");
      expect(reopened).toBe(1);
      off?.();
      await emit("close_sync_reopened");
      expect(reopened).toBe(1);
    });

    it("no Tauri (browser, mock mode): a close request is not held and no overlay shows", async () => {
      const api = fakeApi({ syncCollection: () => new Promise(noop) });
      renderThemed(<OnClose api={api} armed win={undefined} />);
      await settle();
      await closeAndWait();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(api.calls).toEqual([]);
      expect(invoked).not.toContain("plugin:window|destroy");
    });

    it("inside Tauri the same close is held and syncs (the harness reaches the handler)", async () => {
      vi.stubGlobal("isTauri", true);
      const api = fakeApi({ syncCollection: () => new Promise(noop) });
      renderThemed(<OnClose api={api} armed win={undefined} />);
      // Close only once the real loader has registered the close listener.
      await waitFor(() => {
        expect(closeListeners.size).toBe(1);
      });
      await closeAndWait();
      expect(await screen.findByRole("dialog", { name: "Syncing before closing" })).toBeVisible();
      expect(api.calls).toContain("syncCollection");
      expect(invoked).not.toContain("plugin:window|destroy");
      // T8: the real window asks the shell to hide; a null answer is "not hidden", so the overlay.
      await waitFor(() => {
        expect(invoked).toContain("windows_close_sync_background");
      });
    });
  });

  describe("T8: the real loader's background() calls windows_close_sync_background", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      clearMocks();
    });

    const answer = async (reply: () => unknown) => {
      const seen: unknown[] = [];
      mockWindows("main");
      mockIPC((cmd, args) => {
        if (cmd !== "windows_close_sync_background") return null;
        seen.push(args);
        return reply();
      });
      vi.stubGlobal("isTauri", true);
      const win = await loadCloseWindow();
      const hidden = await win?.background(true);
      return { hidden, seen };
    };

    it("true only when the shell answers true", async () => {
      const yes = await answer(() => true);
      expect(yes.hidden).toBe(true);
      expect(yes.seen).toEqual([{ background: true }]);
      expect((await answer(() => false)).hidden).toBe(false);
    });

    it("null, an error or a rejection is not hidden", async () => {
      expect((await answer(() => null)).hidden).toBe(false);
      expect(
        (
          await answer(() => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- typed command error
            throw NETWORK;
          })
        ).hidden,
      ).toBe(false);
      expect(
        (
          await answer(() => {
            throw new Error("not allowed");
          })
        ).hidden,
      ).toBe(false);
    });
  });

  it("T8: the hook hands the window's background() to the close: hidden, synced, destroyed", async () => {
    const win = fakeWindow("main", false, true);
    const done = deferred<{ status: "ok"; data: SyncOutcome }>();
    const api = fakeApi({ syncCollection: () => done.promise });
    renderThemed(<OnClose api={api} armed win={win} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(win.bg).toEqual([true]);
    });
    expect(win.destroyed).toBe(0);
    await act(async () => {
      done.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(win.destroyed).toBe(1);
    expect(win.bg).toEqual([true]);
  });

  it("D1: reopened while hidden, the window stays: no destroy, no overlay, and a later close starts again", async () => {
    const win = fakeWindow("main", false, true);
    const first = deferred<{ status: "ok"; data: SyncOutcome }>();
    let n = 0;
    const api = fakeApi({
      syncCollection: () => {
        n += 1;
        return n === 1 ? first.promise : new Promise(noop);
      },
    });
    renderThemed(<OnClose api={api} armed win={win} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(win.bg).toEqual([true]);
    });
    act(() => {
      win.reopen();
    });
    await act(async () => {
      first.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(win.destroyed).toBe(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    // The close was cancelled, so the next one is a new close sync (held, hidden again).
    let prevented = false;
    act(() => {
      prevented = win.requestClose();
    });
    expect(prevented).toBe(true);
    await waitFor(() => {
      expect(win.bg).toEqual([true, true]);
    });
    expect(win.destroyed).toBe(0);
  });

  it("item 6: reopened while hidden, a full sync the close sync finds required leaves no record", async () => {
    const win = fakeWindow("main", false, true);
    const store = memoryCloseRecord();
    const round = deferred<{ status: "ok"; data: SyncOutcome }>();
    const api = fakeApi({ syncCollection: () => round.promise });
    renderThemed(<OnClose api={api} armed win={win} store={store} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(win.bg).toEqual([true]);
    });
    act(() => {
      win.reopen();
    });
    await act(async () => {
      round.resolve({ status: "ok", data: { fullSyncRequired: "schemaChanged" } });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(win.destroyed).toBe(0);
    expect(store.read()).toBeNull();
  });

  it("T7: a watchdog kill is an interrupted close sync: 'failed' is recorded before the hide", async () => {
    const win = fakeWindow("main", false, true);
    const store = memoryCloseRecord();
    // The record at the first hide request (a later one could only see a later write).
    let atHide: CloseRecord | null | "never asked" = "never asked";
    win.onBackground = (on) => {
      if (on && atHide === "never asked") atHide = store.read();
    };
    const api = fakeApi({ syncCollection: () => new Promise(noop) });
    const view = renderThemed(<OnClose api={api} armed win={win} store={store} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(win.bg).toEqual([true]);
    });
    expect(atHide).toEqual({ outcome: "failed", reason: null, error: "other", account: ACCOUNT });
    // The watchdog destroys main: the page just goes. The next launch reads the same record.
    view.unmount();
    expect(store.read()).toEqual({
      outcome: "failed",
      reason: null,
      error: "other",
      account: ACCOUNT,
    });
  });

  it("a close keeps the window, shows the overlay, syncs, then destroys it", async () => {
    const win = fakeWindow();
    const done = deferred<{ status: "ok"; data: SyncOutcome }>();
    const api = fakeApi({ syncCollection: () => done.promise });
    renderThemed(<OnClose api={api} armed win={win} />);
    await settle();
    let prevented = false;
    act(() => {
      prevented = win.requestClose();
    });
    expect(prevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Syncing before closing" })).toBeVisible();
    expect(api.calls).toContain("syncCollection");
    expect(win.destroyed).toBe(0);
    await act(async () => {
      done.resolve({ status: "ok", data: "success" });
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(win.destroyed).toBe(1);
  });

  it("Close now in the overlay cancels the sync", async () => {
    const win = fakeWindow();
    const api = fakeApi({ syncCollection: () => new Promise(noop) });
    renderThemed(<OnClose api={api} armed win={win} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    await userEvent.click(await screen.findByRole("button", { name: "Close now" }));
    await waitFor(() => {
      expect(api.calls.some((c) => c.startsWith("cancel"))).toBe(true);
    });
  });

  it("a second close while syncing, with destroy refused, hides the overlay and stops holding closes", async () => {
    const win = fakeWindow("main", true);
    const api = fakeApi({ syncCollection: () => new Promise(noop) });
    renderThemed(<OnClose api={api} armed win={win} />);
    await settle();
    act(() => {
      win.requestClose();
    });
    expect(await screen.findByRole("dialog", { name: "Syncing before closing" })).toBeVisible();
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.calls.some((c) => c.startsWith("cancel"))).toBe(true);
    await waitFor(() => {
      expect(win.listeners).toBe(0);
    });
  });
});

describe("CloseSyncOverlay", () => {
  it("says a full sync is running, and the confirmation names the consequence", async () => {
    const onConfirm = vi.fn();
    const onKeep = vi.fn();
    const view = renderThemed(
      <CloseSyncOverlay
        phase="syncing"
        fullRunning
        progress={{ label: "sync-full-upload", current: 0, total: null }}
        closeNow={noop}
        confirmAbandon={onConfirm}
        keepWaiting={onKeep}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Syncing before closing" });
    expect(dialog).toHaveTextContent("A full sync is running");
    expect(dialog).toHaveTextContent("Uploading your collection");
    // The step is spoken once (the live line), not also as the bar's changing name.
    expect(screen.getByRole("progressbar", { name: "Syncing before closing" })).toBeVisible();
    view.rerender(
      <CloseSyncOverlay
        phase="confirmAbandon"
        fullRunning
        progress={null}
        closeNow={noop}
        confirmAbandon={onConfirm}
        keepWaiting={onKeep}
      />,
    );
    const alert = await screen.findByRole("alertdialog", { name: "Stop the full sync?" });
    expect(alert).toHaveTextContent("run the full sync again");
    await userEvent.click(screen.getByRole("button", { name: "Keep waiting" }));
    expect(onKeep).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Close anyway" }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it("renders nothing when idle", async () => {
    renderThemed(
      <CloseSyncOverlay
        phase="idle"
        fullRunning={false}
        progress={null}
        closeNow={noop}
        confirmAbandon={noop}
        keepWaiting={noop}
      />,
    );
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("the mock backend's sync scenario (master change 5)", () => {
  afterEach(() => {
    clearMocks();
  });

  it.each([
    ["done", "done"],
    ["noChanges", "noChanges"],
    ["fullRequired", "fullRequired"],
    ["failed", "failed"],
  ] as const)("?sync=%s: a close sync ends %s, through the real bindings", async (param, want) => {
    const { handlers } = buildMockHandlers();
    mockCommands({ ...handlers, ...syncScenarioFor(param) });
    const api: SyncApi = {
      ...defaultApi,
      listenProgress: () => Promise.resolve(noop),
      listenState: () => Promise.resolve(noop),
    };
    const { result } = await signedIn(api);
    let out: CloseSyncOutcome | undefined;
    await act(async () => {
      out = await result.current.closeSync();
    });
    expect(out).toBe(want);
  });

  it("without the parameter the base behaviour stands (signed out)", () => {
    expect(syncScenarioFor(null)).toEqual({});
  });
});
