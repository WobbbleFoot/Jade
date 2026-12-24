import type { RevlogEntry } from "../../ipc/bindings";
import {
  difficultyLevel,
  easeLevel,
  formatDate,
  formatDateTime,
  formatDifficulty,
  formatDuration,
  formatEase,
  formatRevlogEase,
  formatRevlogInterval,
  formatShortDate,
  formatSpan,
  intervalInDays,
} from "./format";

const entry = (easeFactor: number) => ({ easeFactor }) as RevlogEntry;

describe("card info formatting", () => {
  it("converts revlog intervals (days positive, seconds negative)", () => {
    expect(intervalInDays(21)).toBe(21);
    expect(intervalInDays(-43_200)).toBe(0.5);
    expect(formatRevlogInterval(-600)).toBe("10 min");
    expect(formatRevlogInterval(3)).toBe("3 d");
    expect(formatRevlogInterval(0)).toBe("—");
  });

  it("a date no calendar has is a dash, not an error", () => {
    const never = 2_147_483_647 * 86_400;
    expect([formatDate(never), formatShortDate(never), formatDateTime(never)]).toEqual([
      "—",
      "—",
      "—",
    ]);
  });

  it("formats spans across units", () => {
    expect(formatSpan(45)).toBe("45 s");
    expect(formatSpan(3 * 3600)).toBe("3 h");
    expect(formatSpan(70 * 86_400)).toBe("2.3 mo");
    expect(formatSpan(511 * 86_400)).toBe("1.4 y");
  });

  it("formats answer times", () => {
    expect(formatDuration(6200)).toBe("6.2 s");
    expect(formatDuration(65_000)).toBe("1 min 5 s");
    expect(formatDuration(120_000)).toBe("2 min");
  });

  it("shows ease and difficulty as percentages", () => {
    expect(formatEase(2500, "en")).toBe("250%");
    expect(formatDifficulty(1, "en")).toBe("0%");
    expect(formatDifficulty(10, "en")).toBe("100%");
    expect(formatRevlogEase(entry(600), true, "en")).toBe("50%");
    expect(formatRevlogEase(entry(2500), false, "en")).toBe("250%");
    expect(formatRevlogEase(entry(0), false, "en")).toBe("—");
  });
});

describe("difficultyLevel", () => {
  it("splits the 1-10 difficulty into thirds", () => {
    expect(difficultyLevel(1)).toBe("easy");
    expect(difficultyLevel(3.9)).toBe("easy");
    expect(difficultyLevel(5.5)).toBe("medium");
    expect(difficultyLevel(7.1)).toBe("hard");
    expect(difficultyLevel(10)).toBe("hard");
  });
});

describe("easeLevel", () => {
  it("reads the default 250% as medium, lower as hard, higher as easy", () => {
    expect(easeLevel(1300)).toBe("hard");
    expect(easeLevel(2199)).toBe("hard");
    expect(easeLevel(2200)).toBe("medium");
    expect(easeLevel(2500)).toBe("medium");
    expect(easeLevel(2799)).toBe("medium");
    expect(easeLevel(2800)).toBe("easy");
    expect(easeLevel(3500)).toBe("easy");
  });
});
