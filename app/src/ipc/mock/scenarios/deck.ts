/**
 * Mock overrides for the `deck` feature. Owner: ui-study.
 * Typical commands: studyCongratsInfo, schedulerCustomStudy*, schedulerFiltered*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const deckScenario: Scenario = () => ({});
