/**
 * Mock overrides for the `profiles` feature. Owner: ui-authoring.
 * Typical commands: profiles*, exportListBackups, exportBackupNow. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const profilesScenario: Scenario = () => ({});
