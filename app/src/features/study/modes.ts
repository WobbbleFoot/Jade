/**
 * Reviewer modes (P11.05b, DESIGN_SYSTEM §5.3): auto-advance (deck preset seconds + actions),
 * two-button mode, the session time limit and full screen. Pure decisions here; the hooks in
 * `ReviewerModes.tsx` apply them. The deck preset fields are the contract's (`DeckConfigInner`).
 */
import type { AnswerAction, DeckConfigInner, QuestionAction, Rating } from "../../ipc/bindings";
import type { StudyPhase } from "./session";

export type AutoAdvanceConfig = Pick<
  DeckConfigInner,
  "secondsToShowQuestion" | "secondsToShowAnswer" | "questionAction" | "answerAction"
>;

export type AutoStep =
  | { kind: "reveal" }
  | { kind: "answer"; rating: Rating }
  | { kind: "bury" }
  | { kind: "remind"; side: "question" | "answer" };

/** What auto-advance does next and after how long, or null (off / nothing to do). */
export function autoAdvanceStep(
  phase: StudyPhase,
  cfg: AutoAdvanceConfig,
): { delayMs: number; step: AutoStep } | null {
  const secs = phase === "question" ? cfg.secondsToShowQuestion : cfg.secondsToShowAnswer;
  if ((phase !== "question" && phase !== "answer") || secs === null || secs <= 0) return null;
  const delayMs = secs * 1000;
  if (phase === "question") return { delayMs, step: questionStep(cfg.questionAction) };
  return { delayMs, step: answerStep(cfg.answerAction) };
}

function questionStep(a: QuestionAction): AutoStep {
  return a === "showAnswer" ? { kind: "reveal" } : { kind: "remind", side: "question" };
}

function answerStep(a: AnswerAction): AutoStep {
  switch (a) {
    case "answerAgain":
      return { kind: "answer", rating: "again" };
    case "answerHard":
      return { kind: "answer", rating: "hard" };
    case "answerGood":
      return { kind: "answer", rating: "good" };
    case "buryCard":
      return { kind: "bury" };
    case "showReminder":
      return { kind: "remind", side: "answer" };
  }
}

/** Two-button mode: only Again and Good are offered (1 = Again; 2, 3, 4 and Space = Good). */
export const TWO_BUTTON_RATINGS: readonly Rating[] = ["again", "good"];

export function twoButtonRating(rating: Rating): Rating {
  return rating === "again" ? "again" : "good";
}

/** The session time limit (preferences `timeLimitMins`, 0 = off) is reached. */
export function timeLimitReached(startMs: number, nowMs: number, limitMins: number): boolean {
  return limitMins > 0 && nowMs - startMs >= limitMins * 60_000;
}

/** Full-screen toggle: ⌃⌘F on macOS, F11 elsewhere. */
export function isFullScreenKey(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  mac: boolean,
): boolean {
  if (mac) return e.ctrlKey && e.metaKey && !e.altKey && e.key.toLowerCase() === "f";
  return e.key === "F11" && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/** Edge reveal: in full screen the bars show when the pointer is this close to an edge. */
export const EDGE_PX = 48;

export function edgeReveal(y: number, height: number): "top" | "bottom" | null {
  if (y <= EDGE_PX) return "top";
  if (y >= height - EDGE_PX) return "bottom";
  return null;
}
