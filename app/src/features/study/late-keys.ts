/**
 * Keys pressed in a card that has left. After a click in a card its frame has the keyboard, and what is
 * pressed there reaches the app a moment later: 3, Space, 3 typed quickly can all come from the card
 * the first 3 answered. They count for the cards that follow, in order. A grade from a card's frame
 * counts only once the answer has been shown for 250 ms (A-P11.04), so here it waits for that.
 */
import type { FrameKey } from "../../card-frame/protocol";
import { studyKeyAction } from "./keys";
import type { StudySession } from "./session";

interface Session {
  getSnapshot: () => Pick<ReturnType<StudySession["getSnapshot"]>, "phase" | "shownSeq">;
  frameGradeWait: () => number;
}

export function createLateKeys(session: Session, press: (key: FrameKey) => void) {
  let waiting: FrameKey[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The card the first waiting key is for: another one means that the user has acted since. */
  let card = -1;
  const run = () => {
    timer = undefined;
    for (let key = waiting[0]; key; key = waiting[0]) {
      const { phase, shownSeq } = session.getSnapshot();
      if (shownSeq !== card) break;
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
  return {
    add(key: FrameKey): void {
      if (waiting.length === 0) card = session.getSnapshot().shownSeq;
      waiting.push(key);
      if (timer === undefined) run();
    },
    dispose(): void {
      clearTimeout(timer);
      timer = undefined;
      waiting = [];
    },
  };
}
