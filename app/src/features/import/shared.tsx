import { createContext, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { Button } from "../../design/primitives/Button";
import { MODAL_FOOTER, Sheet, type SheetProps } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import type { AppError, Progress } from "../../ipc/bindings";
import type { Result } from "./api";
import { fraction } from "./logic";
import { progressLabel, STRINGS } from "./strings";

export type Load<T> =
  { state: "loading" } | { state: "ok"; data: T } | { state: "error"; error: AppError };

/**
 * Loads `fn()` whenever `key` changes (`null` = nothing to load). State is keyed, so a stale
 * response never overwrites a newer one and no state is set synchronously inside the effect.
 */
export function useLoad<T>(key: string | null, fn: () => Promise<Result<T>>): Load<T> | null {
  const [entry, setEntry] = useState<{ key: string; value: Load<T> } | null>(null);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    const settle = async () => {
      let value: Load<T>;
      try {
        const r = await fnRef.current();
        value =
          r.status === "ok" ? { state: "ok", data: r.data } : { state: "error", error: r.error };
      } catch (e) {
        value = { state: "error", error: { kind: "Internal", message: String(e) } };
      }
      if (live) setEntry({ key, value });
    };
    void settle();
    return () => {
      live = false;
    };
  }, [key]);
  if (key === null) return null;
  return entry?.key === key ? entry.value : { state: "loading" };
}

const StepFocusContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

/**
 * A sheet whose steps replace each other: `useStepFocus` inside it finds the sheet, and Escape
 * while a job runs doesn't close it, which would lose the result (the job's own Cancel ends it).
 */
export function StepSheet({
  onOpenChange,
  children,
  ...props
}: SheetProps & { onOpenChange: (open: boolean) => void }) {
  const content = useRef<HTMLDivElement>(null);
  const change = (next: boolean) => {
    if (next || !content.current?.querySelector("[data-job-running]")) onOpenChange(next);
  };
  return (
    <Sheet {...props} onOpenChange={change}>
      <StepFocusContext value={content}>
        <div ref={content} className="contents">
          {children}
        </div>
      </StepFocusContext>
    </Sheet>
  );
}

/**
 * When `step` changes, the pressed button left with its step: focus goes to the sheet, so Tab goes
 * on inside it, and a held Enter presses nothing in the new step (WCAG 2.4.3).
 */
export function useStepFocus(step: string) {
  const content = use(StepFocusContext);
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    if (document.activeElement === document.body)
      content?.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  }, [step, content]);
}

/** Sheet footer row. */
export function Footer({ children }: { children: ReactNode }) {
  return <div className={MODAL_FOOTER}>{children}</div>;
}

/** Progress of a running job with its phase label and a Cancel button. */
export function JobProgress({
  progress,
  fallback,
  cancelling,
  onCancel,
}: {
  progress: Progress | null;
  fallback: string;
  cancelling: boolean;
  /** Omitted for jobs core can't interrupt. */
  onCancel?: (() => void) | undefined;
}) {
  const label = progressLabel(progress?.label ?? null, fallback);
  const value = progress ? fraction(progress.current, progress.total) : null;
  const count =
    progress && progress.total !== null && progress.total > 0
      ? STRINGS.common.progressOf(progress.current, progress.total)
      : null;
  return (
    // `data-job-running`: closing the dialog now would lose the result (StepSheet, DeepLinkMount).
    <div data-job-running="" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 py-4" aria-live="polite">
        <ProgressBar label={label} value={value === null ? null : value * 100} />
        <div className="flex justify-between gap-3 text-ui text-label-2">
          <span>{label}</span>
          {count && <span className="tabular-nums">{count}</span>}
        </div>
      </div>
      {onCancel && (
        <Footer>
          <Button onClick={onCancel} disabled={cancelling}>
            {STRINGS.common.cancel}
          </Button>
        </Footer>
      )}
    </div>
  );
}

/** Error/cancelled state with a retry action; the developer message is not shown. */
export function Problem({
  title,
  body,
  kind,
  actions,
}: {
  title: string;
  body: string;
  kind?: string | undefined;
  actions: ReactNode;
}) {
  return (
    <div role={kind ? "alert" : "status"} data-error-kind={kind} className="flex flex-col gap-2">
      <EmptyState size="inline" title={title} description={body} />
      <Footer>{actions}</Footer>
    </div>
  );
}
