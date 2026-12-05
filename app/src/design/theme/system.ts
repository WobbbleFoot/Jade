/**
 * What the OS says about appearance (DESIGN_SYSTEM §6, §7), behind a small adapter so the same
 * ThemeProvider runs in the Tauri webview, in the browser mock (`pnpm dev:mock`) and in tests.
 *
 * - Browser: `prefers-color-scheme`, `prefers-reduced-motion`, `prefers-reduced-transparency`,
 *   `prefers-contrast: more` via `matchMedia`.
 * - Tauri: the window theme from `getCurrentWindow().theme()` / `onThemeChanged` overrides
 *   `prefers-color-scheme` (WebKitGTK does not always follow the GTK/portal setting).
 */
import { isTauri } from "@tauri-apps/api/core";

export type Platform = "mac" | "win" | "linux";

export interface SystemAppearance {
  dark: boolean;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  increaseContrast: boolean;
}

export interface SystemAppearanceSource {
  /** Current snapshot. Must return the same object until something changes. */
  get(): SystemAppearance;
  /** Calls `onChange` after every change; returns an unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}

export const NO_SYSTEM_PREFERENCES: Readonly<SystemAppearance> = {
  dark: false,
  reduceMotion: false,
  reduceTransparency: false,
  increaseContrast: false,
};

const QUERIES = {
  dark: "(prefers-color-scheme: dark)",
  reduceMotion: "(prefers-reduced-motion: reduce)",
  reduceTransparency: "(prefers-reduced-transparency: reduce)",
  increaseContrast: "(prefers-contrast: more)",
} as const satisfies Record<keyof SystemAppearance, string>;

type MatchMedia = (query: string) => MediaQueryList;

/** The OS theme as Tauri reports it, if running inside Tauri. */
export interface WindowThemeSource {
  current(): Promise<"light" | "dark" | null>;
  onChange(handler: (theme: "light" | "dark") => void): Promise<() => void>;
}

export interface SystemSourceOptions {
  matchMedia?: MatchMedia | undefined;
  windowTheme?: WindowThemeSource | undefined;
}

/** Builds a source from `matchMedia` and, optionally, the Tauri window theme. */
export function createSystemAppearanceSource(
  options: SystemSourceOptions = {},
): SystemAppearanceSource {
  const matchMedia =
    options.matchMedia ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : undefined);
  const lists = matchMedia
    ? (Object.fromEntries(
        Object.entries(QUERIES).map(([key, query]) => [key, matchMedia(query)]),
      ) as Record<keyof SystemAppearance, MediaQueryList>)
    : undefined;

  let windowDark: boolean | null = null;
  const read = (): SystemAppearance => {
    if (!lists) return { ...NO_SYSTEM_PREFERENCES, dark: windowDark ?? false };
    return {
      dark: windowDark ?? lists.dark.matches,
      reduceMotion: lists.reduceMotion.matches,
      reduceTransparency: lists.reduceTransparency.matches,
      increaseContrast: lists.increaseContrast.matches,
    };
  };

  let snapshot = read();
  const listeners = new Set<() => void>();
  /**
   * Re-reads the OS and replaces the snapshot only if a value changed, so `get()` keeps returning
   * the same object otherwise (the contract above). Returns whether it changed.
   */
  const syncSnapshot = (): boolean => {
    const next = read();
    if (sameAppearance(next, snapshot)) return false;
    snapshot = next;
    return true;
  };
  const refresh = () => {
    if (!syncSnapshot()) return;
    for (const listener of listeners) listener();
  };

  let teardown: (() => void) | undefined;
  const start = () => {
    const cleanups: (() => void)[] = [];
    if (lists) {
      for (const list of Object.values(lists)) {
        list.addEventListener("change", refresh);
        cleanups.push(() => {
          list.removeEventListener("change", refresh);
        });
      }
    }
    const theme = options.windowTheme;
    if (theme) {
      let active = true;
      const apply = (value: "light" | "dark" | null) => {
        if (!active) return;
        windowDark = value === null ? null : value === "dark";
        refresh();
      };
      theme.current().then(apply, () => undefined);
      const unlisten = theme.onChange(apply).catch(() => () => undefined);
      cleanups.push(() => {
        active = false;
        void unlisten.then((fn) => {
          fn();
        });
      });
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  };

  return {
    get: () => snapshot,
    subscribe(onChange) {
      listeners.add(onChange);
      if (listeners.size === 1) {
        // Catch up on anything that changed while nobody listened, but keep the same object if
        // nothing did: a fresh object here made useSyncExternalStore re-render, resubscribe and
        // loop until React unmounted the root (THEME-SUBSCRIBE-LOOP, docs/research/BLANK-WINDOW.md).
        syncSnapshot();
        teardown = start();
      }
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) {
          teardown?.();
          teardown = undefined;
        }
      };
    },
  };
}

function sameAppearance(a: SystemAppearance, b: SystemAppearance): boolean {
  return (Object.keys(a) as (keyof SystemAppearance)[]).every((key) => a[key] === b[key]);
}

/** True inside the Tauri webview (not in the browser mock, which only fakes IPC). */
export function isTauriRuntime(): boolean {
  return isTauri();
}

/** The Tauri window theme adapter; loaded lazily so browser builds never touch window APIs. */
export const tauriWindowTheme: WindowThemeSource = {
  async current() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().theme();
  },
  async onChange(handler) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().onThemeChanged(({ payload }) => {
      handler(payload);
    });
  },
};

/** The default source for the running app. */
export function defaultSystemAppearanceSource(): SystemAppearanceSource {
  return createSystemAppearanceSource({
    windowTheme: isTauriRuntime() ? tauriWindowTheme : undefined,
  });
}

/** Platform for `<html class="platform-…">` (§6), from the user agent (works in all webviews). */
export function detectPlatform(
  nav: Pick<Navigator, "userAgent"> | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator,
): Platform {
  const ua = nav?.userAgent ?? "";
  if (/Mac|iPhone|iPad/i.test(ua)) return "mac";
  if (/Win/i.test(ua)) return "win";
  return "linux";
}
