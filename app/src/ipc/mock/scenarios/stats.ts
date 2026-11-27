/**
 * Mock overrides for the `stats` feature. Owner: ui-study.
 * Typical commands: statsGraphs, statsCard. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * P11.18: `statsCard` returns a coherent history (learning steps in seconds, growing review
 * intervals, one lapse and relearning) instead of the base's random revlog, so Card Info's
 * interval chart and review table look like a real card.
 */
import type { RevlogEntry } from "../../bindings";
import { fail, type MockStore } from "../base";
import { NOW_SECS } from "../fixtures";
import type { Scenario } from "./types";

const DAY = 86_400;

/** [kind, button, interval (days > 0, secs < 0), difficulty-ish ease permille, ms] */
type Step = [RevlogEntry["reviewKind"], number, number, number, number];

const HISTORY: readonly Step[] = [
  ["learning", 1, -60, 2500, 9400],
  ["learning", 3, -600, 2500, 6100],
  ["learning", 3, 1, 2500, 4800],
  ["review", 3, 3, 2500, 5200],
  ["review", 3, 8, 2500, 3900],
  ["review", 4, 21, 2650, 2700],
  ["review", 1, -600, 2450, 12_800],
  ["relearning", 3, 4, 2450, 7300],
  ["review", 3, 11, 2450, 4100],
  ["review", 3, 27, 2450, 3300],
];

function history(cardId: number, reps: number): RevlogEntry[] {
  const steps = HISTORY.slice(0, Math.min(reps, HISTORY.length));
  // Walk back from today so the last review is the latest.
  let at = NOW_SECS - DAY;
  const out: RevlogEntry[] = [];
  for (const [i, step] of [...steps.entries()].reverse()) {
    const [reviewKind, buttonChosen, interval, easeFactor, takenMillis] = step;
    const prev = steps[i - 1];
    out.push({
      id: at * 1000,
      cardId,
      usn: -1,
      buttonChosen,
      interval,
      lastInterval: prev ? prev[2] : 0,
      easeFactor,
      takenMillis,
      reviewKind,
    });
    const gap = prev && prev[2] > 0 ? prev[2] * DAY : 600;
    at -= gap;
  }
  return out; // newest first
}

export const statsScenario: Scenario = (store: MockStore) => ({
  statsCard: ({ cardId }) => {
    const card =
      store.cards.find((c) => c.id === cardId) ??
      fail("NotFound", `card ${String(cardId)} not found`);
    const note = store.notes.find((n) => n.id === card.noteId);
    const notetype = store.notetypes.find((n) => n.id === note?.notetypeId);
    const deck = store.decks.find((d) => d.id === card.deckId);
    const isNew = card.queue === "new";
    const revlog = isNew ? [] : history(cardId, Math.max(card.reps, 3));
    const total = revlog.reduce((n, r) => n + r.takenMillis, 0);
    return {
      cardId,
      noteId: card.noteId,
      deck: deck?.name ?? "Default",
      notetype: notetype?.name ?? "Basic",
      template: notetype?.templates[card.templateIdx]?.name ?? "Card 1",
      added: Math.floor(card.noteId / 1000),
      firstReview: revlog.at(-1) ? Math.floor((revlog.at(-1)?.id ?? 0) / 1000) : null,
      latestReview: revlog[0] ? Math.floor(revlog[0].id / 1000) : null,
      dueDate: isNew ? null : NOW_SECS + Math.max(1, card.interval) * DAY,
      duePosition: isNew ? card.due : null,
      intervalDays: isNew ? 0 : Math.max(1, card.interval),
      ease: isNew ? 0 : card.easeFactor,
      reviews: revlog.length,
      lapses: revlog.filter((r) => r.reviewKind === "review" && r.buttonChosen === 1).length,
      averageMillis: revlog.length ? Math.round(total / revlog.length) : 0,
      totalMillis: total,
      memoryState: isNew ? null : { stability: Math.max(1, card.interval) * 1.4, difficulty: 5.6 },
      retrievability: isNew ? null : 0.93,
      desiredRetention: 0.9,
      customData: "",
      revlog,
    };
  },
});
