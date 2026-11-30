/**
 * The IPC surface the maintenance tools use. Components take it as a prop (defaulting to the
 * generated `commands`) so tests and the gallery can inject error/slow/worst-case backends.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, commands } from "../../ipc/bindings";

export type MaintenanceApi = Pick<
  typeof commands,
  | "maintenanceCheckDatabase"
  | "maintenanceEmptyCardsReport"
  | "maintenanceRemoveEmptyCards"
  | "mediaCheck"
  | "mediaTrashUnused"
  | "mediaRestoreTrash"
  | "mediaEmptyTrash"
  | "mediaTagMissing"
  | "notetypesNames"
  | "notetypesGet"
  | "notesFindDuplicates"
  | "browserAddTags"
  | "tagsTree"
  | "tagsRename"
  | "tagsReparent"
  | "tagsRemove"
  | "tagsClearUnused"
  | "jobsCancel"
>;

export const defaultApi: MaintenanceApi = commands;

export type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

/**
 * The one job-id counter for import, export, maintenance, backups and FSRS (they re-export it).
 * Two counters can hand the same id to overlapping jobs, and a progress event or a cancel then
 * reaches the wrong one. It starts at 1,000 so it stays clear of the sync counter (from 1).
 */
let nextJob = 1_000;
/** A fresh job id for progress-reporting commands. */
export function newJobId(): number {
  return nextJob++;
}

export type Async<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; data: T }
  | { state: "error"; error: AppError };

/** Runs `fn` on demand (or on mount with `auto`) and tracks loading/ok/error; ignores stale runs. */
export function useAsync<T>(fn: () => Promise<Result<T>>, auto: boolean) {
  const [value, setValue] = useState<Async<T>>(auto ? { state: "loading" } : { state: "idle" });
  const run = useRef(0);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  /** Awaits the call and stores the outcome unless a newer run started. */
  const settle = useCallback(async (id: number) => {
    let next: Async<T>;
    try {
      const r = await fnRef.current();
      next = r.status === "ok" ? { state: "ok", data: r.data } : { state: "error", error: r.error };
    } catch (e) {
      const error: AppError = { kind: "Internal", message: String(e) };
      next = { state: "error", error };
    }
    if (id === run.current) setValue(next);
  }, []);

  const start = useCallback(async () => {
    const id = ++run.current;
    setValue({ state: "loading" });
    await settle(id);
  }, [settle]);

  useEffect(() => {
    const counter = run;
    // Initial state is already "loading" when `auto`.
    if (auto) void settle(++counter.current);
    return () => {
      counter.current++;
    };
  }, [auto, settle]);

  return [value, start, setValue] as const;
}
