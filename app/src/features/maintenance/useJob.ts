/**
 * The one hook for a cancellable core job (P09.03 job registry): import, export, Check Database,
 * Check Media and the FSRS optimise/evaluate/recompute jobs all run through it (JOB-HOOK-ONE).
 *
 * Per run it asks the core for the job id, registers a progress listener for that id *before*
 * the command starts (so no early progress is lost), runs the command, and stops the listener
 * when the run settles. Only the newest run writes state: a superseded run, or one that settles
 * after the component unmounted, resolves `null` and changes nothing. A Cancel (or a newer run)
 * before the command is sent never starts it; an `Interrupted` error is the cancelled state. A
 * failed `jobs_cancel` is logged and leaves the job running with Cancel usable again.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, type commands, events, type Progress } from "../../ipc/bindings";
import { interrupted, type JobRun, type Result, withJobId } from "./api";

export type { Result };

export type JobState<T> =
  | { state: "idle" }
  | { state: "running"; progress: Progress | null; cancelling: boolean }
  | { state: "ok"; data: T }
  | { state: "error"; error: AppError }
  | { state: "cancelled" };

/** Unlistens, ignoring failures (the listener registry may already be gone at teardown). */
function safeUnlisten(fn: () => unknown) {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch(() => undefined);
  } catch {
    // Nothing to clean up.
  }
}

export function useJob<T = unknown>(api: Pick<typeof commands, "jobsNewId" | "jobsCancel">) {
  const [job, setJob] = useState<JobState<T>>({ state: "idle" });
  /** The running job; the object itself is the run token. */
  const current = useRef<JobRun | null>(null);
  /**
   * False after unmount. Set true again on mount: StrictMode runs cleanup between its two mounts,
   * and a job started by a mount effect (MAINTENANCE-MOUNT auto-start) must still settle.
   */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Runs `fn` under a fresh job id. Returns the data, or `null` when it failed, was cancelled,
   * was superseded by a newer run or settled after unmount (the state says which, if any). */
  const run = useCallback(
    async <R extends T>(fn: (jobId: number) => Promise<Result<R>>): Promise<R | null> => {
      const token: JobRun = { id: null, cancelled: false };
      current.current = token;
      setJob({ state: "running", progress: null, cancelling: false });
      const owns = () => alive.current && current.current === token;
      const listener: { stop?: () => unknown } = {};
      let next: JobState<T>;
      let data: R | null = null;
      try {
        const r = await withJobId(
          api,
          token,
          () => current.current === token,
          async (id) => {
            try {
              listener.stop = await events.progress.listen((e) => {
                if (e.payload.jobId !== id || !owns()) return;
                setJob((j) => (j.state === "running" ? { ...j, progress: e.payload.progress } : j));
              });
            } catch {
              // No event bridge (tests, gallery): the bar stays indeterminate.
            }
            // A Cancel or a newer run while the listener registered: never send the command
            // (JOB-HOOK-GUARDS). Unmount alone does not stop it (the result is just dropped).
            if (token.cancelled || current.current !== token) {
              return interrupted<R>("cancelled before start");
            }
            return fn(id);
          },
        );
        if (r.status === "ok") {
          next = { state: "ok", data: r.data };
          data = r.data;
        } else if (r.error.kind === "Interrupted") next = { state: "cancelled" };
        else next = { state: "error", error: r.error };
      } catch (e) {
        next = { state: "error", error: { kind: "Internal", message: String(e) } };
      } finally {
        if (listener.stop) safeUnlisten(listener.stop);
      }
      if (!owns()) {
        if (current.current === token) current.current = null;
        return null;
      }
      current.current = null;
      setJob(next);
      return data;
    },
    [api],
  );

  const cancel = useCallback(async () => {
    const token = current.current;
    if (token === null) return;
    setJob((j) => (j.state === "running" ? { ...j, cancelling: true } : j));
    // Always flagged, so a run whose command is not sent yet never sends it (JOB-HOOK-GUARDS).
    token.cancelled = true;
    if (token.id === null) return;
    let failed: unknown = null;
    try {
      const r = await api.jobsCancel(token.id);
      if (r.status === "error") failed = r.error;
    } catch (e) {
      failed = e;
    }
    if (failed === null) return;
    // The job keeps running; Cancel can be pressed again. Keep a trace for debugging.
    console.warn("jobs_cancel failed", failed);
    setJob((j) =>
      j.state === "running" && current.current === token ? { ...j, cancelling: false } : j,
    );
  }, [api]);

  const reset = useCallback(() => {
    current.current = null;
    setJob({ state: "idle" });
  }, []);

  return { job, run, cancel, reset, running: job.state === "running" } as const;
}
