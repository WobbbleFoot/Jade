/**
 * Badge and CountPill (DESIGN_SYSTEM §3).
 *
 *   <Badge tone="accent">{t("badge.new")}</Badge>
 *   <CountPill count={12} kind="new" label={t("deck.count.new", { count: 12 })} />
 *
 * Colour is never the only signal (§7): badges carry text; count pills take a `label` that
 * screen readers read instead of the bare number. Tones only use contrast-tested token pairs:
 * filled (`accent`, `danger`), outlined coloured text (`warning`, `success`) or neutral.
 */
import type { ReactNode } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "accent" | "danger" | "warning" | "success";

export interface BadgeProps {
  tone?: BadgeTone | undefined;
  children: ReactNode;
  className?: string | undefined;
}

export const BADGE_BASE =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-xs px-1.5 text-fine font-semibold";

export const BADGE_TONES: Readonly<Record<BadgeTone, string>> = {
  neutral: "bg-fill-3 text-label-2",
  accent: "bg-accent text-accent-fg",
  danger: "bg-danger-fill text-danger-fg",
  warning: "text-warning-text ring-1 ring-inset ring-current",
  success: "text-success-text ring-1 ring-inset ring-current",
};

export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  return (
    <span data-tone={tone} className={cx(BADGE_BASE, BADGE_TONES[tone], className)}>
      {children}
    </span>
  );
}

export type CountKind = "neutral" | "new" | "learn" | "review";

export interface CountPillProps {
  count: number;
  /** `neutral` is a grey pill (sidebar badges); `new`/`learn`/`review` are coloured numerals. */
  kind?: CountKind | undefined;
  /** Larger counts show as "{max}+". Default 9999. */
  max?: number | undefined;
  /** What screen readers hear instead of the number ("12 new cards"), already translated. */
  label?: string | undefined;
  className?: string | undefined;
}

export const COUNT_BASE = "inline-flex min-w-5 items-center justify-center text-ui tabular-nums";

export const COUNT_KINDS: Readonly<Record<CountKind, string>> = {
  neutral: "rounded-full bg-fill-3 px-1.5 text-label-2",
  new: "px-0.5 text-count-new",
  learn: "px-0.5 text-count-learn",
  review: "px-0.5 text-count-review",
};

/**
 * Coloured zeros recede (as in the deck list): nothing to do there. The same weight as a
 * coloured count, so a number that reaches zero keeps its width.
 */
export const COUNT_ZERO = "px-0.5 text-label-3";

/** "12", or "9999+" above `max`. */
export function formatCount(count: number, max = 9999): string {
  const whole = Math.max(0, Math.trunc(count));
  return whole > max ? `${String(max)}+` : String(whole);
}

export function CountPill({
  count,
  kind = "neutral",
  max = 9999,
  label,
  className,
}: CountPillProps) {
  const zero = count <= 0;
  return (
    <span
      data-kind={kind}
      data-zero={zero || undefined}
      className={cx(
        COUNT_BASE,
        zero && kind !== "neutral" ? COUNT_ZERO : COUNT_KINDS[kind],
        className,
      )}
    >
      <span aria-hidden={label ? true : undefined}>{formatCount(count, max)}</span>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
