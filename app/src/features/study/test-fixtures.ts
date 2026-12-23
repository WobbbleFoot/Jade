/**
 * Test doubles for the study session: an in-memory queue behind the `StudyApi` interface.
 * Used by unit, component and performance tests (not shipped: only imported from tests and the
 * dev gallery).
 */
import type {
  Card,
  CardAnswer,
  CardState,
  QueueCounts,
  QueuedCard,
  QueuedCards,
  RenderedCard,
  TypedAnswer,
} from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import { DEFAULT_STUDY_OPTIONS, type StudyApi, type StudyOptions } from "./session";

const reviewState = (days: number): CardState => ({
  normal: {
    review: {
      scheduledDays: days,
      elapsedDays: 0,
      easeFactor: 2.5,
      lapses: 0,
      leeched: false,
      memoryState: null,
    },
  },
});

export function fakeCard(id: number, kind: QueuedCard["kind"] = "review"): QueuedCard {
  const card: Card = {
    id,
    noteId: id,
    deckId: 1,
    templateIdx: 0,
    mtime: 0,
    usn: 0,
    ctype: kind === "new" ? "new" : kind === "learning" ? "learn" : "review",
    queue: kind === "new" ? "new" : kind === "learning" ? "learn" : "review",
    due: 0,
    interval: 3,
    easeFactor: 2500,
    reps: 1,
    lapses: 0,
    remainingSteps: 0,
    originalDue: 0,
    originalDeckId: 0,
    flags: 0,
    data: {},
  };
  return {
    card,
    kind,
    states: {
      current: reviewState(3),
      again: reviewState(0),
      hard: reviewState(4),
      good: reviewState(8),
      easy: reviewState(12),
    },
    buttonIntervalsSecs: [60, 4 * 86_400, 8 * 86_400, 12 * 86_400],
    answerable: true,
  };
}

export function fakeRendered(id: number): RenderedCard {
  return {
    questionHtml: `<p>Question ${String(id)}</p>`,
    answerHtml: `<p>Question ${String(id)}</p><hr id="answer"><p>Answer ${String(id)}</p>`,
    css: "",
    questionAvTags: [],
    answerAvTags: [],
    notetypeKind: "normal",
    ord: 0,
    templateName: "Card 1",
    latexMissing: false,
  };
}

/** `fakeRendered` with a type-in box, in the core's markup; the expected answer is "Answer N". */
export function fakeTypeRendered(id: number): RenderedCard {
  const r = fakeRendered(id);
  const n = String(id);
  return {
    ...r,
    questionHtml: `${r.questionHtml}<input type="text" id="typeans" autocomplete="off">`,
    answerHtml: `<p>Question ${n}</p><hr id="answer"><code id="typeans" data-expected="Answer ${n}"></code>`,
  };
}

/** The core's comparison, near enough for tests: right, or everything wrong and missing. */
export function fakeTypedAnswer(answerHtml: string, typed: string): TypedAnswer {
  const expected = /data-expected="([^"]*)"/.exec(answerHtml)?.[1] ?? "";
  const tokens: TypedAnswer["tokens"] =
    typed === expected
      ? [{ good: expected }]
      : [...(typed ? [{ bad: typed }] : []), { missed: expected }];
  const cls = typed === expected ? "typeGood" : "typeBad";
  const html = answerHtml.replace(
    /<code id="typeans"[^>]*><\/code>/,
    `<code id="typeans"><span class="${cls}">${typed}</span></code>`,
  );
  return { html, tokens };
}

