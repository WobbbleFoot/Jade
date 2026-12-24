/**
 * The update of every card that follows turning FSRS on or off (A-HOOK-FSRS). The shell runs it
 * inside the command that saves the switch, as a job with a fixed id, so whoever saves hears how
 * far it is and can cancel it. A cancelled update is no error to the command: the switch is saved,
 * and core finishes the rest later.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { type commands, events } from "../../ipc/bindings";
import type { JobState } from "../maintenance/useJob";

/** The shell's id for this job (`commands/config.rs`): it is never asked for with `jobsNewId`. */
export const FSRS_RECOMPUTE_JOB_ID = 0xffff_fffe;

export type RecomputeState = Extract<JobState<never>, { state: "idle" | "running" | "cancelled" }>;

const IDLE: RecomputeState = { state: "idle" };

/**
 * `during(save)` runs a save that may start the update. `job` runs from its first progress event
 * (a save that updates no card shows nothing) until the last such save has answered.
 *
 * A Cancel stops one update. A save waiting behind it then runs the update again, as a new job that
 * can be cancelled in its turn: it is there once a save answers, or once the count starts anew.
 */
export function useFsrsRecompute(api: Pick<typeof commands, "jobsCancel">) {
  const [job, setJob] = useState<RecomputeState>(IDLE);
  /** `cancelled`: the update that runs now was. `at`: how far it was at its last report. */
  const now = useRef({ saves: 0, cancelled: false, at: 0 });

  useEffect(() => {
    let live = true;
    let stop: (() => unknown) | undefined;
    const end = () => {
      // The listener registry may already be gone (tests, a closing window).
      void Promise.resolve()
        .then(() => stop?.())
        .catch(() => undefined);
    };
    events.progress
      .listen(({ payload }) => {
        // Another window's save runs the same job: that is not this one's.
        const s = now.current;
        if (payload.jobId !== FSRS_RECOMPUTE_JOB_ID || s.saves === 0) return;
        const { progress } = payload;
        if (progress.current < s.at || progress.current === 0) s.cancelled = false;
        s.at = progress.current;
        setJob({ state: "running", progress, cancelling: s.cancelled });
      })
      .then(
        (unlisten) => {
          stop = unlisten;
          if (!live) end();
        },
        () => undefined, // no event bridge (the gallery)
      );
    return () => {
      live = false;
      end();
    };
  }, []);

  const during = useCallback(async <T>(save: () => Promise<T>): Promise<T> => {
    const s = now.current;
    if (s.saves === 0) {
      s.cancelled = false;
      s.at = 0;
      setJob(IDLE);
    }
    s.saves += 1;
    try {
      return await save();
    } finally {
      s.saves -= 1;
      if (s.saves === 0) setJob(s.cancelled ? { state: "cancelled" } : IDLE);
      else s.cancelled = false;
    }
  }, []);

  const cancel = useCallback(async () => {
    const s = now.current;
    const mark = (cancelled: boolean) => {
      s.cancelled = cancelled;
      setJob((j) => (j.state === "running" ? { ...j, cancelling: cancelled } : j));
    };
    mark(true);
    const r = await api.jobsCancel(FSRS_RECOMPUTE_JOB_ID).catch((error: unknown) => ({
      status: "error" as const,
      error,
    }));
    if (r.status === "ok") return;
    // It keeps running; Cancel can be pressed again.
    console.warn("jobs_cancel failed", r.error);
    mark(false);
  }, [api]);

  return { job, during, cancel } as const;
}
