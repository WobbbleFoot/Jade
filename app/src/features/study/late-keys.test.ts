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

/** A session as far as the keys are concerned: Space reveals, a digit grades and shows the next. */
function setup() {
  const snap = {
    phase: "question" as StudyPhase,
    shownSeq: 2,
    /** The next card has to be read first. */
    slow: false,
    arrive() {
      snap.phase = "question";
      snap.shownSeq += 1;
    },
  };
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
        if (snap.slow) snap.phase = "loading";
        else snap.arrive();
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

  // A card can keep the page busy: what was pressed meanwhile arrives together, long after.
  it("five Space presses that arrive together 3 s late do nothing", () => {
    const { late, done } = setup();
    const at = Date.now();
    vi.advanceTimersByTime(3000);
    for (let i = 0; i < 5; i++) late.add(key(" ", at + i * 200));
    vi.advanceTimersByTime(5000);
    expect(done).toEqual([]);
    // What is pressed from then on counts.
    late.add(key(" ", Date.now()));
    expect(done).toEqual(["  on 2"]);
  });

  it("a key that has grown older than a second while it waited does nothing", () => {
    const { late, done, snap } = setup();
    late.add(key(" ", Date.now() - 900));
    late.add(key("3", Date.now() - 900));
    vi.advanceTimersByTime(5000);
    expect(done).toEqual(["  on 2"]);
    expect(snap.phase).toBe("answer");
  });

  it("a press time that lies ahead (a clock that was set back) keeps no key longer", () => {
    const { late, done } = setup();
    late.add(key(" ", Date.now() + 60_000));
    late.add(key("3", Date.now() + 60_000));
    vi.setSystemTime(Date.now() + 3000);
    vi.advanceTimersByTime(5000);
    expect(done).toEqual(["  on 2"]);
  });

  // WebKitGTK takes the time from the desktop, whose clock need not be the browser's.
  it("a press time days ago is another clock's: the key counts from when it arrived", () => {
    const { late, done } = setup();
    const at = Date.now() - 50 * 86_400_000;
    late.add(key(" ", at));
    late.add(key("3", at));
    vi.advanceTimersByTime(250);
    expect(done).toEqual(["  on 2", "3 on 2"]);
  });

  it("a key of the app itself waits behind the ones that wait, and only then", () => {
    const { late, done } = setup();
    expect(late.follow(key(" "))).toBe(false);
    late.add(key(" "));
    expect(late.follow(key("4"))).toBe(false);
    late.add(key("3"));
    expect(late.follow(key("Enter"))).toBe(true);
    expect(late.follow(key("2"))).toBe(true);
    // Not one of the keys that show or grade.
    expect(late.follow(key("e"))).toBe(false);
    vi.advanceTimersByTime(500);
    expect(done).toEqual(["  on 2", "3 on 2", "Enter on 3", "2 on 3"]);
  });

  // The app may get a key before one that was pressed earlier in the card that has just left.
  it("just after a card with the keyboard has left, keys count in the order they were pressed", () => {
    const { late, done } = setup();
    late.shown(true);
    const at = Date.now();
    vi.advanceTimersByTime(40);
    expect(late.follow(key("Enter", at + 30))).toBe(true);
    late.add(key(" ", at + 10));
    late.add(key("4", at + 20));
    expect(late.follow(key("2", at + 40))).toBe(true);
    expect(done).toEqual([]);
    vi.advanceTimersByTime(800);
    expect(done).toEqual(["  on 2", "4 on 2", "Enter on 3", "2 on 3"]);
    // Otherwise the app acts on its own keys at once.
    late.shown(false);
    expect(late.follow(key(" "))).toBe(false);
  });

  it("the app's own key does nothing when it is old and was pressed before this card came", () => {
    const { late, done } = setup();
    const at = Date.now();
    vi.advanceTimersByTime(3000);
    late.shown(false);
    expect(late.follow(key("Enter", at))).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(done).toEqual([]);
    // Old, but meant for the card on screen: the page was busy.
    const later = Date.now();
    vi.advanceTimersByTime(3000);
    expect(late.follow(key("Enter", later))).toBe(false);
  });

  it("keys wait for a card that is still being read", () => {
    const { late, done, snap } = setup();
    late.add(key(" "));
    late.add(key("3"));
    late.add(key(" "));
    snap.slow = true;
    vi.advanceTimersByTime(400);
    expect(done).toEqual(["  on 2", "3 on 2"]);
    snap.arrive();
    vi.advanceTimersByTime(20);
    expect(done).toEqual(["  on 2", "3 on 2", "  on 3"]);
  });

  it("keys of one page keep their order, though their times are only good to a millisecond", () => {
    const { late, done } = setup();
    late.shown(true);
    const at = Date.now();
    late.add(key(" ", at - 1));
    late.add(key("4", at - 2));
    late.follow(key("Enter", at));
    late.follow(key("2", at - 1));
    vi.advanceTimersByTime(800);
    expect(done).toEqual(["  on 2", "4 on 2", "Enter on 3", "2 on 3"]);
  });
});
