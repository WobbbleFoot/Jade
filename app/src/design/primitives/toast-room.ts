/**
 * Messages never lie on a bar at the bottom of the window that holds the button to press next
 * (Study's answer bar, the Add window's Add). Such a bar takes `keepToastsClear` as its ref and
 * reports its height in `--toast-room` on <html>; the toast viewport (./Toast.tsx) starts above it.
 * In a window with no such bar, messages sit at the bottom.
 *
 * Measured, not a constant: a bar grows with the text size and with what it shows. The observer
 * reports before the first paint and then only when the size changes, so a bar that keeps its
 * height costs nothing: Study's has one height in both phases, and nothing runs on a reveal or on
 * the next card.
 */

/** The property the toast viewport's `bottom` reads (no value: 0). */
export const TOAST_ROOM = "--toast-room";

/** The bars on the page with their heights: the tallest one counts (the gallery can show two). */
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
export function keepToastsClear(bar: HTMLElement | null): (() => void) | undefined {
  if (bar === null || typeof ResizeObserver === "undefined") return undefined;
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
