/**
 * Mock overrides for the `notetypes` feature. Owner: ui-authoring.
 * Typical commands: notetypes*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const notetypesScenario: Scenario = () => ({});
