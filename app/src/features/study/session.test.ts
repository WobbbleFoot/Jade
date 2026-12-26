// Reviewer core loop (P11.04, DESIGN_SYSTEM §5.3): question → answer → answer_card → next card,
// with the next card prefetched while the user reads.
import { errorSentence } from "../../i18n/errors";
import { nextCollection } from "../../ipc/collection-epoch";
import { CommandError } from "../../ipc/queries";
import { type StudyApi, StudySession } from "./session";
import { fakeApi, fakeCard } from "./test-fixtures";

/** Let every pending promise chain settle. */
async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function setup(count = 3, kinds?: Parameters<typeof fakeApi>[1]) {
  let now = 1_000_000;
  const f = fakeApi(count, kinds);
  const session = new StudySession(f.api, { now: () => now });
  return {
    ...f,
    session,
    tick: (ms: number) => {
      now += ms;
    },
    snap: () => session.getSnapshot(),
  };
}

describe("StudySession", () => {
  it("loads the first card on the question side and prefetches the next", async () => {
    const t = setup();
    expect(t.snap().phase).toBe("loading");
    await t.session.start();
    await settle();
    const s = t.snap();
    expect(s.phase).toBe("question");
    expect(s.current?.queued.card.id).toBe(1);
    expect(s.next?.queued.card.id).toBe(2);
    expect(s.counts).toEqual({ new: 0, learning: 0, review: 3 });
  });

  it("reveal shows the answer side; answering before reveal is ignored", async () => {
    const t = setup();
    await t.session.start();
    t.session.answer("good");
    await settle();
    expect(t.answers).toHaveLength(0);
    t.session.reveal();
    expect(t.snap().phase).toBe("answer");
  });

  it("answers with the chosen state, the time taken and the current state", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.tick(4200);
    t.session.reveal();
    t.session.answer("easy");
    await settle();
    const [a] = t.answers;
    expect(a?.cardId).toBe(1);
    expect(a?.rating).toBe("easy");
    expect(a?.millisecondsTaken).toBe(4200);
    expect(a?.newState).toEqual(t.snap().history[0]?.states.easy);
    expect(a?.currentState).toEqual(t.snap().history[0]?.states.current);
    expect(a?.customData).toBeNull();
  });

  it("keeps the last answer's rating for the session bar; start() clears it", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    expect(t.snap().lastRating).toBeNull();
    t.session.reveal();
    t.session.answer("hard");
    expect(t.snap().lastRating).toBe("hard");
    await settle();
    t.session.reveal();
    t.tick(1000);
    expect(t.session.answerFromFrame("again")).toBe(true);
    expect(t.snap().lastRating).toBe("again");
    await t.session.start();
    expect(t.snap().lastRating).toBeNull();
  });

  it("a refused answer was not an answer: the restart clears the last rating", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    t.api.answer = () =>
      Promise.reject(new CommandError({ kind: "InvalidInput", message: "not at top of queue" }));
    t.session.reveal();
    t.session.answer("easy");
    expect(t.snap().lastRating).toBe("easy");
    await settle();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().history).toHaveLength(0);
    expect(t.snap().lastRating).toBeNull();
  });

  // STUDY-UNDO: a learning card can come due between two answers. The card after it was on screen
  // already and stayed, so it is the one that comes back, not the learning card.
  it("the undone answer's card comes back, also with a learning card due before it", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.queue.splice(0, 1, fakeCard(9, "learning"), fakeCard(2));
    t.session.undoAnswer();
    await t.session.start();
    expect(t.snap().current?.queued.card.id).toBe(9); // card 1 isn't in this queue: its head
    t.queue.splice(1, 0, fakeCard(1));
    t.session.redoAnswer();
    t.session.undoAnswer();
    await t.session.start();
    await settle();
    expect(t.snap().current?.queued.card.id).toBe(1);
    expect(t.snap().next?.queued.card.id).toBe(9);
    // Only that once: a later start shows the head.
    await t.session.start();
    expect(t.snap().current?.queued.card.id).toBe(9);
  });

  it("an undone answer leaves the history; its redo puts it back; a new answer ends the redo", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    for (const r of ["good", "hard"] as const) {
      t.session.reveal();
      t.session.answer(r);
      await settle();
    }
    expect(t.snap().history.map((c) => c.card.id)).toEqual([1, 2]);
    t.session.undoAnswer();
    expect(t.snap().history.map((c) => c.card.id)).toEqual([1]);
    t.session.redoAnswer();
    expect(t.snap().history.map((c) => c.card.id)).toEqual([1, 2]);
    t.session.undoAnswer();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    // The collection drops its redo on a new change: so does the session.
    t.session.redoAnswer();
    expect(t.snap().history).toHaveLength(2);
    // Undo with nothing answered in this session (an older change) leaves the history alone.
    t.session.undoAnswer();
    t.session.undoAnswer();
    t.session.undoAnswer();
    expect(t.snap().history).toHaveLength(0);
  });

  // AW-REF-c1 r1: only a saved answer ends the collection's redo chain, so only it ends the
  // session's; otherwise Redo restores the answer and the session bar would not count it.
  it("an answer that fails to save leaves Redo able to restore the undone answer", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    for (const r of ["good", "hard"] as const) {
      t.session.reveal();
      t.session.answer(r);
      await settle();
    }
    t.session.undoAnswer();
    await t.session.start(); // the reviewer reloads after an Undo
    await settle();
    t.api.fail.answer = true;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().history.map((c) => c.card.id)).toEqual([1]);
    t.session.redoAnswer();
    expect(t.snap().history.map((c) => c.card.id)).toEqual([1, 2]);
  });

  // AW-REF-c1 r1: the undo chip's key; it must never repeat, whatever happens to the answer.
  it("counts every answer given in answerSeq, never down: not on Undo, a failure or a restart", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    expect(t.snap().answerSeq).toBe(0);
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().answerSeq).toBe(1);
    await settle();
    t.session.undoAnswer();
    await t.session.start();
    await settle();
    expect(t.snap().answerSeq).toBe(1);
    t.api.fail.answer = true;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().answerSeq).toBe(2);
  });

  // AW-REF-c1 r2: an answer landing during a collection Undo would be the entry undoAnswer drops.
  it("takes no answer while an Undo or Redo is in flight, and takes them again once it settles", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    let finish = (): void => undefined;
    const work = t.session.whileReverting(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers).toHaveLength(0);
    expect(t.snap().history).toHaveLength(0);
    expect(t.snap().phase).toBe("answer");
    finish();
    await work;
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([1]);
  });

  // AW-CLEAN-c1/c2: a grade held off by an Undo, by key or from the frame, reaches no backend.
  it("a grade during an Undo or Redo is not sent", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    let finish = (): void => undefined;
    const work = t.session.whileReverting(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    t.session.reveal();
    t.tick(1000);
    t.session.answerFromFrame("good");
    t.session.answer("good");
    await settle();
    expect(t.answers).toHaveLength(0);
    expect(t.snap().phase).toBe("answer");
    finish();
    await work;
    t.session.answer("good");
    await settle();
    expect(t.answers).toHaveLength(1);
  });

  it("another change (bury, flag, edit) ends the redo chain", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.session.undoAnswer();
    t.session.changed();
    t.session.redoAnswer(); // the collection redid an older answer, not this session's
    expect(t.snap().history).toHaveLength(0);
  });

  it("shows the prefetched card synchronously on answer (no IPC on the critical path)", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.session.reveal();
    const renders = t.calls.render;
    t.session.answer("good");
    // Same tick: already on the next card.
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.calls.render).toBe(renders);
    await settle();
    expect(t.snap().next?.queued.card.id).toBe(3);
    expect(t.snap().counts.review).toBe(2);
  });

  it("rotates three frame slots: active, outgoing, prefetch", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    const first = t.snap().active;
    t.session.reveal();
    t.session.answer("good");
    const s = t.snap();
    expect(s.active).toBe((first + 1) % 3);
    expect(s.slots[first]?.queued.card.id).toBe(1); // still animating out
    await settle();
    expect(t.snap().slots[(s.active + 1) % 3]?.queued.card.id).toBe(3);
  });

  it("pauses the answer timer while the window is hidden", async () => {
    const t = setup();
    await t.session.start();
    t.tick(1000);
    t.session.setHidden(true);
    t.tick(60_000);
    t.session.setHidden(false);
    t.tick(500);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.millisecondsTaken).toBe(1500);
  });

  it("restarts the timer for every card", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.tick(3000);
    t.session.reveal();
    t.session.answer("good");
    t.tick(700);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.millisecondsTaken)).toEqual([3000, 700]);
  });

  it("finishes when the queue is empty", async () => {
    const t = setup(1);
    await t.session.start();
    await settle();
    expect(t.snap().next).toBeNull();
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().phase).toBe("loading");
    await settle();
    expect(t.snap().phase).toBe("done");
  });

  it("an empty deck is done straight away", async () => {
    const t = setup(0);
    await t.session.start();
    await settle();
    expect(t.snap().phase).toBe("done");
  });

  it("an Again card comes back when it is the only one left", async () => {
    const t = setup(1);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("again");
    await settle();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(1);
    expect(t.snap().current?.queued.kind).toBe("learning");
  });

  it("serialises fast answers: each answer_card waits for the previous one", async () => {
    const t = setup(5);
    await t.session.start();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      t.session.reveal();
      t.session.answer("good");
      await settle();
    }
    expect(t.answers.map((a) => a.cardId)).toEqual([1, 2, 3]);
    expect(t.snap().current?.queued.card.id).toBe(4);
  });

  it("replaces the shown card when the queue no longer contains it", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    // Card 2 (prefetched) disappears, e.g. buried as a sibling of card 1.
    t.queue.splice(1, 1);
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().current?.queued.card.id).toBe(2);
    await settle();
    expect(t.snap().current?.queued.card.id).toBe(3);
    expect(t.snap().phase).toBe("question");
  });

  // CUSTOM-SCRIPT-RECONCILE (QUEUE-ANSWER-NOT-AT-TOP Q2): the core refuses an answer to a card
  // with a new or review card ahead of it, and a mid-session rebuild can put one there.
  it("shows the queue head when a refresh puts a new card ahead of the shown card", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    t.queue.splice(1, 0, fakeCard(9, "new"));
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().current?.queued.card.id).toBe(2);
    await settle();
    expect(t.snap().current?.queued.card.id).toBe(9);
    expect(t.snap().phase).toBe("question");
  });

  it("keeps the shown card when only learning cards are ahead of it", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    t.queue.splice(1, 0, fakeCard(9, "learning"));
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.snap().next?.queued.card.id).toBe(3);
  });

  // STUDY-BACKSTOP-FOLLOW-b: the head rule reads the core's `answerable` from the queue just
  // fetched (CCR-STUDY-ANSWERABLE), not the kinds ahead of the shown card.
  it("shows the queue head when a day-learning card is put ahead of the shown card", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    // An interday learning card sits in the main queue: the core refuses card 2 behind it.
    t.queue.splice(1, 0, fakeCard(9, "learning"));
    t.dayLearning.add(9);
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().current?.queued.card.id).toBe(2);
    await settle();
    expect(t.snap().current?.queued.card.id).toBe(9);
    expect(t.snap().phase).toBe("question");
  });

  it("keeps a shown intraday learning card when a new card is put ahead of it", async () => {
    const t = setup(3, (i) => (i === 1 ? "learning" : "review"));
    await t.session.start();
    await settle();
    t.queue.splice(1, 0, fakeCard(9, "new"));
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().current?.queued.card.id).toBe(2);
    await settle();
    // An intraday learning card may be answered wherever it is: no switch under the user.
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.snap().next?.queued.card.id).toBe(3);
  });

  // Guard: `answerable` is read only from a queue just fetched. The prefetched card was fetched
  // below the head (answerable: false) and becomes the head once the shown card is answered.
  it("shows and answers a prefetched card the queue marked not answerable when it was fetched", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    expect(t.snap().next?.queued.answerable).toBe(false);
    t.session.reveal();
    t.session.answer("good");
    expect(t.snap().current?.queued.card.id).toBe(2);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([1, 2]);
    expect(t.snap().current?.queued.card.id).toBe(3);
  });

  // An answer of an older generation that lands after a restart must not count against this
  // generation's queued answers: it made the next answer refresh while another was still queued.
  it("an answer from before a restart that lands late leaves this generation's answer count alone", async () => {
    const t = setup(5);
    await t.session.start();
    await settle();
    const ok = t.api.answer.bind(t.api);
    let land: () => void = () => undefined;
    t.api.answer = (a) =>
      new Promise((res) => {
        land = () => {
          res(ok(a));
        };
      });
    t.session.reveal();
    t.session.answer("good"); // in flight across the restart below
    await settle();
    await t.session.start();
    await settle();
    t.api.answer = ok;
    land();
    await settle();
    const fetches = t.calls.queuedCards;
    t.session.reveal();
    t.session.answer("good");
    t.session.reveal();
    t.session.answer("good"); // queued behind the first: only it refreshes the queue
    await t.session.idle();
    await settle();
    expect(t.calls.queuedCards).toBe(fetches + 1);
  });

  it("an answer refused as not at the top of the queue restarts from the head, no error screen", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    const fetches = t.calls.queuedCards;
    t.api.answer = () =>
      Promise.reject(new CommandError({ kind: "InvalidInput", message: "not at top of queue" }));
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().error).toBeNull();
    expect(t.calls.queuedCards).toBe(fetches + 1);
    expect(t.snap().current?.queued.card.id).toBe(1); // the refused card is still the head
  });

  // STUDY-BACKSTOP-FOLLOW: one restart per refusal streak, so a core that keeps refusing the
  // head ends on the error screen instead of restarting on every answer.
  const refuse = () =>
    Promise.reject(new CommandError({ kind: "InvalidInput", message: "not at top of queue" }));

  it("a second refusal in a row shows the error screen instead of restarting again", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    t.api.answer = refuse;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("question");
    const fetches = t.calls.queuedCards;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("error");
    // Not "Something you entered isn't valid": there is nothing to correct.
    expect(t.snap().error?.sentence).toBe(errorSentence("Internal"));
    expect(t.snap().error?.unsaved).toBe(2); // the grade before the restart, and this one
    expect(t.calls.queuedCards).toBe(fetches);
  });

  // PASS-C2: the restart after a first refusal is silent, so an error screen that comes later must
  // still tell of the answers lost before it.
  describe("answers lost before a silent restart", () => {
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
    });
    const begin = async () => {
      const t = setup(5);
      await t.session.start();
      await settle();
      const good = () => {
        t.session.reveal();
        t.session.answer("good");
      };
      return { ...t, good, save: t.api.answer.bind(t.api) };
    };
    const broken = () => Promise.reject(new Error("disk gone"));

    it.each(["queuedCards", "render"] as const)(
      "are told when the restart's own %s fails",
      async (read) => {
        const t = await begin();
        t.api.answer = refuse;
        t.api[read] = broken;
        t.good();
        await settle();
        expect(t.snap().phase).toBe("error");
        expect(t.snap().error?.raw.message).toBe("disk gone");
        expect(t.snap().error?.unsaved).toBe(1);
      },
    );

    it("add to those of the second refusal: 2, then 1, makes 3", async () => {
      const t = await begin();
      t.api.answer = refuse;
      t.good();
      t.good(); // queued behind it, never sent
      await settle();
      expect(t.snap().phase).toBe("question");
      t.good();
      await settle();
      expect(t.snap().phase).toBe("error");
      expect(t.snap().error?.unsaved).toBe(3);
    });

    it("are over once an answer is saved, even when its refresh fails", async () => {
      const t = await begin();
      t.api.answer = refuse;
      t.good();
      await settle();
      t.api.answer = t.save;
      t.api.fail.queue = true;
      t.good();
      await settle();
      expect(t.answers).toHaveLength(1);
      expect(t.snap().phase).toBe("error");
      expect(t.snap().error?.unsaved).toBe(0);
    });

    it("are over once the user starts again", async () => {
      const t = await begin();
      t.api.answer = refuse;
      t.good();
      await settle();
      t.good();
      await settle();
      expect(t.snap().error?.unsaved).toBe(2);
      t.api.fail.queue = true;
      await t.session.start(); // Try Again
      expect(t.snap().phase).toBe("error");
      expect(t.snap().error?.unsaved).toBe(0);
    });

    it("stay when an answer from before the user's start is saved late", async () => {
      const t = await begin();
      let land: (v: { leeched: boolean }) => void = () => undefined;
      t.api.answer = () =>
        new Promise((res) => {
          land = res;
        });
      t.good(); // in flight across the start below
      await settle();
      await t.session.start();
      await settle();
      t.api.answer = refuse;
      t.good(); // the silent restart
      await settle();
      land({ leeched: false });
      await settle();
      t.good();
      await settle();
      expect(t.snap().phase).toBe("error");
      expect(t.snap().error?.unsaved).toBe(2);
    });
  });

  it("a successful answer, or a retry, re-arms the restart", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    const ok = t.api.answer.bind(t.api);
    t.api.answer = refuse;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.api.answer = ok;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.api.answer = refuse;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("question");
    // Refused twice in a row → error; the user's retry re-arms it.
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("error");
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("question");
  });

  // r1 Should 3: only an answer of the current generation ends a refusal streak.
  it("an answer from before a restart that succeeds late does not re-arm the restart", async () => {
    const t = setup(5);
    await t.session.start();
    await settle();
    let land: (v: { leeched: boolean }) => void = () => undefined;
    t.api.answer = () =>
      new Promise((res) => {
        land = res;
      });
    t.session.reveal();
    t.session.answer("good"); // in flight across the restart below
    await settle();
    await t.session.start(); // Undo restarts the session
    await settle();
    t.api.answer = refuse;
    t.session.reveal();
    t.session.answer("good"); // refused: the one restart of this streak
    await settle();
    expect(t.snap().phase).toBe("question");
    land({ leeched: false }); // the old answer lands now
    await settle();
    t.session.reveal();
    t.session.answer("good"); // refused again in a row
    await settle();
    expect(t.snap().phase).toBe("error");
  });

  it("a refused answer, and the answers queued after it, leave the session history", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    const ok = t.api.answer.bind(t.api);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
    let reject: (e: unknown) => void = () => undefined;
    t.api.answer = () =>
      new Promise((_, rej) => {
        reject = rej;
      });
    t.session.reveal();
    t.session.answer("good"); // card 2, refused below
    t.session.reveal();
    t.session.answer("good"); // card 3, queued behind it, never sent
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1, 2, 3]);
    await settle(); // card 2's answer is now in flight
    t.api.answer = ok;
    reject(new CommandError({ kind: "InvalidInput", message: "not at top of queue" }));
    await settle();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
  });

  // AW-REF-c1 r1 (data safety): an answer that was not saved must not stay offered for Undo, or
  // the chip's Undo would revert an earlier, saved change.
  it("an answer refused as not at the top leaves no last rating and no history entry", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("hard"); // card 1, saved
    await settle();
    t.api.answer = refuse;
    t.session.reveal();
    t.session.answer("good"); // refused: the one restart of this streak
    await settle();
    t.session.reveal();
    t.session.answer("easy"); // refused again in a row: the error screen
    await settle();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().lastRating).toBeNull();
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
  });

  it("an answer that fails with another error leaves no last rating and no history entry", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("hard"); // card 1, saved
    await settle();
    t.api.fail.answer = true;
    t.session.reveal();
    t.session.answer("good"); // card 2, not saved
    t.session.reveal();
    t.session.answer("easy"); // card 3, queued behind it, never sent
    await settle();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.unsaved).toBe(2);
    expect(t.snap().lastRating).toBeNull();
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
  });

  it("a saved answer whose queue refresh fails stays in the history with its rating", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    t.api.fail.queue = true;
    t.session.reveal();
    t.session.answer("hard");
    await settle();
    expect(t.answers).toHaveLength(1);
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.unsaved).toBe(0); // it was saved: the screen must not say otherwise
    expect(t.snap().lastRating).toBe("hard");
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
  });

  it("a failed queue refresh drops the answers queued behind the saved one, never sent", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    const read = t.api.queuedCards.bind(t.api);
    let reject: (e: unknown) => void = () => undefined;
    t.api.queuedCards = () =>
      new Promise((_, rej) => {
        reject = rej;
      });
    t.session.reveal();
    t.session.answer("hard"); // card 1, saved; its refresh is in flight
    await settle();
    t.session.reveal();
    t.session.answer("good"); // card 2, queued behind it
    t.api.queuedCards = read;
    reject(new Error("queue failed"));
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([1]);
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.unsaved).toBe(1); // card 2's, not the saved one
    expect(t.snap().history.map((q) => q.card.id)).toEqual([1]);
    expect(t.snap().lastRating).toBe("hard");
  });

  it("reports answer errors and recovers with retry", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    t.api.fail.answer = true;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.sentence).toBe(errorSentence("Internal"));
    expect(t.snap().error?.unsaved).toBe(1);
    t.api.fail.answer = false;
    await t.session.start();
    await settle();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(1);
  });

  it("reports load errors", async () => {
    const t = setup(3);
    t.api.fail.queue = true;
    await t.session.start();
    expect(t.snap().phase).toBe("error");
  });

  // PASS-B A8: the study screen prints `error`, so it is never the core's own words.
  it("an error is the app's sentence for its kind; the raw one goes to the console", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup(3);
    const raw = new CommandError({ kind: "Db", message: "SQLITE_BUSY: database is locked" });
    t.api.queuedCards = () => Promise.reject(raw);
    await t.session.start();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.sentence).toBe(errorSentence("Db"));
    expect(t.snap().error?.raw).toEqual(raw.appError);
    expect(t.snap().error?.unsaved).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.any(String), raw);
  });

  it("an error without a kind gets the general sentence", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup(3);
    t.api.fail.queue = true;
    await t.session.start();
    expect(t.snap().error?.sentence).toBe(errorSentence("Internal"));
  });

  // PASS-C: Details shows these words, so they are never "[object Object]" or empty.
  it.each([
    ["a plain error", new Error("queue failed"), "queue failed"],
    ["an error without words", new TypeError(), "TypeError"],
    ["a string", "command not found", "command not found"],
    ["an object with a message", { message: "no such table" }, "no such table"],
    ["any other object", { code: 13 }, '{"code":13}'],
    ["an empty object", {}, "Unknown error"],
    ["nothing", undefined, "Unknown error"],
  ])("keeps the words of %s for Details", async (_, thrown, message) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup(3);
    t.api.queuedCards = vi.fn<StudyApi["queuedCards"]>().mockRejectedValue(thrown);
    await t.session.start();
    expect(t.snap().error?.raw).toEqual({ kind: "Internal", message });
  });

  it("a refused answer whose card can't be read again was not saved, and the read's error is shown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup(3);
    await t.session.start();
    await settle();
    t.api.answer = () =>
      Promise.reject(new CommandError({ kind: "Conflict", message: "card 1 was modified" }));
    t.api.queuedCards = () =>
      Promise.reject(new CommandError({ kind: "Db", message: "disk I/O error" }));
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap().error).toEqual({
      sentence: errorSentence("Db"),
      raw: { kind: "Db", message: "disk I/O error" },
      unsaved: 1,
    });
  });

  // STUDY-UNDO: Check Database or another window removed the card, and its grade was on its way.
  it("an answer to a card that is gone moves on to the next card: no grade, no error screen", async () => {
    const t = setup(3);
    await t.session.start();
    await settle();
    const answer = t.api.answer.bind(t.api);
    t.api.answer = (a) =>
      t.queue.some((c) => c.card.id === a.cardId)
        ? answer(a)
        : Promise.reject(new CommandError({ kind: "NotFound", message: "card 1 not found" }));
    t.queue.shift();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.snap()).toMatchObject({ phase: "question", error: null, history: [] });
    expect(t.snap().current?.queued.card.id).toBe(2);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([2]);
  });

  // The new one may have the same card, just as it was before the grade.
  describe("when another collection was opened meanwhile", () => {
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
    });

    it("an answer refused for it is not sent again, and nothing is read", async () => {
      const t = setup(3);
      const details = { reason: "anotherCollection" };
      const answer = vi
        .spyOn(t.api, "answer")
        .mockRejectedValueOnce(new CommandError({ kind: "Conflict", message: "x", details }));
      await t.session.start();
      await settle();
      const reads = t.calls.queuedCards;
      t.session.reveal();
      t.session.answer("good");
      await settle();
      expect(answer).toHaveBeenCalledOnce();
      expect(t.calls.queuedCards).toBe(reads);
    });

    it("a refused answer is not sent again once the window has heard of it", async () => {
      const t = setup(3);
      const answer = vi
        .spyOn(t.api, "answer")
        .mockRejectedValueOnce(
          new CommandError({ kind: "Conflict", message: "card 1 was modified" }),
        );
      await t.session.start();
      await settle();
      const real = t.api.queuedCards.bind(t.api);
      t.api.queuedCards = (limit) => {
        nextCollection();
        return real(limit);
      };
      t.session.reveal();
      t.session.answer("good");
      await settle();
      expect(answer).toHaveBeenCalledOnce();
    });

    it("an answer that waits behind another one is not sent", async () => {
      const t = setup(3);
      const real = t.api.answer.bind(t.api);
      let release: () => void = () => undefined;
      const answer = vi.spyOn(t.api, "answer").mockImplementationOnce(async (a) => {
        await new Promise<void>((resolve) => (release = resolve));
        return real(a);
      });
      await t.session.start();
      await settle();
      for (let i = 0; i < 2; i += 1) {
        t.session.reveal();
        t.session.answer("good");
        await settle();
      }
      nextCollection();
      release();
      await settle();
      expect(answer).toHaveBeenCalledOnce();
    });
  });

  it("a refresh that fails with no answer on its way claims no lost answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup(3);
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.api.fail.queue = true;
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("error");
    expect(t.snap().error?.unsaved).toBe(0);
    expect(t.snap().history).toHaveLength(1);
  });

  it("notifies subscribers and calls the answer hook", async () => {
    const f = fakeApi(3);
    const onAnswer = vi.fn();
    const session = new StudySession(f.api, { now: () => 0, onAnswer });
    const listener = vi.fn();
    const off = session.subscribe(listener);
    await session.start();
    await settle();
    session.reveal();
    session.answer("hard");
    expect(onAnswer).toHaveBeenCalledWith(1, "hard");
    expect(listener).toHaveBeenCalled();
    off();
  });

  it("refreshCurrent re-renders in place and keeps the answer side", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.session.reveal();
    const seq = t.snap().shownSeq;
    t.edited.set(1, "EDITED");
    await t.session.refreshCurrent();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().shownSeq).toBe(seq);
    expect(t.snap().current?.rendered.answerHtml).toContain("EDITED");
    expect(t.snap().slots[t.snap().active]?.rendered.answerHtml).toContain("EDITED");
    // Undo of the edit refreshes too.
    t.edited.delete(1);
    await t.session.refreshCurrent();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().current?.rendered.answerHtml).not.toContain("EDITED");
    expect(t.snap().current?.queued.card.id).toBe(1);
  });

  it("refreshCurrent changes nothing for a card that renders the same (no flash, no audio)", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.session.reveal();
    const before = t.snap();
    await t.session.refreshCurrent();
    expect(t.snap()).toBe(before);
    // Only the next card's note changed: the one on show keeps its very object.
    t.edited.set(2, "EDITED");
    await t.session.refreshCurrent();
    expect(t.snap().current).toBe(before.current);
    expect(t.snap().next?.rendered.answerHtml).toContain("EDITED");
  });
});

