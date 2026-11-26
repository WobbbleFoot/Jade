/**
 * DeltaBadge (P18.04): the change against the previous period, as plain coloured text with a
 * direction arrow ("+2.1 pts"). Colour is never the only cue: the sign and arrow are visible and
 * a screen reader also hears whether it is better or worse. No tinted background (coloured text
 * on tinted fills fails AA, see tokens), no celebratory motion (plan D8).
 *
 *   <DeltaBadge delta={2.14} unit="pts" />                   // up is good (default)
 *   <DeltaBadge delta={-3.2} unit="s" better="down" />        // lower is good (answer time)
 *   <DeltaBadge delta={null} />                               // no previous period
 */
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { cx } from "../primitives/cx";
import { INSIGHTS_MESSAGES, type InsightsMessages } from "./messages";

export type DeltaVerdict = "better" | "worse" | "same" | "none";

export interface DeltaBadgeProps {
  /** Current minus previous; null when there is no previous period. */
  delta: number | null;
  /** Suffix after the number (already translated), e.g. "pts", "%", "s". */
  unit?: string | undefined;
  /** Which direction is an improvement. Default `up`. */
  better?: "up" | "down" | undefined;
  /** Decimals shown. Default 1. */
  digits?: number | undefined;
  messages?: Partial<InsightsMessages> | undefined;
  className?: string | undefined;
}

const MINUS = "−";

/** Better, worse or same: a change that rounds to zero at `digits` decimals is "same". */
export function deltaVerdict(
  delta: number | null,
  better: "up" | "down" = "up",
  digits = 1,
): DeltaVerdict {
  if (delta === null || !Number.isFinite(delta)) return "none";
  const rounded = Number(delta.toFixed(digits));
  if (rounded === 0) return "same";
  return rounded > 0 === (better === "up") ? "better" : "worse";
}

/** "+2.1", "−3.2" or "0.0": an explicit sign, a real minus, rounding to `digits`. */
export function formatDelta(delta: number, digits = 1): string {
  const rounded = Number(delta.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return `${rounded > 0 ? "+" : MINUS}${Math.abs(rounded).toFixed(digits)}`;
}

const TONE: Readonly<Record<DeltaVerdict, string>> = {
  better: "text-success-text",
  worse: "text-danger-text",
  same: "text-label-2",
  none: "text-label-2",
};

const ICON_SIZE = 12;

export function DeltaBadge({
  delta,
  unit,
  better = "up",
  digits = 1,
  messages,
  className,
}: DeltaBadgeProps) {
  const copy: InsightsMessages = { ...INSIGHTS_MESSAGES, ...messages };
  const verdict = deltaVerdict(delta, better, digits);
  const spoken = {
    better: copy.deltaBetter,
    worse: copy.deltaWorse,
    same: copy.deltaSame,
    none: copy.deltaNone,
  }[verdict];
  const Icon =
    verdict === "none" || verdict === "same" ? Minus : (delta ?? 0) > 0 ? ArrowUp : ArrowDown;
  const text =
    delta === null || !Number.isFinite(delta)
      ? null
      : `${formatDelta(delta, digits)}${unit ? ` ${unit}` : ""}`;
  return (
    <span
      data-verdict={verdict}
      className={cx(
        "inline-flex items-center gap-0.5 whitespace-nowrap text-footnote font-medium tabular-nums",
        TONE[verdict],
        className,
      )}
    >
      <Icon aria-hidden="true" size={ICON_SIZE} strokeWidth={2.5} />
      {text ? <span>{text}</span> : null}
      <span className="sr-only">{text ? `, ${spoken}` : spoken}</span>
    </span>
  );
}
