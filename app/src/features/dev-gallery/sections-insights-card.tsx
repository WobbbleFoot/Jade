import type { ReactNode } from "react";
import type { CardInsights, CardStats, RenderedCard } from "../../ipc/bindings";
import { CardDetail } from "../insights/CardDetail";
import { type GallerySection, Variant } from "./layout";
import { type Seed, SeededQueries } from "./sections-insights-deck";

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY_MS = 86_400_000;
const IDS = [30_001, 30_002, 30_003, 30_004, 30_005, 30_006];
const OPTIONS = { browser: false, partial: false };

const card = (question: string, answer: string): RenderedCard => ({
  questionHtml: `<p>${question}</p>`,
  answerHtml: `<p>${answer}</p>`,
  // A named font, so the picture doesn't change with the fonts the host has installed: with no
  // card CSS the frame falls back to the browser's default serif face (AW-WORK-a; ttf-liberation).
  css: ".card { font-family: system-ui, sans-serif; }",
  questionAvTags: [],
  answerAvTags: [],
  notetypeKind: "normal",
  ord: 0,
  templateName: "Card 1",
  latexMissing: false,
});

const insights = (cardId: number, over: Partial<CardInsights> = {}): CardInsights => ({
  cardId,
  right: 12,
  wrong: 3,
  lastResult: "right",
  lastAnsweredMs: NOW - 3 * DAY_MS,
  rightStreak: 4,
  lapses: 2,
  avgMs: 6200,
  ...over,
});

const memory = (cardId: number, over: Partial<CardStats> = {}): CardStats =>
  ({
    cardId,
    memoryState: { stability: 24, difficulty: 5.5 },
    retrievability: 0.87,
    ...over,
  }) as CardStats;

const data = (name: "statsCardInsights" | "renderCard" | "statsCard", id: number, value: unknown) =>
  ({
    kind: "data",
    name,
    args: name === "renderCard" ? [id, OPTIONS] : [id],
    data: value,
  }) satisfies Seed;

function Demo({
  id,
  seeds,
  fsrs = true,
  rows,
}: {
  id: number;
  seeds: Seed[];
  fsrs?: boolean;
  rows?: React.ComponentProps<typeof CardDetail>["cardStatRows"];
}): ReactNode {
  return (
    <div className="flex h-[40rem] w-full max-w-3xl overflow-hidden rounded-lg border border-separator bg-window">
      <SeededQueries seeds={seeds}>
        <CardDetail
          cardId={id}
          orderedIds={IDS}
          fsrs={fsrs}
          cardStatRows={rows}
          headingLevel={4}
          now={() => NOW}
          onNavigate={() => undefined}
          onBack={() => undefined}
          onOpenCardInfo={() => undefined}
        />
      </SeededQueries>
    </div>
  );
}

const [DATA, NEW, LOADING, ERROR, GONE, WORST] = IDS as [
  number,
  number,
  number,
  number,
  number,
  number,
];

export const INSIGHTS_CARD_SECTIONS: GallerySection[] = [
  {
    id: "insights-card",
    title: "Insights Card Detail",
    group: "Insights",
    covers: [],
    render: () => (
      <>
        <Variant label="Data: the question in the sandboxed frame, tally, default rows, memory with Technical details">
          <Demo
            id={DATA}
            seeds={[
              data("statsCardInsights", DATA, insights(DATA)),
              data("renderCard", DATA, card("What is the capital of Portugal?", "Lisbon")),
              data("statsCard", DATA, memory(DATA)),
            ]}
          />
        </Variant>
        <Variant label="Never answered, no memory state, average time shown">
          <Demo
            id={NEW}
            rows={[
              { id: "lastReviewed", visible: true },
              { id: "fsrsState", visible: true },
              { id: "avgTime", visible: true },
              { id: "rightStreak", visible: false },
              { id: "lapses", visible: false },
            ]}
            seeds={[
              data(
                "statsCardInsights",
                NEW,
                insights(NEW, { right: 0, wrong: 0, lastAnsweredMs: null, avgMs: null }),
              ),
              data("renderCard", NEW, card("Fresh card", "Nothing yet")),
              data("statsCard", NEW, memory(NEW, { memoryState: null, retrievability: null })),
            ]}
          />
        </Variant>
        <Variant label="Loading">
          <Demo
            id={LOADING}
            seeds={[
              { kind: "loading", name: "statsCardInsights", args: [LOADING] },
              { kind: "loading", name: "renderCard", args: [LOADING, OPTIONS] },
            ]}
          />
        </Variant>
        <Variant label="Error: plain sentence, Details, Try again">
          <Demo
            id={ERROR}
            seeds={[
              {
                kind: "error",
                name: "statsCardInsights",
                args: [ERROR],
                error: { kind: "Db", message: "gallery error: database is locked" },
              },
              data("renderCard", ERROR, card("Question", "Answer")),
            ]}
          />
        </Variant>
        <Variant label="Card deleted since the map loaded">
          <Demo
            id={GONE}
            seeds={[
              {
                kind: "error",
                name: "statsCardInsights",
                args: [GONE],
                error: { kind: "NotFound", message: "card not found" },
              },
              data("renderCard", GONE, card("Question", "Answer")),
            ]}
          />
        </Variant>
        <Variant label="Worst case: huge counts, a very long unbroken question, 1,000-day-old last review">
          <Demo
            id={WORST}
            seeds={[
              data(
                "statsCardInsights",
                WORST,
                insights(WORST, {
                  right: 1_234_567,
                  wrong: 98_765,
                  rightStreak: 40_000,
                  lapses: 12_345,
                  lastAnsweredMs: NOW - 1000 * DAY_MS,
                }),
              ),
              data(
                "renderCard",
                WORST,
                card(`日本語の長い質問 ${"supercalifragilisticexpialidocious".repeat(8)}`, "答え"),
              ),
              data("statsCard", WORST, memory(WORST, { retrievability: 0.01 })),
            ]}
          />
        </Variant>
      </>
    ),
  },
];
