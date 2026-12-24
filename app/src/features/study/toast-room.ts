/**
 * Messages never lie on Study's answer bar (§5.3): the bar reports the height it takes at the
 * bottom of the window in `--toast-room` on <html>, and the toast viewport starts above it
 * (design/primitives/Toast.tsx). Nobody else sets it, so elsewhere messages sit at the bottom.
 *
 * Measured, not a constant: the bar grows with the text size and the intervals setting. The
 * observer reports before the first paint and then only when the height changes, and the bar has one
 * height in both phases, so nothing runs or is written on a reveal or on the next card.
 */

/** The property the toast viewport's `bottom` reads (no value: 0). */
export const TOAST_ROOM = "--toast-room";

/** The bars on the page with their heights (the gallery can show two Reviewers at once). */
const bars = new Map<Element, number>();
let written = 0;

function write() {
  const room = Math.max(0, ...bars.values());
  if (room === written) return;
  written = room;
  const { style } = document.documentElement;
  if (room > 0) style.setProperty(TOAST_ROOM, `${String(room)}px`);
  else style.removeProperty(TOAST_ROOM);
}

/**
 * A ref for the bar: `<footer ref={keepToastsClear}>`. One function for the module's life, so React
 * runs it when the bar mounts and its cleanup when the bar leaves, never on a render in between.
 */
export function keepToastsClear(bar: HTMLElement): (() => void) | undefined {
  if (typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver((entries) => {
    // The border box, from the entry: no layout is forced, and a running screen change's
    // transform doesn't count. Hidden (`display: none`) is 0.
    const height = entries.at(-1)?.borderBoxSize[0]?.blockSize;
    if (height === undefined) return;
    bars.set(bar, height);
    write();
  });
  observer.observe(bar);
  return () => {
    observer.disconnect();
    bars.delete(bar);
    write();
  };
}
