// Keys pressed in a card that has left, before the app had taken its grade.
import type { FrameKey } from "../../card-frame/protocol";
import { createLateKeys } from "./late-keys";
import type { StudyPhase } from "./session";

const key = (k: string, at?: number): FrameKey => ({
  ...(at === undefined ? {} : { at }),
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
});

/** A session as far as the keys are concerned: Space reveals (or is Good), a digit grades. */
function setup() {
  const snap = { phase: "question" as StudyPhase, shownSeq: 2 };
  let revealedAt = 0;
  const done: string[] = [];
  const act = (k: string) => {
    done.push(`${k} on ${String(snap.shownSeq)} ${snap.phase}`);
    if (snap.phase === "question") {
      snap.phase = "answer";
      revealedAt = performance.now();
    } else {
      snap.phase = "question";
      snap.shownSeq += 1;
    }
  };
  const late = createLateKeys(
    {
      getSnapshot: () => snap,
      frameGradeWait: () => Math.max(0, 250 - (performance.now() - revealedAt)),
    },
    (k) => {
      act(k.key);
    },
  );
  /** Pressed in a card that has left, `age` ms ago. */
  const press = (k: string, age = 0) => {
    late.add(key(k, Date.now() - age));
  };
  /** Something the user does in the app itself. */
  const inApp = (k: string) => {
    late.flush();
    act(k);
  };
  return { snap, done, late, press, inApp };
}

describe("late keys", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.advanceTimersByTime(10_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("count for the card on screen; a grade waits until the answer has been shown for 250 ms", () => {
    const { press, done } = setup();
    press(" ");
    press("3");
    expect(done).toEqual(["  on 2 question"]);
    vi.advanceTimersByTime(249);
    expect(done).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(done).toEqual(["  on 2 question", "3 on 2 answer"]);
  });

  it.each(["press", "inApp"] as const)(
    "the next key (%s) first gives the grade that waits",
    (by) => {
      const t = setup();
      t.press(" ");
      t.press("1");
      t[by](" ");
      expect(t.done).toEqual(["  on 2 question", "1 on 2 answer", "  on 3 question"]);
      vi.advanceTimersByTime(1000);
      expect(t.done).toHaveLength(3);
    },
  );

  it("a grade that waits is dropped when another card has come, or the user left", () => {
    const { late, press, done, snap } = setup();
    press(" ");
    press("3");
    snap.shownSeq += 1;
    expect(late.flush()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2 question"]);
    snap.phase = "question";
    press(" ");
    press("3");
    late.dispose();
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2 question", "  on 3 question"]);
  });

  // A card can keep the page busy: what was pressed meanwhile arrives together, long after.
  it("five Space presses that arrive together 3 s late do nothing; the next one counts", () => {
    const { press, done } = setup();
    for (let i = 0; i < 5; i++) press(" ", 3000 - i * 200);
    vi.advanceTimersByTime(5000);
    expect(done).toEqual([]);
    press(" ");
    expect(done).toEqual(["  on 2 question"]);
  });

  it("Space, 1, Space: when the 1 is too old, the Space after it is not Good", () => {
    const { late, press, done } = setup();
    press(" ", 900);
    press("1", 1001);
    press(" ", 800);
    expect(late.isOld(800)).toBe(true); // the same Space, had it reached the app
    vi.advanceTimersByTime(5000);
    expect(done).toEqual(["  on 2 question"]);
  });

  it("a key too old takes the grade that waits with it", () => {
    const { press, done } = setup();
    press(" ");
    press("1");
    press("2", 1500);
    vi.advanceTimersByTime(5000);
    expect(done).toEqual(["  on 2 question"]);
  });

  it("a grade taken in time counts, however old it grows while it waits", () => {
    const { press, done } = setup();
    press(" ", 900);
    press("1", 900);
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2 question", "1 on 2 answer"]);
  });

  it.each([-600_000, 600_000])("a clock set %i ms off changes no wait and stops no key", (by) => {
    const { late, press, done } = setup();
    late.shown();
    press(" ");
    press("3");
    vi.setSystemTime(Date.now() + by);
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2 question", "3 on 2 answer"]);
    expect(late.isOld(0)).toBe(false);
    press(" ");
    expect(done).toHaveLength(3);
  });

  // WebKitGTK takes the time from the desktop, whose clock need not be the browser's.
  it("a press time days ago or ahead is another clock's: the key counts from its arrival", () => {
    const { press, done } = setup();
    press(" ", 50 * 86_400_000);
    press("3", -60_000);
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2 question", "3 on 2 answer"]);
  });

  it("the app's own key is too old only when it was pressed before this card came", () => {
    const { late } = setup();
    late.shown();
    expect(late.isOld(900)).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(late.isOld(2900)).toBe(false);
    expect(late.isOld(3100)).toBe(true);
  });

  // Space in the card, 3 in the app: the 3 is there first and finds the question.
  it("a grade the app got too early counts once the Space from the card has shown the answer", () => {
    const { late, press, done, snap } = setup();
    late.early(key("3"));
    expect(done).toEqual([]);
    press(" ");
    expect(done).toEqual(["  on 2 question", "3 on 2 answer"]);
    press(" ");
    expect(done).toHaveLength(3); // once
    late.early(key("3"));
    snap.phase = "question";
    snap.shownSeq += 1;
    press(" ");
    expect(done).toHaveLength(4); // and only for its card
  });

  // A lost key is acceptable, a wrong grade never.
  it("early 1, Space in the app, then the late Space: no grade at all", () => {
    const { late, press, inApp, done } = setup();
    late.early(key("1"));
    inApp(" ");
    press(" ");
    press("Enter");
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2 question"]);
  });

  it("a late Space or Return is never Good, however long the answer has been up", () => {
    const { press, inApp, done } = setup();
    inApp(" ");
    vi.advanceTimersByTime(300);
    press(" ");
    press("Enter");
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2 question"]);
  });

  it.each(["ArrowDown", "Shift", "r"])("a late %s uses no early grade and takes none away", (k) => {
    const t = setup();
    t.late.early(key("3"));
    t.inApp(" ");
    t.press(k);
    vi.advanceTimersByTime(1000);
    expect(t.done).toEqual(["  on 2 question"]);
    const other = setup();
    other.late.early(key("3"));
    other.press(k);
    other.press(" ");
    expect(other.done).toEqual(["  on 2 question", "3 on 2 answer"]);
  });

  it("a late key that is no study key leaves the grade that waits alone", () => {
    const { press, done } = setup();
    press(" ");
    press("1");
    press("ArrowDown");
    expect(done).toEqual(["  on 2 question"]);
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2 question", "1 on 2 answer"]);
  });

  it("a late grade on the question does nothing", () => {
    const { press, done } = setup();
    press("3");
    press(" ");
    vi.advanceTimersByTime(1000);
    expect(done).toEqual(["  on 2 question"]);
  });

  it("an early grade is forgotten with a key too old, and when a card comes", () => {
    for (const how of ["old", "card"]) {
      const { late, press, done } = setup();
      late.early(key("3"));
      if (how === "old") press("ArrowDown", 5000);
      if (how === "old") press(" ", 5000);
      else late.shown();
      vi.advanceTimersByTime(10);
      press(" ");
      expect(done, how).toEqual(["  on 2 question"]);
    }
  });
});
