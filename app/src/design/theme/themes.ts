/**
 * Themes (P14.03): named sets of token overrides for both colour schemes, plus optional default
 * card CSS. Built-in themes ("graphite", "paper") live in tokens.css (so the contrast test covers
 * them); user themes are JSON files that are validated here and injected as CSS by ThemeProvider.
 *
 * File format (export/import):
 *   {
 *     "format": "athena-theme", "version": 1,
 *     "id": "solarized", "name": "Solarized",
 *     "light": { "--bg-window": "#fdf6e3", … },   // THEMEABLE_TOKENS only, colours only
 *     "dark":  { … },
 *     "cardCss": ".card { … }"                     // optional; for the sandboxed card iframe
 *   }
 *
 * Safety: token names are allow-listed and every value is parsed and re-serialised as `rgba()`,
 * so a theme file can never inject arbitrary CSS into the app. Card CSS only ever runs inside the
 * sandboxed card iframe (ADR-0006); a `</` sequence is rejected so it cannot close its <style>.
 */
import { composite, contrastRatio, parseColor, type Rgba } from "../color";

export const THEME_FORMAT = "athena-theme";
export const THEME_VERSION = 1;

/**
 * Built-in themes, in Settings order. "default" is the stock token set, shown under the app's
 * own name; "deep-jade" is the same language on nephrite-dark, green surfaces (§2.1). "paper" is
 * shown as Amber (A-THEME-AMBER, A-AMBER-NAME-ONLY): the id stays, because it is stored in
 * `jade.appearance.v2` and resolveAppearance drops an unknown id back to "default".
 */
export const BUILT_IN_THEME_IDS = ["default", "deep-jade", "graphite", "paper"] as const;
export type BuiltInThemeId = (typeof BUILT_IN_THEME_IDS)[number];

/** The page tint's three colours (§2.1). A theme has a tint only where it sets all of them. */
const TINT_COLOR_TOKENS = ["--tint-glaukos", "--tint-olive", "--tint-gold"] as const;
/** The tint's strength: set by tokens.css and the built-in themes, never by a theme file. */
export const TINT_STRENGTH_TOKEN = "--tint-opacity";

/** Scheme tokens a theme may override (surfaces, fills, labels, hairlines, controls, hues). */
export const THEMEABLE_TOKENS = [
  "--bg-window",
  "--bg-content",
  "--bg-elevated",
  "--bg-grouped",
  "--bg-grouped-row",
  "--bg-sidebar-translucent",
  "--bg-sidebar-opaque",
  "--fill-1",
  "--fill-2",
  "--fill-3",
  "--label",
  "--label-2",
  "--label-3",
  "--label-disabled",
  "--separator",
  "--separator-opaque",
  "--control-border",
  "--control-knob",
  "--scrim",
  ...TINT_COLOR_TOKENS,
  ...(
    ["glaukos", "blue", "purple", "pink", "red", "orange", "yellow", "green", "graphite"] as const
  ).flatMap((hue) => [
    `--system-${hue}`,
    `--system-${hue}-text`,
    `--system-${hue}-fill`,
    `--system-${hue}-on-fill`,
  ]),
  "--system-teal",
  "--system-teal-text",
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `--chart-${String(n)}`),
] as const;

export type ThemeScheme = "light" | "dark";
export type TokenOverrides = Readonly<Record<string, string>>;

export interface ThemeDefinition {
  id: string;
  name: string;
  light: TokenOverrides;
  dark: TokenOverrides;
  /** Default card CSS for notetypes that don't style themselves (optional). */
  cardCss?: string | undefined;
}

export type ThemeErrorCode =
  | "invalid-json"
  | "wrong-format"
  | "unsupported-version"
  | "invalid-id"
  | "reserved-id"
  | "invalid-name"
  | "unknown-token"
  | "invalid-color"
  | "invalid-card-css";

export interface ThemeError {
  code: ThemeErrorCode;
  /** The offending token/field, when there is one. */
  detail?: string | undefined;
}

export type ThemeParseResult =
  { ok: true; theme: ThemeDefinition } | { ok: false; error: ThemeError };

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_NAME = 60;
export const MAX_CARD_CSS = 64 * 1024;
const TOKENS = new Set<string>(THEMEABLE_TOKENS);

export function isBuiltInTheme(id: string): id is BuiltInThemeId {
  return (BUILT_IN_THEME_IDS as readonly string[]).includes(id);
}

/** A theme id is well-formed (lowercase letters, digits, hyphens; ≤ 40). */
export function isThemeId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function canonical(c: Rgba): string {
  const a = Math.round(c.a * 1000) / 1000;
  return `rgba(${String(c.r)}, ${String(c.g)}, ${String(c.b)}, ${String(a)})`;
}

function parseOverrides(
  input: unknown,
): { ok: true; value: Record<string, string> } | { ok: false; error: ThemeError } {
  if (input === undefined) return { ok: true, value: {} };
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: { code: "wrong-format" } };
  }
  const value: Record<string, string> = {};
  for (const [token, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!TOKENS.has(token)) return { ok: false, error: { code: "unknown-token", detail: token } };
    if (typeof raw !== "string")
      return { ok: false, error: { code: "invalid-color", detail: token } };
    try {
      value[token] = canonical(parseColor(raw));
    } catch {
      return { ok: false, error: { code: "invalid-color", detail: token } };
    }
  }
  return { ok: true, value };
}

