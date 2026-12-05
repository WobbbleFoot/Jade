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
 * The ring's value arc is `--success-text` on a `--fill-3` track. By default it shows its value
 * at once; with `sweepFrom` (the old share, 0–1) it sweeps from there to the value on mount:
 *
 *   <ProgressRing label={t("today.progress")} value={7} max={10} sweepFrom={0.2} size="xl" />
 *
 * The sweep turns two half rings by transform under fixed clips, sequenced across 50 %, in
 * `dur.moment`; under Reduce Motion the old ring crossfades into the new one (see RingSweep).
 *
 * The session bar (Study) is one 6 px bar for a session of any length:
 *
 *   <SessionBar label={t("study.progress")} value={done / total} last={lastRating} />
 *
 * A full-length fill is moved along its track by transform; its leading end keeps the colour of
 * the last answer and lands there in `dur.land` (160 ms) on ease-out. Under Reduce Motion it jumps.
 */
import { Progress as BaseProgress } from "@base-ui/react/progress";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { Rating } from "../../ipc/bindings";
import { ease, useReducedMotion } from "../motion";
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
  /**
   * The old share (0–1). When set, the ring sweeps from it to `value` on mount (≤ 400 ms, by
   * transform; a 150 ms crossfade under Reduce Motion). The value text is the new value at once.
   */
  sweepFrom?: number | undefined;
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
  sweepFrom,
}: ProgressRingProps) {
  const indeterminate = value === null;
  const filled = indeterminate ? 30 : fraction(value, max) * 100;
  const stroke = RING_STROKE[size];
  const sweepStart =
    sweepFrom === undefined || indeterminate
      ? null
      : Number.isFinite(sweepFrom)
        ? Math.min(1, Math.max(0, sweepFrom))
        : filled / 100;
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
        {filled > 0 && sweepStart === null && (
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
      {sweepStart !== null && <RingSweep from={sweepStart} to={filled / 100} stroke={stroke} />}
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

/** Clock angles (degrees from 12 o'clock) of each half: the right half carries 0–50 %, the left 50–100 %. */
function halfAngles(share: number): Record<RingSide, number> {
  return { right: Math.min(share, 0.5) * 360, left: Math.max(0, share - 0.5) * 360 };
}

type RingSide = "right" | "left";

/** One half's turn, as shares of `dur.moment`. */
interface RingLeg {
  duration: number;
  delay: number;
  ease: "var(--motion-ease-linear)" | "var(--motion-ease-out)";
}

/** Initial speed of `ease.out` relative to its average (the slope of its curve at 0). */
const EASE_OUT_START_SLOPE = ease.out[1] / ease.out[0];
const share = (n: number) => Math.round(n * 10000) / 10000;

/**
 * How each half turns from `from` to `to`. One moving half takes the whole moment on ease-out.
 * When the sweep crosses 50 %, the half nearer the old value turns first at a constant speed and
 * the other follows on ease-out; the moment is split by angle, weighted by ease-out's starting
 * slope so the arc's end keeps its speed across the seam.
 */
function sweepLegs(from: number, to: number): Record<RingSide, RingLeg> {
  const a = halfAngles(from);
  const b = halfAngles(to);
  const [first, second]: [RingSide, RingSide] = to >= from ? ["right", "left"] : ["left", "right"];
  const firstTurn = Math.abs(b[first] - a[first]);
  const secondTurn = Math.abs(b[second] - a[second]);
  const still: RingLeg = { duration: 0, delay: 0, ease: "var(--motion-ease-out)" };
  const whole: RingLeg = { duration: 1, delay: 0, ease: "var(--motion-ease-out)" };
  if (firstTurn === 0 && secondTurn === 0) return { right: still, left: still };
  if (secondTurn === 0) return { [first]: whole, [second]: still } as Record<RingSide, RingLeg>;
  if (firstTurn === 0) return { [first]: still, [second]: whole } as Record<RingSide, RingLeg>;
  const split = share(firstTurn / (firstTurn + EASE_OUT_START_SLOPE * secondTurn));
  return {
    [first]: { duration: split, delay: 0, ease: "var(--motion-ease-linear)" },
    [second]: { duration: share(1 - split), delay: split, ease: "var(--motion-ease-out)" },
  } as Record<RingSide, RingLeg>;
}

const moment = (n: number) => `calc(var(--motion-dur-moment) * ${String(n)})`;

/** A turning part: transform only, its timing from the leg's custom properties. */
const RING_TURN =
  "absolute inset-0 transition-[transform] duration-(--ring-dur) delay-(--ring-delay) ease-(--ring-ease)";

function turnStyle(degrees: number, leg: RingLeg): CSSProperties {
  return {
    transform: `rotate(${String(degrees)}deg)`,
    "--ring-dur": moment(leg.duration),
    "--ring-delay": moment(leg.delay),
    "--ring-ease": leg.ease,
  } as CSSProperties;
}

/**
 * Each half's clip is fixed; what turns is a semicircle inside it. The right clip's semicircle
 * starts in the (hidden) left half and turns clockwise into view, drawing 0–50 %; the left
 * clip's starts in the right half and draws 50–100 %. The half arcs end flat (a round end would
 * peek past the other clip), so the round ends are two dots: one fixed at 12 o'clock and one
 * that rides both turns (nested), always at the arc's leading end.
 */
const HALF_PATH: Readonly<Record<RingSide, string>> = {
  right: "M12 2 A10 10 0 0 0 12 22",
  left: "M12 2 A10 10 0 0 1 12 22",
};
const HALF_CLIP: Readonly<Record<RingSide, string>> = {
  right: "inset(0 0 0 50%)",
  left: "inset(0 50% 0 0)",
};
const RING_LAYER = "absolute inset-0 size-full";

function RingSweep({ from, to, stroke }: { from: number; to: number; stroke: number }) {
  const reduced = useReducedMotion();
  const [run, setRun] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // Next frame (at most one frame of start delay): resolve the old angles, then change them,
    // so the change is a transition, not a jump.
    const frame = requestAnimationFrame(() => {
      host.current?.getBoundingClientRect();
      setRun(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);

  if (reduced) {
    // Reduce Motion: nothing turns; the old ring fades out as the new one fades in.
    return (
      <span ref={host} aria-hidden="true" className="absolute inset-0">
        {(["old", "new"] as const).map((layer) => {
          const shown = layer === "new" ? run : !run;
          const filled = (layer === "old" ? from : to) * 100;
          return (
            <svg
              key={layer}
              data-ring-layer={layer}
              viewBox="0 0 24 24"
              fill="none"
              className={cx(
                RING_LAYER,
                "-rotate-90 transition-[opacity] duration-(--motion-dur-crossfade) ease-(--motion-ease-fade)",
              )}
              style={{ opacity: shown ? 1 : 0 }}
            >
              {filled > 0 && (
                <circle
                  cx={RING.center}
                  cy={RING.center}
                  r={RING.radius}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  pathLength={100}
                  strokeDasharray={`${String(filled)} 100`}
                  className="stroke-success-text"
                />
              )}
            </svg>
          );
        })}
      </span>
    );
  }

  const now = run ? to : from;
  const angles = halfAngles(now);
  const legs = sweepLegs(from, to);
  // An empty ring draws nothing (not even its round ends): the arc appears as a sweep from 0
  // starts, and a sweep down to 0 hides it once the moment has passed.
  const hideAtEnd = run && to === 0 && from > 0;
  const dot = (
    <circle
      cx={RING.center}
      cy={RING.center - RING.radius}
      r={stroke / 2}
      className="fill-success-text"
    />
  );
  return (
    <span
      ref={host}
      aria-hidden="true"
      data-ring-arc=""
      className={cx(
        "absolute inset-0",
        hideAtEnd && "transition-[opacity] duration-(--ring-fade) delay-(--ring-fade-delay)",
      )}
      style={{
        opacity: now > 0 ? 1 : 0,
        ...(hideAtEnd && { "--ring-fade": "0s", "--ring-fade-delay": moment(1) }),
      }}
    >
      {(["right", "left"] as const).map((side) => (
        <span key={side} className="absolute inset-0" style={{ clipPath: HALF_CLIP[side] }}>
          <span
            data-ring-half={side}
            data-ring-moving=""
            className={RING_TURN}
            style={turnStyle(angles[side], legs[side])}
          >
            <svg viewBox="0 0 24 24" fill="none" className="size-full">
              <path d={HALF_PATH[side]} strokeWidth={stroke} className="stroke-success-text" />
            </svg>
          </span>
        </span>
      ))}
      <svg viewBox="0 0 24 24" className={RING_LAYER}>
        {dot}
      </svg>
      <span
        data-ring-cap="right"
        data-ring-moving=""
        className={RING_TURN}
        style={turnStyle(angles.right, legs.right)}
      >
        <span
          data-ring-cap="left"
          data-ring-moving=""
          className={RING_TURN}
          style={turnStyle(angles.left, legs.left)}
        >
          <svg viewBox="0 0 24 24" className="size-full">
            {dot}
          </svg>
        </span>
      </span>
    </span>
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
