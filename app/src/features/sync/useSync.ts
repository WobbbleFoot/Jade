/**
 * Sync UI state machine (P13.07). It only sequences core commands (collection sync, then media)
 * and reflects their outcome; every decision about what to merge lives in the core engine.
 * Nothing runs automatically except the account check on mount; the host decides whether to
 * sync at launch and on close (Settings › Sync, see app-frame/SyncMount.tsx and closeSync.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AppError,
  FullSyncDirection,
  FullSyncReason,
  Progress,
  SyncStatus,
} from "../../ipc/bindings";
import { type JobRun, type Result, withJobId } from "../maintenance/api";
import { defaultApi, type FullSyncSummary, type SyncApi } from "./api";
import { accountKey, type CloseRecordStore, storageCloseRecord } from "./closeRecord";
import { classifyError, type SyncErrorKind } from "./logic";

export type Account = "unknown" | "signedOut" | "signedIn";
export type Notice = "done" | "noChanges" | "cancelled" | null;

/**
 * How a sync on close ended. `skipped`: nothing to do (signed out). `fullRequired`: both sides
 * have content and the user must choose; never asked while closing (SYNC_PROTOCOL §6).
 */
export type CloseSyncOutcome = "done" | "noChanges" | "skipped" | "failed" | "fullRequired";

export interface SyncUiState {
  account: Account;
  /** From `sync_whoami` (never a secret; credentials live in the OS keychain). */
  endpoint: string | null;
  username: string | null;
  status: SyncStatus;
  progress: Progress | null;
  error: SyncErrorKind | null;
  /** Why a full sync is needed (kept until the user chooses). */
  fullReason: FullSyncReason | null;
  /** The choice dialog is showing. */
  fullOpen: boolean;
  /** A one-way full sync is running (the user's choice, or one core started inside a sync). */
  fullRunning: boolean;
  notice: Notice;
}

const INITIAL: SyncUiState = {
  account: "unknown",
  endpoint: null,
  username: null,
  status: "idle",
  progress: null,
  error: null,
  fullReason: null,
  fullOpen: false,
  fullRunning: false,
  notice: null,
};

export interface SyncController {
  state: SyncUiState;
  /** Resolves to the error when login fails, else null. */
  signIn: (endpoint: string, username: string, password: string) => Promise<AppError | null>;
  /** Creates the account and signs in; resolves to the error when it fails, else null. */
  register: (endpoint: string, username: string, password: string) => Promise<AppError | null>;
  signOut: () => Promise<void>;
  /** Local versus server counts for the full-sync dialog; null when unavailable. */
  loadSummary: () => Promise<FullSyncSummary | null>;
  syncNow: () => Promise<void>;
  chooseFull: (direction: FullSyncDirection) => Promise<void>;
  /** Close the full-sync choice without choosing; the toolbar keeps showing "needs choice". */
  dismissFull: () => void;
  /** Reopen the choice after dismissing it. */
  reopenFull: () => void;
  /** Cancels the running job (whichever sync step holds the current job id). */
  cancel: () => Promise<void>;
  /**
   * The sync before the window closes: waits for a sync already running, then syncs the
   * collection and media. Never opens the full-sync choice; leaves a record the next launch
   * reads when it does not succeed. Both change once `closeCancelled` is called.
   */
  closeSync: () => Promise<CloseSyncOutcome>;
  /**
   * The window was opened again while its close sync ran, so the close is cancelled: that sync
   * goes on as one in an open window. No close record is left, and a full sync it finds required
   * opens the choice.
   */
  closeCancelled: () => void;
  /** Whether a full sync is running right now (read at call time, not from the last render). */
  isFullRunning: () => boolean;
}

export interface SyncOptions {
  /** Sync media after the collection (Settings › Sync › "Sync media"). Default true. */
  media?: boolean | undefined;
  /** Where a close sync's unfinished result is kept for the next launch. Default localStorage. */
  closeRecord?: CloseRecordStore | undefined;
}

