import { type ReactNode } from "react";
import type { InsightsPeriod, InsightsTree } from "../../ipc/bindings";
import { InsightsScreen } from "../insights/InsightsScreen";
import type { InsightsApi } from "../insights/useInsightsTree";
import { sampleInsightsTree, worstCaseInsightsTree } from "../../ipc/mock/scenarios/stats";
import { type GallerySection, Variant } from "./layout";

const ok = (make: (period: InsightsPeriod) => InsightsTree): InsightsApi => ({
  statsInsightsTree: (period) => Promise.resolve({ status: "ok", data: make(period) }),
});
const LOADING: InsightsApi = { statsInsightsTree: () => new Promise(() => undefined) };
const EMPTY: InsightsApi = {
  statsInsightsTree: (period) =>
    Promise.resolve({
      status: "ok",
      data: {
        ...sampleInsightsTree(period),
        nodes: sampleInsightsTree(period).nodes.map((n) => ({ ...n, cardCount: 0 })),
      },
    }),
};
const FAILING: InsightsApi = {
  statsInsightsTree: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery error" } }),
};

function Box({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-96 w-full max-w-6xl overflow-hidden rounded-lg border border-separator bg-content">
      {children}
    </div>
  );
}

export const INSIGHTS_DASHBOARD_SECTIONS: GallerySection[] = [
  {
    id: "insights-dashboard",
    title: "Insights Dashboard",
    group: "Insights",
    covers: [],
    render: () => (
      <>
        <Variant label="Data (FSRS on: Remembered now): expand a deck with its chevron, open it from the row">
          <Box>
            <InsightsScreen
              headingLevel={4}
              api={ok((p) => ({
                ...sampleInsightsTree(p),
                fsrsEnabled: true,
                masteryMethod: "fsrs",
              }))}
            />
          </Box>
        </Variant>
        <Variant label="Loading: skeleton rows">
          <Box>
            <InsightsScreen headingLevel={4} api={LOADING} />
          </Box>
        </Variant>
        <Variant label="Empty: no cards yet">
          <Box>
            <InsightsScreen headingLevel={4} api={EMPTY} />
          </Box>
        </Variant>
        <Variant label="Error: message and Try again">
          <Box>
            <InsightsScreen headingLevel={4} api={FAILING} />
          </Box>
        </Variant>
        <Variant label="Worst case (maturity: Well-known cards): 500 decks, depth 8, long and non-Latin names">
          <Box>
            <InsightsScreen headingLevel={4} api={ok(worstCaseInsightsTree)} />
          </Box>
        </Variant>
      </>
    ),
  },
];
