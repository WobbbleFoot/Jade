/**
 * Resolves in the task after `frames` animation frames have run (so after their paint), or after
 * `PAINT_FALLBACK_MS` when no frame comes (a hidden window draws none). The study session waits
 * on it before its queue refresh, so the next card's first frames, where its fade starts, are not
 * held up by more React commits and a card-frame load (DESIGN_SYSTEM §2.5, §5.3).
 */
export const PAINT_FALLBACK_MS = 100;

export function afterNextPaint(frames = 2): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      resolve();
    };
    const fallback = setTimeout(finish, PAINT_FALLBACK_MS);
    if (typeof requestAnimationFrame !== "function") return;
    const step = (left: number) => {
      requestAnimationFrame(() => {
        if (left > 1) step(left - 1);
        // A task after the last frame's callbacks: it runs once that frame has painted.
        else setTimeout(finish, 0);
      });
    };
    step(frames);
  });
}
