/**
 * Deterministic fixture data for the mock backend (P00.08). Master-owned.
 * Realistic shapes for UI work: a deck tree, note types, notes, cards with rendered HTML,
 * scheduling states and a year of review history. All content is invented.
 */
import type {
  Card,
  CardState,
  Deck,
  DeckConfigInner,
  DeckId,
  Note,
  Notetype,
  RevlogEntry,
  SchedulingStates,
} from "../bindings";

export type DatasetName = "typical" | "empty";

/** Small seeded PRNG (mulberry32) so fixtures and screenshots are stable. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const NOW_SECS = 1_795_000_000; // 2026-11-18, fixed so screenshots are stable
export const COLLECTION_CREATED_SECS = NOW_SECS - 400 * 86_400;
export const TODAY = 400;

export function defaultDeckConfigInner(): DeckConfigInner {
  return {
    learnSteps: [1, 10],
    relearnSteps: [10],
    newPerDay: 20,
    reviewsPerDay: 200,
    newPerDayMinimum: 0,
    initialEase: 2.5,
    easyMultiplier: 1.3,
    hardMultiplier: 1.2,
    lapseMultiplier: 0,
    intervalMultiplier: 1,
    maximumReviewInterval: 36_500,
    minimumLapseInterval: 1,
    graduatingIntervalGood: 1,
    graduatingIntervalEasy: 4,
    newCardInsertOrder: "due",
    newCardGatherPriority: "deck",
    newCardSortOrder: "template",
    reviewOrder: "day",
    newMix: "mixWithReviews",
    interdayLearningMix: "mixWithReviews",
    leechAction: "tagOnly",
    leechThreshold: 8,
    capAnswerTimeToSecs: 60,
    showTimer: false,
    stopTimerOnAnswer: false,
    secondsToShowQuestion: 0,
    secondsToShowAnswer: 0,
    questionAction: "showAnswer",
    answerAction: "buryCard",
    disableAutoplay: false,
    waitForAudio: true,
    skipQuestionWhenReplayingAnswer: false,
    buryNew: false,
    buryReviews: false,
    buryInterdayLearning: false,
    desiredRetention: 0.9,
    fsrsParams4: [],
    fsrsParams5: [],
    fsrsParams6: [],
    historicalRetention: 0.9,
    ignoreRevlogsBeforeDate: "",
    paramSearch: "",
    easyDaysPercentages: [1, 1, 1, 1, 1, 1, 1],
  };
}

function normalDeck(id: DeckId, name: string, description = ""): Deck {
  return {
    id,
    name,
    mtime: NOW_SECS - 86_400,
    usn: -1,
    common: {
      studyCollapsed: false,
      browserCollapsed: false,
      lastDayStudied: TODAY,
      newStudied: 0,
      reviewStudied: 0,
      learningStudied: 0,
      millisecondsStudied: 0,
    },
    kind: {
      normal: {
        configId: 1,
        extendNew: 0,
        extendReview: 0,
        description,
        markdownDescription: false,
        reviewLimit: null,
        newLimit: null,
        reviewLimitToday: null,
        newLimitToday: null,
        desiredRetention: null,
      },
    },
  };
}

const CARD_CSS = `.card { font-family: system-ui, sans-serif; font-size: 22px; line-height: 1.5; text-align: center; color: #1d1d1f; background: #fff; }
.nightMode .card, .card.nightMode { color: #f5f5f7; background: #1c1c1e; }
.cloze { font-weight: 600; color: #0a84ff; }
hr#answer { border: none; border-top: 1px solid rgba(0,0,0,.1); }`;

function notetype(
  id: number,
  name: string,
  fields: string[],
  templates: [string, string, string][],
  cloze = false,
): Notetype {
  return {
    id,
    name,
    mtime: COLLECTION_CREATED_SECS,
    usn: 0,
    config: {
      kind: cloze ? "cloze" : "normal",
      sortFieldIdx: 0,
      css: CARD_CSS,
      latexPre: "",
      latexPost: "",
      latexSvg: false,
      originalStockKind: null,
      originalId: null,
    },
    fields: fields.map((f, ord) => ({
      ord,
      name: f,
      config: {
        sticky: false,
        rtl: false,
        fontName: "system-ui",
        fontSize: 20,
        description: "",
        plainText: false,
        collapsed: false,
        excludeFromSearch: false,
        preventDeletion: false,
        tag: null,
        id: null,
      },
    })),
    templates: templates.map(([tname, q, a], ord) => ({
      ord,
      name: tname,
      mtime: COLLECTION_CREATED_SECS,
      usn: 0,
      config: {
        qFormat: q,
        aFormat: a,
        qFormatBrowser: "",
        aFormatBrowser: "",
        targetDeckId: null,
        browserFontName: "",
        browserFontSize: 0,
        id: null,
      },
    })),
  };
}

const VOCAB: [string, string][] = [
  ["犬 (いぬ)", "dog"],
  ["猫 (ねこ)", "cat"],
  ["水 (みず)", "water"],
  ["本 (ほん)", "book"],
  ["山 (やま)", "mountain"],
  ["川 (かわ)", "river"],
  ["el perro", "the dog"],
  ["la manzana", "the apple"],
  ["el libro", "the book"],
  ["la ciudad", "the city"],
  ["Mitochondria", "Produce ATP through cellular respiration"],
  ["Ribosome", "Synthesises proteins from mRNA"],
  ["Nucleus", "Holds the cell's genetic material"],
  ["Golgi apparatus", "Packages and ships proteins"],
];

export interface Dataset {
  decks: Deck[];
  notetypes: Notetype[];
  notes: Note[];
  cards: Card[];
  revlog: RevlogEntry[];
  tags: string[];
}

function newState(position: number): CardState {
  return { normal: { new: { position } } };
}

function reviewState(days: number, ease: number): CardState {
  return {
    normal: {
      review: {
        scheduledDays: days,
        elapsedDays: days,
        easeFactor: ease,
        lapses: 0,
        leeched: false,
        memoryState: { stability: days * 1.1, difficulty: 5.2 },
      },
    },
  };
}

/** Plausible outcomes for a card (the real ones come from the core). */
export function statesFor(card: Card): SchedulingStates {
  const learn = (secs: number, remaining: number): CardState => ({
    normal: {
      learning: {
        remainingSteps: remaining,
        scheduledSecs: secs,
        elapsedSecs: 0,
        memoryState: null,
      },
    },
  });
  if (card.ctype === "new") {
    return {
      current: newState(card.due),
      again: learn(60, 2),
      hard: learn(330, 2),
      good: learn(600, 1),
      easy: reviewState(4, 2.5),
    };
  }
  const ivl = Math.max(card.interval, 1);
  const ease = card.easeFactor / 1000;
  return {
    current: reviewState(ivl, ease),
    again: learn(600, 1),
    hard: reviewState(Math.round(ivl * 1.2), ease - 0.15),
    good: reviewState(Math.round(ivl * ease), ease),
    easy: reviewState(Math.round(ivl * ease * 1.3), ease + 0.15),
  };
}

