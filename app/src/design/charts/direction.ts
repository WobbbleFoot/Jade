/**
 * Reading direction for the charts (A-RTL-CHARTS, I18N-LANGS a4). Only charts with a time axis
 * mirror (review history, forecast, heatmap, the sparkline where it shows time): in right-to-left
 * languages the oldest datum is rightmost, the value axis sits on the right, and the arrow keys
 * follow (ArrowLeft goes to the later datum). Every other chart (a histogram of intervals, the
 * donut, the FSRS options curve) reads the same in both directions, and numerals stay as normal.
 * Left to right, every function here is the identity, so no left-to-right picture moves.
 *
 * The direction is the document's (`<html dir>`, set once by the i18n layer), not a prop: a chart
 * never disagrees with the page around it. The only per-chart choice is `timeAxis`, which is part
 * of what the chart shows, not of how it is read. Geometry is computed left to right and mirrored
 * at the end with `mirrorX`, so the scales, strides and hit-tests stay as they were.
 */
import { useSyncExternalStore } from "react";

/** True when the document reads right to left. */
export function isRtl(): boolean {
  return typeof document !== "undefined" && document.documentElement.dir === "rtl";
}

/** x inside a plot `width` wide, mirrored when `rtl`. An involution; the identity left to right. */
export function mirrorX(x: number, width: number, rtl: boolean): number {
  return rtl ? width - x : x;
}

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
  return () => {
    observer.disconnect();
  };
}

/** Whether the document reads right to left now; follows a language switch without a reload. */
export function useRtl(): boolean {
  return useSyncExternalStore(subscribe, isRtl, () => false);
}

/**
 * Whether this chart mirrors now: the document reads right to left AND the chart has a time axis.
 * One value for everything that depends on it (geometry, the svg's `direction`, the cursor keys).
 */
export function useMirror(timeAxis: boolean | undefined): boolean {
  const rtl = useRtl();
  return rtl && timeAxis === true;
}

/**
 * Spread on every `<text>` in a plot. `unicode-bidi: plaintext` gives each label its own base
 * direction from its first strong letter, so `28d+` and `10–20` keep their order while an Arabic
 * label still reads right to left; the svg's own `direction` then only decides where an anchor
 * sits, never the order of the characters inside a label. (Not inherited, so it goes on each.)
 */
export const BIDI_TEXT = { unicodeBidi: "plaintext" } as const;
