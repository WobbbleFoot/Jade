import { type ReactNode } from "react";
import { sampleInsightsTree, worstCaseInsightsTree } from "../../ipc/mock/scenarios/stats";
import type { InsightsTree } from "../../ipc/bindings";
import { InsightsScreen } from "../insights/InsightsScreen";
import { type GallerySection, Variant } from "./layout";
import { type Seed, SeededQueries } from "./sections-insights-deck";

const tree = (data: InsightsTree): Seed => ({
  kind: "data",
  name: "statsInsightsTree",
  args: ["week"],
  data,
});
const LOADING: Seed = { kind: "loading", name: "statsInsightsTree", args: ["week"] };
const FAILING: Seed = {
  kind: "error",
  name: "statsInsightsTree",
  args: ["week"],
  error: { kind: "Db", message: "gallery error" },
};

function Box({ seed, children }: { seed: Seed; children?: ReactNode }) {
  return (
    <div className="flex h-96 w-full max-w-6xl overflow-hidden rounded-lg border border-separator bg-content">
      <SeededQueries seeds={[seed]}>
        {children ?? <InsightsScreen headingLevel={4} />}
      </SeededQueries>
    </div>
  );
}

const SAMPLE = sampleInsightsTree("week");
const EMPTY: InsightsTree = {
  ...SAMPLE,
  nodes: SAMPLE.nodes.map((n) => ({ ...n, cardCount: 0 })),
};

export const INSIGHTS_DASHBOARD_SECTIONS: GallerySection[] = [
  {
    id: "insights-dashboard",
    title: "Insights Dashboard",
    group: "Insights",
    covers: [],
    render: () => (
      <>
        <Variant label="Data (FSRS on: Remembered now): expand a deck with its chevron, open it from the row">
          <Box seed={tree({ ...SAMPLE, fsrsEnabled: true, masteryMethod: "fsrs" })} />
        </Variant>
        <Variant label="Loading: skeleton rows">
          <Box seed={LOADING} />
        </Variant>
        <Variant label="Empty: no cards yet">
          <Box seed={tree(EMPTY)} />
        </Variant>
        <Variant label="Error: plain sentence, Details and Try again">
          <Box seed={FAILING} />
        </Variant>
        <Variant label="Worst case (maturity: Well-known cards): 500 decks, depth 8, long and non-Latin names">
          <Box seed={tree(worstCaseInsightsTree())} />
        </Variant>
      </>
    ),
  },
];
