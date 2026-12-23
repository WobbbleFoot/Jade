/**
 * What the two job-backed tools (Check Database, Check Media) share: the live phase with an
 * optional Cancel, the error state and the cancelled state. The job plumbing is the shared
 * `useJob` (./useJob) with the import sheet's `JobProgress` and `Problem`: one progress/cancel
 * path for every P09.03 job.
 */
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "../../design/primitives/Button";
import type { AppError } from "../../ipc/bindings";
import { JobProgress, Problem } from "../import/shared";
import { ErrorView } from "./shared";
import { STRINGS } from "./strings";
import { type JobState } from "./useJob";

/** Runs `start` once when the panel mounts and `auto` is set (once only: StrictMode mounts twice). */
export function useAutoStart(auto: boolean, start: () => void) {
  const started = useRef(false);
  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    start();
    // Mount only: `start` is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * The body for a job that is running, failed or was cancelled; `null` when there is a result (or
 * nothing has started) and the panel shows its own content.
 */
export function JobBody({
  job,
  auto,
  phase,
  onCancel,
  onRetry,
  errorBody,
  cancelled,
}: {
  job: JobState<unknown>;
  /** The job starts by itself, so `idle` is the instant before it runs: show progress, not Start. */
  auto: boolean;
  /** The label for the phase core reported (`null` before the first report). */
  phase: (label: string | null) => string;
  /** Omitted when a cancel could leave the work half done. */
  onCancel?: (() => void) | undefined;
  onRetry: () => void;
  /** A sentence for an error the tool knows; `undefined` for the general one. */
  errorBody?: (error: AppError) => string | undefined;
  cancelled: { title: string; body: string };
}): ReactNode {
  if (job.state === "running" || (job.state === "idle" && auto)) {
    const progress = job.state === "running" ? job.progress : null;
    return (
      <JobProgress
        progress={progress}
        fallback={phase(progress?.label ?? null)}
        cancelling={job.state === "running" && job.cancelling}
        onCancel={onCancel}
      />
    );
  }
  if (job.state === "error") {
    return <ErrorView error={job.error} body={errorBody?.(job.error)} onRetry={onRetry} />;
  }
  if (job.state === "cancelled") {
    return (
      <Problem
        title={cancelled.title}
        body={cancelled.body}
        actions={<Button onClick={onRetry}>{STRINGS.common.runAgain}</Button>}
      />
    );
  }
  return null;
}