/** How one collection round (plus media) ended. */
type Round =
  | { kind: "done" | "noChanges" }
  | { kind: "fullRequired"; reason: FullSyncReason }
  | { kind: "failed"; error: SyncErrorKind };

const FULL_LABEL = "sync-full-";

export function useSync(api: SyncApi = defaultApi, options: SyncOptions = {}): SyncController {
  const [state, setState] = useState<SyncUiState>(INITIAL);
  // Read when a sync reaches the media step, so a change in Settings applies to the next sync.
  const withMedia = useRef(options.media ?? true);
  useEffect(() => {
    withMedia.current = options.media ?? true;
  }, [options.media]);
  const [defaultRecord] = useState(storageCloseRecord);
  // A stable handle on the latest store, so a store passed inline doesn't restart the effects.
  const store = useRef(options.closeRecord ?? defaultRecord);
  useEffect(() => {
    store.current = options.closeRecord ?? defaultRecord;
  }, [options.closeRecord, defaultRecord]);
  const [record] = useState<CloseRecordStore>(() => ({
    read: () => store.current.read(),
    write: (r) => {
      store.current.write(r);
    },
    clear: () => {
      store.current.clear();
    },
  }));
  const job = useRef<number | null>(null);
  // The latest job's run token: Cancel while its id is on its way marks it, so it never starts.
  // Per run, so a cancel can't outlive the sync it was meant for.
  const pending = useRef<JobRun | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);
  // Every state change goes through `patch`, so this mirror is always the latest state (the
  // close sequence reads it between renders).
  const latest = useRef<SyncUiState>(INITIAL);
  // The sync now running (settles, never rejects), so a close sync can wait for it.
  const inflight = useRef<Promise<void> | null>(null);
  // "Needs your choice" came from a close record, not from the server just now: the choice may be
  // stale (another device may have synced since), so the next step asks the server first.
  const restored = useRef(false);
  // The close sync now running was cancelled by a reopen (SYNC-CLOSE-BG-b-r2 item 6): it ends
  // like a sync in an open window. Reset when the next close sync starts.
  const closeReopened = useRef(false);

  const patch = useCallback((p: Partial<SyncUiState>) => {
    latest.current = { ...latest.current, ...p };
    if (alive.current) setState((s) => ({ ...s, ...p }));
  }, []);

  useEffect(() => {
    alive.current = true;
    const unsubs: (() => void)[] = [];
    let disposed = false;
    const keep = (p: Promise<() => void>) =>
      void p.then((off) => {
        if (disposed) off();
        else unsubs.push(off);
      });
    keep(
      api.listenProgress((id, progress) => {
        if (id !== job.current) return;
        patch(
          progress.label.startsWith(FULL_LABEL) ? { progress, fullRunning: true } : { progress },
        );
      }),
    );
    keep(
      api.listenState((status) => {
        // While we drive a sync ourselves, our own state wins.
        if (!busy.current) patch({ status });
      }),
    );
    void api.syncWhoami().then(async (who) => {
      if (who.status === "ok" && who.data === null) {
        patch({ account: "signedOut" });
        return;
      }
      const identity =
        who.status === "ok" && who.data
          ? { endpoint: who.data.serverUrl, username: who.data.username }
          : {};
      const r = await api.syncStatus();
      if (r.status === "ok") {
        patch({ account: "signedIn", status: r.data, ...identity });
        // What the last close sync left unfinished (master change 4): the usual "needs your
        // choice" or error state, as if that sync had just ended. Sync on open re-checks, and so
        // does opening a restored choice (reopenFull, chooseFull).
        const left = record.read();
        const mine = left?.account === accountKey(latest.current.endpoint, latest.current.username);
        if (r.data === "idle" && left && mine && !busy.current) {
          if (left.outcome === "fullRequired") {
            restored.current = true;
            patch({ status: "needsFullSync", fullReason: left.reason, fullOpen: false });
          } else {
            patch({ status: "error", error: left.error ?? "other" });
          }
        }
      } else
        patch({
          account: classifyError(r.error) === "auth" ? "signedOut" : "signedIn",
          ...identity,
        });
    });
    return () => {
      disposed = true;
      alive.current = false;
      for (const off of unsubs) off();
    };
  }, [api, patch, record]);

  const fail = useCallback(
    (e: AppError): SyncErrorKind => {
      const kind = classifyError(e);
      busy.current = false;
      job.current = null;
      if (kind === "cancelled") {
        patch({
          status: "idle",
          progress: null,
          error: null,
          notice: "cancelled",
          fullRunning: false,
        });
      } else {
        patch({
          status: "error",
          progress: null,
          error: kind,
          notice: null,
          fullRunning: false,
          ...(kind === "auth" ? { account: "signedOut" as const } : {}),
        });
      }
      return kind;
    },
    [patch],
  );

  /** Runs the next job under an id from the core; `Interrupted` when Cancel came before the id. */
  const runJob = useCallback(
    <T>(start: (jobId: number) => Promise<Result<T>>): Promise<Result<T>> => {
      job.current = null;
      const run: JobRun = { id: null, cancelled: false };
      pending.current = run;
      return withJobId(
        api,
        run,
        () => true,
        (id) => {
          job.current = id;
          return start(id);
        },
      );
    },
    [api],
  );

  /** Media sync after the collection is in step; the round's result. */
  const media = useCallback(
    async (notice: "done" | "noChanges"): Promise<Round> => {
      patch({ fullRunning: false });
      if (withMedia.current) {
        const r = await runJob((id) => api.syncMedia(id));
        if (r.status === "error") return { kind: "failed", error: fail(r.error) };
      }
      busy.current = false;
      job.current = null;
      record.clear();
      patch({ status: "idle", progress: null, error: null, notice });
      return { kind: notice };
    },
    [api, fail, runJob, patch, record],
  );

  const begin = useCallback(
    (full: boolean) => {
      busy.current = true;
      restored.current = false;
      patch({
        status: "syncing",
        error: null,
        notice: null,
        progress: null,
        fullReason: null,
        fullOpen: false,
        fullRunning: full,
      });
    },
    [patch],
  );

  /** Remembers the running sync so a close sync can wait for it. */
  const track = useCallback(<T>(p: Promise<T>): Promise<T> => {
    const settled = p.then(
      () => undefined,
      () => undefined,
    );
    inflight.current = settled;
    void settled.then(() => {
      if (inflight.current === settled) inflight.current = null;
    });
    return p;
  }, []);

  /** One collection round, then media. `ask`: open the full-sync choice when one is required. */
  const collection = useCallback(
    async (ask: boolean): Promise<Round> => {
      begin(false);
      const r = await runJob((id) => api.syncCollection(id));
      if (r.status === "error") return { kind: "failed", error: fail(r.error) };
      if (typeof r.data === "object") {
        busy.current = false;
        job.current = null;
        patch({
          status: "needsFullSync",
          progress: null,
          fullReason: r.data.fullSyncRequired,
          fullOpen: ask,
          fullRunning: false,
        });
        return { kind: "fullRequired", reason: r.data.fullSyncRequired };
      }
      return media(r.data === "noChanges" ? "noChanges" : "done");
    },
    [api, begin, fail, runJob, media, patch],
  );

  const syncNow = useCallback(async () => {
    if (busy.current) return;
    await track(collection(true));
  }, [collection, track]);

  const chooseFull = useCallback(
    async (direction: FullSyncDirection) => {
      if (busy.current) return;
      if (restored.current) {
        // Never a one-way sync on a stale choice: sync normally, which reopens it if still needed.
        await syncNow();
        return;
      }
      const run = async () => {
        begin(true);
        const r = await runJob((id) => api.syncFull(direction, id));
        if (r.status === "error") {
          fail(r.error);
          return;
        }
        await media("done");
      };
      await track(run());
    },
    [api, begin, fail, runJob, media, syncNow, track],
  );

  const closeSync = useCallback(async (): Promise<CloseSyncOutcome> => {
    closeReopened.current = false;
    // Read through a function: a reopen can set it while this awaits.
    const reopened = () => closeReopened.current;
    // Pessimistic first: if the window goes before this sync ends, the next launch knows. Written
    // before waiting on a running sync too, and again after it (its success clears the record).
    // Never once a reopen cancelled the close.
    const pessimistic = () => {
      const s = latest.current;
      if (s.account !== "signedIn" || reopened()) return;
      record.write({
        outcome: "failed",
        reason: null,
        error: "other",
        account: accountKey(s.endpoint, s.username),
      });
    };
    pessimistic();
    while (inflight.current) await inflight.current;
    const s = latest.current;
    if (s.account !== "signedIn") return "skipped";
    const account = accountKey(s.endpoint, s.username);
    if (s.status === "needsFullSync") {
      // After a reopen the window already shows "needs your choice", as it did before the close.
      if (!reopened()) {
        record.write({ outcome: "fullRequired", reason: s.fullReason, error: null, account });
      }
      return "fullRequired";
    }
    pessimistic();
    const round = await track(collection(false));
    switch (round.kind) {
      case "done":
      case "noChanges":
        return round.kind;
      case "fullRequired":
        // After a reopen: the choice opens, as for any sync in an open window.
        if (reopened()) patch({ fullOpen: true });
        else record.write({ outcome: "fullRequired", reason: round.reason, error: null, account });
        return "fullRequired";
      case "failed":
        // After a reopen the window already shows the error.
        if (reopened()) return "failed";
        record.write({
          outcome: "failed",
          reason: null,
          error: round.error === "cancelled" ? "other" : round.error,
          account,
        });
        return "failed";
    }
  }, [collection, patch, record, track]);

  const closeCancelled = useCallback(() => {
    closeReopened.current = true;
    // The close is off, so its pessimistic record is too; the window shows what happens next.
    record.clear();
  }, [record]);

  const isFullRunning = useCallback(() => latest.current.fullRunning, []);

  const signIn = useCallback(
    async (endpoint: string, username: string, password: string) => {
      const r = await api.syncLogin(endpoint, username, password);
      if (r.status === "error") return r.error;
      patch({ account: "signedIn", endpoint, username, status: "idle", error: null });
      return null;
    },
    [api, patch],
  );

  const register = useCallback(
    async (endpoint: string, username: string, password: string) => {
      const r = await api.syncRegister(endpoint, username, password);
      if (r.status === "error") return r.error;
      patch({ account: "signedIn", endpoint, username, status: "idle", error: null });
      return null;
    },
    [api, patch],
  );

  const loadSummary = useCallback(async () => {
    const r = await api.syncFullSyncSummary();
    return r.status === "ok" ? r.data : null;
  }, [api]);

  const signOut = useCallback(async () => {
    const r = await api.syncLogout();
    if (r.status === "ok") {
      record.clear();
      patch({ ...INITIAL, account: "signedOut" });
    } else {
      fail(r.error);
    }
  }, [api, fail, patch, record]);

  const cancel = useCallback(async () => {
    if (job.current !== null) await api.jobsCancel(job.current);
    else if (busy.current && pending.current) pending.current.cancelled = true;
  }, [api]);

  const dismissFull = useCallback(() => {
    patch({ fullOpen: false });
  }, [patch]);

  const reopenFull = useCallback(() => {
    if (restored.current) void syncNow();
    else patch({ fullOpen: true });
  }, [patch, syncNow]);

  return {
    state,
    signIn,
    register,
    signOut,
    loadSummary,
    syncNow,
    chooseFull,
    dismissFull,
    reopenFull,
    cancel,
    closeSync,
    closeCancelled,
    isFullRunning,
  };
}
