/**
 * The IPC surface the sync UI uses. Components take it as a prop (defaulting to the generated
 * `commands` and events) so tests and the gallery can inject any backend. All sync logic is in
 * core; this only calls commands and listens for events.
 */
import { commands, events, type Progress, type SyncStatus } from "../../ipc/bindings";

export type SyncCommands = Pick<
  typeof commands,
  | "syncLogin"
  | "syncLogout"
  | "syncStatus"
  | "syncCollection"
  | "syncFull"
  | "syncMedia"
  | "jobsCancel"
>;

export interface SyncApi extends SyncCommands {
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
  listenProgress: (cb) =>
    events.progress.listen((e) => {
      cb(e.payload.jobId, e.payload.progress);
    }),
  listenState: (cb) =>
    events.syncState.listen((e) => {
      cb(e.payload.status);
    }),
};

let nextJob = 1;
/** A fresh job id for progress-reporting commands. */
export function newJobId(): number {
  return nextJob++;
}

/** Does nothing (an unsubscribe for fake backends). */
export const noop = (): void => undefined;
