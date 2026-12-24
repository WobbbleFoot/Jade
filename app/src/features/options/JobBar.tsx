/** Progress and Cancel for an FSRS job, then how it ended (Deck Options, and Settings' FSRS switch). */
import { Button } from "../../design/primitives/Button";
import { ProgressBar } from "../../design/primitives/Progress";
import type { JobState } from "../maintenance/useJob";
import { FSRS_STRINGS as S } from "./fsrsStrings";

export function JobBar({
  job,
  onCancel,
  labelKey,
  cancelled = S.cancelled,
}: {
  job: JobState<unknown>;
  onCancel?: (() => void) | undefined;
  /** The core's progress label to show until (or unless) the first progress event names one. */
  labelKey?: string | undefined;
  /** What to say when the job ends early, if something was already changed before it. */
  cancelled?: string;
}) {
  if (job.state === "running") {
    const p = job.progress;
    const label = S.progress(p?.label ?? labelKey ?? null, p?.current ?? 0, p?.total ?? null);
    return (
      <div className="flex items-center gap-3 px-3 py-2" role="status">
        <div className="min-w-0 flex-1">
          <ProgressBar
            label={label}
            value={p?.total ? p.current : null}
            max={p?.total ?? 100}
            valueText={() => label}
          />
          <p className="mt-1 text-fine text-label-2 tabular-nums">{label}</p>
        </div>
        {onCancel && (
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={job.cancelling}>
            {job.cancelling ? S.cancelling : S.cancel}
          </Button>
        )}
      </div>
    );
  }
  if (job.state === "cancelled") {
    return (
      <p role="status" className="px-3 py-2 text-ui text-label-2">
        {cancelled}
      </p>
    );
  }
  if (job.state === "error") {
    return (
      <p role="alert" className="px-3 py-2 text-ui text-danger-text">
        {S.failed}
      </p>
    );
  }
  return null;
}
