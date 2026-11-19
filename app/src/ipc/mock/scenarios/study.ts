/**
 * Mock overrides for the `study` feature. Owner: ui-study.
 * Typical commands: studyQueuedCards, studyCounts, schedulerAnswerCard, schedulerStates, renderCard, renderCompareAnswer, scheduler bury, suspend, flag. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const studyScenario: Scenario = () => ({});
