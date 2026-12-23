/**
 * Mock overrides for the `stats` feature. Owner: ui-study.
 * Typical commands: statsGraphs, statsCard. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * P11.18: `statsCard` returns a coherent history (learning steps in seconds, growing review
 * intervals, one lapse and relearning) instead of the base's random revlog, so Card Info's
 * interval chart and review table look like a real card.
 */
import type {
  DailySeries,
  DeckInsights,
  InsightsNode,
  InsightsPeriod,
  InsightsTree,
  RevlogEntry,
  TroubleSpots,
} from "../../bindings";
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
    // Mid bits: the low bits of this LCG repeat with a short period (a 1-in-4 draw never came up).
    return (seed >>> 8) % n;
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
  // Whatever the draws gave, a deck of a dozen or more shows every tile kind near the start:
  // wrong last time, suspended, buried and never answered (right comes up everywhere).
  if (cards >= 12) {
    const set = (i: number, right: number, wrong: number, last: LastResult, state: MapState) => {
      map.right[i] = right;
      map.wrong[i] = wrong;
      map.lastResult[i] = last;
      map.state[i] = state;
      map.dueDay[i] = right + wrong === 0 ? NEW_DUE_DAY : 3;
    };
    set(4, 2, 5, "wrong", "active");
    set(5, 6, 1, "right", "suspended");
    set(6, 1, 3, "wrong", "buried");
    set(7, 0, 0, "none", "active");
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
          cardId: c.id,
          label: `Card ${String(c.id)}`,
          wrongRate: t.wrong / t.rows.length,
          lapses: c.lapses,
          search: `cid:${String(c.id)}`,
        }));
      return {
        leeches: items.filter((i) => i.lapses >= 8),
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

// ---- Insights Dashboard tree (P18.05a) ------------------------------------------------------

const hash = (i: number, salt: number) => ((i * 9301 + salt * 49297) % 233280) / 233280;

/** One deterministic Dashboard row; `i` seeds every figure. Some rows are sparse on purpose. */
function treeNode(
  i: number,
  fullName: string,
  parentId: number | null,
  depth: number,
  cardCount: number,
  period: InsightsPeriod,
): InsightsNode {
  const days = period === "week" ? 7 : 30;
  const sparse = cardCount === 0 || i % 11 === 5;
  const current = sparse ? null : 0.78 + hash(i, 1) * 0.2;
  const previous = sparse ? null : 0.78 + hash(i, 2) * 0.2;
  const target = i % 7 === 3 ? null : 0.9;
  return {
    deckId: 10_000 + i,
    name: fullName.split("::").at(-1) ?? fullName,
    fullName,
    parentId,
    depth,
    cardCount,
    retention: {
      current,
      previous,
      deltaPp: current !== null && previous !== null ? (current - previous) * 100 : null,
      target,
      targetIsMixed: i % 13 === 4,
      reviewsCurrent: sparse ? 0 : Math.round(hash(i, 3) * 900),
      reviewsPrevious: sparse ? 0 : Math.round(hash(i, 4) * 900),
    },
    mastery: sparse ? null : hash(i, 5),
    dueToday: Math.round(hash(i, 6) * Math.min(cardCount, 400)),
    overdue: i % 4 === 0 ? Math.round(hash(i, 7) * 60) : 0,
    forecast7: Math.round(hash(i, 8) * Math.min(cardCount, 2000)),
    estMinutesToday: null,
    avgSecs: sparse ? null : 3 + hash(i, 9) * 14,
    timeTodayMs: Math.round(hash(i, 10) * 2_400_000),
    timeTotalMs: Math.round(hash(i, 11) * 900_000_000),
    activeDays: Math.round(hash(i, 12) * days),
    activeDaysPrevious: Math.round(hash(i, 13) * days),
  };
}

/** The mock store's own decks, with figures (the realistic dataset behind the mock IPC). */
function storeInsightsTree(store: MockStore, period: InsightsPeriod): InsightsTree {
  // Sorted by full name, a parent always precedes its children.
  const decks = store.decks
    .filter((d) => !("filtered" in d.kind))
    .sort((a, b) => a.name.localeCompare(b.name));
  const idOf = new Map(decks.map((d) => [d.name, d.id]));
  const nodes = decks.map((d, i) => {
    const cut = d.name.lastIndexOf("::");
    const parentId = cut < 0 ? null : (idOf.get(d.name.slice(0, cut)) ?? null);
    const inside = new Set(
      decks.filter((x) => x.id === d.id || x.name.startsWith(`${d.name}::`)).map((x) => x.id),
    );
    const count = store.cards.filter((c) => inside.has(c.deckId)).length;
    const node = treeNode(i, d.name, parentId, d.name.split("::").length - 1, count, period);
    return { ...node, deckId: d.id };
  });
  return { period, fsrsEnabled: false, masteryMethod: "maturity", nodes };
}

const SAMPLE_DECKS = [
  "Languages",
  "Languages::Spanish",
  "Languages::Spanish::Verbs",
  "Languages::Spanish::Vocabulary",
  "Languages::Japanese",
  "Medicine",
  "Medicine::Anatomy",
  "Medicine::Pharmacology",
  "History",
  "Default",
] as const;

/** A small, realistic tree for the gallery and tests (the last deck has no cards). */
export function sampleInsightsTree(period: InsightsPeriod = "week"): InsightsTree {
  const nodes = SAMPLE_DECKS.map((fullName, i) => {
    const depth = fullName.split("::").length - 1;
    const parent = fullName.includes("::") ? fullName.slice(0, fullName.lastIndexOf("::")) : null;
    const parentIndex = parent === null ? -1 : SAMPLE_DECKS.indexOf(parent as never);
    return treeNode(
      i,
      fullName,
      parentIndex < 0 ? null : 10_000 + parentIndex,
      depth,
      i === SAMPLE_DECKS.length - 1 ? 0 : 300 + i * 150,
      period,
    );
  });
  return { period, fsrsEnabled: false, masteryMethod: "maturity", nodes };
}

const LONG_NAMES = [
  "Pharmacology & Therapeutics: résumé of every drug class examined across the final year",
  "日本語能力試験 N1 文法・読解・聴解のための長いデッキ名",
  "Ünïcödé — ÅÄÖ — Ελληνικά — العربية — עברית 🧠",
  "A",
];

/**
 * Worst case (plan §8.2): 500 decks, depth 8, 200,000 cards, long and non-Latin names, rows with
 * no data. Depth-first with a parent before its children, like the real command.
 */
export function worstCaseInsightsTree(period: InsightsPeriod = "week"): InsightsTree {
  const nodes: InsightsNode[] = [];
  const path: string[] = [];
  const ids: number[] = [];
  let depth = 0;
  for (let i = 0; i < 500; i++) {
    if (i > 0) {
      depth = hash(i, 21) < 0.6 ? Math.min(depth + 1, 8) : Math.floor(hash(i, 22) * (depth + 1));
    }
    path.length = depth;
    ids.length = depth;
    const name = `${LONG_NAMES[Math.floor(hash(i, 23) * LONG_NAMES.length)] ?? "Deck"} ${String(i)}`;
    path.push(name);
    const node = treeNode(
      i,
      path.join("::"),
      depth === 0 ? null : (ids[depth - 1] ?? null),
      depth,
      400 - Math.floor(hash(i, 24) * 400),
      period,
    );
    ids.push(node.deckId);
    nodes.push({ ...node, name, cardCount: i % 9 === 0 ? 0 : 200_000 / 500 });
  }
  return { period, fsrsEnabled: false, masteryMethod: "maturity", nodes };
}

// ---- Insights Deck screen (P18.05b1) -------------------------------------------------------

const series = (len: number, f: (i: number) => number | null): DailySeries => ({
  firstDay: -(len - 1),
  values: Array.from({ length: len }, (_, i) => f(i)),
});

/** `total` split over seven days, in whole numbers that add up to it. */
function sevenDays(total: number, seed: number): number[] {
  const weights = Array.from({ length: 7 }, (_, i) => 0.1 + hash(seed + i, 35));
  const sum = weights.reduce((a, b) => a + b, 0);
  let seen = 0;
  let given = 0;
  return weights.map((w, i) => {
    seen += w;
    const upTo = i === 6 ? total : Math.round((total * seen) / sum);
    const day = upTo - given;
    given = upTo;
    return day;
  });
}

/** One deck's KPIs and daily series, derived from its Dashboard row (so the two always agree). */
export function deckInsightsFor(
  node: InsightsNode,
  period: InsightsPeriod,
  includeStreak = false,
): DeckInsights {
  const len = period === "week" ? 7 : 30;
  const seed = node.deckId;
  const sparse = node.cardCount === 0 || node.retention.current === null;
  const r = node.retention.current ?? 0.9;
  return {
    node,
    medianSecs: sparse ? null : (node.avgSecs ?? 6) * 0.85,
    time7dMs: Math.round(hash(seed, 31) * 9_000_000),
    time30dMs: Math.round(hash(seed, 32) * 36_000_000),
    reviewsPerActiveDay: sparse ? null : 20 + Math.round(hash(seed, 33) * 60),
    forecast30: Math.round(hash(seed, 34) * 900),
    forecastNext7: sevenDays(node.forecast7, seed),
    streakDays: includeStreak && !sparse ? 12 : null,
    longestStreakDays: includeStreak && !sparse ? 31 : null,
    retentionDaily: series(len, (i) =>
      sparse || i % 6 === 5 ? null : Math.min(1, Math.max(0, r - 0.04 + hash(seed + i, 36) * 0.08)),
    ),
    reviewsDaily: series(len, (i) => (sparse ? 0 : Math.round(hash(seed + i, 37) * 90))),
    timeDailyMs: series(len, (i) => (sparse ? 0 : Math.round(hash(seed + i, 38) * 1_500_000))),
    avgSecsDaily: series(len, (i) => (sparse ? null : 4 + hash(seed + i, 39) * 8)),
  };
}

export const SAMPLE_DECK_ID = 10_001;

export function sampleDeckInsights(
  period: InsightsPeriod = "week",
  includeStreak = false,
): DeckInsights {
  const node = sampleInsightsTree(period).nodes.find((n) => n.deckId === SAMPLE_DECK_ID);
  if (!node) return fail("NotFound", "sample deck missing");
  return deckInsightsFor(node, period, includeStreak);
}

/** An existing deck with no cards at all (the empty state). */
export function emptyDeckInsights(period: InsightsPeriod = "week"): DeckInsights {
  const node = sampleInsightsTree(period).nodes.at(-1);
  if (!node) return fail("NotFound", "sample deck missing");
  return deckInsightsFor({ ...node, cardCount: 0, dueToday: 0, overdue: 0 }, period);
}

const WORST_PATH = Array.from(
  { length: 6 },
  (_, i) => `${LONG_NAMES[i % LONG_NAMES.length] ?? "Deck"} ${String(i)}`,
).join("::");

/** Worst case: a six-level path with long and CJK names, huge counts, zero retention, no data. */
export function worstCaseDeckInsights(
  period: InsightsPeriod = "week",
  includeStreak = true,
): DeckInsights {
  const base = treeNode(7, WORST_PATH, null, 5, 12_345_678, period);
  const node: InsightsNode = {
    ...base,
    deckId: WORST_CASE_DECK_ID,
    name: WORST_PATH.split("::").at(-1) ?? WORST_PATH,
    dueToday: 9_876_543,
    overdue: 1_234_567,
    timeTotalMs: 9_000_000_000_000,
    activeDays: 0,
    activeDaysPrevious: 7,
    retention: { ...base.retention, current: 0, previous: 1, deltaPp: -100, targetIsMixed: true },
    avgSecs: null,
    mastery: null,
  };
  return {
    ...deckInsightsFor(node, period, includeStreak),
    medianSecs: null,
    reviewsPerActiveDay: null,
    time7dMs: 0,
    time30dMs: 3_000_000_000_000,
    // One tall bar and one card: the flattest and the fullest day side by side.
    forecastNext7: [0, 0, node.forecast7 - 1, 0, 1, 0, 0],
  };
}

export function sampleTroubleSpots(): TroubleSpots {
  const card = (i: number, label: string, wrong: number, lapses: number) => ({
    cardId: 1_700_000_000_000 + i,
    label,
    wrongRate: wrong,
    lapses,
    search: `cid:${String(1_700_000_000_000 + i)}`,
  });
  return {
    leeches: [
      card(1, "Subjunctive after 'es posible que'", 0.62, 11),
      card(2, "ser vs estar", 0.55, 9),
    ],
    hardestCards: [card(3, "Irregular preterite: andar", 0.48, 6), card(4, "por vs para", 0.41, 5)],
    hardestTags: [
      {
        cardId: null,
        label: "grammar::subjunctive",
        wrongRate: 0.39,
        lapses: null,
        search: 'tag:"grammar::subjunctive"',
      },
    ],
  };
}

export function emptyTroubleSpots(): TroubleSpots {
  return { leeches: [], hardestCards: [], hardestTags: [] };
}

export const statsScenario: Scenario = (store: MockStore) => ({
  ...insightsHandlers(store),
  statsInsightsTree: ({ period }) => storeInsightsTree(store, period),
  statsInsightsDeck: ({ deckId, period, includeStreak }) => {
    if (deckId === WORST_CASE_DECK_ID) return worstCaseDeckInsights(period, includeStreak);
    const node =
      storeInsightsTree(store, period).nodes.find((n) => n.deckId === deckId) ??
      fail("NotFound", `deck ${String(deckId)} not found`);
    return deckInsightsFor(node, period, includeStreak);
  },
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
