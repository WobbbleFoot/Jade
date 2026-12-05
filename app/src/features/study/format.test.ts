// Answer-button interval labels (Anki rslib `answer_button_time_collapsible`, scheduler/timespan.rs).
import { DEFAULT_COLLAPSE_SECS, formatAnswerInterval, formatAnswerIntervalLong } from "./format";

describe("formatAnswerInterval", () => {
  it.each([
    [60, "1m"],
    [600, "10m"],
    [330, "5.5m"],
    [5400, "1.5h"],
    [86_400, "1d"],
    [4 * 86_400, "4d"],
    [Math.round(3.2 * 30.417 * 86_400), "3.2mo"],
    [Math.round(1.1 * 365 * 86_400), "1.1y"],
    [45, "45s"],
  ])("%d s → %s", (secs, label) => {
    expect(formatAnswerInterval(secs, 0)).toBe(label);
  });

  it("prefixes < below the learn-ahead (collapse) limit, like Anki", () => {
    expect(formatAnswerInterval(60, DEFAULT_COLLAPSE_SECS)).toBe("<1m");
    expect(formatAnswerInterval(600, DEFAULT_COLLAPSE_SECS)).toBe("<10m");
    expect(formatAnswerInterval(86_400, DEFAULT_COLLAPSE_SECS)).toBe("1d");
  });

  it("rounds days to whole numbers and other units to one decimal", () => {
    expect(formatAnswerInterval(Math.round(1.6 * 86_400), 0)).toBe("2d");
    expect(formatAnswerInterval(64, 0)).toBe("1.1m");
  });

  it("0 seconds means the card leaves the queue (End)", () => {
    expect(formatAnswerInterval(0, 0)).toBe("End");
  });
});

describe("formatAnswerIntervalLong", () => {
  it.each([
    [1, "in 1 second"],
    [45, "in 45 seconds"],
    [60, "in 1 min"],
    [600, "in 10 min"],
    [330, "in 5.5 min"],
    [3600, "in 1 hour"],
    [5400, "in 1.5 hours"],
    [3 * 3600, "in 3 hours"],
    [86_400, "in 1 day"],
    [4 * 86_400, "in 4 days"],
    [Math.round(30.417 * 86_400), "in 1 month"],
    [Math.round(1.2 * 30.417 * 86_400), "in 1.2 months"],
    [Math.round(3 * 30.417 * 86_400), "in 3 months"],
    [365 * 86_400, "in 1 year"],
    [Math.round(1.2 * 365 * 86_400), "in 1.2 years"],
  ])("%d s → %s (no collapse)", (secs, label) => {
    expect(formatAnswerIntervalLong(secs, 0)).toBe(label);
  });

  it.each([
    [30, "in under 30 seconds"],
    [60, "in under 1 min"],
    [600, "in under 10 min"],
    [1199, "in under 20 min"],
    [1200, "in 20 min"],
    [1201, "in 20 min"],
    [86_400, "in 1 day"],
  ])("%d s → %s with the default collapse limit", (secs, label) => {
    expect(formatAnswerIntervalLong(secs)).toBe(label);
  });

  it("honours a custom collapse limit (secs < limit)", () => {
    expect(formatAnswerIntervalLong(3599, 3600)).toBe("in under 60 min");
    expect(formatAnswerIntervalLong(3600, 3600)).toBe("in 1 hour");
    expect(formatAnswerIntervalLong(1199, 600)).toBe("in 20 min");
  });

  it("rounds exactly like the short label", () => {
    expect(formatAnswerIntervalLong(Math.round(1.25 * 86_400), 0)).toBe("in 1 day");
    expect(formatAnswerIntervalLong(Math.round(1.6 * 86_400), 0)).toBe("in 2 days");
    expect(formatAnswerIntervalLong(Math.round(45.6 * 60), 0)).toBe("in 45.6 min");
    expect(formatAnswerIntervalLong(64, 0)).toBe("in 1.1 min");
    expect(formatAnswerIntervalLong(Math.round(1.04 * 3600), 0)).toBe("in 1 hour");
  });

  it("0 or negative seconds means the card leaves the queue (End)", () => {
    expect(formatAnswerIntervalLong(0, 0)).toBe("End");
    expect(formatAnswerIntervalLong(-5)).toBe("End");
  });
});
