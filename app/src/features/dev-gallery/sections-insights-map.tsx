import type { ReactNode } from "react";
import {
  WORST_CASE_CARDS,
  WORST_CASE_DECK_ID,
  worstCaseDeckMap,
} from "../../ipc/mock/scenarios/stats";
import { CardMap, type CardMapProps } from "../insights/CardMap";
import { type GallerySection, Variant } from "./layout";
import { type Seed, SeededQueries } from "./sections-insights-deck";

const SAMPLE_ID = 20_001;
const RATIO_ID = 20_002;
const LOADING_ID = 20_003;
const ERROR_ID = 20_004;
const EMPTY_ID = 20_005;

const mapSeed = (id: number, cards: number): Seed => ({
  kind: "data",
  name: "statsDeckMap",
  args: [id],
  data: worstCaseDeckMap(id, cards),
});

function MapDemo({
  id,
  seeds,
  ...props
}: { id: number; seeds: Seed[] } & Omit<CardMapProps, "deckId">): ReactNode {
  return (
    <div className="w-full max-w-4xl">
      <SeededQueries seeds={seeds}>
        <CardMap deckId={id} headingLevel={4} {...props} />
      </SeededQueries>
    </div>
  );
}

export const INSIGHTS_MAP_SECTIONS: GallerySection[] = [
  {
    id: "insights-map",
    title: "Insights Card Map",
    group: "Insights",
    covers: [],
    render: () => (
      <>
        <Variant label="Data: 60 cards, Last answer theme (filters, sort and Show as table are live)">
          <MapDemo id={SAMPLE_ID} seeds={[mapSeed(SAMPLE_ID, 60)]} />
        </Variant>
        <Variant label="Ratio theme">
          <MapDemo id={RATIO_ID} mapTheme="ratio" seeds={[mapSeed(RATIO_ID, 60)]} />
        </Variant>
        <Variant label="Loading">
          <MapDemo
            id={LOADING_ID}
            seeds={[{ kind: "loading", name: "statsDeckMap", args: [LOADING_ID] }]}
          />
        </Variant>
        <Variant label="Error: plain sentence, Details, Try again">
          <MapDemo
            id={ERROR_ID}
            seeds={[
              {
                kind: "error",
                name: "statsDeckMap",
                args: [ERROR_ID],
                error: { kind: "Db", message: "gallery error: database is locked" },
              },
            ]}
          />
        </Variant>
        <Variant label="Empty: a deck with no cards">
          <MapDemo id={EMPTY_ID} seeds={[mapSeed(EMPTY_ID, 0)]} />
        </Variant>
      </>
    ),
  },
  {
    // Its own entry: a full window of tiles is a lot of DOM, and axe has a time budget per entry.
    id: "insights-map-worst",
    title: "Insights Card Map: worst case",
    group: "Insights",
    covers: [],
    render: () => (
      <Variant label="Worst case: 50,000 cards, some suspended or buried, 1 in 10 never answered (virtualised: only a window of tiles is in the page)">
        <MapDemo id={WORST_CASE_DECK_ID} seeds={[mapSeed(WORST_CASE_DECK_ID, WORST_CASE_CARDS)]} />
      </Variant>
    ),
  },
];
