/**
 * Dev-gallery entries for the reviewer (P11.04). Registered by the master in
 * `dev-gallery/registry.ts` (+ ids in `section-ids.ts`). Uses an in-memory demo queue with
 * realistic cards so screenshots are deterministic; the app uses the IPC api.
 */
import { type ReactNode, useEffect, useState } from "react";
import type { CardState, QueuedCard, RenderedCard } from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import {
  STUDY_SUMMARY_CASES,
  type StudySummaryCaseName,
} from "../../ipc/mock/scenarios/study-summary";
import type { GallerySection } from "../dev-gallery/layout";
import { Variant } from "../dev-gallery/layout";
import type { EndData } from "./end-data";
import { AnswerBar, Reviewer, StudyCounts, UndoChip } from "./Reviewer";
import { StudyEnd } from "./StudyEnd";
import { type StudyApi, StudySession } from "./session";
import { fakeCard } from "./test-fixtures";

const CSS = `.card { font-family: system-ui, sans-serif; font-size: 1.5em; text-align: center; }
.back { font-size: .8em; }
.long { font-size: .55em; text-align: start; }
.example { font-size: .6em; font-style: italic; margin-top: .75em; }`;

const DEMO: readonly [string, string, string][] = [
  ["el perro", "the dog", "El perro duerme en el sofá."],
  ["madrugar", "to get up early", "No me gusta madrugar los lunes."],
  ["la ventana", "the window", "Abre la ventana, por favor."],
  ["aprovechar", "to make the most of", "Hay que aprovechar el buen tiempo."],
  ["el ayuntamiento", "the town hall", "El ayuntamiento está en la plaza."],
];

const LONG = Array.from(
  { length: 18 },
  (_, i) =>
    `<p class="long">Paragraph ${String(i + 1)}: the reviewer must grow the card surface smoothly and scroll ` +
    `the page when a card is much taller than the window, without clipping the answer.</p>`,
).join("");

function rendered(i: number, long: boolean): RenderedCard {
  const [front, back, example] = DEMO[i % DEMO.length] ?? DEMO[0] ?? ["", "", ""];
  const q = `<div class="front">${front}</div>${long ? LONG : ""}`;
  return {
    questionHtml: q,
    answerHtml: `${q}<hr id="answer"><div class="back">${back}</div><div class="example">${example}</div>`,
    css: CSS,
    questionAvTags: [],
    answerAvTags: [],
    notetypeKind: "normal",
    ord: 0,
    templateName: "Card 1",
    latexMissing: false,
  };
}

const learn = (secs: number): CardState => ({
  normal: {
    learning: { remainingSteps: 1, scheduledSecs: secs, elapsedSecs: 0, memoryState: null },
  },
});

function demoQueue(count: number): QueuedCard[] {
  return Array.from({ length: count }, (_, i) => {
    const kind = i % 3 === 0 ? "new" : i % 3 === 1 ? "learning" : "review";
    const q = fakeCard(i + 1, kind);
    if (kind === "new") {
      return {
        ...q,
        states: { ...q.states, again: learn(60), hard: learn(360), good: learn(600) },
        buttonIntervalsSecs: [60, 360, 600, 4 * 86_400],
      };
    }
    if (kind === "review")
      return { ...q, buttonIntervalsSecs: [600, 97 * 86_400, 400 * 86_400, 520 * 86_400] };
    return q;
  });
}

/** An in-memory queue: answering removes the card; Again sends it to the back. */
export function demoStudyApi(
  count = 12,
  opts: { long?: boolean; fail?: boolean; failAnswer?: boolean } = {},
): StudyApi {
  const queue = demoQueue(count);
  return {
    queuedCards: (limit) =>
      opts.fail
        ? Promise.reject(new Error("The collection is locked by another process."))
        : Promise.resolve({
            cards: queue.slice(0, limit),
            counts: {
              new: queue.filter((c) => c.kind === "new").length,
              learning: queue.filter((c) => c.kind === "learning").length,
              review: queue.filter((c) => c.kind === "review").length,
            },
          }),
    render: (id) => Promise.resolve(rendered(id - 1, opts.long ?? false)),
    answer: (a) => {
      if (opts.failAnswer)
        return Promise.reject(
          new CommandError({ kind: "Db", message: "database or disk is full" }),
        );
      const i = queue.findIndex((c) => c.card.id === a.cardId);
      const [card] = i >= 0 ? queue.splice(i, 1) : [];
      if (card && a.rating === "again") queue.push({ ...card, kind: "learning" });
      return Promise.resolve(undefined);
    },
  };
}

function DemoReviewer({
  api,
  deckName,
  reveal = false,
  answer = false,
  end,
}: {
  api: StudyApi;
  deckName: string;
  reveal?: boolean;
  /** Grades the first card Good. */
  answer?: boolean;
  end?: ReactNode;
}) {
  const [session] = useState(() => new StudySession(api));
  useEffect(() => {
    void session.start().then(() => {
      if (reveal || answer) session.reveal();
      if (answer) session.answer("good");
    });
  }, [session, reveal, answer]);
  // The page colour behind the Reviewer, as in the app (the frame root is `bg-window`), so the card
  // Tile shows against it instead of the gallery section's white tile.
  return (
    <div className="h-180 w-full overflow-hidden rounded-lg border border-separator bg-window">
      <Reviewer session={session} deckName={deckName} onExit={() => undefined} end={end} />
    </div>
  );
}

