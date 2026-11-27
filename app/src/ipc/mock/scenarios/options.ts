/**
 * Mock overrides for the `options` feature. Owner: ui-authoring.
 * Typical commands: decksConfig*, schedulerFsrs*, schedulerCustomScript*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

/** 21 plausible FSRS-6 parameters, returned by the mock optimiser. */
export const MOCK_OPTIMISED_PARAMS = [
  0.2172, 1.1771, 3.2602, 16.1507, 7.0114, 0.57, 2.0966, 0.0069, 1.5261, 0.112, 1.0178, 1.849,
  0.1133, 0.3127, 2.2934, 0.2191, 3.0004, 0.7536, 0.3332, 0.1437, 0.2,
];

export const optionsScenario: Scenario = (store) => ({
  // FSRS is on for new collections (owner decision A-Q10).
  configGetBool: ({ key }) => store.bools.get(key) ?? key === "fsrs",
  schedulerFsrsComputeParams: () => ({
    params: MOCK_OPTIMISED_PARAMS,
    fsrsItems: 4_812,
    notEnoughData: false,
  }),
  // Optimised parameters fit better than the current ones.
  schedulerFsrsEvaluate: ({ params }) =>
    params.length === 0 || params[0] !== MOCK_OPTIMISED_PARAMS[0]
      ? { logLoss: 0.3412, rmseBins: 0.0561 }
      : { logLoss: 0.3098, rmseBins: 0.0417 },
});
