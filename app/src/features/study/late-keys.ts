/**
 * Keys pressed in a card that has left. After a click in a card its frame has the keyboard, and what is
 * pressed there reaches the app a moment later: 3, Space, 3 typed quickly can all come from the card
 * the first 3 answered. They count for the cards that follow, in order. A grade from a card's frame
 * counts only once the answer has been shown for 250 ms (A-P11.04), so here it waits for that, and
 * the keys the app itself gets meanwhile wait behind it.
 *
 * A key older than a second does nothing: a card can keep the page busy for seconds, and what was
 * pressed at a page that did not answer must not grade cards nobody has read.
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

const showsOrGrades = (key: FrameKey): boolean =>
  studyKeyAction(key, "question") !== null || studyKeyAction(key, "answer") !== null;

export function createLateKeys(session: Session, press: (key: FrameKey) => void) {
  let waiting: (FrameKey & { at: number })[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The card the first waiting key is for: another one means that the user has acted since. */
  let card = -1;
  const run = () => {
    timer = undefined;
    for (let key = waiting[0]; key; key = waiting[0]) {
      const { phase, shownSeq } = session.getSnapshot();
      if (shownSeq !== card) break;
      if (Date.now() - key.at > MAX_AGE_MS) {
        waiting.shift();
        continue;
      }
      const wait = studyKeyAction(key, phase)?.type === "answer" ? session.frameGradeWait() : 0;
      if (wait > 0) {
        timer = setTimeout(run, wait);
        return;
      }
      waiting.shift();
      press(key);
      card = session.getSnapshot().shownSeq;
    }
    waiting = [];
  };
  const add = (key: FrameKey): void => {
    if (waiting.length === 0) card = session.getSnapshot().shownSeq;
    const now = Date.now();
    const age = now - (key.at ?? now);
    waiting.push({ ...key, at: age > 0 && age < OTHER_CLOCK_MS ? now - age : now });
    if (timer === undefined) run();
  };
  return {
    add,
    /** A key the app got itself: true when it has to wait behind others, and is taken for that. */
    follow(key: FrameKey): boolean {
      if (waiting.length === 0 || !showsOrGrades(key)) return false;
      add(key);
      return true;
    },
    dispose(): void {
      clearTimeout(timer);
      timer = undefined;
      waiting = [];
    },
  };
}
