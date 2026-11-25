import { cx } from "./cx";

export interface SpinnerProps {
  /** Extra classes; the spinner is 1em square and uses `currentColor` by default. */
  className?: string | undefined;
}

/**
 * Activity indicator (used by Button's loading state; Progress comes in P10.04). Decorative:
 * the owning control announces the busy state (`aria-busy`). Rotates; pulses under Reduce Motion.
 */
export function Spinner({ className }: SpinnerProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className={cx("size-[1em] shrink-0 animate-spin motion-reduce:animate-pulse", className)}
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path
        d="M14.5 8A6.5 6.5 0 0 0 8 1.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