export function buildDataset(name: DatasetName): Dataset {
  const decks = [normalDeck(1, "Default")];
  const notetypes = [
    notetype(
      1_700_000_000_001,
      "Basic",
      ["Front", "Back"],
      [["Card 1", "{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"]],
    ),
    notetype(
      1_700_000_000_002,
      "Basic (and reversed card)",
      ["Front", "Back"],
      [
        ["Card 1", "{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"],
        ["Card 2", "{{Back}}", "{{FrontSide}}<hr id=answer>{{Front}}"],
      ],
    ),
    notetype(
      1_700_000_000_003,
      "Cloze",
      ["Text", "Back Extra"],
      [["Cloze", "{{cloze:Text}}", "{{cloze:Text}}<br>{{Back Extra}}"]],
      true,
    ),
  ];
  if (name === "empty") {
    return { decks, notetypes, notes: [], cards: [], revlog: [], tags: [] };
  }
  decks.push(
    normalDeck(1001, "Japanese", "Core vocabulary and kanji."),
    normalDeck(1002, "Japanese::Vocab N5"),
    normalDeck(1003, "Japanese::Kanji"),
    normalDeck(1004, "Spanish"),
    normalDeck(1005, "Biology"),
    normalDeck(1006, "Biology::Cells"),
  );
  const rand = seededRandom(42);
  const notes: Note[] = [];
  const cards: Card[] = [];
  const revlog: RevlogEntry[] = [];
  VOCAB.forEach(([front, back], i) => {
    const noteId = 1_790_000_000_000 + i * 1000;
    const deckId = i < 6 ? 1002 : i < 10 ? 1004 : 1006;
    const tags = i < 6 ? ["lang::ja", "jlpt::n5"] : i < 10 ? ["lang::es"] : ["biology"];
    notes.push({
      id: noteId,
      guid: `g${String(i)}xYz!${String(i * 7)}`,
      notetypeId: 1_700_000_000_001,
      mtime: NOW_SECS - i * 3600,
      usn: -1,
      tags,
      fields: [front, back],
      sortField: front,
      checksum: null,
    });
    const isNew = i % 3 === 0;
    const interval = isNew ? 0 : Math.floor(rand() * 60) + 1;
    cards.push({
      id: noteId + 1,
      noteId,
      deckId,
      templateIdx: 0,
      mtime: NOW_SECS - i * 3600,
      usn: -1,
      ctype: isNew ? "new" : "review",
      queue: isNew ? "new" : "review",
      due: isNew ? i + 1 : TODAY - Math.floor(rand() * 3),
      interval,
      easeFactor: isNew ? 0 : 2500,
      reps: isNew ? 0 : Math.floor(rand() * 12) + 1,
      lapses: isNew ? 0 : Math.floor(rand() * 2),
      remainingSteps: 0,
      originalDue: 0,
      originalDeckId: 0,
      flags: i === 4 ? 1 : 0,
      data: {},
    });
  });
  // A year of history for stats/heatmaps.
  let id = (NOW_SECS - 365 * 86_400) * 1000;
  for (let day = 365; day >= 0; day--) {
    const reviews = Math.floor(rand() * 40 * (rand() > 0.15 ? 1 : 0));
    for (let r = 0; r < reviews; r++) {
      id += 1000 + Math.floor(rand() * 60_000);
      const card = cards[Math.floor(rand() * cards.length)];
      if (!card) continue;
      revlog.push({
        id,
        cardId: card.id,
        usn: -1,
        buttonChosen: rand() > 0.12 ? 3 : 1,
        interval: Math.floor(rand() * 30) + 1,
        lastInterval: Math.floor(rand() * 20) + 1,
        easeFactor: 2500,
        takenMillis: 3000 + Math.floor(rand() * 9000),
        reviewKind: rand() > 0.2 ? "review" : "learning",
      });
    }
    id = (NOW_SECS - (day - 1) * 86_400) * 1000;
  }
  return {
    decks,
    notetypes,
    notes,
    cards,
    revlog,
    tags: ["biology", "jlpt::n5", "lang::es", "lang::ja"],
  };
}