/** Validates a theme file (string or already-parsed JSON). Values come back canonicalised. */
export function parseTheme(input: unknown): ThemeParseResult {
  let data: unknown = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      return { ok: false, error: { code: "invalid-json" } };
    }
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, error: { code: "wrong-format" } };
  }
  const raw = data as Record<string, unknown>;
  if (raw["format"] !== THEME_FORMAT) return { ok: false, error: { code: "wrong-format" } };
  if (raw["version"] !== THEME_VERSION)
    return { ok: false, error: { code: "unsupported-version" } };
  const id = raw["id"];
  if (!isThemeId(id)) return { ok: false, error: { code: "invalid-id" } };
  if (isBuiltInTheme(id)) return { ok: false, error: { code: "reserved-id", detail: id } };
  const name = raw["name"];
  if (typeof name !== "string" || name.trim() === "" || name.length > MAX_NAME) {
    return { ok: false, error: { code: "invalid-name" } };
  }
  const light = parseOverrides(raw["light"]);
  if (!light.ok) return light;
  const dark = parseOverrides(raw["dark"]);
  if (!dark.ok) return dark;
  const cardCss = raw["cardCss"];
  if (
    cardCss !== undefined &&
    (typeof cardCss !== "string" || cardCss.length > MAX_CARD_CSS || cardCss.includes("</"))
  ) {
    return { ok: false, error: { code: "invalid-card-css" } };
  }
  return {
    ok: true,
    theme: {
      id,
      name: name.trim(),
      light: light.value,
      dark: dark.value,
      ...(cardCss === undefined || cardCss === "" ? {} : { cardCss }),
    },
  };
}

/** The theme file for export (pretty-printed JSON, stable key order). */
export function serializeTheme(theme: ThemeDefinition): string {
  const file: Record<string, unknown> = {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    id: theme.id,
    name: theme.name,
    light: theme.light,
    dark: theme.dark,
  };
  if (theme.cardCss !== undefined) file["cardCss"] = theme.cardCss;
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * The CSS for a user theme. Selectors have the specificity of `.theme-light` and the style is
 * appended after tokens.css, so the theme beats the stock scheme while Increased contrast
 * (`.theme-light.contrast-more`) still wins over it.
 */
export function themeCss(theme: ThemeDefinition): string {
  const block = (scheme: ThemeScheme, overrides: TokenOverrides) => {
    const decls = Object.entries(overrides)
      .filter(([token]) => TOKENS.has(token))
      .map(([token, value]) => `  ${token}: ${canonical(parseColor(value))};`);
    // The stock tint colours belong to the stock page: without its own, the theme shows none.
    if (!TINT_COLOR_TOKENS.every((token) => token in overrides)) {
      decls.push(`  ${TINT_STRENGTH_TOKEN}: 0;`);
    }
    return decls.length === 0
      ? ""
      : `.theme-${scheme}:where([data-theme="${theme.id}"]) {\n${decls.join("\n")}\n}\n`;
  };
  return isThemeId(theme.id) ? block("light", theme.light) + block("dark", theme.dark) : "";
}

export interface ThemeContrastWarning {
  scheme: ThemeScheme;
  foreground: string;
  background: string;
  ratio: number;
}

const LABELS = ["--label", "--label-2", "--label-3"] as const;
const SURFACES = ["--bg-window", "--bg-content", "--bg-elevated", "--bg-grouped-row"] as const;

/**
 * Labels the theme sets that fall below WCAG AA (4.5:1) on surfaces it sets. Settings shows these
 * as a warning on import; Increase Contrast still forces strong labels.
 */
export function themeContrastWarnings(theme: ThemeDefinition): ThemeContrastWarning[] {
  const out: ThemeContrastWarning[] = [];
  for (const scheme of ["light", "dark"] as const) {
    const o = theme[scheme];
    for (const bgToken of SURFACES) {
      const bgRaw = o[bgToken];
      if (bgRaw === undefined) continue;
      const bg = parseColor(bgRaw);
      for (const fgToken of LABELS) {
        const fgRaw = o[fgToken];
        if (fgRaw === undefined) continue;
        const ratio = contrastRatio(composite(parseColor(fgRaw), bg), bg);
        if (ratio < 4.5) {
          out.push({
            scheme,
            foreground: fgToken,
            background: bgToken,
            ratio: Math.round(ratio * 100) / 100,
          });
        }
      }
    }
  }
  return out;
}

/** Where user themes persist (per device, like the appearance preferences). */
export interface ThemeStorage {
  load(): ThemeDefinition[];
  save(themes: readonly ThemeDefinition[]): void;
}

export const THEME_STORAGE_KEY = "athena.themes.v1";

function revalidate(list: unknown): ThemeDefinition[] {
  if (!Array.isArray(list)) return [];
  const out: ThemeDefinition[] = [];
  for (const item of list) {
    const parsed = parseTheme({
      format: THEME_FORMAT,
      version: THEME_VERSION,
      ...(item as object),
    });
    if (parsed.ok && !out.some((t) => t.id === parsed.theme.id)) out.push(parsed.theme);
  }
  return out;
}

export function createLocalThemeStorage(
  key: string = THEME_STORAGE_KEY,
  storage: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
): ThemeStorage {
  return {
    load() {
      try {
        const raw = storage?.getItem(key);
        return raw ? revalidate(JSON.parse(raw)) : [];
      } catch {
        return [];
      }
    },
    save(themes) {
      try {
        storage?.setItem(key, JSON.stringify(themes));
      } catch {
        // Storage full or blocked: the themes still apply for this session.
      }
    },
  };
}

export function createMemoryThemeStorage(initial: readonly ThemeDefinition[] = []): ThemeStorage {
  let value = [...initial];
  return {
    load: () => value,
    save(themes) {
      value = [...themes];
    },
  };
}
