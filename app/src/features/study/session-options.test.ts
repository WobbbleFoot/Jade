// STUDY-OPTIONS-LIVE: another window saves deck options (or undoes a change) while a session runs.
// The shown card gets its new states where it is, and no grade is lost or given twice.
import type { QueuedCard, QueuedCards } from "../../ipc/bindings";
import { errorSentence } from "../../i18n/errors";
import { CommandError } from "../../ipc/queries";
import { StudySession } from "./session";
import { fakeApi, fakeCard, withDeckOptions } from "./test-fixtures";

async function settle() {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
}

/** A promise and its resolver, to hold a call on its way. */
function gate() {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function setup(count = 3) {
  const f = withDeckOptions(fakeApi(count));
  const session = new StudySession(f.api, { now: () => 1_000_000 });
  await session.start();
  await settle();
  const snap = () => session.getSnapshot();
  return {
    ...f,
    session,
    snap,
    good: () => {
      session.reveal();
      session.answer("good");
    },
    /** The interval on Good, in days. */
    goodDays: () => (snap().current?.queued.buttonIntervalsSecs[2] ?? 0) / 86_400,
  };
}

/** Holds the next queue read, which has then read the queue as it was before `open`. */
function holdNextRead(api: Awaited<ReturnType<typeof setup>>["api"]) {
  const read = api.queuedCards.bind(api);
  const g = gate();
  api.queuedCards = async (limit): Promise<QueuedCards> => {
    api.queuedCards = read;
    const old = await read(limit);
    await g.wait;
    return old;
  };
  return g.open;
}

describe("StudySession.refreshQueue", () => {
  it("options saved after Show Answer: the answer stays, with the new intervals, and Good is taken once", async () => {
    const t = await setup();
    t.session.reveal();
    const before = t.snap();
    t.save(20);
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().shownSeq).toBe(before.shownSeq);
    // The same render and slot: the frame is not loaded again, so its audio does not restart.
    expect(t.snap().current?.rendered).toBe(before.current?.rendered);
    expect(t.snap().slots[t.snap().active]).toBe(before.slots[before.active]);
    expect(t.goodDays()).toBe(20);
    t.session.answer("good");
    await settle();
    expect(t.sent).toHaveLength(1);
    expect(t.answers.map((a) => [a.cardId, a.newState])).toEqual([[1, t.goodIn(20)]]);
    expect(t.snap().phase).toBe("question");
    expect(t.snap().history).toHaveLength(1);
  });

  it("the prefetched card gets the new states too", async () => {
    const t = await setup();
    t.save(20);
    await t.session.refreshQueue();
    t.good();
    t.good();
    await settle();
    expect(t.sent).toHaveLength(2);
    expect(t.answers.map((a) => a.newState)).toEqual([t.goodIn(20), t.goodIn(20)]);
  });

  it("an answer on its way is written first, once; the next card then has the new states", async () => {
    const t = await setup();
    const answer = t.api.answer.bind(t.api);
    const g = gate();
    t.api.answer = async (a) => {
      const written = await answer(a);
      await g.wait;
      return written;
    };
    t.good();
    await settle();
    t.save(20);
    void t.session.refreshQueue();
    await settle();
    g.open();
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([1]);
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.goodDays()).toBe(20);
    expect(t.snap().history).toHaveLength(1);
    expect(t.snap().counts.review).toBe(2);
  });

  it("a grade given while the queue is read is written once", async () => {
    const t = await setup();
    t.session.reveal();
    t.save(20);
    const open = holdNextRead(t.api);
    void t.session.refreshQueue();
    await settle();
    t.session.answer("good");
    open();
    await settle();
    expect(t.answers.map((a) => [a.cardId, a.newState])).toEqual([[1, t.goodIn(20)]]);
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.goodDays()).toBe(20);
    expect(t.snap().history).toHaveLength(1);
  });

  it("several saves in quick succession: the last one shows", async () => {
    const t = await setup();
    t.session.reveal();
    t.save(20);
    const open = holdNextRead(t.api);
    void t.session.refreshQueue();
    await settle();
    t.save(30);
    void t.session.refreshQueue();
    t.save(40);
    void t.session.refreshQueue();
    open();
    await settle();
    expect(t.goodDays()).toBe(40);
    expect(t.snap().phase).toBe("answer");
  });

  it("a save while the session starts: the last state wins, on the shown and the next card", async () => {
    const t = await setup();
    const open = holdNextRead(t.api);
    void t.session.start();
    await settle();
    t.save(20);
    void t.session.refreshQueue();
    open();
    await settle();
    expect(t.goodDays()).toBe(20);
    expect(t.snap().next?.queued.states.good).toEqual(t.goodIn(20));
  });

  // STUDY-JOIN: the options Study acts on (audio, timer) come with the queue, in one path.
  it("options saved while the session starts don't hold its first card back", async () => {
    const f = withDeckOptions(fakeApi(3));
    const session = new StudySession(f.api, { now: () => 1_000_000 });
    const read = f.api.deckOptions?.bind(f.api);
    if (!read) throw new Error("no options");
    const [first, again] = [gate(), gate()];
    let reads = 0;
    f.api.deckOptions = async (deckId) => {
      reads += 1;
      const options = await read(deckId);
      await (reads === 1 ? first : again).wait;
      return options;
    };
    void session.start();
    await settle();
    f.deckOptions.set(1, { showTimer: true });
    void session.refreshQueue();
    first.open();
    await settle();
    // Shown with what was read; the new options follow, in place.
    expect(session.getSnapshot().phase).toBe("question");
    expect(session.getSnapshot().current?.options.showTimer).toBe(false);
    again.open();
    await settle();
    expect(session.getSnapshot().current?.options.showTimer).toBe(true);
    expect(session.getSnapshot().shownSeq).toBe(1);
  });

  it("the deck's study options come along, on the shown and the next card, with the side kept", async () => {
    const t = await setup();
    t.session.reveal();
    const before = t.snap();
    const [queues, options] = [t.calls.queuedCards, t.optionReads.length];
    t.deckOptions.set(1, { showTimer: true });
    await t.session.refreshQueue();
    const after = t.snap();
    expect(after).toMatchObject({ phase: "answer", shownSeq: before.shownSeq });
    expect(after.current?.options.showTimer).toBe(true);
    expect(after.slots[after.active]?.options.showTimer).toBe(true);
    expect(after.slots[after.active]?.rendered).toBe(before.current?.rendered);
    expect(after.next?.options.showTimer).toBe(true);
    // One read of the queue; the options once per card held.
    expect(t.calls.queuedCards).toBe(queues + 1);
    expect(t.optionReads).toHaveLength(options + 2);
  });

  it("options saved while an answer is on its way reach the card it brings up, and it counts once", async () => {
    const t = await setup();
    const answer = t.api.answer.bind(t.api);
    const g = gate();
    t.api.answer = async (a) => {
      const written = await answer(a);
      await g.wait;
      return written;
    };
    t.good();
    t.deckOptions.set(1, { showTimer: true });
    void t.session.refreshQueue();
    // Answered again before anything came back: the refresh leaves the reading to that answer.
    t.good();
    g.open();
    await settle();
    expect(t.answers.map((a) => a.cardId)).toEqual([1, 2]);
    expect(t.snap().history).toHaveLength(2);
    expect(t.snap().current?.queued.card.id).toBe(3);
    expect(t.snap().current?.options.showTimer).toBe(true);
  });

  it("a prefetched card with old options is prepared again after the answer", async () => {
    const t = await setup(4);
    const g = gate();
    const read = t.api.queuedCards.bind(t.api);
    t.api.queuedCards = async (limit) => {
      await g.wait;
      return read(limit);
    };
    void t.session.refreshQueue();
    await settle();
    t.deckOptions.set(1, { disableAutoplay: true });
    t.good();
    g.open();
    await settle();
    expect(t.snap().current).toMatchObject({
      queued: { card: { id: 2 } },
      options: { disableAutoplay: true },
    });
    expect(t.snap().next?.options.disableAutoplay).toBe(true);
  });

  it("options that can't be read again stay as they were", async () => {
    const t = await setup();
    t.deckOptions.set(1, { showTimer: true });
    await t.session.refreshQueue();
    t.api.deckOptions = () => Promise.reject(new Error("no"));
    await t.session.refreshQueue();
    expect(t.snap().current?.options.showTimer).toBe(true);
  });

  it("a restart after the change makes the refresh unnecessary", async () => {
    const t = await setup();
    const reads = t.calls.queuedCards;
    void t.session.refreshQueue();
    await t.session.start();
    await settle();
    expect(t.calls.queuedCards).toBe(reads + 1);
    expect(t.snap().phase).toBe("question");
  });

  it("a shown card that left the queue gives way to the head; an empty queue ends the session", async () => {
    const t = await setup();
    t.session.reveal();
    t.queue.shift();
    await t.session.refreshQueue();
    expect(t.snap().current?.queued.card.id).toBe(2);
    expect(t.snap().phase).toBe("question");
    t.queue.length = 0;
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("done");
    expect(t.sent).toHaveLength(0);
  });

  it("keeps the history and drops the undo chip's answer: it is no longer the last change", async () => {
    const t = await setup();
    t.good();
    await settle();
    expect(t.snap().lastRating).toBe("good");
    await t.session.refreshQueue();
    expect(t.snap().lastRating).toBeNull();
    expect(t.snap().history).toHaveLength(1);
  });

  it("a finished session goes on with new cards, and stays finished without any", async () => {
    const t = await setup(1);
    t.good();
    await settle();
    expect(t.snap().phase).toBe("done");
    const phases = new Set<string>();
    t.session.subscribe(() => phases.add(t.snap().phase));
    await t.session.refreshQueue();
    // Never through `loading`: the end screen is not taken down and built again.
    expect([...phases]).toEqual(["done"]);
    t.queue.push(fakeCard(9, "new"));
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(9);
    expect(t.snap().history).toHaveLength(1);
  });

  it("leaves the error screen to Retry, and a failed read shows it", async () => {
    const t = await setup();
    t.api.fail.queue = true;
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("error");
    t.api.fail.queue = false;
    await t.session.refreshQueue();
    expect(t.snap().phase).toBe("error");
    await t.session.start();
    expect(t.snap().phase).toBe("question");
  });
});

