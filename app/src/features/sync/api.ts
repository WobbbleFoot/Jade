/**
 * The IPC surface the sync UI uses. Components take it as a prop (defaulting to the generated
 * `commands` and events) so tests and the gallery can inject any backend. All sync logic is in
 * core; this only calls commands and listens for events.
 */
import { invoke } from "@tauri-apps/api/core";
import {
  commands,
  events,
  type AppError,
  type Progress,
  type SyncStatus,
} from "../../ipc/bindings";

/*
 * SYNC-API (CCR-27): these types and the three commands below are not in `bindings.ts` yet. They
 * are called by name with `invoke` until master registers the commands and regenerates the
 * bindings; then replace this block with the generated `SyncIdentity`, `FullSyncSummary`,
 * `SideCounts` and `commands.syncRegister / syncWhoami / syncFullSyncSummary`.
 */
export interface SyncIdentity {
  serverUrl: string;
  username: string;
}
export interface SideCounts {
  notes: number;
  cards: number;
  revlog: number;
}
export interface FullSyncSummary {
  local: SideCounts;
  server: SideCounts;
  /** Unix ms; null = this device never synced. */
  localLastSync: number | null;
  localModified: number;
  serverModified: number;
}
type Result<T> = Promise<{ status: "ok"; data: T } | { status: "error"; error: AppError }>;

async function call<T>(cmd: string, args?: Record<string, unknown>): Result<T> {
  try {
    return { status: "ok", data: await invoke<T>(cmd, args) };
  } catch (e) {
    if (e instanceof Error) throw e;
    return { status: "error", error: e as AppError };
  }
}

export interface SyncAccountCommands {
  syncRegister: (serverUrl: string, username: string, password: string) => Result<null>;
  syncWhoami: () => Result<SyncIdentity | null>;
  syncFullSyncSummary: () => Result<FullSyncSummary>;
}

export type SyncCommands = Pick<
  typeof commands,
  | "syncLogin"
  | "syncLogout"
  | "syncStatus"
  | "syncCollection"
  | "syncFull"
  | "syncMedia"
  | "jobsCancel"
  | "jobsNewId"
>;

export interface SyncApi extends SyncCommands, SyncAccountCommands {
  /** Subscribes to job progress; resolves to the unsubscribe function. */
  listenProgress: (cb: (jobId: number, p: Progress) => void) => Promise<() => void>;
  /** Subscribes to toolbar status changes pushed by core. */
  listenState: (cb: (s: SyncStatus) => void) => Promise<() => void>;
}

export const defaultApi: SyncApi = {
  syncLogin: commands.syncLogin,
  syncLogout: commands.syncLogout,
  syncStatus: commands.syncStatus,
  syncCollection: commands.syncCollection,
  syncFull: commands.syncFull,
  syncMedia: commands.syncMedia,
  jobsCancel: commands.jobsCancel,
  jobsNewId: commands.jobsNewId,
  syncRegister: (serverUrl, username, password) =>
    call("sync_register", { serverUrl, username, password }),
  syncWhoami: () => call("sync_whoami"),
  syncFullSyncSummary: () => call("sync_full_sync_summary"),
  listenProgress: (cb) =>
    events.progress.listen((e) => {
      cb(e.payload.jobId, e.payload.progress);
    }),
  listenState: (cb) =>
    events.syncState.listen((e) => {
      cb(e.payload.status);
    }),
};

/** Job ids come from the core (see `maintenance/api.ts`). */
export { newJobId } from "../maintenance/api";

/** Does nothing (an unsubscribe for fake backends). */
export const noop = (): void => undefined;
