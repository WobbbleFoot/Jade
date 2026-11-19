/**
 * ThemeProvider (DESIGN_SYSTEM §2, §6, §7): combines the user's appearance preferences with the
 * OS state and writes the result onto <html> before paint. Components never read the OS directly;
 * they style with tokens, and read `useAppearance().resolved` only for behaviour (e.g. motion).
 *
 * Contract for UI agents:
 *   const { preferences, resolved, setPreferences, resetPreferences } = useAppearance();
 *   setPreferences({ accent: "green" });           // validated, persisted, applied
 *   resolved.reduceMotion / resolved.scheme / …   // effective values after OS + overrides
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { type AppearancePreferences, DEFAULT_APPEARANCE, sanitizeAppearance } from "./preferences";
import { applyAppearance, type ResolvedAppearance, resolveAppearance } from "./resolve";
import { type AppearanceStorage, createLocalAppearanceStorage } from "./storage";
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
  /** Back to the defaults (follow the system, blue accent, default text size). */
  resetPreferences: () => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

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
}

export function ThemeProvider({ children, storage, source, platform, root }: ThemeProviderProps) {
  const [store] = useState(() => storage ?? createLocalAppearanceStorage());
  const [systemSource] = useState(() => source ?? defaultSystemAppearanceSource());
  const [detectedPlatform] = useState(() => platform ?? detectPlatform());
  const [preferences, setPreferencesState] = useState<AppearancePreferences>(() => store.load());

  const system = useSyncExternalStore(
    (onChange) => systemSource.subscribe(onChange),
    () => systemSource.get(),
  );
  const resolved = resolveAppearance(preferences, system, detectedPlatform);

  const target = root === undefined ? document.documentElement : root;
  useLayoutEffect(() => {
    if (target) applyAppearance(target, resolved);
  });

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
  };

  return <AppearanceContext value={value}>{children}</AppearanceContext>;
}

/** Appearance state and setters. Must be used inside <ThemeProvider>. */
export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext);
  if (value === null) throw new Error("useAppearance() must be used inside <ThemeProvider>");
  return value;
}
