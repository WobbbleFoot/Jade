/**
 * Whether the Insights screens exist in the app (A-P18: switchable, off by default; once the user
 * turns it on it stays on in every later session). The value is the collection config entry
 * `insights.enabled`, saved from Settings through the undoable config path (D11).
 *
 * This file imports nothing, so the startup chunk (the frame, `AppSettingsProvider`) can read the
 * key without pulling in Settings or its messages. Anything but a stored `true`, including "not
 * loaded yet" and a collection that cannot be read, means off.
 */
export const INSIGHTS_ENABLED_KEY = "insights.enabled";

export function normaliseInsightsEnabled(stored: unknown): boolean {
  return stored === true;
}
