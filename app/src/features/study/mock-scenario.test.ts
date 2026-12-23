// The study mock scenario drives a realistic reviewer loop over the shared mock store.
import { buildMockHandlers } from "../../ipc/mock/install";
import { mockTypedAnswer } from "../../ipc/mock/scenarios/study";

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

// STUDY-WIRE: the mock's comparison has the core's shape, so the screens built on it are realistic.
describe("mock typed answer", () => {
  const answer = (expected: string, nc = false) =>
    `<code id="typeans" data-expected="${expected}"${nc ? " data-nc" : ""}></code>`;

  it.each([
    ["perro", "perro", false, [{ good: "perro" }]],
    ["perro", "", false, [{ missed: "perro" }]],
    ["mañana", "manana", true, [{ good: "mañana" }]],
    ["mariposa", "maripsa", false, [{ good: "marip" }, { missed: "o" }, { good: "sa" }]],
    ["casa", "cana", false, [{ good: "ca" }, { bad: "n" }, { missed: "s" }, { good: "a" }]],
  ])("%s, typed %j (nc %s)", (expected, typed, nc, tokens) => {
    expect(mockTypedAnswer(answer(expected, nc), typed).tokens).toEqual(tokens);
  });

  it("shows a dash per missing letter and escapes both texts", () => {
    const { html } = mockTypedAnswer(answer("a&lt;b"), "a");
    expect(html).toBe(
      '<code id="typeans"><span class="typeGood">a</span><span class="typeMissed">--</span>' +
        '<br><span id="typearrow">&darr;</span><br>' +
        '<span class="typeGood">a</span><span class="typeMissed">&lt;b</span></code>',
    );
  });
});
