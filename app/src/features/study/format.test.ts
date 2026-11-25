// Answer-button interval labels (Anki rslib `answer_button_time_collapsible`, scheduler/timespan.rs).
import { DEFAULT_COLLAPSE_SECS, formatAnswerInterval } from "./format";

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
