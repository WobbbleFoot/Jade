/**
 * Read hook for the Insights preferences: `{ enabled, mapTheme, cardStatRows, showDeckStreak }`, already
 * normalised (§9). It reads the config through the query cache, so a change saved in Settings,
 * an undo, or a change from another window shows up at once. Defaults until loaded.
 */
import { useMemo } from "react";
import { normaliseInsightsEnabled } from "../../app-frame/insights-enabled";
import { useConfigGetJson } from "../../ipc/queries";
import {
  INSIGHTS_KEYS,
  type InsightsSettings,
  normaliseCardStatRows,
  normaliseMapTheme,
  normaliseShowDeckStreak,
} from "./insightsModel";

export function useInsightsSettings(): InsightsSettings {
  const enabled = useConfigGetJson(INSIGHTS_KEYS.enabled).data;
  const theme = useConfigGetJson(INSIGHTS_KEYS.mapTheme).data;
  const rows = useConfigGetJson(INSIGHTS_KEYS.cardStatRows).data;
  const streak = useConfigGetJson(INSIGHTS_KEYS.showDeckStreak).data;
  return useMemo(
    () => ({
      enabled: normaliseInsightsEnabled(enabled),
      mapTheme: normaliseMapTheme(theme),
      cardStatRows: normaliseCardStatRows(rows),
      showDeckStreak: normaliseShowDeckStreak(streak),
    }),
    [enabled, theme, rows, streak],
  );
}
