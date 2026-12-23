import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import { Tile } from "../../design/primitives/Tile";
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
      <p className="text-reading text-label-2">{intro}</p>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2">{footer}</div>}
    </section>
  );
}

/**
 * The loading state: the bar, and under it a status line whose text arrives just after mount (two
 * frames, or 100 ms in a hidden window), so
 * screen readers that announce only changes to a live region hear it (once: the bar sits outside
 * the region). `textClass` is the line's type, `fine` by default (§2.2).
 */
export function Loading({ label, textClass = "text-fine" }: { label: string; textClass?: string }) {
  const [announced, setAnnounced] = useState(false);
  useEffect(() => {
    // Two frames, so the region and its text never land in the same accessibility update; a
    // timer too, because frames don't run in a hidden window. Whichever comes first.
    let second = 0;
    const done = () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearTimeout(timer);
      setAnnounced(true);
    };
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(done);
    });
    const timer = setTimeout(done, 100);
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearTimeout(timer);
    };
  }, []);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-8">
      <div className="w-64">
        <ProgressBar label={label} value={null} />
      </div>
      <p role="status" className={`${textClass} min-h-[1lh] text-label-2`}>
        {announced ? label : ""}
      </p>
    </div>
  );
}

/** Error state; the developer message isn't shown (it's English-only and technical). */
export function ErrorView({
  error,
  body = STRINGS.common.errorBody,
  onRetry,
}: {
  error: AppError;
  /** What went wrong, when the tool can say more than the general sentence. */
  body?: string | undefined;
  onRetry: () => void;
}) {
  return (
    <div role="alert" data-error-kind={error.kind}>
      <EmptyState
        size="inline"
        title={STRINGS.common.errorTitle}
        description={body}
        action={<Button onClick={onRetry}>{STRINGS.common.retry}</Button>}
      />
    </div>
  );
}

const MAX_FILES = 200;

/** File names in a list box, the first 200. */
export function FileNames({ label, files }: { label: string; files: readonly string[] }) {
  return (
    <ListBox label={label}>
      {files.slice(0, MAX_FILES).map((f, i) => (
        <li key={i} className="truncate px-3 py-1.5 font-mono text-reading text-label">
          {f}
        </li>
      ))}
      {files.length > MAX_FILES && (
        <li className="px-3 py-1.5 text-fine text-label-2">
          {STRINGS.checkMedia.more(files.length - MAX_FILES)}
        </li>
      )}
    </ListBox>
  );
}

/**
 * A scrolling list: a tile whose rows pad themselves, split by inset hairlines (§3 Tile, grouped
 * form), never an outlined box.
 */
export function ListBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tile
      as="ul"
      padding="none"
      aria-label={label}
      className="min-h-0 flex-1 divide-y divide-separator overflow-y-auto px-3"
    >
      {children}
    </Tile>
  );
}
