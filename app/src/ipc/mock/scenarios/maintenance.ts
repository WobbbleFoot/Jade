/**
 * Mock overrides for the `maintenance` feature. Owner: ui-authoring.
 * Typical commands: maintenance*, media*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const maintenanceScenario: Scenario = () => ({});
