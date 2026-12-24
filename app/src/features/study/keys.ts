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

/** A key that shows the answer or grades, on one side of the card or the other. */
export const isStudyKey = (e: StudyKey): boolean =>
  studyKeyAction(e, "question") !== null || studyKeyAction(e, "answer") !== null;

/**
 * Whether a key event comes from a button, a link or a `[role=button]` (or something inside one):
 * there Space and ↩ press that control (the undo chip, End Session, the ••• trigger), so the
 * reviewer must not take them for reveal or Good. The digits still grade from anywhere.
 */
export function isButtonTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('button, a[href], [role="button"]') !== null;
}

/**
 * Tracks which element got focus from the keyboard (Tab, a key that moved focus, or code with no
 * pointer input before it), as against focus from a pointer: a click on a button, or a menu that
 * hands focus back to its trigger after a mouse pick. The reviewer's Space/↩ guard on buttons
 * holds only for keyboard focus, like `:focus-visible` (which jsdom cannot tell apart from
 * `:focus`, so it is not used). Returns the query and a cleanup.
 */
export function trackKeyboardFocus(target: Window): {
  hasKeyboardFocus: (el: EventTarget | null) => boolean;
  dispose: () => void;
  /** Tab itself put the focus there: not a menu or code that handed it back. */
  reachedWithTab: (el: EventTarget | null) => boolean;
} {
  let keyboard = true;
  let tab = false;
  let focused: EventTarget | null = null;
  let tabbed: EventTarget | null = null;
  const onKey = (e: KeyboardEvent) => {
    keyboard = true;
    tab = e.key === "Tab";
  };
  const onPointer = () => {
    keyboard = false;
    tab = false;
  };
  const onFocus = (e: FocusEvent) => {
    focused = keyboard ? e.target : null;
    tabbed = tab ? e.target : null;
  };
  const opts = { capture: true } as const;
  target.addEventListener("keydown", onKey, opts);
  target.addEventListener("pointerdown", onPointer, opts);
  target.addEventListener("mousedown", onPointer, opts);
  target.addEventListener("focusin", onFocus, opts);
  return {
    hasKeyboardFocus: (el) => el !== null && el === focused,
    reachedWithTab: (el) => el !== null && el === tabbed,
    dispose: () => {
      target.removeEventListener("keydown", onKey, opts);
      target.removeEventListener("pointerdown", onPointer, opts);
      target.removeEventListener("mousedown", onPointer, opts);
      target.removeEventListener("focusin", onFocus, opts);
    },
  };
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

/**
 * Focus has fallen out of the page: on `body`, or on an element no longer in it (its region
 * unmounted). A screen may then place it (WCAG 2.4.3); focus anywhere else is the user's.
 */
export function focusIsLost(doc: Document = document): boolean {
  const active = doc.activeElement;
  return active === null || active === doc.body || !active.isConnected;
}
