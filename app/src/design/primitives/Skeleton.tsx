/**
 * Skeleton loaders (DESIGN_SYSTEM §3): placeholders that only appear if loading takes longer than
 * 150 ms, so fast loads never flash. Until then they hold their space invisibly.
 *
 *   {loading ? <Skeleton className="h-4 w-40" /> : <DeckName … />}
 *   <Skeleton shape="text" lines={3} />
 *   const showSpinner = useDelayedFlag(saving);              // same 150 ms rule for anything
 *
 * Skeletons are hidden from assistive tech: mark the loading container `aria-busy="true"`.
 * The shimmer is an opacity pulse (no movement), so it is the same under Reduce Motion.
 */
import { useEffect, useState } from "react";
import { cx } from "./cx";

/** §3: show loading placeholders only when loading takes longer than this. */
export const SKELETON_DELAY_MS = 150;

/** `true` once `active` has stayed true for `delayMs`; `false` as soon as it turns false. */
export function useDelayedFlag(active: boolean, delayMs: number = SKELETON_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  // A new loading run starts hidden again (state adjusted during render, React's pattern for
  // resetting state when a prop changes).
  const [previous, setPrevious] = useState(active);
  if (previous !== active) {
    setPrevious(active);
    setShown(false);
  }
  useEffect(() => {
    if (!active || delayMs <= 0) return undefined;
    const timer = setTimeout(() => {
      setShown(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [active, delayMs]);
  return active && (shown || delayMs <= 0);
}

export type SkeletonShape = "block" | "text" | "circle";

export interface SkeletonProps {
  /** `block` (default; size it with className), `text` (lines of body text), `circle`. */
  shape?: SkeletonShape | undefined;
  /** Number of lines for `text`; the last one is shorter. Default 1. */
  lines?: number | undefined;
  /** Default 150 ms; 0 shows it immediately. */
  delayMs?: number | undefined;
  /** Size and layout classes (`h-4 w-40`, `size-8`). */
  className?: string | undefined;
}

export const SKELETON_BASE = "block bg-fill-2 animate-pulse";
export const SKELETON_SHAPES: Readonly<Record<SkeletonShape, string>> = {
  block: "rounded-sm",
  text: "my-[0.125lh] h-[0.75lh] w-full rounded-xs",
  circle: "rounded-full aspect-square",
};

export function Skeleton({ shape = "block", lines = 1, delayMs, className }: SkeletonProps) {
  const visible = useDelayedFlag(true, delayMs);
  const piece = (key: number, last: boolean) => (
    <span
      key={key}
      className={cx(
        SKELETON_BASE,
        SKELETON_SHAPES[shape],
        shape === "text" && last && lines > 1 && "w-3/5",
        shape !== "text" && className,
      )}
    />
  );
  const count = shape === "text" ? Math.max(1, lines) : 1;
  return (
    <span
      aria-hidden="true"
      data-visible={visible || undefined}
      className={cx(
        "block transition-opacity crossfade",
        !visible && "opacity-0",
        shape === "text" && className,
      )}
    >
      {Array.from({ length: count }, (_, index) => piece(index, index === count - 1))}
    </span>
  );
}
