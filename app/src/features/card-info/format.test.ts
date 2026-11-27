import type { RevlogEntry } from "../../ipc/bindings";
import {
  difficultyLevel,
  formatDifficulty,
  formatDuration,
  formatEase,
  formatRevlogEase,
  formatRevlogInterval,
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
