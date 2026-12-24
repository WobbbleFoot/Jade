/**
 * Keys pressed in a card that has left. After a click in a card its frame has the keyboard, and what is
 * pressed there reaches the app a moment later: 3, Space, 3 typed quickly can all come from the card
 * the first 3 answered. Each counts for the card on screen when it arrives. Only a grade that comes too
 * soon after the answer waits (A-P11.04), one at a time: whatever the user does next runs it first.
 *
 * A key older than a second does nothing: a card can keep the page busy for seconds, and what was
 * pressed at a page that did not answer must not grade cards nobody has read. Nor does any key
 * pressed before that was found out: it was meant to follow the one that is gone.
 *
 * Times are `performance.now()`: the system clock can be set back.
 */
import type { FrameKey } from "../../card-frame/protocol";
import { studyKeyAction } from "./keys";
import type { StudySession } from "./session";

const MAX_AGE_MS = 1000;
/**
 * No page is busy this long. WebKitGTK takes a key's time from the desktop, which may count on another
 * clock than the browser: then the time says nothing, and the key counts from its arrival.
 */
const OTHER_CLOCK_MS = 600_000;

interface Session {
  getSnapshot: () => Pick<ReturnType<StudySession["getSnapshot"]>, "phase" | "shownSeq">;
  frameGradeWait: () => number;
}

/** `press`: `waited` is a grade that has had its wait, or that the user has gone on from. */
export function createLateKeys(session: Session, press: (key: FrameKey, waited: boolean) => void) {
  let waiting: { key: FrameKey; card: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** A grade the app got on the question; it does nothing there. */
  let tooEarly: { key: FrameKey; card: number } | null = null;
  let shownAt = 0;
  let droppedAt = 0;
  const drop = () => {
    clearTimeout(waiting?.timer);
    waiting = null;
  };
  /** Presses the grade that waits; true when it was still for the card on screen. */
  const flush = (): boolean => {
    const grade = waiting;
    drop();
    if (grade?.card !== session.getSnapshot().shownSeq) return false;
    press(grade.key, true);
    return true;
  };
  /** Whether a key pressed `age` ms ago, or before `since`, is too old. */
  const tooOld = (age: number, since: number): boolean => {
    const now = performance.now();
    const pressedAt = age > 0 && age < OTHER_CLOCK_MS ? now - age : now;
    const old = pressedAt < droppedAt || (pressedAt < since && now - pressedAt > MAX_AGE_MS);
    if (old) {
      droppedAt = now;
      drop();
    }
    return old;
  };
  return {
    /** A key pressed in a card that has left. */
    add(key: FrameKey): void {
      if (tooOld(Date.now() - (key.at ?? Date.now()), Infinity)) return;
      flush();
      const { phase, shownSeq: card } = session.getSnapshot();
      const wait = studyKeyAction(key, phase)?.type === "answer" ? session.frameGradeWait() : 0;
      if (wait === 0) {
        press(key, false);
        // The app was quicker: the Space pressed before that grade was still on its way from the card.
        const grade = tooEarly?.card === card ? tooEarly.key : null;
        tooEarly = null;
        if (grade && session.getSnapshot().phase === "answer") press(grade, true);
      } else waiting = { key, card, timer: setTimeout(flush, Math.ceil(wait)) };
    },
    /** The app got a study key itself: whether it is too old, pressed before this card came. */
    isOld: (age: number) => tooOld(age, shownAt),
    /** The app got a study key while the question is on screen. */
    early(key: FrameKey): void {
      const { phase, shownSeq: card } = session.getSnapshot();
      if (phase === "question" && !studyKeyAction(key, phase)) tooEarly = { key, card };
    },
    flush,
    /** Another card has come on screen. */
    shown(): void {
      shownAt = performance.now();
    },
    dispose: drop,
  };
}
