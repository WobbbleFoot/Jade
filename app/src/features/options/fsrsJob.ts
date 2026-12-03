/**
 * Runs one cancellable core job (optimise, evaluate, recompute) and tracks its progress events.
 * The core owns the job; this hook only forwards the id, shows progress and calls `jobsCancel`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, events, type Progress } from "../../ipc/bindings";
import { type JobRun, type Result, withJobId } from "../maintenance/api";
import type { OptionsApi } from "./api";

export type JobState =
  | { state: "idle" }
  | { state: "running"; progress: Progress | null; cancelling: boolean }
  | { state: "cancelled" }
  | { state: "error"; error: AppError };

export function useJob(api: Pick<OptionsApi, "jobsCancel" | "jobsNewId">) {
  const [job, setJob] = useState<JobState>({ state: "idle" });
  /** The running job; the object itself is the run token. */
  const current = useRef<JobRun | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Returns the data, or `null` when cancelled or failed (the state says which). */
  const run = useCallback(
    async <T>(fn: (jobId: number) => Promise<Result<T>>): Promise<T | null> => {
      const run: JobRun = { id: null, cancelled: false };
      current.current = run;
      setJob({ state: "running", progress: null, cancelling: false });
      const listener: { stop?: () => void } = {};
      try {
        const r = await withJobId(
          api,
          run,
          () => current.current === run,
          async (id) => {
            try {
              listener.stop = await events.progress.listen((e) => {
                if (e.payload.jobId === id && alive.current) {
                  setJob((j) =>
                    j.state === "running" ? { ...j, progress: e.payload.progress } : j,
                  );
                }
              });
            } catch {
              // No event bridge (tests, gallery): the bar stays indeterminate.
            }
            return fn(id);
          },
        );
        // A newer run took over before this one started: the state is the newer run's.
        if (!alive.current || (run.id === null && current.current !== run)) return null;
        if (r.status === "ok") {
          setJob({ state: "idle" });
          return r.data;
        }
        setJob(
          r.error.kind === "Interrupted"
            ? { state: "cancelled" }
            : { state: "error", error: r.error },
        );
        return null;
      } catch (e) {
        if (alive.current) {
          setJob({ state: "error", error: { kind: "Internal", message: String(e) } });
        }
        return null;
      } finally {
        listener.stop?.();
        if (current.current === run) current.current = null;
      }
    },
    [api],
  );

  const cancel = useCallback(() => {
    const run = current.current;
    if (run === null) return;
    setJob((j) => (j.state === "running" ? { ...j, cancelling: true } : j));
    if (run.id === null) run.cancelled = true;
    else void api.jobsCancel(run.id);
  }, [api]);

  return { job, run, cancel, running: job.state === "running" };
}
