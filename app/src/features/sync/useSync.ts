/**
 * Sync UI state machine (P13.07). It only sequences core commands (collection sync, then media)
 * and reflects their outcome; every decision about what to merge lives in the core engine.
 * Nothing runs automatically except the account check on mount; the host decides whether to
 * sync at launch (Settings › Sync, see app-frame/SyncMount.tsx).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AppError,
  FullSyncDirection,
  FullSyncReason,
  Progress,
  SyncStatus,
} from "../../ipc/bindings";
import { defaultApi, newJobId, type FullSyncSummary, type SyncApi } from "./api";
import { classifyError, type SyncErrorKind } from "./logic";

export type Account = "unknown" | "signedOut" | "signedIn";
export type Notice = "done" | "noChanges" | "cancelled" | null;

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
  cancel: () => Promise<void>;
}

export interface SyncOptions {
  /** Sync media after the collection (Settings › Sync › "Sync media"). Default true. */
  media?: boolean | undefined;
}

export function useSync(api: SyncApi = defaultApi, options: SyncOptions = {}): SyncController {
  const [state, setState] = useState<SyncUiState>(INITIAL);
  // Read when a sync reaches the media step, so a change in Settings applies to the next sync.
  const withMedia = useRef(options.media ?? true);
  useEffect(() => {
    withMedia.current = options.media ?? true;
  }, [options.media]);
  const job = useRef<number | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);

  const patch = useCallback((p: Partial<SyncUiState>) => {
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
        if (id === job.current) patch({ progress });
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
      if (r.status === "ok") patch({ account: "signedIn", status: r.data, ...identity });
      else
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
  }, [api, patch]);

  const fail = useCallback(
    (e: AppError) => {
      const kind = classifyError(e);
      busy.current = false;
      job.current = null;
      if (kind === "cancelled") {
        patch({ status: "idle", progress: null, error: null, notice: "cancelled" });
      } else {
        patch({
          status: "error",
          progress: null,
          error: kind,
          notice: null,
          ...(kind === "auth" ? { account: "signedOut" as const } : {}),
        });
      }
    },
    [patch],
  );

  /** Media sync after the collection is in step. */
  const media = useCallback(
    async (notice: Notice) => {
      if (withMedia.current) {
        const id = newJobId();
        job.current = id;
        const r = await api.syncMedia(id);
        if (r.status === "error") {
          fail(r.error);
          return;
        }
      }
      busy.current = false;
      job.current = null;
      patch({ status: "idle", progress: null, error: null, notice });
    },
    [api, fail, patch],
  );

  const begin = useCallback(() => {
    busy.current = true;
    patch({
      status: "syncing",
      error: null,
      notice: null,
      progress: null,
      fullReason: null,
      fullOpen: false,
    });
  }, [patch]);

  const syncNow = useCallback(async () => {
    if (busy.current) return;
    begin();
    const id = newJobId();
    job.current = id;
    const r = await api.syncCollection(id);
    if (r.status === "error") {
      fail(r.error);
      return;
    }
    if (typeof r.data === "object") {
      busy.current = false;
      job.current = null;
      patch({
        status: "needsFullSync",
        progress: null,
        fullReason: r.data.fullSyncRequired,
        fullOpen: true,
      });
      return;
    }
    await media(r.data === "noChanges" ? "noChanges" : "done");
  }, [api, begin, fail, media, patch]);

  const chooseFull = useCallback(
    async (direction: FullSyncDirection) => {
      if (busy.current) return;
      begin();
      const id = newJobId();
      job.current = id;
      const r = await api.syncFull(direction, id);
      if (r.status === "error") {
        fail(r.error);
        return;
      }
      await media("done");
    },
    [api, begin, fail, media],
  );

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
      patch({ ...INITIAL, account: "signedOut" });
    } else {
      fail(r.error);
    }
  }, [api, fail, patch]);

  const cancel = useCallback(async () => {
    if (job.current !== null) await api.jobsCancel(job.current);
  }, [api]);

  const dismissFull = useCallback(() => {
    patch({ fullOpen: false });
  }, [patch]);

  const reopenFull = useCallback(() => {
    patch({ fullOpen: true });
  }, [patch]);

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
  };
}
