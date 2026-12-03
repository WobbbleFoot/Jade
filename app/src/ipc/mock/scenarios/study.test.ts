// The study mock follows the core's answerable rule (CCR-STUDY-ANSWERABLE; Anki `pop_entry`,
// scheduler/queue/mod.rs:164-177): learning cards and the head of the main queue are answerable,
// main-queue cards further down are not, whatever the fetch limit.
import type { QueuedCard } from "../../bindings";
import { buildMockHandlers } from "../install";

function setup() {
  const { handlers, store } = buildMockHandlers("typical");
  // The deck with the most cards: the typical dataset has several due there.
  const sizes = new Map<number, number>();
  for (const c of store.cards) sizes.set(c.deckId, (sizes.get(c.deckId) ?? 0) + 1);
  const [deck] = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (deck !== undefined) store.currentDeckId = deck;
  const fetch = (fetchLimit: number) =>
    handlers.studyQueuedCards({ scope: "currentDeck", fetchLimit, intradayLearningOnly: false });
  return { handlers, store, fetch };
}

const flags = (cards: QueuedCard[]) => cards.map((c) => [c.card.id, c.answerable] as const);

type Handlers = ReturnType<typeof buildMockHandlers>["handlers"];

/** Answers card `id` from its current state (a mock handler throws a plain AppError). */
function answer(handlers: Handlers, id: number, rating: "again" | "good", answeredAt: number) {
  const states = handlers.schedulerStates({ cardId: id }) as QueuedCard["states"];
  return handlers.schedulerAnswerCard({
    answer: {
      cardId: id,
      currentState: states.current,
      newState: states[rating],
      rating,
      answeredAt,
      millisecondsTaken: 1000,
      customData: null,
    },
  });
}

/** What `fn` throws, or `undefined`. */
function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("study mock answerable rule (CCR-STUDY-ANSWERABLE)", () => {
  it("marks learning cards and the main head answerable, lower main cards not", async () => {
    const { handlers, fetch } = setup();
    const first = await fetch(100);
    const head = first.cards[0];
    if (!head || first.cards.length < 4) throw new Error("typical dataset has due cards");
    await handlers.schedulerAnswerCard({
      answer: {
        cardId: head.card.id,
        currentState: head.states.current,
        newState: head.states.again,
        rating: "again",
        answeredAt: 0,
        millisecondsTaken: 1000,
        customData: null,
      },
    });

    const after = await fetch(100);
    const main = after.cards.filter((c) => c.kind !== "learning");
    const learning = after.cards.filter((c) => c.kind === "learning");
    expect(learning.map((c) => c.card.id)).toEqual([head.card.id]);
    expect(main.map((c) => c.answerable)).toEqual([true, ...main.slice(1).map(() => false)]);
    expect(learning.every((c) => c.answerable)).toBe(true);
  });

  it("refuses a lower main card and a card that is not queued, changing nothing", async () => {
    const { handlers, store, fetch } = setup();
    const before = await fetch(100);
    // Any card of the store that this deck's queue does not hold.
    const lower = before.cards[1];
    const stranger = store.cards.find((c) => !before.cards.some((q) => q.card.id === c.id));
    if (!lower || !stranger) throw new Error("typical dataset has due and other cards");
    const snapshot = structuredClone(store.cards);
    for (const card of [lower.card, stranger]) {
      expect(thrown(() => answer(handlers, card.id, "good", 0))).toEqual({
        kind: "InvalidInput",
        message: "not at top of queue",
      });
    }
    expect(store.cards).toEqual(snapshot);
    expect(await fetch(100)).toEqual(before);
  });

  // Anki `iter()` (queue/mod.rs:146-151): learning due by the cutoff (the last answer's time)
  // comes before the main queue; learning due later comes after it.
  it("orders learning due by the cutoff first and learning ahead last", async () => {
    const { handlers, fetch } = setup();
    const head = (await fetch(1)).cards[0];
    if (!head) throw new Error("typical dataset has due cards");
    const t = 1_800_000_000;
    await answer(handlers, head.card.id, "again", t * 1000);
    const ahead = await fetch(100);
    expect(ahead.cards.at(-1)?.card.id).toBe(head.card.id);
    expect(ahead.cards[0]?.card.id).not.toBe(head.card.id);

    const next = ahead.cards[0];
    if (!next) throw new Error("typical dataset has several due cards");
    await answer(handlers, next.card.id, "good", (t + 3600) * 1000);
    const now = await fetch(100);
    expect(now.cards[0]?.card.id).toBe(head.card.id);
    expect(now.cards[0]?.kind).toBe("learning");
  });

  // The reference builds one queue set for the current deck (`get_queues`, queue/mod.rs:244-251):
  // a learning card of another deck has no entry in it, even when it is due.
  it("keeps another deck's learning card out of this deck's queue", async () => {
    const { handlers, store, fetch } = setup();
    const home = store.currentDeckId;
    const head = (await fetch(1)).cards[0];
    if (!head) throw new Error("typical dataset has due cards");
    const t = 1_800_000_000;
    await answer(handlers, head.card.id, "again", t * 1000);

    // Spanish (1004) has its own due cards; answering its head moves the cutoff past the
    // learning card's due time, so an unfiltered list would put it first here.
    store.currentDeckId = 1004;
    const spanish = (await fetch(1)).cards[0];
    if (!spanish) throw new Error("typical dataset has due Spanish cards");
    await answer(handlers, spanish.card.id, "good", (t + 3600) * 1000);
    const other = await fetch(100);
    expect(other.cards.map((c) => c.card.id)).not.toContain(head.card.id);
    expect(other.counts.learning).toBe(0);

    store.currentDeckId = home;
    const back = await fetch(100);
    expect(back.cards[0]?.card.id).toBe(head.card.id);
    expect(back.cards[0]?.kind).toBe("learning");
  });

  it("does not depend on the fetch limit", async () => {
    const { fetch } = setup();
    const full = flags((await fetch(100)).cards);
    for (const limit of [1, 2, 3]) {
      expect(flags((await fetch(limit)).cards)).toEqual(full.slice(0, limit));
    }
  });
});
