/**
 * Reading direction for the charts (A-RTL-CHARTS, I18N-LANGS a4). Time runs the way the eye does:
 * in right-to-left languages the oldest datum is rightmost, the value axis sits on the right, and
 * the arrow keys follow (ArrowLeft goes to the later datum). Left to right, every function here is
 * the identity, so no left-to-right picture moves.
 *
 * The direction is the document's (`<html dir>`, set once by the i18n layer), not a prop: a chart
 * never disagrees with the page around it. Geometry is computed left to right and mirrored at the
 * end with `mirrorX`, so the scales, strides and hit-tests stay as they were.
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

/** Whether the charts mirror now; follows a language switch without a reload. */
export function useRtl(): boolean {
  return useSyncExternalStore(subscribe, isRtl, () => false);
}
