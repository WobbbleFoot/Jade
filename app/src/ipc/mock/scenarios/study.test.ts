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
  return { handlers, fetch };
}

const flags = (cards: QueuedCard[]) => cards.map((c) => [c.card.id, c.answerable] as const);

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

  it("does not depend on the fetch limit", async () => {
    const { fetch } = setup();
    const full = flags((await fetch(100)).cards);
    for (const limit of [1, 2, 3]) {
      expect(flags((await fetch(limit)).cards)).toEqual(full.slice(0, limit));
    }
  });
});
