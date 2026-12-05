/**
 * Reviewer keys (DESIGN_SYSTEM §5.3): Space/↩ show the answer, then Space/↩ = Good; 1–4 =
 * Again/Hard/Good/Easy. Modified keys and auto-repeat are ignored (a held Space must not answer
 * a run of cards). P11.05 adds the action shortcuts.
 */
import type { Rating } from "../../ipc/bindings";

export interface StudyKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
}

export type StudyKeyPhase = "loading" | "question" | "answer" | "done" | "error";

export type StudyKeyAction = { type: "reveal" } | { type: "answer"; rating: Rating };

const DIGITS: Readonly<Record<string, Rating>> = {
  "1": "again",
  "2": "hard",
  "3": "good",
  "4": "easy",
};

export function studyKeyAction(e: StudyKey, phase: StudyKeyPhase): StudyKeyAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  const confirm = e.key === " " || e.key === "Enter";
  if (phase === "question") return confirm ? { type: "reveal" } : null;
  if (phase !== "answer") return null;
  if (confirm) return { type: "answer", rating: "good" };
  const rating = DIGITS[e.key];
  return rating ? { type: "answer", rating } : null;
}

/**
 * Whether a key event comes from a button, a link or a `[role=button]` (or something inside one):
 * there Space and ↩ press that control (the undo chip, End Session, the ••• trigger), so the
 * reviewer must not take them for reveal or Good. The digits still grade from anywhere.
 */
export function isButtonTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('button, a[href], [role="button"]') !== null;
}

/** Whether a key event comes from a text-entry control (the reviewer must not steal it). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
