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

/** The athena prefix stays until JADE-RENAME's script renames it (CLAUDE.md: never by hand). */
export const APPEARANCE_STORAGE_KEY = "athena.appearance.v2";
/** The previous key: read once to move its preferences, never written or removed. */
export const LEGACY_APPEARANCE_STORAGE_KEY = "athena.appearance.v1";

/** A localStorage-backed store; falls back to defaults on missing, corrupt or blocked storage. */
export function createLocalAppearanceStorage(
  key: string = APPEARANCE_STORAGE_KEY,
  storage: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
): AppearanceStorage {
  function write(preferences: AppearancePreferences) {
    try {
      storage?.setItem(key, JSON.stringify(preferences));
    } catch {
      // Storage full or blocked: the preference still applies for this session.
    }
  }
  return {
    load() {
      try {
        const raw = storage?.getItem(key);
        if (raw) return sanitizeAppearance(JSON.parse(raw));
        const legacy = storage?.getItem(LEGACY_APPEARANCE_STORAGE_KEY);
        if (!legacy) return { ...DEFAULT_APPEARANCE };
        const moved = sanitizeAppearance(JSON.parse(legacy));
        // Blue was the old default and was saved with every change, so it cannot be told from a
        // choice: it moves to the new default once (owner, A-APPLE-WEB-3).
        if (moved.accent === "blue") moved.accent = "glaukos";
        write(moved);
        return moved;
      } catch {
        return { ...DEFAULT_APPEARANCE };
      }
    },
    save: write,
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
