/**
 * Mock overrides for the `settings` feature. Owner: ui-authoring.
 * Typical commands: configGet…, configSet…. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * `?insights=on` opens the app with the Insights switch already saved as on (P18.11), for e2e
 * flows that start from an Insights screen. Without it the feature is off, as on a fresh profile.
 */
import { INSIGHTS_ENABLED_KEY } from "../../../app-frame/insights-enabled";
import type { Scenario } from "./types";

export const settingsScenario: Scenario = (store) => {
  const search = typeof window === "undefined" ? "" : window.location.search;
  if (new URLSearchParams(search).get("insights") === "on") {
    store.config.set(INSIGHTS_ENABLED_KEY, true);
  }
  return {};
};
