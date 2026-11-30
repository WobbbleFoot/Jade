/**
 * Chart logic that needs no d3 (SIZE-2): keyboard cursor movement, calendar layout and heat
 * levels. The Today screen's heatmap imports only this module, so the first screen ships without
 * d3-scale and what it pulls (d3-color, d3-format, d3-interpolate). `scales.ts` re-exports it.
 * No React, no DOM, so every rule here is unit-tested (charts-logic.test.ts).
 */
import type { HeatLevel } from "./palette";

/* ───────────────────────────── Keyboard cursor ───────────────────────────── */

/** How arrow keys move the cursor. `vertical` 0 = up/down do nothing. */
export interface CursorSteps {
  horizontal: number;
  vertical: number;
}

/**
 * Next cursor position for a key, or `undefined` when the key is not ours (so the event is left
 * alone). `null` = cursor cleared (Escape). From no cursor, any movement key lands on the first
 * (or, for End and a backward step, last) item. `steps.horizontal` is the forward step: callers
 * negate it in right-to-left so the arrow keys follow the eye.
 */
export function moveCursor(
  current: number | null,
  key: string,
  count: number,
  steps: CursorSteps = { horizontal: 1, vertical: 0 },
): number | null | undefined {
  if (key === "Escape") return current === null ? undefined : null;
  if (count <= 0) return undefined;
  const last = count - 1;
  const deltas: Record<string, number> = {
    ArrowRight: steps.horizontal,
    ArrowLeft: -steps.horizontal,
    ArrowDown: steps.vertical,
    ArrowUp: -steps.vertical,
  };
  if (key === "Home") return 0;
  if (key === "End") return last;
  const delta = deltas[key];
  if (delta === undefined || delta === 0) return undefined;
  if (current === null) return delta < 0 ? last : 0;
  return Math.min(last, Math.max(0, current + delta));
}

/* ───────────────────────────── Calendar heatmap ───────────────────────────── */

export interface CalendarCell {
  /** Days relative to today (0 = today, negative = past). */
  day: number;
  date: Date;
  count: number;
  /** Week column (0 = oldest). */
  col: number;
  /** Weekday row (0 = first day of the week). */
  row: number;
}

/** Local date `offset` days from `today` (calendar arithmetic, safe across DST). */
export function addDays(today: Date, offset: number): Date {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
}

/**
 * Cells for the last `weeks` weeks ending today, oldest first, so a cell's index moves by 1 per
 * day and by 7 per week. Days after today are not drawn. `counts` keys are day offsets (≤ 0).
 * `weekStart` 0 = Sunday, 1 = Monday.
 */
export function calendarCells(
  counts: readonly { day: number; count: number }[],
  today: Date,
  weeks: number,
  weekStart: number,
): CalendarCell[] {
  const byDay = new Map<number, number>();
  for (const c of counts) byDay.set(c.day, (byDay.get(c.day) ?? 0) + c.count);
  const todayRow = (today.getDay() - weekStart + 7) % 7;
  const first = -((weeks - 1) * 7 + todayRow);
  const cells: CalendarCell[] = [];
  for (let day = first; day <= 0; day++) {
    const fromStart = day - first;
    cells.push({
      day,
      date: addDays(today, day),
      count: byDay.get(day) ?? 0,
      col: Math.floor(fromStart / 7),
      row: fromStart % 7,
    });
  }
  return cells;
}

/** Heat step for a count against the busiest day: 0 only when nothing happened. */
export function heatLevel(count: number, busiest: number): HeatLevel {
  if (count <= 0 || busiest <= 0) return 0;
  const level = Math.ceil((Math.min(count, busiest) / busiest) * 4);
  return Math.min(4, Math.max(1, level)) as HeatLevel;
}
