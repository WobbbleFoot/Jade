/**
 * Appearance preferences (DESIGN_SYSTEM §2.1, §2.2, §7) and their validation. These are per-device
 * UI preferences; the Settings screen edits them through `useAppearance().setPreferences`.
 */
import { isThemeId } from "./themes";

/** Light/Dark/System (System follows the OS, via Tauri's window theme or `prefers-color-scheme`). */
export type ColorSchemePreference = "system" | "light" | "dark";
export const COLOR_SCHEME_PREFERENCES = ["system", "light", "dark"] as const;

/** The accent colour picker (§2.1). Order is the order shown in Settings. */
export type AccentColor =
  "glaukos" | "blue" | "purple" | "pink" | "red" | "orange" | "yellow" | "green" | "graphite";
export const ACCENT_COLORS = [
  // The grey-green of the default look (§2.1); first in the picker.
  "glaukos",
  "blue",
  "purple",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "graphite",
] as const satisfies readonly AccentColor[];

/** Text size preference (§2.2). */
export type TextSize = "small" | "default" | "large" | "xlarge";
export const TEXT_SIZES = [
  "small",
  "default",
  "large",
  "xlarge",
] as const satisfies readonly TextSize[];
/** Root text factor per size. Mirrored by `[data-text-size]` in tokens.css (tested). */
export const TEXT_SIZE_FACTORS: Readonly<Record<TextSize, number>> = {
  small: 0.92,
  default: 1,
  large: 1.12,
  xlarge: 1.25,
};

/** An accessibility toggle that follows the OS unless forced on or off in Settings (§7). */
export type SystemToggle = "system" | "on" | "off";
export const SYSTEM_TOGGLES = ["system", "on", "off"] as const satisfies readonly SystemToggle[];

export interface AppearancePreferences {
  /** Theme id (P14.03): "default", a built-in ("graphite", "paper") or an imported user theme. */
  theme: string;
  colorScheme: ColorSchemePreference;
  accent: AccentColor;
  textSize: TextSize;
  reduceMotion: SystemToggle;
  reduceTransparency: SystemToggle;
  increaseContrast: SystemToggle;
}

export const DEFAULT_APPEARANCE: Readonly<AppearancePreferences> = {
  theme: "default",
  colorScheme: "system",
  accent: "glaukos",
  textSize: "default",
  reduceMotion: "system",
  reduceTransparency: "system",
  increaseContrast: "system",
};

function pick<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/**
 * Coerces untrusted input (storage, IPC) into valid preferences: unknown or invalid fields fall
 * back to `base` field by field, so a newer/older stored shape never breaks startup.
 */
export function sanitizeAppearance(
  input: unknown,
  base: AppearancePreferences = DEFAULT_APPEARANCE,
): AppearancePreferences {
  const raw: Record<string, unknown> =
    typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  return {
    theme: isThemeId(raw["theme"]) ? raw["theme"] : base.theme,
    colorScheme: pick(COLOR_SCHEME_PREFERENCES, raw["colorScheme"], base.colorScheme),
    accent: pick(ACCENT_COLORS, raw["accent"], base.accent),
    textSize: pick(TEXT_SIZES, raw["textSize"], base.textSize),
    reduceMotion: pick(SYSTEM_TOGGLES, raw["reduceMotion"], base.reduceMotion),
    reduceTransparency: pick(SYSTEM_TOGGLES, raw["reduceTransparency"], base.reduceTransparency),
    increaseContrast: pick(SYSTEM_TOGGLES, raw["increaseContrast"], base.increaseContrast),
  };
}
