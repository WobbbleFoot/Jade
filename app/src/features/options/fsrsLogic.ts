/**
 * Pure helpers for the FSRS options (P11.12). They parse and format what the user types and
 * shape chart data; no scheduling maths lives here. The core validates parameter values.
 */
import type { WorkloadPoint } from "../../ipc/bindings";
import { westernDigits } from "../../i18n/numbers";

/** Parameter counts the core accepts: none (defaults), FSRS-4.5, FSRS-5 and FSRS-6. */
export const PARAM_COUNTS: readonly number[] = [0, 17, 19, 21];

export type ParamsParse =
  { ok: true; params: number[] } | { ok: false; reason: "count" | "number" };

/** Parses comma- or space-separated parameters ("0.4, 0.9, …"); empty means defaults. */
export function parseParams(text: string): ParamsParse {
  const tokens = westernDigits(text)
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter((t) => t !== "");
  const params = tokens.map((t) => (/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(t) ? Number(t) : NaN));
  if (params.some((n) => !Number.isFinite(n))) return { ok: false, reason: "number" };
  if (!PARAM_COUNTS.includes(params.length)) return { ok: false, reason: "count" };
  return { ok: true, params };
}

export function formatParams(params: readonly (number | null)[]): string {
  return params.map((p) => (p === null ? "0" : String(Number(p.toFixed(4))))).join(", ");
}

/** A real calendar date as `YYYY-MM-DD`, or empty. */
export function isValidDate(text: string): boolean {
  if (text === "") return true;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Retentions the workload chart asks the core to simulate: 0.70, 0.72 … 0.98, 0.99. */
export const SIM_RETENTIONS: readonly number[] = [
  ...Array.from({ length: 15 }, (_, i) => Math.round((0.7 + i * 0.02) * 100) / 100),
  0.99,
];

export type Metric = "reviews" | "minutes" | "memorised";

export function metricValue(p: WorkloadPoint, metric: Metric): number {
  const v =
    metric === "reviews" ? p.reviewsPerDay : metric === "minutes" ? p.minutesPerDay : p.memorized;
  return v ?? 0;
}

/** The simulated point closest to `retention`, for the "at your setting" readout. */
export function nearestPoint(
  points: readonly WorkloadPoint[],
  retention: number,
): WorkloadPoint | null {
  let best: WorkloadPoint | null = null;
  for (const p of points) {
    if (p.desiredRetention === null) continue;
    if (
      best === null ||
      Math.abs(p.desiredRetention - retention) < Math.abs((best.desiredRetention ?? 0) - retention)
    ) {
      best = p;
    }
  }
  return best;
}
