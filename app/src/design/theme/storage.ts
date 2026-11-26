/**
 * Where appearance preferences persist. They are per-device UI preferences, so the default store
 * is `localStorage` (works in Tauri and in the browser mock). Settings (P11) may swap in another
 * store through `ThemeProvider`'s `storage` prop.
 */
import { type AppearancePreferences, DEFAULT_APPEARANCE, sanitizeAppearance } from "./preferences";

export interface AppearanceStorage {
  load(): AppearancePreferences;
  save(preferences: AppearancePreferences): void;
}

export const APPEARANCE_STORAGE_KEY = "athena.appearance.v1";

/** A localStorage-backed store; falls back to defaults on missing, corrupt or blocked storage. */
export function createLocalAppearanceStorage(
  key: string = APPEARANCE_STORAGE_KEY,
  storage: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
): AppearanceStorage {
  return {
    load() {
      try {
        const raw = storage?.getItem(key);
        return raw ? sanitizeAppearance(JSON.parse(raw)) : { ...DEFAULT_APPEARANCE };
      } catch {
        return { ...DEFAULT_APPEARANCE };
      }
    },
    save(preferences) {
      try {
        storage?.setItem(key, JSON.stringify(preferences));
      } catch {
        // Storage full or blocked: the preference still applies for this session.
      }
    },
  };
}

/** An in-memory store (tests, gallery). */
export function createMemoryAppearanceStorage(
  initial: Partial<AppearancePreferences> = {},
): AppearanceStorage {
  let value = sanitizeAppearance(initial);
  return {
    load: () => value,
    save(preferences) {
      value = preferences;
    },
  };
}
