/**
 * ThemeProvider (DESIGN_SYSTEM §2, §6, §7): combines the user's appearance preferences with the
 * OS state and writes the result onto <html> before paint. Components never read the OS directly;
 * they style with tokens, and read `useAppearance().resolved` only for behaviour (e.g. motion).
 *
 * Contract for UI agents:
 *   const { preferences, resolved, setPreferences, resetPreferences } = useAppearance();
 *   setPreferences({ accent: "green" });           // validated, persisted, applied
 *   resolved.reduceMotion / resolved.scheme / …   // effective values after OS + overrides
 *
 * It also provides the app-wide behaviour that depends on appearance: the tooltip group (500 ms
 * delay, instant once one is open; §3). Reduce Motion reaches CSS through the `reduce-motion`
 * class on <html> and components through `useReducedMotion()` (design/motion.ts).
 */
import { Tooltip } from "@base-ui/react/tooltip";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { type AppearancePreferences, DEFAULT_APPEARANCE, sanitizeAppearance } from "./preferences";
import { applyAppearance, type ResolvedAppearance, resolveAppearance } from "./resolve";
import { type AppearanceStorage, createLocalAppearanceStorage } from "./storage";
import {
  createLocalThemeStorage,
  parseTheme,
  serializeTheme,
  type ThemeDefinition,
  type ThemeError,
  themeCss,
  type ThemeStorage,
} from "./themes";
import {
  defaultSystemAppearanceSource,
  detectPlatform,
  type Platform,
  type SystemAppearance,
  type SystemAppearanceSource,
} from "./system";

export interface AppearanceContextValue {
  /** What the user chose (may say "system"). */
  preferences: AppearancePreferences;
  /** What the OS currently reports. */
  system: SystemAppearance;
  /** The effective appearance applied to <html>. */
  resolved: ResolvedAppearance;
  /** Merges, validates, persists and applies a change. */
  setPreferences: (
    change:
      | Partial<AppearancePreferences>
      | ((previous: AppearancePreferences) => Partial<AppearancePreferences>),
  ) => void;
  /** Back to the defaults (follow the system, glaukos accent, default text size). */
  resetPreferences: () => void;
  /** Imported user themes (built-ins are BUILT_IN_THEME_IDS; names come from i18n). */
  userThemes: readonly ThemeDefinition[];
  /** The active user theme, or null for "default" and the built-ins. */
  activeUserTheme: ThemeDefinition | null;
  /** Default card CSS of the active theme ("" if none). The card frame appends it. */
  cardCss: string;
  /** Validates and installs a theme file (replacing one with the same id). Does not activate it. */
  importTheme: (
    file: unknown,
  ) => { ok: true; theme: ThemeDefinition } | { ok: false; error: ThemeError };
  /** The theme file for a user theme, or null if there is no such theme. */
  exportTheme: (id: string) => string | null;
  /** Removes a user theme; if it was active, falls back to "default". */
  removeTheme: (id: string) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

/** Tooltips open after 500 ms, and instantly while another one is (or just was) open (§3). */
export const TOOLTIP_DELAY_MS = 500;

export interface ThemeProviderProps {
  children?: ReactNode;
  /** Where preferences persist. Default: localStorage. */
  storage?: AppearanceStorage;
  /** OS appearance. Default: matchMedia, plus the Tauri window theme inside Tauri. */
  source?: SystemAppearanceSource;
  /** Platform class. Default: detected from the user agent. */
  platform?: Platform;
  /** Element that receives the classes. Default: `document.documentElement`; `null` = none. */
  root?: HTMLElement | null;
  /** Where imported user themes persist. Default: localStorage. */
  themeStorage?: ThemeStorage;
}

/** Id of the <style> element that carries the active user theme. */
export const USER_THEME_STYLE_ID = "jade-user-theme";

export function ThemeProvider({
  children,
  storage,
  source,
  platform,
  root,
  themeStorage,
}: ThemeProviderProps) {
  const [store] = useState(() => storage ?? createLocalAppearanceStorage());
  const [systemSource] = useState(() => source ?? defaultSystemAppearanceSource());
  const [detectedPlatform] = useState(() => platform ?? detectPlatform());
  const [preferences, setPreferencesState] = useState<AppearancePreferences>(() => store.load());
  const [themeStore] = useState(() => themeStorage ?? createLocalThemeStorage());
  const [userThemes, setUserThemes] = useState<readonly ThemeDefinition[]>(() => themeStore.load());

  // Stable callbacks, so useSyncExternalStore subscribes once and not on every render, with or
  // without the React Compiler (THEME-SUBSCRIBE-LOOP).
  const subscribeSystem = useCallback(
    (onChange: () => void) => systemSource.subscribe(onChange),
    [systemSource],
  );
  const getSystem = useCallback(() => systemSource.get(), [systemSource]);
  const system = useSyncExternalStore(subscribeSystem, getSystem);
  const resolved = resolveAppearance(
    preferences,
    system,
    detectedPlatform,
    userThemes.map((t) => t.id),
  );
  const activeUserTheme = userThemes.find((t) => t.id === resolved.theme) ?? null;
  const userCss = activeUserTheme ? themeCss(activeUserTheme) : "";

  const target = root === undefined ? document.documentElement : root;
  useLayoutEffect(() => {
    if (target) applyAppearance(target, resolved);
  });
  useLayoutEffect(() => {
    if (!target) return;
    const doc = target.ownerDocument;
    let style = doc.getElementById(USER_THEME_STYLE_ID);
    if (userCss === "") {
      style?.remove();
      return;
    }
    if (!style) {
      style = doc.createElement("style");
      style.id = USER_THEME_STYLE_ID;
      doc.head.append(style);
    }
    // Values were canonicalised by themeCss (colours only), so this is not an injection vector.
    style.textContent = userCss;
  }, [target, userCss]);

  const saveThemes = (next: readonly ThemeDefinition[]) => {
    themeStore.save(next);
    setUserThemes(next);
  };

  const update = (next: AppearancePreferences) => {
    store.save(next);
    setPreferencesState(next);
  };

  const value: AppearanceContextValue = {
    preferences,
    system,
    resolved,
    setPreferences: (change) => {
      const patch = typeof change === "function" ? change(preferences) : change;
      update(sanitizeAppearance({ ...preferences, ...patch }, preferences));
    },
    resetPreferences: () => {
      update({ ...DEFAULT_APPEARANCE });
    },
    userThemes,
    activeUserTheme,
    cardCss: activeUserTheme?.cardCss ?? "",
    importTheme: (file) => {
      const result = parseTheme(file);
      if (result.ok) {
        saveThemes([...userThemes.filter((t) => t.id !== result.theme.id), result.theme]);
      }
      return result;
    },
    exportTheme: (id) => {
      const theme = userThemes.find((t) => t.id === id);
      return theme ? serializeTheme(theme) : null;
    },
    removeTheme: (id) => {
      saveThemes(userThemes.filter((t) => t.id !== id));
      if (preferences.theme === id) update({ ...preferences, theme: "default" });
    },
  };

  return (
    <AppearanceContext value={value}>
      <Tooltip.Provider delay={TOOLTIP_DELAY_MS}>{children}</Tooltip.Provider>
    </AppearanceContext>
  );
}

/** Appearance state and setters. Must be used inside <ThemeProvider>. */
export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext);
  if (value === null) throw new Error("useAppearance() must be used inside <ThemeProvider>");
  return value;
}

/** Like `useAppearance()`, but `null` outside <ThemeProvider> (for primitives that must not throw). */
export function useOptionalAppearance(): AppearanceContextValue | null {
  return useContext(AppearanceContext);
}
