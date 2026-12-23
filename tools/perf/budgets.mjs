// The speed budgets of docs/ARCHITECTURE.md §7 and how a run is judged against them (PERF-PASS).

/**
 * Every row of the table. `limit` in `unit`, compared with `by`: the median, p95 or the worst value.
 * `limit: null` has no budget: it is measured and shown. `own` marks a limit that §7 doesn't have.
 * Times of commands are taken in the page, so they include the trip to Rust and back.
 */
export const ROWS = {
  coldStart: { label: "Cold start → deck list interactive", limit: 1200, by: "median" },
  warmStart: { label: "Warm start → deck list interactive", limit: 1200, by: "median" },
  nextCard: { label: "Answer → next card painted", limit: 50, by: "p95" },
  showAnswer: { label: "Show Answer → answer painted", limit: null, by: "p95" },
  undo: { label: "Undo right after a grade → card back", limit: 1000, by: "worst", own: true },
  decksTree: { label: "Deck list counts", limit: 100, by: "median" },
  browseCards: { label: "Browse first page, cards by sort field", limit: 150, by: "median" },
  browseDue: { label: "Browse first page, cards by due", limit: 150, by: "median" },
  browseNotes: { label: "Browse first page, notes by due", limit: 150, by: "median" },
  searchWord: { label: "Browse search, one word", limit: 150, by: "median" },
  searchDeck: { label: "Browse search, deck with a quarter of the cards", limit: 150, by: "median" },
  searchDueNow: { label: "Browse search, is:due", limit: 150, by: "median" },
  streak: { label: "Study streak", limit: 5, by: "median" },
  insights: { label: "Insights dashboard (week)", limit: 150, by: "median" },
  deckMap: { label: "Insights card map, a quarter of the cards", limit: 200, by: "median" },
  importApkg: { label: "Import .apkg with media", limit: 20_000, by: "worst" },
  frames: { label: "Frame interval while changing screens", limit: 17.5, by: "p95" },
  idleCpu: { label: "Idle CPU", limit: 1, by: "worst", unit: "%" },
  memoryStart: { label: "Memory after start", limit: null, by: "worst", unit: "MiB" },
  memoryEnd: { label: "Memory after Browse, Statistics and Study", limit: null, by: "worst", unit: "MiB" },
  bundleStartup: { label: "Bundle, loaded at start", limit: null, by: "worst", unit: "kB" },
  bundleTotal: { label: "Bundle, everything", limit: null, by: "worst", unit: "kB" },
};

/** Nearest-rank percentile, as `app/src/features/study/perf.ts`. */
export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

export const BY = { median: (v) => percentile(v, 50), p95: (v) => percentile(v, 95), worst: (v) => Math.max(...v) };

/** One row of the result: PASS, MISS, "-" without a limit, or NOT MEASURED without values. */
export function judge(row, values) {
  if (!values?.length) return { ...row, result: "NOT MEASURED" };
  const measured = Object.fromEntries(Object.entries(BY).map(([name, f]) => [name, f(values)]));
  const result = row.limit === null ? "-" : measured[row.by] <= row.limit ? "PASS" : "MISS";
  return { ...row, ...measured, runs: values.length, result };
}

/** The most CPU other programs may use on average during a step, in cores, and the load to start at. */
export const MOST_FOREIGN = 0.5;
export const MOST_LOAD_AT_START = 1.5;

/**
 * Why a run is not valid, one line each; empty when it is. `full` is false for a run on a smaller
 * collection. `builtFrom` is the commit of the release build, empty for any other build.
 */
export function objections({ loadAtStart, steps, onBattery, full, builtFrom, head }) {
  const out = [];
  if (!full) out.push("the collection is smaller than the budgets ask for");
  if (!builtFrom) out.push("the app is not a release build of `just perf-build`");
  else if (builtFrom !== head) out.push(`the app is from commit ${builtFrom.slice(0, 9)}, not from ${head.slice(0, 9)}: build it again`);
  if (onBattery) out.push("the laptop runs on its battery");
  if (loadAtStart > MOST_LOAD_AT_START) out.push(`the load was ${loadAtStart} at the start (at most ${MOST_LOAD_AT_START})`);
  for (const [name, { foreign }] of Object.entries(steps))
    if (foreign > MOST_FOREIGN) out.push(`other programs used ${foreign.toFixed(1)} cores during "${name}" (at most ${MOST_FOREIGN})`);
  return out;
}

const show = (v, unit) => (unit === "ms" && v < 10 ? v.toFixed(1) : String(Math.round(v * 10) / 10 >= 100 ? Math.round(v) : Math.round(v * 10) / 10));

/** The table as Markdown. */
export function table(rows) {
  const lines = ["| What | Budget | Median | p95 | Worst | Runs | Result |", "|---|---|---|---|---|---|---|"];
  for (const r of rows) {
    const unit = r.unit ?? "ms";
    const budget = r.limit === null ? "none" : `${r.by} ≤ ${r.limit} ${unit}${r.own ? " (ours)" : ""}`;
    const cells = r.runs ? [r.median, r.p95, r.worst].map((v) => `${show(v, unit)} ${unit}`) : ["", "", ""];
    lines.push(`| ${r.label} | ${budget} | ${cells.join(" | ")} | ${r.runs ?? 0} | ${r.result} |`);
  }
  return lines.join("\n");
}

/** 0: valid and every budget met. 1: valid, but a budget is missed or not measured. 3: not valid. */
export function exitCode(rows, reasons) {
  if (reasons.length > 0) return 3;
  return rows.some((r) => r.result === "MISS" || r.result === "NOT MEASURED") ? 1 : 0;
}
