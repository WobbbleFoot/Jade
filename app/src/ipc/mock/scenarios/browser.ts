/**
 * Mock overrides for the `browser` feature. Owner: ui-authoring.
 * Typical commands: browser*, search*, tags*, schedulerSetDueDate, schedulerForget, schedulerReposition. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const browserScenario: Scenario = () => ({});
