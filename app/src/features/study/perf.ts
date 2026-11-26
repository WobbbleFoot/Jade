/**
 * Performance marks for the reviewer budget "answer → next card < 50 ms p95" (DESIGN_SYSTEM §5.3,
 * ARCHITECTURE performance budgets). `markAnswer` runs when an answer is accepted,
 * `markNextShown` after React committed the next card; each pair becomes one
 * `ANSWER_TO_NEXT_MEASURE` entry (read by tests and the e2e perf run).
 */
export const ANSWER_MARK = "athena:study:answer";
export const NEXT_SHOWN_MARK = "athena:study:next-shown";
export const ANSWER_TO_NEXT_MEASURE = "athena:study:answer-to-next";

let pending = false;

export function markAnswer(): void {
  performance.mark(ANSWER_MARK);
  pending = true;
}

export function markNextShown(): void {
  if (!pending) return;
  pending = false;
  performance.mark(NEXT_SHOWN_MARK);
  performance.measure(ANSWER_TO_NEXT_MEASURE, ANSWER_MARK, NEXT_SHOWN_MARK);
}

export function answerToNextDurations(): number[] {
  return performance.getEntriesByName(ANSWER_TO_NEXT_MEASURE).map((e) => e.duration);
}

/** Nearest-rank percentile (p in 0–100). */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1] ?? 0;
}
