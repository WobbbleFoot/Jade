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
 * Label order in a mirrored plot, in any engine. The svg reads right to left there, so a bare
 * `28d+` would lay out as `+28d`. The label is wrapped in FSI ... PDI (U+2068 ... U+2069, the
 * first-strong isolate): it takes its own direction from its first strong letter (Latin and
 * digits left to right, Arabic right to left) and cannot be reordered by what is around it. That
 * is plain Unicode text, so it holds in Chromium, WebKit and Gecko alike; it does not rest on
 * `unicode-bidi`, which SVG 1.1 leaves undefined for `<text>`.
 *
 * Only a mirrored plot is touched: a left-to-right plot (and every chart that does not mirror)
 * keeps its text exactly as before, so a label that starts with a Hebrew letter in an English UI
 * lays out as it always did.
 */
export function isolate(text: string, mirrored: boolean): string {
  return mirrored ? `\u2068${text}\u2069` : text;
}

/**
 * Spread on a mirrored plot's `<text>` as well (it sets the label's own base direction from its
 * first strong letter where the engine supports it; the isolation above does not depend on it).
 * `undefined` when the plot is not mirrored, so nothing is added there. Not inherited, so it goes
 * on each `<text>`.
 */
export function bidiText(mirrored: boolean): { unicodeBidi: "plaintext" } | undefined {
  return mirrored ? { unicodeBidi: "plaintext" } : undefined;
}
