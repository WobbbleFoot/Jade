import { type ReactNode, useEffect, useState } from "react";
import type { AppError } from "../../ipc/bindings";
import {
  CommandError,
  createQueryClient,
  IpcQueryProvider,
  queryKey,
  type ReadCommand,
} from "../../ipc/queries";
import {
  emptyDeckInsights,
  SAMPLE_DECK_ID,
  sampleDeckInsights,
  sampleTroubleSpots,
  WORST_CASE_DECK_ID,
  worstCaseDeckInsights,
  worstCaseDeckMap,
  worstCaseTroubleSpots,
} from "../../ipc/mock/scenarios/stats";
import { DeckScreen } from "../insights/DeckScreen";
import { type GallerySection, Variant } from "./layout";

/** What a gallery variant's query cache starts with (one cache per variant, so states differ). */
export type Seed =
  | { kind: "data"; name: ReadCommand; args: unknown[]; data: unknown }
  | { kind: "loading"; name: ReadCommand; args: unknown[] }
  | { kind: "error"; name: ReadCommand; args: unknown[]; error: AppError };

/**
 * An `IpcQueryProvider` whose cache is pre-seeded: data is there, loading never settles, and an
 * error arrives once the screen has mounted. Anything not seeded (another Period) uses the mock
 * backend.
 */
export function SeededQueries({ seeds, children }: { seeds: Seed[]; children: ReactNode }) {
  const [{ client, fail }] = useState(() => {
    const c = createQueryClient();
    const failures: (() => void)[] = [];
    for (const seed of seeds) {
      const key = queryKey(seed.name, seed.args);
      if (seed.kind === "data") c.setQueryData(key, seed.data);
      else {
        void c
          .query({
            queryKey: key,
            queryFn: () =>
              new Promise<never>((_, reject) => {
                if (seed.kind === "error")
                  failures.push(() => {
                    reject(new CommandError(seed.error));
                  });
              }),
          })
          .catch(() => undefined);
      }
    }
    return {
      client: c,
      fail: () => {
        for (const f of failures) f();
      },
    };
  });
  // A failed query is retried when a screen mounts on it (and the mock backend would answer
  // "not found"). Failing it from an effect, after the children subscribed, avoids that race: a
  // timer could fire before a heavy page had mounted, and the variant showed the wrong state.
  useEffect(fail, [fail]);
  return <IpcQueryProvider client={client}>{children}</IpcQueryProvider>;
}

/** `tall` leaves room for Trouble spots and the top of the Card Map under the tiles. */
function Box({ children, tall = false }: { children: ReactNode; tall?: boolean }) {
  return (
    <div
      className={`flex ${tall ? "h-[60rem]" : "h-[32rem]"} w-full max-w-6xl overflow-hidden rounded-lg border border-separator bg-content`}
    >
      {children}
    </div>
  );
}

const ID = SAMPLE_DECK_ID;
const EMPTY_ID = 10_009;
const LOADING_ID = 10_002;
const ERROR_ID = 10_003;

function Deck({
  id,
  seeds,
  streak = false,
  tall = false,
}: {
  id: number;
  seeds: Seed[];
  streak?: boolean;
  tall?: boolean;
}) {
  return (
    <Box tall={tall}>
      {/* A small Card Map keeps the page light enough for axe (the 50k map has its own entry). */}
      <SeededQueries
        seeds={[
          ...seeds,
          { kind: "data", name: "statsDeckMap", args: [id], data: worstCaseDeckMap(id, 60) },
        ]}
      >
        <DeckScreen
          headingLevel={4}
          deckId={id}
          period="week"
          showDeckStreak={streak}
          onOpenBrowser={() => undefined}
          onOpenCharts={() => undefined}
        />
      </SeededQueries>
    </Box>
  );
}

const deck = (id: number, streak: boolean, data: unknown): Seed => ({
  kind: "data",
  name: "statsInsightsDeck",
  args: [id, "week", streak],
  data,
});
const trouble = (id: number, data: unknown): Seed => ({
  kind: "data",
  name: "statsTroubleSpots",
  args: [id],
  data,
});

export const INSIGHTS_DECK_SECTIONS: GallerySection[] = [
  {
    id: "insights-deck",
    title: "Insights Deck screen",
    group: "Insights",
    covers: [],
    render: () => (
      <>
        <Variant label="Data (streak shown: the Settings switch is on)">
          <Deck
            id={ID}
            tall
            streak
            seeds={[
              deck(ID, true, sampleDeckInsights("week", true)),
              trouble(ID, sampleTroubleSpots()),
            ]}
          />
        </Variant>
        <Variant label="Loading: tile skeletons">
          <Deck
            id={LOADING_ID}
            seeds={[
              { kind: "loading", name: "statsInsightsDeck", args: [LOADING_ID, "week", false] },
              { kind: "loading", name: "statsTroubleSpots", args: [LOADING_ID] },
            ]}
          />
        </Variant>
        <Variant label="Empty: a deck with no cards">
          <Deck id={EMPTY_ID} seeds={[deck(EMPTY_ID, false, emptyDeckInsights())]} />
        </Variant>
        <Variant label="Error: plain sentence, Details, Try again">
          <Deck
            id={ERROR_ID}
            seeds={[
              {
                kind: "error",
                name: "statsInsightsDeck",
                args: [ERROR_ID, "week", false],
                error: { kind: "Db", message: "gallery error: database is locked" },
              },
              trouble(ERROR_ID, sampleTroubleSpots()),
            ]}
          />
        </Variant>
        <Variant label="Worst case: six-level path, long and CJK names, 0 and very large counts, no data">
          <Deck
            id={WORST_CASE_DECK_ID}
            tall
            streak
            seeds={[
              deck(WORST_CASE_DECK_ID, true, worstCaseDeckInsights("week", true)),
              trouble(WORST_CASE_DECK_ID, { ...worstCaseTroubleSpots(), leeches: [] }),
            ]}
          />
        </Variant>
      </>
    ),
  },
];
