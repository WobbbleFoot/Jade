/**
 * Mock overrides for the `study` feature. Owner: ui-study.
 * Typical commands: studyQueuedCards, studyCounts, schedulerAnswerCard, schedulerStates, renderCard, renderCompareAnswer, scheduler bury, suspend, flag. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * Reviewer loop (P11.04): Again puts the card into intraday learning (it comes back after the
 * other due cards, kind "learning", with learning-step intervals); other ratings remove it from
 * today's queue. Counts follow the queue, so the reviewer's counts and underline are realistic.
 */
import type { Card, QueuedCard, QueueCounts } from "../../bindings";
import { fail, type MockStore, op } from "../base";
import { statesFor, TODAY } from "../fixtures";
import type { Scenario } from "./types";

const DAY = 86_400;

function deckIds(store: MockStore): number[] {
  const deck = store.decks.find((d) => d.id === store.currentDeckId);
  if (!deck) return [];
  return store.decks
    .filter((d) => d.name === deck.name || d.name.startsWith(`${deck.name}::`))
    .map((d) => d.id);
}

function secsOf(state: QueuedCard["states"]["good"]): number {
  if (!state.normal) return 0;
  const n = state.normal;
  if (n.review) return n.review.scheduledDays * DAY;
  if (n.learning) return n.learning.scheduledSecs;
  if (n.relearning) return n.relearning.learning.scheduledSecs;
  return 0;
}

function toQueued(card: Card, learning: boolean): QueuedCard {
  const states = statesFor(card);
  return {
    card,
    kind: learning ? "learning" : card.queue === "new" ? "new" : "review",
    states,
    buttonIntervalsSecs: [
      secsOf(states.again),
      secsOf(states.hard),
      secsOf(states.good),
      secsOf(states.easy),
    ],
  };
}

export const studyScenario: Scenario = (store) => {
  /** Cards answered Again this session, in the order they come back. */
  const learning: number[] = [];

  const queue = (): QueuedCard[] => {
    const ids = deckIds(store);
    const due = store.cards.filter(
      (c) =>
        ids.includes(c.deckId) &&
        !learning.includes(c.id) &&
        (c.queue === "new" || (c.queue === "review" && c.due <= TODAY)),
    );
    const back = learning
      .map((id) => store.cards.find((c) => c.id === id))
      .filter((c): c is Card => c !== undefined);
    return [
      ...due.filter((c) => c.queue === "review").map((c) => toQueued(c, false)),
      ...due.filter((c) => c.queue === "new").map((c) => toQueued(c, false)),
      ...back.map((c) => toQueued(c, true)),
    ];
  };

  const counts = (cards: QueuedCard[]): QueueCounts => ({
    new: cards.filter((c) => c.kind === "new").length,
    learning: cards.filter((c) => c.kind === "learning").length,
    review: cards.filter((c) => c.kind === "review").length,
  });

  return {
    studyQueuedCards: ({ fetchLimit }) => {
      const cards = queue();
      return { cards: cards.slice(0, fetchLimit), counts: counts(cards) };
    },
    studyCounts: () => counts(queue()),
    schedulerAnswerCard: ({ answer }) => {
      const card = store.cards.find((c) => c.id === answer.cardId);
      if (!card) return fail("NotFound", "card not found");
      const at = learning.indexOf(card.id);
      if (at >= 0) learning.splice(at, 1);
      card.reps += 1;
      if (answer.rating === "again") {
        card.lapses += card.ctype === "review" ? 1 : 0;
        learning.push(card.id);
      } else {
        card.queue = "review";
        card.ctype = "review";
        card.due = TODAY + Math.max(1, Math.round(secsOf(answer.newState) / DAY));
      }
      return op(store, "answerCard", { leeched: false }, "cards", "studyQueues", "browserTable");
    },
  };
};
