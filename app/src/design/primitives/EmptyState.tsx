/**
 * EmptyState (DESIGN_SYSTEM §3, §8): icon, title, one sentence and a primary action, centred in
 * the space it's given. Used for empty decks, no search results, nothing due…
 *
 *   <EmptyState
 *     icon={<Inbox />}
 *     title={t("browse.empty.title")}
 *     description={t("browse.empty.body")}
 *     action={<Button variant="primary" onClick={add}>{t("note.add")}</Button>}
 *   />
 *
 * The title is a heading (`h2` by default; pass `headingLevel` to fit the page outline).
 */
import type { ReactNode } from "react";
import { cx } from "./cx";

export type EmptyStateSize = "page" | "inline";

export interface EmptyStateProps {
  /** A Lucide icon (rendered at 24 px, 32 px for `page`). Decorative. */
  icon?: ReactNode | undefined;
  /** Already translated. */
  title: ReactNode;
  /** One sentence (already translated). */
  description?: ReactNode | undefined;
  /** The primary action (usually a primary Button). */
  action?: ReactNode | undefined;
  /** A secondary action (a plain Button or link) under the primary one. */
  secondaryAction?: ReactNode | undefined;
  /** `page` (default) fills a content area; `inline` sits in a list or panel. */
  size?: EmptyStateSize | undefined;
  /** Default 2. */
  headingLevel?: 2 | 3 | 4 | undefined;
  className?: string | undefined;
}

export const EMPTY_STATE =
  "flex flex-col items-center justify-center gap-2 text-center text-label animate-fade-in";

export const EMPTY_STATE_SIZES: Readonly<Record<EmptyStateSize, string>> = {
  page: "min-h-full px-8 py-12",
  inline: "px-4 py-6",
};

export const EMPTY_STATE_ICON: Readonly<Record<EmptyStateSize, string>> = {
  page: "mb-2 flex size-16 items-center justify-center rounded-full bg-fill-3 text-label-2 [&_svg]:size-8",
  inline:
    "mb-1 flex size-10 items-center justify-center rounded-full bg-fill-3 text-label-2 [&_svg]:size-6",
};

export const EMPTY_STATE_TITLE: Readonly<Record<EmptyStateSize, string>> = {
  page: "text-section-title text-balance",
  inline: "text-reading font-semibold",
};

export const EMPTY_STATE_DESCRIPTION = "max-w-sm text-reading text-label-2 text-balance";

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  size = "page",
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx(EMPTY_STATE, EMPTY_STATE_SIZES[size], className)}>
      {icon !== undefined && (
        <div aria-hidden className={EMPTY_STATE_ICON[size]}>
          {icon}
        </div>
      )}
      <Heading className={EMPTY_STATE_TITLE[size]}>{title}</Heading>
      {description !== undefined && <p className={EMPTY_STATE_DESCRIPTION}>{description}</p>}
      {(action !== undefined || secondaryAction !== undefined) && (
        <div className="mt-3 flex flex-col items-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
