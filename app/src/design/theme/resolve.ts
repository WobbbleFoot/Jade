/**
 * Preferences + OS state → the effective appearance, and how it is written onto <html>
 * (classes/attributes documented at the top of tokens.css).
 */
import type { AccentColor, AppearancePreferences, SystemToggle, TextSize } from "./preferences";
import { TEXT_SIZE_FACTORS } from "./preferences";
import { isBuiltInTheme } from "./themes";
import type { Platform, SystemAppearance } from "./system";

export interface ResolvedAppearance {
  /** Active theme id; an unknown/removed user theme resolves to "default". */
  theme: string;
  scheme: "light" | "dark";
  increaseContrast: boolean;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  accent: AccentColor;
  textSize: TextSize;
  /** Root text factor (0.92 / 1 / 1.12 / 1.25). */
  textScale: number;
  platform: Platform;
}

function toggle(preference: SystemToggle, system: boolean): boolean {
  return preference === "system" ? system : preference === "on";
}

export function resolveAppearance(
  preferences: AppearancePreferences,
  system: SystemAppearance,
  platform: Platform,
  /** Ids of the installed user themes (built-ins are always available). */
  userThemes: readonly string[] = [],
): ResolvedAppearance {
  const scheme =
    preferences.colorScheme === "system"
      ? system.dark
        ? "dark"
        : "light"
      : preferences.colorScheme;
  const theme =
    isBuiltInTheme(preferences.theme) || userThemes.includes(preferences.theme)
      ? preferences.theme
      : "default";
  return {
    theme,
    scheme,
    increaseContrast: toggle(preferences.increaseContrast, system.increaseContrast),
    reduceMotion: toggle(preferences.reduceMotion, system.reduceMotion),
    reduceTransparency: toggle(preferences.reduceTransparency, system.reduceTransparency),
    accent: preferences.accent,
    textSize: preferences.textSize,
    textScale: TEXT_SIZE_FACTORS[preferences.textSize],
    platform,
  };
}

const MANAGED_CLASSES = [
  "theme-light",
  "theme-dark",
  "contrast-more",
  "reduce-motion",
  "reduce-transparency",
  "platform-mac",
  "platform-win",
  "platform-linux",
] as const;

/** Writes the appearance onto `root` (normally `document.documentElement`). Idempotent. */
export function applyAppearance(root: HTMLElement, appearance: ResolvedAppearance): void {
  const wanted = new Set<string>([`theme-${appearance.scheme}`, `platform-${appearance.platform}`]);
  if (appearance.increaseContrast) wanted.add("contrast-more");
  if (appearance.reduceMotion) wanted.add("reduce-motion");
  if (appearance.reduceTransparency) wanted.add("reduce-transparency");
  for (const cls of MANAGED_CLASSES) root.classList.toggle(cls, wanted.has(cls));
  root.dataset["theme"] = appearance.theme;
  root.dataset["accent"] = appearance.accent;
  root.dataset["textSize"] = appearance.textSize;
}
