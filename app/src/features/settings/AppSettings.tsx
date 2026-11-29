/**
 * The user's settings, for the whole app.
 *
 * The Settings window edits them; everything else reads them here:
 *
 *   const { ui, prefs, loaded } = useAppSettings();
 *   if (ui.twoButtonMode) …
 *
 * `ui` are the UI preferences (one JSON entry in the collection's config, `UI_PREFS_KEY`) and
 * `prefs` the typed collection preferences. Both live in the collection, so they survive a restart
 * and travel with a profile and with sync. `<AppSettingsProvider>` (mounted once, in main.tsx)
 * loads them when the window opens and follows every change: one saved in the Settings window, one
 * made in another window, an undo, a profile switch. Appearance (theme, text size, motion) is
 * device-local and has its own provider (`design/theme`).
 *
 * Until the saved values have arrived `loaded` is false and `ui` holds the defaults; act on a
 * setting at launch only once `loaded` is true. Without a provider (unit tests, the gallery) the
 * hook returns the defaults; wrap a test in `<AppSettingsContext value={…}>` to choose values.
 */
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { rememberLocale } from "../../i18n/locales";
import type { Preferences } from "../../ipc/bindings";
import { INSIGHTS_ENABLED_KEY, normaliseInsightsEnabled } from "../../app-frame/insights-enabled";
import { useConfigGetJson, useConfigGetPreferences } from "../../ipc/queries";
import { DEFAULT_UI_PREFS, sanitizeUiPrefs, UI_PREFS_KEY, type UiPrefs } from "./model";

export interface AppSettings {
  /** UI preferences. The defaults until loaded, and for any field that cannot be read. */
  ui: UiPrefs;
  /** Collection preferences (day rollover, session time limit…), or null until loaded. */
  prefs: Preferences | null;
  /** The deck last selected for study (the collection's `curDeck`), if known. */
  lastDeckId: number | null;
  /** Whether the Insights feature is switched on (A-P18). Off until loaded and by default (absent = off). */
  insightsEnabled?: boolean | undefined;
  /** True once the saved values have arrived (or could not be read: no collection open). */
  loaded: boolean;
}

export const AppSettingsContext = createContext<AppSettings>({
  ui: DEFAULT_UI_PREFS,
  prefs: null,
  lastDeckId: null,
  insightsEnabled: false,
  loaded: false,
});

/** The collection's config key for the current deck (reference format); the core keeps it up to date. */
const CURRENT_DECK_KEY = "curDeck";

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const ui = useConfigGetJson(UI_PREFS_KEY);
  const prefs = useConfigGetPreferences();
  const deck = useConfigGetJson(CURRENT_DECK_KEY);
  const insights = useConfigGetJson(INSIGHTS_ENABLED_KEY);
  const value: AppSettings = {
    ui: sanitizeUiPrefs(ui.data ?? null),
    prefs: prefs.data ?? null,
    lastDeckId: typeof deck.data === "number" ? deck.data : null,
    insightsEnabled: normaliseInsightsEnabled(insights.data),
    loaded: !ui.isPending && !prefs.isPending && !deck.isPending,
  };
  // Mirror the language to the device so the next start reads it before the first render (i18n/locales.ts).
  // Only once a saved value exists: no collection (or no saved choice) must not reset the device's.
  const saved = ui.data != null;
  const { language } = value.ui;
  useEffect(() => {
    if (saved) rememberLocale(language);
  }, [saved, language]);
  return <AppSettingsContext value={value}>{children}</AppSettingsContext>;
}

export function useAppSettings(): AppSettings {
  return useContext(AppSettingsContext);
}
