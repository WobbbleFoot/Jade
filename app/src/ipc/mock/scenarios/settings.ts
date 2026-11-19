/**
 * Mock overrides for the `settings` feature. Owner: ui-authoring.
 * Typical commands: configGet…, configSet…. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const settingsScenario: Scenario = () => ({});