describe("StudySession: an answer with states from before the options were saved", () => {
  it("is refused by the core and sent once more with the card's states now", async () => {
    const t = await setup();
    t.save(20); // the change's event is not here yet
    t.good();
    await settle();
    expect(t.sent).toHaveLength(2);
    expect(t.answers.map((a) => [a.cardId, a.rating, a.newState])).toEqual([
      [1, "good", t.goodIn(20)],
    ]);
    expect(t.snap().phase).toBe("question");
    expect(t.snap().history).toHaveLength(1);
  });

  it("is not sent again when the card was answered elsewhere: the session restarts from the head", async () => {
    const t = await setup();
    t.save(20);
    const [head] = t.queue;
    if (head) t.queue[0] = { ...head, card: { ...head.card, reps: head.card.reps + 1 } };
    t.good();
    await settle();
    expect(t.sent).toHaveLength(1);
    expect(t.answers).toHaveLength(0);
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(1);
    expect(t.goodDays()).toBe(20);
    expect(t.snap().history).toHaveLength(0);
    expect(t.snap().lastRating).toBeNull();
  });

  it.each([
    ["another card is ahead of it", (q: QueuedCard[]) => q.unshift(fakeCard(9, "new")), 9],
    ["it left the queue", (q: QueuedCard[]) => q.shift(), 2],
  ])("is not sent again when %s: the session restarts from the head", async (_, change, head) => {
    const t = await setup();
    t.save(20);
    change(t.queue);
    t.good();
    await settle();
    expect(t.sent).toHaveLength(1);
    expect(t.answers).toHaveLength(0);
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(head);
    expect(t.snap().history).toHaveLength(0);
  });

  it("a card that conflicts forever: one restart, then the error, no loop", async () => {
    const t = await setup();
    const answer = vi.fn(() =>
      Promise.reject(new CommandError({ kind: "Conflict", message: "card 1 was modified" })),
    );
    t.api.answer = answer;
    t.good();
    await settle();
    // Sent, sent once more with the states read again, then the restart.
    expect(answer).toHaveBeenCalledTimes(2);
    expect(t.snap().phase).toBe("question");
    expect(t.snap().current?.queued.card.id).toBe(1);
    t.good();
    await settle();
    expect(answer).toHaveBeenCalledTimes(4);
    expect(t.snap().phase).toBe("error");
    // Not "That clashes with something that already exists": there is no name to change here.
    expect(t.snap().error?.sentence).toBe(errorSentence("Internal"));
    expect(t.snap().error?.raw).toEqual({ kind: "Conflict", message: "card 1 was modified" });
    expect(t.snap().error?.unsaved).toBe(2); // the grade before the restart, and this one
    const reads = t.calls.queuedCards;
    await settle();
    expect(answer).toHaveBeenCalledTimes(4);
    expect(t.calls.queuedCards).toBe(reads);
    expect(t.snap().history).toHaveLength(0);
  });
});
