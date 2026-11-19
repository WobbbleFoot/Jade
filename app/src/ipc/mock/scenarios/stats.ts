/**
 * Mock overrides for the `stats` feature. Owner: ui-study.
 * Typical commands: statsGraphs, statsCard. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const statsScenario: Scenario = () => ({});