// §5.3 / §2.5: the next card's first frame must not wait for the queue refresh. The answer is
// written at once; reading the queue (counts, prefetch: more React commits and a card-frame load)
// waits until the next card has painted.
describe("StudySession waits for the next card's paint before refreshing the queue", () => {
  it("writes the answer at once, reads the queue only after the paint", async () => {
    const f = fakeApi(4);
    let painted: () => void = () => undefined;
    const paints: Promise<void>[] = [];
    const session = new StudySession(f.api, {
      now: () => 1_000_000,
      afterNextPaint: () => {
        const p = new Promise<void>((resolve) => {
          painted = resolve;
        });
        paints.push(p);
        return p;
      },
    });
    await session.start();
    await settle();
    const queueReads = f.calls.queuedCards;
    const renders = f.calls.render;
    session.reveal();
    session.answer("good");
    await settle();
    expect(session.getSnapshot().current?.queued.card.id).toBe(2);
    expect(f.answers).toHaveLength(1);
    expect(paints).toHaveLength(1);
    expect(f.calls.queuedCards, "queue read before the paint").toBe(queueReads);
    expect(f.calls.render, "prefetch rendered before the paint").toBe(renders);
    painted();
    await settle();
    expect(f.calls.queuedCards).toBe(queueReads + 1);
    expect(session.getSnapshot().next?.queued.card.id).toBe(3);
  });

  it("without the option nothing waits (tests, the gallery)", async () => {
    const t = setup(4);
    await t.session.start();
    await settle();
    const queueReads = t.calls.queuedCards;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.calls.queuedCards).toBe(queueReads + 1);
  });
});

