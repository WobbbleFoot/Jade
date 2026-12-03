/**
 * The IPC surface and OS bridges the import/export sheets use. Components take them as props
 * (defaulting to the generated `commands` and the Tauri dialog/opener plugins) so tests and the
 * gallery can inject failing, slow or worst-case backends.
 */
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, commands, events, type Progress } from "../../ipc/bindings";
import { type JobRun, newJobId, withJobId } from "../maintenance/api";
import { IMPORT_EXTENSIONS, type ImportKind } from "./logic";

export type TransferApi = Pick<
  typeof commands,
  | "importInspectPackage"
  | "importApkg"
  | "importCsvMetadata"
  | "importCsv"
  | "importColpkg"
  | "exportApkg"
  | "exportColpkg"
  | "exportNoteCsv"
  | "exportListBackups"
  | "decksGet"
  | "decksGetAll"
  | "notetypesNames"
  | "notetypesGet"
  | "jobsCancel"
  | "jobsNewId"
>;

export const defaultApi: TransferApi = commands;

/** Native file dialogs and Finder/Explorer reveal. */
export interface FileBridge {
  /** Asks for a file to import; `null` when the user cancels. */
  pickImport: (filterName: string) => Promise<string | null>;
  /** Asks where to save an export; `null` when the user cancels. */
  pickSave: (title: string, defaultName: string, extension: string) => Promise<string | null>;
  reveal: (path: string) => Promise<void>;
}

const ALL_EXTENSIONS = (Object.keys(IMPORT_EXTENSIONS) as ImportKind[]).flatMap((k) => [
  ...IMPORT_EXTENSIONS[k],
]);

export const tauriFiles: FileBridge = {
  pickImport: async (filterName) => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: filterName, extensions: ALL_EXTENSIONS }],
    });
    return typeof path === "string" ? path : null;
  },
  pickSave: (title, defaultPath, extension) =>
    save({ title, defaultPath, filters: [{ name: extension, extensions: [extension] }] }),
  reveal: (path) => revealItemInDir(path),
};

/** Unlistens, ignoring failures (the listener registry may already be gone at teardown). */
function safeUnlisten(fn: () => unknown) {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch(() => undefined);
  } catch {
    // Nothing to clean up.
  }
}

/** Job ids come from the core (see `maintenance/api.ts`). */
export { newJobId };

export type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

export type JobState<T> =
  | { state: "idle" }
  | { state: "running"; progress: Progress | null; cancelling: boolean }
  | { state: "ok"; data: T }
  | { state: "error"; error: AppError }
  | { state: "cancelled" };

/**
 * Runs one background job (P09.03 job registry) at a time: asks the core for its id, tracks its
 * `events.progress` updates, cancels through `jobsCancel`, and maps an `Interrupted` error to the
 * cancelled state. A cancel before the id arrives never starts the job.
 */
export function useJob<T>(api: Pick<typeof commands, "jobsNewId" | "jobsCancel">) {
  const [job, setJob] = useState<JobState<T>>({ state: "idle" });
  /** The running job; the object itself is the run token. */
  const current = useRef<JobRun | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void events.progress
      .listen((e) => {
        const id = current.current?.id;
        if (id == null || e.payload.jobId !== id) return;
        setJob((j) => (j.state === "running" ? { ...j, progress: e.payload.progress } : j));
      })
      .then((fn) => {
        if (disposed) safeUnlisten(fn);
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      if (unlisten) safeUnlisten(unlisten);
      // `current` is kept: under StrictMode this cleanup runs between mount and mount, and a job
      // started by a mount effect (MAINTENANCE-MOUNT auto-start) must still settle afterwards. A
      // result that arrives after a real unmount sets state on nothing, which React ignores.
    };
  }, []);

  const start = useCallback(
    async (fn: (jobId: number) => Promise<Result<T>>) => {
      const run: JobRun = { id: null, cancelled: false };
      current.current = run;
      setJob({ state: "running", progress: null, cancelling: false });
      let next: JobState<T>;
      try {
        const r = await withJobId(api, run, () => current.current === run, fn);
        if (r.status === "ok") next = { state: "ok", data: r.data };
        else if (r.error.kind === "Interrupted") next = { state: "cancelled" };
        else next = { state: "error", error: r.error };
      } catch (e) {
        next = { state: "error", error: { kind: "Internal", message: String(e) } };
      }
      if (current.current === run) {
        current.current = null;
        setJob(next);
      }
    },
    [api],
  );

  const cancel = useCallback(async () => {
    const run = current.current;
    if (run === null) return;
    setJob((j) => (j.state === "running" ? { ...j, cancelling: true } : j));
    if (run.id === null) run.cancelled = true;
    else await api.jobsCancel(run.id);
  }, [api]);

  const reset = useCallback(() => {
    current.current = null;
    setJob({ state: "idle" });
  }, []);

  return { job, start, cancel, reset } as const;
}
