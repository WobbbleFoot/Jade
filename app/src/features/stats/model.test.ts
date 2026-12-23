import type { GraphsData, TodayStats } from "../../ipc/bindings";
import {
  binDays,
  MAX_BARS,
  dayLabel,
  dueSearch,
  futureSpan,
  isEmpty,
  pastSpan,
  reviewsFirstDay,
  scopeSearch,
  spanLabel,
  todaySummary,
} from "./model";

describe("stats model", () => {
  it("maps scope and range to the stats_graphs arguments", () => {
    expect(scopeSearch("collection")).toBe("");
    expect(scopeSearch("deck")).toBe("deck:current");
    expect(pastSpan("month", [])).toBe(30);
    expect(pastSpan("year", [])).toBe(365);
    expect(pastSpan("all", [{ day: -400 }])).toBe(401);
    expect(pastSpan("all", [])).toBe(30);
    expect(futureSpan("all", [{ day: 90 }])).toBe(91);
  });

  it("starts Reviews where the reference app does (31 days for a month)", () => {
    // ts/routes/graphs/reviews.ts:97-110: month -30, year -364, all = the oldest review day
    // (never later than -30, so a short history still shows a month).
    expect(reviewsFirstDay("month", [])).toBe(-30);
    expect(reviewsFirstDay("year", [])).toBe(-364);
    expect(reviewsFirstDay("all", [{ day: -400 }])).toBe(-400);
    expect(reviewsFirstDay("all", [{ day: -3 }])).toBe(-30);
    expect(reviewsFirstDay("all", [])).toBe(-30);
  });

  it("keeps axis labels short (no collisions in worst cases)", () => {
    expect(dayLabel(0)).toBe("Today");
    expect(dayLabel(3)).toBe("+3d");
    expect(dayLabel(-364)).toBe("−364d");
    expect(spanLabel(5)).toBe("5d");
    expect(spanLabel(90)).toBe("3mo");
    expect(spanLabel(3650)).toBe("10y");
    for (const day of [-3650, 3650]) expect(dayLabel(day).length).toBeLessThanOrEqual(6);
  });

  it("gives months one decimal, so neighbouring buckets differ (R4-5)", () => {
    expect([30, 45, 60, 75, 90].map(spanLabel)).toEqual(["1mo", "1.5mo", "2mo", "2.5mo", "3mo"]);
    for (const step of [5, 10, 90]) {
      const labels = Array.from({ length: 40 }, (_, i) => spanLabel(i * step));
      const upToAYear = labels.slice(0, Math.ceil(365 / step) + 1);
      expect(new Set(upToAYear).size).toBe(upToAYear.length);
    }
  });

  it("bins long day ranges into at most MAX_BARS bars, keeping totals", () => {
    const data = Array.from({ length: 3650 }, (_, i) => ({
      key: String(i),
      label: dayLabel(i),
      values: [1, 2],
    }));
    const bins = binDays(data);
    expect(bins.length).toBeLessThanOrEqual(MAX_BARS);
    expect(bins.reduce((n, b) => n + (b.values[0] ?? 0), 0)).toBe(3650);
    expect(bins.reduce((n, b) => n + (b.values[1] ?? 0), 0)).toBe(7300);
    expect(bins[0]?.label).toBe("Today");
    expect(binDays(data.slice(0, 30))).toHaveLength(30);
  });

  it("builds click-through searches", () => {
    expect(dueSearch(0, "collection")).toBe("prop:due<=0");
    expect(dueSearch(5, "deck")).toBe("deck:current prop:due=5");
    expect(dueSearch(5, "deck", 'deck:"A"')).toBe('deck:"A" prop:due=5');
    expect(scopeSearch("deck", 'deck:"A"')).toBe('deck:"A"');
  });

  it("summarises today's counters", () => {
    const t = {
      answerCount: 50,
      answerMillis: 600_000,
      correctCount: 45,
      matureCorrect: 9,
      matureCount: 10,
    } as TodayStats;
    expect(todaySummary(t)).toEqual({
      studied: 50,
      minutes: 10,
      again: 5,
      correct: 0.9,
      matureCorrect: 0.9,
    });
    expect(
      todaySummary({ ...t, answerCount: 0, correctCount: 0, matureCount: 0 }).correct,
    ).toBeNull();
  });

  it("detects a collection with no data", () => {
    const empty = {
      reviews: [],
      cardCounts: { new: 0, learn: 0, relearn: 0, young: 0, mature: 0, suspended: 0, buried: 0 },
    } as unknown as GraphsData;
    expect(isEmpty(empty)).toBe(true);
    expect(isEmpty({ ...empty, cardCounts: { ...empty.cardCounts, new: 1 } })).toBe(false);
  });
});
