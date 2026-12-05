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
 *
 * The session bar (Study) is one 6 px bar for a session of any length:
 *
 *   <SessionBar label={t("study.progress")} value={done / total} last={lastRating} />
 *
 * A full-length fill is moved along its track by transform; its leading end keeps the colour of
 * the last answer and lands there in `dur.land` (160 ms) on ease-out. Under Reduce Motion it jumps.
 */
import { Progress as BaseProgress } from "@base-ui/react/progress";
import type { CSSProperties, ReactNode } from "react";
import type { Rating } from "../../ipc/bindings";
import { useReducedMotion } from "../motion";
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
  /** `sm` 16 · `md` 24 · `lg` 40 · `xl` 70, the hero ring of Today (CSS px). Default `md`. */
  size?: ProgressRingSize | undefined;
  /**
   * Drawn in the ring's centre for the eye ("6 / of 14"); hidden from assistive tech, which reads
   * the value text instead. Meant for `xl`.
   */
  children?: ReactNode;
}

export type ProgressRingSize = ProgressSize | "xl";

export const PROGRESS_RING_SIZES: Readonly<Record<ProgressRingSize, string>> = {
  sm: "size-4",
  md: "size-6",
  lg: "size-10",
  xl: "size-20",
};

/** SVG geometry in viewBox units (24 × 24). The hero ring draws a thinner line (about 4 px). */
const RING = { center: 12, radius: 10 } as const;
const RING_STROKE: Readonly<Record<ProgressRingSize, number>> = {
  sm: 2.5,
  md: 2.5,
  lg: 2.5,
  xl: 1.4,
};

export function ProgressRing({
  label,
  value,
  max = 100,
  valueText,
  locale,
  size = "md",
  className,
  children,
}: ProgressRingProps) {
  const indeterminate = value === null;
  const filled = indeterminate ? 30 : fraction(value, max) * 100;
  const stroke = RING_STROKE[size];
  return (
    <BaseProgress.Root
      value={value}
      max={max}
      locale={locale}
      getAriaValueText={ariaText(valueText)}
      aria-label={label}
      className={cx("relative inline-flex shrink-0", PROGRESS_RING_SIZES[size], className)}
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
          strokeWidth={stroke}
          // The track alone is what an empty ring shows: under Increase contrast it takes the
          // control border so it stays visible (3:1 for a graphic, §7).
          className="stroke-fill-3 contrast-more:stroke-control-border"
        />
        {filled > 0 && (
          <circle
            cx={RING.center}
            cy={RING.center}
            r={RING.radius}
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${String(filled)} 100`}
            // "Done" is success, not an action (§2.1: the accent marks actions and selection). The
            // darker green: plain --success is about 2:1 on white, under the 3:1 of a graphic.
            className="stroke-success-text"
          />
        )}
      </svg>
      {children !== undefined && (
        <span
          aria-hidden="true"
          data-ring-centre=""
          className="absolute inset-0 flex flex-col items-center justify-center leading-none"
        >
          {children}
        </span>
      )}
    </BaseProgress.Root>
  );
}

export interface SessionBarProps {
  /** Share of the session done, 0–1 (clamped). */
  value: number;
  /** The last answer, whose colour the leading end keeps; `null` before the first. */
  last: Rating | null;
  /** Accessible name ("Session progress"), already translated. */
  label: string;
  className?: string | undefined;
}

const SESSION_TRACK = "relative h-1.5 w-full overflow-hidden rounded-full bg-fill-3";
/**
 * Full length, shifted back towards the inline start by the share still to do (`--session-gap`).
 * Only `translate` moves; it lands in `dur.land` on ease-out (§2.5, §3 "Session bar").
 */
const SESSION_FILL =
  "absolute inset-0 rounded-full bg-label-2 -translate-x-(--session-gap) rtl:translate-x-(--session-gap)";
const SESSION_FILL_MOTION = "transition-[translate] duration-(--motion-dur-land) ease-out";
/** The leading end: a 6 px segment at the fill's end, carried by the fill's transform. */
const SESSION_CAP = "absolute inset-y-0 end-0 w-1.5 rounded-full";

/** Each answer's colour as a fill: the session bar's end, the answer buttons' dots. */
export const RATING_FILL: Readonly<Record<Rating, string>> = {
  again: "bg-again",
  hard: "bg-hard",
  good: "bg-good",
  easy: "bg-easy",
};

export function SessionBar({ value, last, label, className }: SessionBarProps) {
  const reduced = useReducedMotion();
  const done = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const gap = Math.round((1 - done) * 1000) / 10;
  return (
    <BaseProgress.Root
      value={Math.round(done * 100)}
      max={100}
      aria-label={label}
      className={cx("w-full", className)}
    >
      <BaseProgress.Track className={SESSION_TRACK}>
        <span
          aria-hidden="true"
          data-session-fill=""
          className={cx(SESSION_FILL, !reduced && SESSION_FILL_MOTION)}
          style={{ "--session-gap": `${String(gap)}%` } as CSSProperties}
        >
          {last !== null && (
            <span
              aria-hidden="true"
              data-session-cap=""
              className={cx(SESSION_CAP, RATING_FILL[last])}
            />
          )}
        </span>
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}
