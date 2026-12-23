import { describe, expect, it } from "vitest";
import type { ReviewDay, TrueRetentionTable } from "../../ipc/bindings";
import {
  buttonData,
  cardCountSlices,
  dayCountData,
  histogramData,
  hourData,
  retentionRows,
  reviewData,
} from "./adapters";
import {
  DEFAULT_CHART_MESSAGES as M,
  summarizeHeatmap,
  summarizeSeries,
  summarizeSlices,
} from "./messages";
import { categorical } from "./palette";
import {
  calendarCells,
  domainMax,
  heatLevel,
  indexAtX,
  labelStride,
  MARGINS,
  moveCursor,
  shares,
  stackValues,
  xBand,
  yScale,
  yTicks,
  type ChartDatum,
} from "./scales";

const d = (key: string, ...values: number[]): ChartDatum => ({ key, label: `L${key}`, values });

describe("scales", () => {
  const data = [d("a", 1, 2), d("b", 5, 0), d("c", 0, 3)];

  it("domain is the stack total when stacked, the largest value otherwise", () => {
    expect(domainMax(data, true)).toBe(5);
    expect(domainMax([d("a", 3, 4)], true)).toBe(7);
    expect(domainMax([d("a", 3, 4)], false)).toBe(4);
    expect(domainMax([], true)).toBe(0);
  });

  it("y runs from the baseline to a nice maximum, never collapsing on empty data", () => {
    const y = yScale([d("a", 7, 4)], true, 200);
    expect(y.domain()).toEqual([0, 12]);
    expect(y(0)).toBe(200 - MARGINS.bottom);
    expect(y(12)).toBe(MARGINS.top);
    expect(yScale([], true, 200).domain()).toEqual([0, 1]);
  });

  const ticksOf = (data: ChartDatum[]) => yTicks(yScale(data, true, 200), data);

  it("counts get whole-number ticks only (R4-6)", () => {
    expect(ticksOf([])).toEqual([0, 1]);
    expect(ticksOf([d("a", 0)])).toEqual([0, 1]);
    expect(ticksOf([d("a", 1)])).toEqual([0, 1]);
    expect(ticksOf([d("a", 1, 1)])).toEqual([0, 1, 2]);
    for (let n = 1; n <= 300; n++) {
      const ticks = ticksOf([d("a", n)]);
      expect(ticks.every(Number.isInteger)).toBe(true);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("values that are fractions keep their fraction ticks (R4-6)", () => {
    expect(ticksOf([d("a", 0.9), d("b", 0)])).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(ticksOf([d("a", 1.5)])).toEqual([0, 0.5, 1, 1.5]);
  });

  it("short tick labels never repeat on one axis (R4-2)", () => {
    for (let n = 10_000; n < 50_000_000; n = Math.ceil(n * 1.013)) {
      const labels = ticksOf([d("a", n)]).map(M.formatCompact);
      expect(new Set(labels).size, `${String(n)}: ${labels.join(" ")}`).toBe(labels.length);
    }
  });

  it("stacks bottom-up and ignores negatives", () => {
    expect(stackValues([d("a", 1, 2, 3), d("b", -1, 4)])).toEqual([
      [
        [0, 1],
        [1, 3],
        [3, 6],
      ],
      [
        [0, 0],
        [0, 4],
      ],
    ]);
  });

  it("maps a pointer x to the nearest band, clamped", () => {
    const x = xBand(data, 300, 0.2);
    for (const [i, datum] of data.entries()) {
      const left = x(datum.key) ?? 0;
      expect(indexAtX(x, left + 1)).toBe(i);
      expect(indexAtX(x, left + x.bandwidth() - 1)).toBe(i);
    }
    expect(indexAtX(x, -50)).toBe(0);
    expect(indexAtX(x, 9999)).toBe(2);
    expect(indexAtX(xBand([], 300, 0.2), 10)).toBeNull();
  });

  it("thins x labels so they never collide", () => {
    expect(labelStride(10, 500, 48)).toBe(1);
    expect(labelStride(365, 500, 48)).toBe(36);
    expect(labelStride(0, 500, 48)).toBe(1);
  });

  it("shares sum to 1 and are 0 for an empty whole", () => {
    expect(shares([1, 3])).toEqual([0.25, 0.75]);
    expect(shares([0, 0])).toEqual([0, 0]);
  });

  it("wraps the categorical palette", () => {
    expect(categorical(0)).toBe("chart-1");
    expect(categorical(8)).toBe("chart-1");
    expect(categorical(-1)).toBe("chart-8");
  });
});

describe("keyboard cursor", () => {
  it("moves, clamps, jumps and clears", () => {
    expect(moveCursor(null, "ArrowRight", 5)).toBe(0);
    expect(moveCursor(null, "ArrowLeft", 5)).toBe(4);
    expect(moveCursor(2, "ArrowRight", 5)).toBe(3);
    expect(moveCursor(4, "ArrowRight", 5)).toBe(4);
    expect(moveCursor(0, "ArrowLeft", 5)).toBe(0);
    expect(moveCursor(2, "Home", 5)).toBe(0);
    expect(moveCursor(2, "End", 5)).toBe(4);
    expect(moveCursor(2, "Escape", 5)).toBeNull();
  });

  it("leaves keys it does not own alone", () => {
    expect(moveCursor(2, "Tab", 5)).toBeUndefined();
    expect(moveCursor(2, "ArrowUp", 5)).toBeUndefined(); // no vertical step on a bar chart
    expect(moveCursor(null, "Escape", 5)).toBeUndefined();
    expect(moveCursor(null, "ArrowRight", 0)).toBeUndefined();
  });

  it("moves by week and day on a calendar", () => {
    const steps = { horizontal: 7, vertical: 1 };
    expect(moveCursor(10, "ArrowRight", 30, steps)).toBe(17);
    expect(moveCursor(10, "ArrowLeft", 30, steps)).toBe(3);
    expect(moveCursor(10, "ArrowDown", 30, steps)).toBe(11);
    expect(moveCursor(10, "ArrowUp", 30, steps)).toBe(9);
  });
});

describe("calendar", () => {
  // Wednesday 2026-11-18.
  const today = new Date(2026, 10, 18);

  it("lays out whole weeks ending today, one index per day", () => {
    const cells = calendarCells([{ day: -1, count: 4 }], today, 2, 0);
    // Week 1 = full Sun–Sat, week 2 = Sun–Wed: 7 + 4 days.
    expect(cells).toHaveLength(11);
    expect(cells.at(-1)).toMatchObject({ day: 0, col: 1, row: 3, count: 0 });
    expect(cells[0]).toMatchObject({ day: -10, col: 0, row: 0 });
    expect(cells[0]?.date.getDay()).toBe(0);
    expect(cells.find((c) => c.day === -1)?.count).toBe(4);
    cells.forEach((c, i) => {
      expect(c.day).toBe((cells[0]?.day ?? 0) + i);
    });
  });

  it("honours a Monday week start", () => {
    const cells = calendarCells([], today, 1, 1);
    expect(cells.map((c) => c.date.getDay())).toEqual([1, 2, 3]);
  });

  it("maps counts to heat steps, 0 only for no activity", () => {
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(1, 100)).toBe(1);
    expect(heatLevel(50, 100)).toBe(2);
    expect(heatLevel(51, 100)).toBe(3);
    expect(heatLevel(100, 100)).toBe(4);
    expect(heatLevel(5, 0)).toBe(0);
  });
});

describe("a11y summaries", () => {
  it("summarises a series by total and busiest point", () => {
    const s = summarizeSeries([d("a", 1, 2), d("b", 4, 1), d("c", 5)]);
    expect(s).toEqual({ points: 3, total: 13, peak: { label: "Lb", value: 5 } });
    expect(M.seriesSummary("Reviews", s)).toBe(
      "Reviews: 13 in total across 3 points. Highest: Lb, 5.",
    );
    expect(M.seriesSummary("Reviews", summarizeSeries([d("a", 0)]))).toBe("Reviews: no data.");
  });

  it("summarises slices with shares, skipping empty ones", () => {
    const s = summarizeSlices([
      { label: "New", value: 3 },
      { label: "Young", value: 0 },
      { label: "Mature", value: 1 },
    ]);
    expect(s.parts.map((p) => p.share)).toEqual([0.75, 0, 0.25]);
    expect(M.sliceSummary("Cards", s)).toBe("Cards: 4 in total. New 3 (75%), Mature 1 (25%).");
    expect(M.sliceSummary("Cards", summarizeSlices([]))).toBe("Cards: no data.");
  });

  it("summarises a calendar by active days and busiest day", () => {
    const s = summarizeHeatmap([
      { label: "Mon", count: 0 },
      { label: "Tue", count: 7 },
      { label: "Wed", count: 2 },
    ]);
    expect(s).toEqual({ days: 3, activeDays: 2, total: 9, peak: { label: "Tue", value: 7 } });
    expect(M.heatmapSummary("Calendar", s)).toBe(
      "Calendar: 9 in total, active on 2 of 3 days. Busiest: Tue, 7.",
    );
    expect(M.heatmapSummary("Calendar", summarizeHeatmap([{ label: "x", count: 0 }]))).toBe(
      "Calendar: no activity in 1 days.",
    );
  });
});

describe("GraphsData adapters", () => {
  const label = (n: number) => `d${String(n)}`;

  it("densifies day counts", () => {
    expect(dayCountData([{ day: 1, count: 3 }], 0, 2, label).map((x) => x.values)).toEqual([
      [0],
      [3],
      [0],
    ]);
  });

  it("stacks reviews by kind, as counts or minutes", () => {
    const day: ReviewDay = {
      day: -1,
      learn: 1,
      relearn: 2,
      young: 3,
      mature: 4,
      filtered: 5,
      learnMillis: 60_000,
      relearnMillis: 0,
      youngMillis: 120_000,
      matureMillis: 0,
      filteredMillis: 30_000,
    };
    expect(reviewData([day], -1, 0, label)[0]?.values).toEqual([1, 2, 3, 4, 5]);
    expect(reviewData([day], -1, 0, label, "time")[0]?.values).toEqual([1, 0, 2, 0, 0.5]);
    expect(reviewData([day], -1, 0, label)[1]?.values).toEqual([0, 0, 0, 0, 0]);
  });

  it("reshapes histograms, hours, buttons and card counts", () => {
    expect(
      histogramData(
        [
          { start: 0, count: 2 },
          { start: null, count: 1 },
        ],
        (s) => String(s),
      ),
    ).toEqual([
      { key: "0", label: "0", values: [2] },
      { key: "1", label: "null", values: [1] },
    ]);
    const hours = hourData([{ hour: 9, total: 10, correct: 8 }], label);
    expect(hours).toHaveLength(24);
    expect(hours[9]?.values).toEqual([8, 2]);
    expect(
      buttonData(
        { learning: [1, 2, 3, 4], young: [0, 0, 0, 0], mature: [5, 6, 7, 8] },
        (k) => k,
      ).map((b) => b.values),
    ).toEqual([
      [1, 2, 3, 4],
      [0, 0, 0, 0],
      [5, 6, 7, 8],
    ]);
    const slices = cardCountSlices(
      { new: 1, learn: 2, relearn: 3, young: 4, mature: 5, suspended: 6, buried: 7 },
      (k) => k,
    );
    expect(slices.map((s) => [s.value, s.color])).toEqual([
      [1, "chart-new"],
      [2, "chart-learn"],
      [3, "chart-relearn"],
      [4, "chart-young"],
      [5, "chart-mature"],
      [6, "chart-suspended"],
      [7, "chart-buried"],
    ]);
  });

  it("computes true retention per period, combined and empty", () => {
    const zero = { passed: 0, failed: 0 };
    const table: TrueRetentionTable = {
      today: { young: { passed: 9, failed: 1 }, mature: { passed: 3, failed: 1 } },
      yesterday: { young: zero, mature: zero },
      week: { young: zero, mature: zero },
      month: { young: zero, mature: zero },
      year: { young: zero, mature: zero },
      allTime: { young: zero, mature: zero },
    };
    const rows = retentionRows(table);
    expect(rows.map((r) => r.period)).toEqual([
      "today",
      "yesterday",
      "week",
      "month",
      "year",
      "allTime",
    ]);
    expect(rows[0]?.young.rate).toBe(0.9);
    expect(rows[0]?.mature.rate).toBe(0.75);
    expect(rows[0]?.total).toEqual({ passed: 12, failed: 2, rate: 12 / 14 });
    expect(rows[1]?.total.rate).toBeNull();
  });
});
