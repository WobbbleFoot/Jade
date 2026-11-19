/**
 * Mock overrides for the `options` feature. Owner: ui-authoring.
 * Typical commands: decksConfig*, schedulerFsrs*, schedulerCustomScript*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const optionsScenario: Scenario = () => ({});
