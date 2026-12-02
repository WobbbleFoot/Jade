/**
 * Progress (DESIGN_SYSTEM §3): a bar, a ring, and their indeterminate forms. Built on Base UI's
 * Progress (`role="progressbar"`, aria-valuenow/min/max, localised aria-valuetext).
 *
 *   <ProgressBar label={t("import.progress")} value={done} max={total} />
 *   <ProgressBar label={t("sync.progress")} value={null} />          // indeterminate
 *   <ProgressRing label={t("today.progress")} value={0.62} max={1} size="lg" />
 *
 * The bar fills with a transform (scale-x), so updates spring smoothly; the indeterminate bar
 * slides a segment, and both indeterminate forms pulse (opacity only) under Reduce Motion.
 * The ring's value arc is `--success-text` on a `--fill-3` track and does not animate.
 * shortcut: the ring jumps to a new value; the old-to-new sweep (two half rings turned by
 * transform, sequenced across 50 %) is authored with the end screen in AW-REF-c.
 */
import { Progress as BaseProgress } from "@base-ui/react/progress";
import { cx } from "./cx";

export type ProgressSize = "sm" | "md" | "lg";

interface ProgressCommonProps {
  /** Accessible name ("Importing Spanish.apkg"), already translated. */
  label: string;
  /** Current value, or `null` for indeterminate. */
  value: number | null;
  /** Default 100. */
  max?: number | undefined;
  /** Custom aria-valuetext ("12 of 30 cards"). */
  valueText?: ((value: number | null) => string) | undefined;
  /** Locale for the default value text (a percentage). */
  locale?: Intl.LocalesArgument | undefined;
  className?: string | undefined;
}

export type ProgressBarProps = ProgressCommonProps;

export const PROGRESS_TRACK = "relative h-1 w-full overflow-hidden rounded-full bg-fill-2";
export const PROGRESS_FILL =
  "absolute inset-0 rounded-full bg-accent origin-left rtl:origin-right transition-[scale] spring-smooth";
export const PROGRESS_SEGMENT =
  "absolute inset-y-0 start-0 w-2/5 rounded-full bg-accent motion-safe:animate-progress-slide motion-reduce:w-full motion-reduce:animate-pulse";

const fraction = (value: number, max: number) =>
  max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;

function ariaText(valueText: ProgressCommonProps["valueText"]) {
  return valueText ? (_formatted: string, value: number | null) => valueText(value) : undefined;
}

export function ProgressBar({
  label,
  value,
  max = 100,
  valueText,
  locale,
  className,
}: ProgressBarProps) {
  return (
    <BaseProgress.Root
      value={value}
      max={max}
      locale={locale}
      getAriaValueText={ariaText(valueText)}
      aria-label={label}
      className={cx("w-full", className)}
    >
      <BaseProgress.Track className={PROGRESS_TRACK}>
        {value === null ? (
          <span aria-hidden="true" className={PROGRESS_SEGMENT} />
        ) : (
          <span
            aria-hidden="true"
            className={PROGRESS_FILL}
            style={{ scale: `${String(fraction(value, max))} 1` }}
          />
        )}
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}

export interface ProgressRingProps extends ProgressCommonProps {
  /** `sm` 16 · `md` 24 · `lg` 40 (CSS px). Default `md`. */
  size?: ProgressSize | undefined;
}

export const PROGRESS_RING_SIZES: Readonly<Record<ProgressSize, string>> = {
  sm: "size-4",
  md: "size-6",
  lg: "size-10",
};

/** SVG geometry in viewBox units (24 × 24). */
const RING = { center: 12, radius: 10, stroke: 2.5 } as const;

export function ProgressRing({
  label,
  value,
  max = 100,
  valueText,
  locale,
  size = "md",
  className,
}: ProgressRingProps) {
  const indeterminate = value === null;
  const filled = indeterminate ? 30 : fraction(value, max) * 100;
  return (
    <BaseProgress.Root
      value={value}
      max={max}
      locale={locale}
      getAriaValueText={ariaText(valueText)}
      aria-label={label}
      className={cx("inline-flex shrink-0", PROGRESS_RING_SIZES[size], className)}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        className={cx(
          "size-full -rotate-90",
          indeterminate && "motion-safe:animate-spin motion-reduce:animate-pulse",
        )}
      >
        <circle
          cx={RING.center}
          cy={RING.center}
          r={RING.radius}
          strokeWidth={RING.stroke}
          className="stroke-fill-3"
        />
        {filled > 0 && (
          <circle
            cx={RING.center}
            cy={RING.center}
            r={RING.radius}
            strokeWidth={RING.stroke}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${String(filled)} 100`}
            // "Done" is success, not an action (§2.1: the accent marks actions and selection). The
            // darker green: plain --success is about 2:1 on white, under the 3:1 of a graphic.
            className="stroke-success-text"
          />
        )}
      </svg>
    </BaseProgress.Root>
  );
}