describe("StudySession does not wait for the paint once the user acts again", () => {
  it("a reveal before the paint refreshes the queue at once, so a fast answer has its next card", async () => {
    const f = fakeApi(4);
    const session = new StudySession(f.api, {
      now: () => 1_000_000,
      // A paint that never comes: only the user's next key can end the wait.
      afterNextPaint: () => new Promise<void>(() => undefined),
    });
    await session.start();
    await settle();
    session.reveal();
    session.answer("good");
    await settle();
    const queueReads = f.calls.queuedCards;
    session.reveal();
    await settle();
    expect(f.calls.queuedCards).toBe(queueReads + 1);
    expect(session.getSnapshot().next?.queued.card.id).toBe(3);
    session.answer("good");
    await settle();
    expect(session.getSnapshot().phase).toBe("question");
    expect(session.getSnapshot().current?.queued.card.id).toBe(3);
    expect(f.answers).toHaveLength(2);
  });
});

// AW-REF-c1 r1: with no card shown there is no paint to wait for; waiting would leave the session
// on its loading state (no done screen) until a paint that may never come.
describe("StudySession does not wait for a paint when no card is shown", () => {
  it("after the last card is answered, the queue refresh runs at once and the session is done", async () => {
    const f = fakeApi(2);
    const session = new StudySession(f.api, {
      now: () => 1_000_000,
      afterNextPaint: () => new Promise<void>(() => undefined),
    });
    await session.start();
    await settle();
    session.reveal();
    session.answer("good"); // card 2 was prefetched: shown at once
    await settle();
    session.reveal(); // ends the wait for card 2's paint
    await settle();
    expect(session.getSnapshot().current?.queued.card.id).toBe(2);
    const queueReads = f.calls.queuedCards;
    session.reveal();
    session.answer("good"); // the last card: nothing prefetched, the session shows loading
    expect(session.getSnapshot().phase).toBe("loading");
    await settle();
    expect(f.calls.queuedCards).toBe(queueReads + 1);
    expect(session.getSnapshot().phase).toBe("done");
  });
});
