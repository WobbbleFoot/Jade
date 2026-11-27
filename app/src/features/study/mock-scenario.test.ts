// The study mock scenario drives a realistic reviewer loop over the shared mock store.
import { buildMockHandlers } from "../../ipc/mock/install";

describe("study mock scenario", () => {
  it("Again moves a card to learning; Good removes it from today's queue", async () => {
    const { handlers, store } = buildMockHandlers("typical");
    const due = store.cards.find((c) => c.queue === "review" || c.queue === "new");
    if (due) store.currentDeckId = due.deckId;
    const first = await handlers.studyQueuedCards({
      scope: "currentDeck",
      fetchLimit: 3,
      intradayLearningOnly: false,
    });
    const head = first.cards[0];
    if (!head) throw new Error("typical dataset has due cards");
    const total = first.counts.new + first.counts.review;
    expect(first.counts.learning).toBe(0);
    expect(head.buttonIntervalsSecs.every((s) => s > 0)).toBe(true);

    const answer = (rating: "again" | "good", card = head) =>
      handlers.schedulerAnswerCard({
        answer: {
          cardId: card.card.id,
          currentState: card.states.current,
          newState: card.states[rating],
          rating,
          answeredAt: 0,
          millisecondsTaken: 1000,
          customData: null,
        },
      });

    await answer("again");
    const second = await handlers.studyCounts({ scope: "currentDeck" });
    expect(second.learning).toBe(1);
    expect(second.new + second.review).toBe(total - 1);

    await answer("good");
    const third = await handlers.studyCounts({ scope: "currentDeck" });
    expect(third.learning).toBe(0);
    expect(third.new + third.review).toBe(total - 1);
  });
});