const noop = () => undefined;

/** The end data of a `?studySummary=` case, with cards left elsewhere (`due`) or not. */
function endData(name: StudySummaryCaseName, due: number): EndData {
  const { streakDays, summary } = STUDY_SUMMARY_CASES[name];
  return {
    summary,
    streak: streakDays,
    streakFrom: null,
    congrats: {
      learnRemaining: 0,
      secsUntilNextLearn: 0,
      reviewRemaining: false,
      newRemaining: false,
      haveSchedBuried: false,
      haveUserBuried: false,
      isFilteredDeck: false,
      nextDayAt: 0,
      nextDayWhen: "tomorrow",
    },
    ring: { done: summary.answered, max: summary.answered + due },
    ringFrom: null,
    nextLearnSecs: null,
    due,
  };
}

const demoEnd = (name: StudySummaryCaseName, due: number) => (
  <StudyEnd data={endData(name, due)} onKeepGoing={noop} onBackToday={noop} />
);

function DemoEnd({ name, due }: { name: StudySummaryCaseName; due: number }) {
  return (
    <div className="flex h-180 w-full flex-col overflow-hidden rounded-lg border border-separator">
      {demoEnd(name, due)}
    </div>
  );
}

const END_CASES: readonly [string, string, StudySummaryCaseName, number][] = [
  ["study-end", "Study end", "default", 8],
  ["study-end-day-one", "Study end (day one)", "day-one", 0],
  ["study-end-all-again", "Study end (all Again)", "all-again", 3],
  ["study-end-empty", "Study end (nothing answered)", "empty", 0],
  ["study-end-long", "Study end (long session)", "long", 1234],
];

export const STUDY_GALLERY_SECTIONS: GallerySection[] = [
  {
    id: "study-reviewer",
    title: "Reviewer",
    group: "Frame",
    covers: ["Reviewer", "StudyScreen"],
    isolated: true,
    render: () => <DemoReviewer api={demoStudyApi()} deckName="Spanish::Vocabulary" />,
  },
  {
    id: "study-reviewer-answer",
    title: "Reviewer (answer shown)",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => <DemoReviewer api={demoStudyApi()} deckName="Spanish::Vocabulary" reveal />,
  },
  {
    id: "study-reviewer-worst",
    title: "Reviewer (worst case)",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => (
      <DemoReviewer
        api={demoStudyApi(12, { long: true })}
        deckName="Languages::Spanish::Vocabulary::Chapter 12 — Irregular verbs in the preterite and the imperfect"
        reveal
      />
    ),
  },
  {
    id: "study-reviewer-done",
    title: "Reviewer (session end)",
    group: "Frame",
    covers: [],
    isolated: true,
    // What the app shows when the queue is done: the reviewer's bar over the end screen.
    render: () => (
      <DemoReviewer
        api={demoStudyApi(0)}
        deckName="Spanish::Vocabulary"
        end={demoEnd("default", 8)}
      />
    ),
  },
  {
    id: "study-reviewer-error",
    title: "Reviewer (error)",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => <DemoReviewer api={demoStudyApi(3, { fail: true })} deckName="Spanish" />,
  },
  {
    id: "study-reviewer-error-unsaved",
    title: "Reviewer (error, answer not saved)",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => (
      <DemoReviewer api={demoStudyApi(3, { failAnswer: true })} deckName="Spanish" answer />
    ),
  },
  {
    id: "study-parts",
    title: "Reviewer parts",
    group: "Frame",
    covers: ["AnswerBar", "StudyCounts", "UndoChip"],
    render: () => (
      <div className="flex w-full max-w-180 flex-col gap-6">
        <Variant label="Counts (learning underlined) · large counts">
          <StudyCounts counts={{ new: 20, learning: 3, review: 148 }} current="learning" />
          <StudyCounts counts={{ new: 9999, learning: 1204, review: 31_337 }} current="review" />
        </Variant>
        <Variant label="Undo chip live · gone, the last answer named (Again, Good)">
          <UndoChip live last="good" onUndo={noop} focusAway={noop} />
          <UndoChip live={false} last="again" onUndo={noop} focusAway={noop} />
          <UndoChip live={false} last="good" onUndo={noop} focusAway={noop} />
        </Variant>
        <Variant label="Question">
          <AnswerBar phase="question" intervals={null} onReveal={noop} onAnswer={noop} />
        </Variant>
        <Variant label="Answer · new card">
          <AnswerBar
            phase="answer"
            intervals={[60, 360, 600, 4 * 86_400]}
            onReveal={noop}
            onAnswer={noop}
          />
        </Variant>
        <Variant label="Answer · mature card">
          <AnswerBar
            phase="answer"
            intervals={[600, 97 * 86_400, 400 * 86_400, 3 * 365 * 86_400]}
            onReveal={noop}
            onAnswer={noop}
          />
        </Variant>
        <Variant label="Loading">
          <AnswerBar phase="loading" intervals={null} onReveal={noop} onAnswer={noop} />
        </Variant>
      </div>
    ),
  },
  ...END_CASES.map(([id, title, name, due]): GallerySection => ({
    id,
    title,
    group: "Frame",
    // The fact tiles are tiles: never inside the section's own tile (§3).
    onPage: true,
    covers: id === "study-end" ? ["StudyEnd"] : [],
    render: () => <DemoEnd name={name} due={due} />,
  })),
];
