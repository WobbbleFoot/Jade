/** Loading and error states for the note types manager. */
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import type { AppError } from "../../ipc/bindings";
import { STRINGS } from "./strings";

export function Loading({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-8" aria-live="polite">
      <div className="w-48">
        <ProgressBar label={label} value={null} />
      </div>
      <p className="text-footnote text-label-2">{label}</p>
    </div>
  );
}

/** The developer message isn't shown (English-only and technical). */
export function ErrorView({ error, onRetry }: { error: AppError; onRetry: () => void }) {
  return (
    <div role="alert" data-error-kind={error.kind}>
      <EmptyState
        size="inline"
        title={STRINGS.common.errorTitle}
        description={STRINGS.common.errorBody}
        action={<Button onClick={onRetry}>{STRINGS.common.retry}</Button>}
      />
    </div>
  );
}
