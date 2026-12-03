import type { ReactNode } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import type { AppError } from "../../ipc/bindings";
import { STRINGS } from "./strings";

/** Panel scaffold: intro sentence, body, optional footer of actions. */
export function Panel({
  intro,
  children,
  footer,
}: {
  intro: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 p-5">
      <p className="text-body text-label-2">{intro}</p>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2">{footer}</div>}
    </section>
  );
}

/**
 * `textClass`: the visible line's type (Settings uses the new `ui`; the maintenance windows keep
 * theirs until AW-WORK). The line repeats the bar's name, so it is hidden from screen readers.
 */
export function Loading({
  label,
  textClass = "text-footnote",
}: {
  label: string;
  textClass?: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-8" aria-live="polite">
      <div className="w-64">
        <ProgressBar label={label} value={null} />
      </div>
      <p aria-hidden="true" className={`${textClass} text-label-2`}>
        {label}
      </p>
    </div>
  );
}

/** Error state; the developer message isn't shown (it's English-only and technical). */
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

/** A bordered scrolling list. */
export function ListBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul
      aria-label={label}
      className="min-h-0 flex-1 divide-y divide-separator overflow-y-auto rounded-md border border-separator bg-content"
    >
      {children}
    </ul>
  );
}
