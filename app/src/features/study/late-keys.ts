/**
 * Keys pressed in a card that has left. After a click in a card its frame has the keyboard, and what is
 * pressed there reaches the app a moment later: 3, Space, 3 typed quickly can all come from the card
 * the first 3 answered. They count for the cards that follow, in the order they were pressed. A grade
 * from a card's frame counts only once the answer has been shown for 250 ms (A-P11.04), so here it
 * waits for that, and the keys the app itself gets meanwhile wait behind it.
 *
 * A key older than a second does nothing: a card can keep the page busy for seconds, and what was
 * pressed at a page that did not answer must not grade cards nobody has read.
 */
import type { FrameKey } from "../../card-frame/protocol";
import { studyKeyAction } from "./keys";
import type { StudySession } from "./session";

const MAX_AGE_MS = 1000;
/** After a card with the keyboard has left: how long keys pressed in it may still be under way. */
const UNDER_WAY_MS = 250;
const LOOK_AGAIN_MS = 16;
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
  /** That card is still being read: it is the next one that comes. */
  let coming = false;
  let shownAt = 0;
  let heldUntil = 0;
  /** The next key is for the card that is on screen now, or for the one being read. */
  const meant = () => {
    const now = session.getSnapshot();
    card = now.shownSeq;
    coming = now.phase === "loading";
  };
  const run = () => {
    timer = undefined;
    const held = heldUntil - Date.now();
    if (held > 0) {
      timer = setTimeout(run, held);
      return;
    }
    for (let key = waiting[0]; key; key = waiting[0]) {
      const { phase, shownSeq } = session.getSnapshot();
      if (Date.now() - key.at > MAX_AGE_MS) {
        waiting.shift();
        continue;
      }
      if (phase === "loading") {
        timer = setTimeout(run, LOOK_AGAIN_MS);
        return;
      }
      if (coming) card = shownSeq;
      coming = false;
      if (shownSeq !== card) break;
      const wait = studyKeyAction(key, phase)?.type === "answer" ? session.frameGradeWait() : 0;
      if (wait > 0) {
        timer = setTimeout(run, wait);
        return;
      }
      waiting.shift();
      press(key);
      meant();
    }
    waiting = [];
  };
  const pressedAt = (key: FrameKey): number => {
    const now = Date.now();
    const age = now - (key.at ?? now);
    return age > 0 && age < OTHER_CLOCK_MS ? now - age : now;
  };
  /** The last time from the cards and from the app: the clocks are read apart, so 1 ms may be off. */
  const last = { card: 0, app: 0 };
  const take = (key: FrameKey, from: "card" | "app"): void => {
    if (waiting.length === 0) meant();
    const at = Math.min(Math.max(pressedAt(key), last[from]), Date.now());
    last[from] = at;
    waiting.push({ ...key, at });
    waiting.sort((a, b) => a.at - b.at);
    if (timer === undefined) run();
  };
  return {
    /** A key pressed in a card that has left. */
    add(key: FrameKey): void {
      take(key, "card");
    },
    /** A key the app got itself: true when it is taken care of here, to wait its turn or as too old. */
    follow(key: FrameKey): boolean {
      if (!showsOrGrades(key)) return false;
      const at = pressedAt(key);
      if (at < shownAt && Date.now() - at > MAX_AGE_MS) return true;
      if (waiting.length === 0 && Date.now() >= heldUntil) return false;
      take(key, "app");
      return true;
    },
    /** Another card has come on screen; `keyboard`: the one that left had the keyboard. */
    shown(keyboard: boolean): void {
      shownAt = Date.now();
      if (keyboard) heldUntil = shownAt + UNDER_WAY_MS;
    },
    dispose(): void {
      clearTimeout(timer);
      timer = undefined;
      waiting = [];
    },
  };
}
