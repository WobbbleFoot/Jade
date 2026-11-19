/**
 * Mock overrides for the `sync` feature. Owner: sync.
 * Typical commands: sync*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const syncScenario: Scenario = () => ({});
