/**
 * The Insights screen as the app frame mounts it: the three Insights preferences from Settings
 * (map colours, deck streak, Card Detail rows) are read here and handed to `InsightsScreen`, so a
 * change in Settings shows on the open screen at once. Lives in this lazy chunk, which keeps the
 * hook (and its model) out of the startup bundle; only `features/settings/index.ts` is imported,
 * never the Settings UI.
 */
import { useInsightsSettings } from "../settings";
import { InsightsScreen, type InsightsScreenProps } from "./InsightsScreen";

export type InsightsRouteProps = Omit<
  InsightsScreenProps,
  "mapTheme" | "showDeckStreak" | "cardStatRows"
>;

export function InsightsRoute(props: InsightsRouteProps) {
  const { mapTheme, showDeckStreak, cardStatRows } = useInsightsSettings();
  return (
    <InsightsScreen
      {...props}
      mapTheme={mapTheme}
      showDeckStreak={showDeckStreak}
      cardStatRows={cardStatRows}
    />
  );
}
