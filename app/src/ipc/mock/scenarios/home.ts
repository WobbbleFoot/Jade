/**
 * Mock overrides for the `home` feature. Owner: ui-study.
 * Typical commands: studyDeckTree, decks*, statsGraphs (heatmap). Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const homeScenario: Scenario = () => ({});
