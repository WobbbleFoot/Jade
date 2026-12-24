// Keys pressed in a card that has left, before the app had taken its grade.
import type { FrameKey } from "../../card-frame/protocol";
import { createLateKeys } from "./late-keys";
import type { StudyPhase } from "./session";

const key = (k: string): FrameKey => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
});

/** A session as far as the keys are concerned: Space reveals, a digit grades and shows the next. */
function setup() {
  const snap = { phase: "question" as StudyPhase, shownSeq: 2 };
  let revealedAt = 0;
  const done: string[] = [];
  const late = createLateKeys(
    { getSnapshot: () => snap, frameGradeWait: () => Math.max(0, 250 - (Date.now() - revealedAt)) },
    (k) => {
      done.push(`${k.key} on ${String(snap.shownSeq)}`);
      if (snap.phase === "question") {
        snap.phase = "answer";
        revealedAt = Date.now();
      } else {
        snap.phase = "question";
        snap.shownSeq += 1;
      }
    },
  );
  return { snap, done, late };
}

describe("late keys", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("all count, in order; a grade waits until the answer has been shown for 250 ms", () => {
    const { late, done } = setup();
    for (const k of [" ", "3", " ", "4"]) late.add(key(k));
    expect(done).toEqual(["  on 2"]);
    vi.advanceTimersByTime(249);
    expect(done).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(done).toEqual(["  on 2", "3 on 2", "  on 3"]);
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2", "3 on 2", "  on 3", "4 on 3"]);
  });

  it("a grade that waits is dropped when the user graded the card meanwhile, or left", () => {
    const { late, done, snap } = setup();
    late.add(key(" "));
    late.add(key("3"));
    snap.shownSeq += 1;
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2"]);
    // Later ones count again.
    snap.phase = "question";
    late.add(key(" "));
    late.add(key("3"));
    late.dispose();
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2", "  on 3"]);
  });
});
