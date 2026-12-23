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

// STUDY-WIRE: the Typing deck's wrong answers are the core's own output, copied from its tests.
describe("typed answers in the mock (?typeAnswer=1)", () => {
  it.each([
    ["wrong", "y ahora qe vamosa hacer", 9, "vamos</span><span class=typeMissed>-</span>"],
    ["right", "¿Y ahora qué vamos a hacer?", 1, "<span class=typeGood>¿Y ahora qué"],
    ["empty", "", 1, "<code id=typeans>¿Y ahora qué vamos a hacer?</code>"],
  ])("%s", async (_name, typed, tokens, html) => {
    vi.stubGlobal("location", { search: "?typeAnswer=1" });
    try {
      const { handlers, store } = buildMockHandlers("typical");
      const card = store.cards.find((c) => c.deckId === store.currentDeckId);
      const rendered = await handlers.renderCard({
        cardId: card?.id ?? 0,
        options: { browser: false, partial: false },
      });
      expect(rendered.questionHtml).toContain('id="typeans"');
      const out = await handlers.renderTypedAnswer({ answerHtml: rendered.answerHtml, typed });
      expect(out.tokens).toHaveLength(tokens);
      expect(out.html).toContain(html);
      expect(out.html).not.toContain("data-expected");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
