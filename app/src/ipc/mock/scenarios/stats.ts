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
import { NOW_SECS, TODAY } from "../fixtures";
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

// ---- Insights (P18.03): Card Map, trouble spots, per-card tally ----------------------------
// The three handlers are returned through a spread of a separate object so this file typechecks
// before `just bindings` adds them to `MockCommandHandlers`; once it does, tsc checks them.

type LastResult = "none" | "wrong" | "right";
type MapState = "active" | "suspended" | "buried";
const NEW_DUE_DAY = 2_147_483_647; // `i32::MAX`: new cards have no due day

/** Columnar, as the core returns it: every vector has `cardIds.length` entries. */
export interface MockDeckMap {
  deckId: number;
  cardIds: number[];
  right: number[];
  wrong: number[];
  lastResult: LastResult[];
  state: MapState[];
  dueDay: number[];
}

/** The deck id that serves the worst-case Card Map (50k cards, no revlog for the deck). */
export const WORST_CASE_DECK_ID = 999_999;
export const WORST_CASE_CARDS = 50_000;

/** Worst case: 50k cards, mixed states, and a long unbroken name in the trouble spots. */
export function worstCaseDeckMap(
  deckId = WORST_CASE_DECK_ID,
  cards = WORST_CASE_CARDS,
): MockDeckMap {
  const map: MockDeckMap = {
    deckId,
    cardIds: [],
    right: [],
    wrong: [],
    lastResult: [],
    state: [],
    dueDay: [],
  };
  let seed = 12_345; // small LCG: stable across runs, no Math.random
  const next = (n: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed % n;
  };
  for (let i = 0; i < cards; i++) {
    const isNew = next(10) === 0; // zero-revlog cards must render
    const right = isNew ? 0 : next(40);
    const wrong = isNew ? 0 : next(12);
    map.cardIds.push(1_700_000_000_000 + i);
    map.right.push(right);
    map.wrong.push(wrong);
    map.lastResult.push(right + wrong === 0 ? "none" : next(4) === 0 ? "wrong" : "right");
    const s = next(50);
    map.state.push(s === 0 ? "suspended" : s === 1 ? "buried" : "active");
    map.dueDay.push(isNew ? NEW_DUE_DAY : next(400) - 60);
  }
  return map;
}

const LONG = "Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(4);

export function worstCaseTroubleSpots() {
  const item = (i: number) => ({
    cardId: (1_700_000_000_000 + i) as number | null,
    label: `${LONG} ${String(i)}`,
    wrongRate: (0.95 - i * 0.01) as number | null,
    lapses: (40 - i) as number | null,
    search: `cid:${String(1_700_000_000_000 + i)}`,
  });
  const range = (n: number) => Array.from({ length: n }, (_, i) => item(i));
  return {
    leeches: range(10),
    hardestCards: range(10),
    hardestTags: range(5).map((it, i) => ({
      ...it,
      cardId: null,
      lapses: null,
      search: `deck:"${LONG}" tag:"${LONG}${String(i)}"`,
    })),
  };
}

function insightsHandlers(store: MockStore) {
  const subtree = (deckId: number): Set<number> => {
    const root = store.decks.find((d) => d.id === deckId);
    if (!root) return fail("NotFound", `deck ${String(deckId)} not found`);
    return new Set(
      store.decks
        .filter((d) => d.id === deckId || d.name.startsWith(`${root.name}::`))
        .map((d) => d.id),
    );
  };
  /** Counted answers per card (learning, review, relearning, cram), newest first. */
  const answers = (cardId: number) =>
    store.revlog
      .filter(
        (r) =>
          r.cardId === cardId &&
          r.buttonChosen >= 1 &&
          (r.reviewKind === "learning" ||
            r.reviewKind === "review" ||
            r.reviewKind === "relearning" ||
            r.reviewKind === "filtered"),
      )
      .sort((a, b) => b.id - a.id);
  const tally = (cardId: number) => {
    const rows = answers(cardId);
    const wrong = rows.filter((r) => r.buttonChosen === 1).length;
    const streak = rows.findIndex((r) => r.buttonChosen === 1);
    return { rows, wrong, right: rows.length - wrong, streak: streak < 0 ? rows.length : streak };
  };
  return {
    statsDeckMap: ({ deckId }: { deckId: number }): MockDeckMap => {
      if (deckId === WORST_CASE_DECK_ID) return worstCaseDeckMap();
      const ids = subtree(deckId);
      const map: MockDeckMap = { ...worstCaseDeckMap(deckId, 0) };
      const cards = store.cards
        .filter((c) => ids.has(c.originalDeckId || c.deckId))
        .sort((a, b) => a.id - b.id);
      for (const c of cards) {
        const t = tally(c.id);
        map.cardIds.push(c.id);
        map.right.push(t.right);
        map.wrong.push(t.wrong);
        const last = t.rows[0];
        map.lastResult.push(!last ? "none" : last.buttonChosen === 1 ? "wrong" : "right");
        map.state.push(
          c.queue === "suspended"
            ? "suspended"
            : c.queue === "schedBuried" || c.queue === "userBuried"
              ? "buried"
              : "active",
        );
        map.dueDay.push(c.queue === "new" ? NEW_DUE_DAY : c.due - TODAY);
      }
      return map;
    },
    statsTroubleSpots: ({ deckId }: { deckId: number }) => {
      if (deckId === WORST_CASE_DECK_ID) return worstCaseTroubleSpots();
      const ids = subtree(deckId);
      const items = store.cards
        .filter((c) => ids.has(c.originalDeckId || c.deckId))
        .map((c) => ({ c, t: tally(c.id) }))
        .filter(({ t }) => t.wrong > 0)
        .sort((a, b) => b.t.wrong / b.t.rows.length - a.t.wrong / a.t.rows.length)
        .slice(0, 10)
        .map(({ c, t }) => ({
          cardId: c.id as number | null,
          label: `Card ${String(c.id)}`,
          wrongRate: (t.wrong / t.rows.length) as number | null,
          lapses: c.lapses as number | null,
          search: `cid:${String(c.id)}`,
        }));
      return {
        leeches: items.filter((i) => (i.lapses ?? 0) >= 8),
        hardestCards: items,
        hardestTags: [],
      };
    },
    statsCardInsights: ({ cardId }: { cardId: number }) => {
      const card =
        store.cards.find((c) => c.id === cardId) ??
        fail("NotFound", `card ${String(cardId)} not found`);
      const t = tally(cardId);
      const last = t.rows[0];
      const lastResult: LastResult = !last ? "none" : last.buttonChosen === 1 ? "wrong" : "right";
      return {
        cardId,
        right: t.right,
        wrong: t.wrong,
        lastResult,
        lastAnsweredMs: last ? last.id : (null as number | null),
        rightStreak: t.streak,
        lapses: card.lapses,
        avgMs: t.rows.length
          ? Math.round(t.rows.reduce((n, r) => n + r.takenMillis, 0) / t.rows.length)
          : (null as number | null),
      };
    },
  };
}

export const statsScenario: Scenario = (store: MockStore) => ({
  ...insightsHandlers(store),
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
