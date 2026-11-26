/**
 * Runs one cancellable core job (optimise, evaluate, recompute) and tracks its progress events.
 * The core owns the job; this hook only forwards the id, shows progress and calls `jobsCancel`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, events, type Progress } from "../../ipc/bindings";
import { newJobId, type Result } from "../maintenance/api";
import type { OptionsApi } from "./api";

export type JobState =
  | { state: "idle" }
  | { state: "running"; progress: Progress | null; cancelling: boolean }
  | { state: "cancelled" }
  | { state: "error"; error: AppError };

export function useJob(api: Pick<OptionsApi, "jobsCancel">) {
  const [job, setJob] = useState<JobState>({ state: "idle" });
  const current = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Returns the data, or `null` when cancelled or failed (the state says which). */
  const run = useCallback(
    async <T,>(fn: (jobId: number) => Promise<Result<T>>): Promise<T | null> => {
      const id = newJobId();
      current.current = id;
      setJob({ state: "running", progress: null, cancelling: false });
      let unlisten: (() => void) | null = null;
      try {
        unlisten = await events.progress.listen((e) => {
          if (e.payload.jobId === id && alive.current) {
            setJob((j) => (j.state === "running" ? { ...j, progress: e.payload.progress } : j));
          }
        });
      } catch {
        // No event bridge (tests, gallery): the bar stays indeterminate.
      }
      try {
        const r = await fn(id);
        if (!alive.current) return null;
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
        unlisten?.();
        current.current = null;
      }
    },
    [],
  );

  const cancel = useCallback(() => {
    const id = current.current;
    if (id === null) return;
    setJob((j) => (j.state === "running" ? { ...j, cancelling: true } : j));
    void api.jobsCancel(id);
  }, [api]);

  return { job, run, cancel, running: job.state === "running" };
}
