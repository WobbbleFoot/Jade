/**
 * ResizeObserver whose callback runs on the next animation frame. A callback that sets state
 * which re-lays-out an observed element would otherwise re-enter in the same frame, which WebKit
 * reports as "ResizeObserver loop completed with undelivered notifications" (PREACT-RO).
 * Returns a disconnect function; a pending frame is cancelled with it.
 */
export function observeResize(
  targets: readonly Element[],
  callback: () => void,
): (() => void) | null {
  if (typeof ResizeObserver === "undefined") return null;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      callback();
    });
  });
  for (const target of targets) observer.observe(target);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
