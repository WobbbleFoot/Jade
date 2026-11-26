// Reviewer modes (P11.05b): pure decisions.
import {
  autoAdvanceStep,
  type AutoAdvanceConfig,
  edgeReveal,
  isFullScreenKey,
  timeLimitReached,
  twoButtonRating,
} from "./modes";

const cfg = (over: Partial<AutoAdvanceConfig> = {}): AutoAdvanceConfig => ({
  secondsToShowQuestion: 5,
  secondsToShowAnswer: 3,
  questionAction: "showAnswer",
  answerAction: "answerGood",
  ...over,
});

const key = (k: string, m: Partial<{ ctrl: boolean; meta: boolean }> = {}) => ({
  key: k,
  ctrlKey: m.ctrl ?? false,
  metaKey: m.meta ?? false,
  altKey: false,
});

describe("reviewer modes", () => {
  it("auto-advance follows the preset seconds and actions", () => {
    expect(autoAdvanceStep("question", cfg())).toEqual({ delayMs: 5000, step: { kind: "reveal" } });
    expect(autoAdvanceStep("answer", cfg())).toEqual({
      delayMs: 3000,
      step: { kind: "answer", rating: "good" },
    });
    expect(autoAdvanceStep("answer", cfg({ answerAction: "buryCard" }))?.step).toEqual({
      kind: "bury",
    });
    expect(autoAdvanceStep("answer", cfg({ answerAction: "answerAgain" }))?.step).toEqual({
      kind: "answer",
      rating: "again",
    });
    expect(autoAdvanceStep("question", cfg({ questionAction: "showReminder" }))?.step).toEqual({
      kind: "remind",
      side: "question",
    });
    expect(autoAdvanceStep("question", cfg({ secondsToShowQuestion: null }))).toBeNull();
    expect(autoAdvanceStep("answer", cfg({ secondsToShowAnswer: 0 }))).toBeNull();
    expect(autoAdvanceStep("loading", cfg())).toBeNull();
  });

  it("two-button mode keeps Again and maps the rest to Good", () => {
    expect(twoButtonRating("again")).toBe("again");
    expect(twoButtonRating("hard")).toBe("good");
    expect(twoButtonRating("easy")).toBe("good");
  });

  it("time limit", () => {
    expect(timeLimitReached(0, 59_999, 1)).toBe(false);
    expect(timeLimitReached(0, 60_000, 1)).toBe(true);
    expect(timeLimitReached(0, 1e9, 0)).toBe(false);
  });

  it("full-screen keys and edge reveal", () => {
    expect(isFullScreenKey(key("f", { ctrl: true, meta: true }), true)).toBe(true);
    expect(isFullScreenKey(key("f", { meta: true }), true)).toBe(false);
    expect(isFullScreenKey(key("F11"), false)).toBe(true);
    expect(edgeReveal(10, 800)).toBe("top");
    expect(edgeReveal(780, 800)).toBe("bottom");
    expect(edgeReveal(400, 800)).toBeNull();
  });
});
