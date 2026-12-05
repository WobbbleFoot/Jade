/**
 * The IPC surface the maintenance tools use. Components take it as a prop (defaulting to the
 * generated `commands`) so tests and the gallery can inject error/slow/worst-case backends.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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
  | "jobsNewId"
>;

export const defaultApi: MaintenanceApi = commands;

export type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

/**
 * A fresh job id for a progress-reporting command, issued by the core's job registry
 * (`jobs_new_id`), so two windows or features never share one. The only place the UI gets a job
 * id; every feature re-exports it. A failed call, or a value that is not a safe non-negative
 * integer (A-Q6), is an error result: never a made-up id.
 */
export async function newJobId(api: Pick<typeof commands, "jobsNewId">): Promise<Result<number>> {
  try {
    const r = await api.jobsNewId();
    if (r.status === "error") return r;
    if (!Number.isSafeInteger(r.data) || r.data < 0) {
      return {
        status: "error",
        error: { kind: "Internal", message: `job id out of range: ${String(r.data)}` },
      };
    }
    return r;
  } catch (e) {
    return { status: "error", error: { kind: "Internal", message: String(e) } };
  }
}

/** One job's run token: `id` is null until the core issues it; a Cancel before that sets `cancelled`. */
export interface JobRun {
  id: number | null;
  cancelled: boolean;
}

/** The result of a job that stopped before its command was sent: the cancelled state. */
export function interrupted<T>(message: string): Result<T> {
  return { status: "error", error: { kind: "Interrupted", message } };
}

/**
 * Gets `run` its id from the core, then starts the job with it. A run that was cancelled or
 * replaced (`isCurrent` false) while the id was on its way never sends its command and comes back
 * `Interrupted`, also when the id request failed: the user asked to stop.
 */
export async function withJobId<T>(
  api: Pick<typeof commands, "jobsNewId">,
  run: JobRun,
  isCurrent: () => boolean,
  start: (jobId: number) => Promise<Result<T>>,
): Promise<Result<T>> {
  const issued = await newJobId(api);
  if (run.cancelled || !isCurrent()) return interrupted("cancelled before start");
  if (issued.status === "error") return issued;
  run.id = issued.data;
  return start(issued.data);
}

export type Async<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; data: T }
  | { state: "error"; error: AppError };

/** What a `refresh` reports: its own outcome, or that a newer call took over and nothing was stored. */
export type Refreshed<T> =
  { status: "ok"; data: T } | { status: "error"; error: AppError } | { status: "superseded" };

/**
 * Runs `fn` on demand (or on mount with `auto`) and tracks loading/ok/error; ignores stale runs.
 *
 * Two ways to run again. `run` (2nd item) shows the loading state, so a screen built on it swaps
 * to its loading view. `refresh` (4th item) keeps the current value on screen, stores the new data
 * when it lands and resolves with the outcome; a failed refresh leaves an ok value untouched.
 * Both share one counter, so only the newest call ever writes state.
 */
export function useAsync<T>(fn: () => Promise<Result<T>>, auto: boolean) {
  const [value, setValue] = useState<Async<T>>(auto ? { state: "loading" } : { state: "idle" });
  const run = useRef(0);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  /** Calls the latest `fn`; a throw becomes an Internal error result. */
  const call = useCallback(async (): Promise<Result<T>> => {
    try {
      return await fnRef.current();
    } catch (e) {
      return { status: "error", error: { kind: "Internal", message: String(e) } };
    }
  }, []);

  /** Awaits the call and stores the outcome unless a newer run started. */
  const settle = useCallback(
    async (id: number) => {
      const r = await call();
      if (id !== run.current) return;
      setValue(
        r.status === "ok" ? { state: "ok", data: r.data } : { state: "error", error: r.error },
      );
    },
    [call],
  );

  const start = useCallback(async () => {
    const id = ++run.current;
    setValue({ state: "loading" });
    await settle(id);
  }, [settle]);

  /**
   * Re-reads without the loading state. `onLanded` runs with the outcome (ok or error, never when
   * superseded) inside the same commit as the new value, so state the caller sets there (clearing
   * drafts, selecting a new preset) never renders one frame apart from the data it belongs to.
   *
   * Why `flushSync`: the new data has landed by the time the promise resolves, so code after
   * `await refresh()` reads it, not the old value. It is safe because a refresh is only started
   * from an event or an async follow-up, never during render (React forbids flushSync there).
   */
  const refresh = useCallback(
    async (onLanded?: (r: Result<T>) => void): Promise<Refreshed<T>> => {
      const id = ++run.current;
      const r = await call();
      if (id !== run.current) return { status: "superseded" };
      flushSync(() => {
        if (r.status === "ok") setValue({ state: "ok", data: r.data });
        else setValue((prev) => (prev.state === "ok" ? prev : { state: "error", error: r.error }));
        onLanded?.(r);
      });
      return r;
    },
    [call],
  );

  useEffect(() => {
    const counter = run;
    // Initial state is already "loading" when `auto`.
    if (auto) void settle(++counter.current);
    return () => {
      counter.current++;
    };
  }, [auto, settle]);

  return [value, start, setValue, refresh] as const;
}