/** A queue of `count` review cards; answering removes the card (Again re-queues it at the end). */
export function fakeApi(count: number, kinds?: (i: number) => QueuedCard["kind"]) {
  const queue: QueuedCard[] = Array.from({ length: count }, (_, i) =>
    fakeCard(i + 1, kinds ? kinds(i) : "review"),
  );
  const answers: CardAnswer[] = [];
  const calls = { queuedCards: 0, render: 0, answer: 0 };
  /** Card ids with a type-in box. */
  const typeCards = new Set<number>();
  /** What each comparison was asked for, in order. */
  const compared: { answerHtml: string; typed: string }[] = [];
  /** STUDY-WIRE C1: options by deck id (the core's defaults when unset), and the decks asked for. */
  const deckOptions = new Map<number, Partial<StudyOptions>>();
  const optionReads: number[] = [];
  const counts = (): QueueCounts => ({
    new: queue.filter((c) => c.kind === "new").length,
    learning: queue.filter((c) => c.kind === "learning").length,
    review: queue.filter((c) => c.kind === "review").length,
  });
  /** Card ids whose next answer reports `leeched` (CCR-12). */
  const leeches = new Set<number>();
  /** Card ids whose render shows edited text (simulates a note edit). */
  const edited = new Map<number, string>();
  /**
   * Learning card ids that sit in the main queue (interday learning), so they follow the main
   * queue's answerable rule rather than the intraday one.
   */
  const dayLearning = new Set<number>();
  /**
   * The core's rule (CCR-STUDY-ANSWERABLE, the reference's `pop_entry`): an intraday learning card is
   * answerable wherever it is, a main-queue card only at the head of the main queue.
   */
  const withAnswerable = (cards: QueuedCard[]): QueuedCard[] => {
    let mainHeadSeen = false;
    return cards.map((c) => {
      if (c.kind === "learning" && !dayLearning.has(c.card.id)) return { ...c, answerable: true };
      const answerable = !mainHeadSeen;
      mainHeadSeen = true;
      return { ...c, answerable };
    });
  };
  const api: StudyApi & { fail: { answer: boolean; queue: boolean } } = {
    fail: { answer: false, queue: false },
    queuedCards(limit: number): Promise<QueuedCards> {
      calls.queuedCards += 1;
      if (api.fail.queue) return Promise.reject(new Error("queue failed"));
      return Promise.resolve({ cards: withAnswerable(queue).slice(0, limit), counts: counts() });
    },
    render(cardId) {
      calls.render += 1;
      const r = typeCards.has(cardId) ? fakeTypeRendered(cardId) : fakeRendered(cardId);
      const tag = edited.get(cardId);
      if (tag) r.answerHtml = `${r.answerHtml}<p>${tag}</p>`;
      return Promise.resolve(r);
    },
    deckOptions(deckId) {
      optionReads.push(deckId);
      return Promise.resolve({ ...DEFAULT_STUDY_OPTIONS, ...deckOptions.get(deckId) });
    },
    typedAnswer(answerHtml, typed) {
      compared.push({ answerHtml, typed });
      return Promise.resolve(fakeTypedAnswer(answerHtml, typed));
    },
    answer(answer) {
      calls.answer += 1;
      if (api.fail.answer) return Promise.reject(new Error("answer failed"));
      answers.push(answer);
      const i = queue.findIndex((c) => c.card.id === answer.cardId);
      const [card] = i >= 0 ? queue.splice(i, 1) : [];
      if (card && answer.rating === "again") queue.push({ ...card, kind: "learning" });
      // Undo steps never repeat; the n-th saved answer's is 100 + n.
      return Promise.resolve({
        leeched: leeches.has(answer.cardId),
        undoStep: 100 + answers.length,
      });
    },
  };
  return {
    api,
    queue,
    answers,
    calls,
    leeches,
    edited,
    dayLearning,
    typeCards,
    compared,
    deckOptions,
    optionReads,
  };
}

/**
 * Makes a `fakeApi` treat deck options as the core does. `save(days)` stores options that give each
 * queued card new states (Good in `days` days); an answer with other states than the card has now
 * is refused with `Conflict` and nothing is written (`answer_card_inner`). `sent` has every answer
 * the core was given, refused ones too.
 */
export function withDeckOptions(f: ReturnType<typeof fakeApi>) {
  const sent: CardAnswer[] = [];
  const answer = f.api.answer.bind(f.api);
  f.api.answer = (a) => {
    sent.push(a);
    const now = f.queue.find((c) => c.card.id === a.cardId)?.states.current;
    if (JSON.stringify(now) !== JSON.stringify(a.currentState))
      return Promise.reject(
        new CommandError({ kind: "Conflict", message: `card ${String(a.cardId)} was modified` }),
      );
    return answer(a);
  };
  const save = (days: number) => {
    f.queue.forEach((c, i) => {
      f.queue[i] = {
        ...c,
        states: { ...c.states, current: reviewState(days - 1), good: reviewState(days) },
        buttonIntervalsSecs: [60, 4 * 86_400, days * 86_400, 90 * 86_400],
      };
    });
  };
  return { ...f, sent, save, goodIn: reviewState };
}
