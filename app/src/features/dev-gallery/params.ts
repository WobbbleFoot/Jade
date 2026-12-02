/**
 * URL parameters of the dev gallery (P10.07). The gallery is a dev-only Vite page
 * (`/src/features/dev-gallery/index.html`, never in the production build inputs):
 *   ?theme=light|dark|light-hc|dark-hc   colour scheme + Increase Contrast (default light)
 *   ?motion=reduce                       Reduce Motion on
 *   ?transparency=reduce                 Reduce Transparency on
 *   ?section=<id>                        render one section alone (screenshots, deep links)
 *   ?palette=deep-jade|graphite|paper    a built-in app theme (P14.03; default = stock tokens)
 *   ?size=small|large|xlarge             the text size (default: default)
 *   ?compare                             light / dark / high-contrast side by side (iframes)
 */
import {
  type AppearancePreferences,
  BUILT_IN_THEME_IDS,
  TEXT_SIZES,
  type TextSize,
} from "../../design/theme";

export const GALLERY_THEMES = ["light", "dark", "light-hc", "dark-hc"] as const;
export type GalleryTheme = (typeof GALLERY_THEMES)[number];

export interface GalleryParams {
  theme: GalleryTheme;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  section: string | null;
  compare: boolean;
  /** Built-in app theme (P14.03). */
  palette: (typeof BUILT_IN_THEME_IDS)[number];
  /** Text size (the walker's Extra Large pass). */
  textSize: TextSize;
}

const isTheme = (value: string | null): value is GalleryTheme =>
  (GALLERY_THEMES as readonly (string | null)[]).includes(value);

export function parseGalleryParams(search: string): GalleryParams {
  const params = new URLSearchParams(search);
  const theme = params.get("theme");
  const section = params.get("section");
  return {
    theme: isTheme(theme) ? theme : "light",
    reduceMotion: params.get("motion") === "reduce",
    reduceTransparency: params.get("transparency") === "reduce",
    section: section === null || section === "" ? null : section,
    compare: params.has("compare"),
    palette: BUILT_IN_THEME_IDS.find((id) => id === params.get("palette")) ?? "default",
    textSize: TEXT_SIZES.find((size) => size === params.get("size")) ?? "default",
  };
}

/** Appearance preferences for the gallery's ThemeProvider (memory storage: nothing persists). */
export function galleryAppearance(p: GalleryParams): Partial<AppearancePreferences> {
  return {
    theme: p.palette,
    colorScheme: p.theme.startsWith("dark") ? "dark" : "light",
    increaseContrast: p.theme.endsWith("-hc") ? "on" : "off",
    reduceMotion: p.reduceMotion ? "on" : "off",
    reduceTransparency: p.reduceTransparency ? "on" : "off",
    textSize: p.textSize,
  };
}

/** Builds a gallery query string (links, compare iframes, Playwright). */
export function galleryHref(p: Partial<GalleryParams>): string {
  const params = new URLSearchParams();
  if (p.theme && p.theme !== "light") params.set("theme", p.theme);
  if (p.reduceMotion) params.set("motion", "reduce");
  if (p.reduceTransparency) params.set("transparency", "reduce");
  if (p.section) params.set("section", p.section);
  if (p.palette && p.palette !== "default") params.set("palette", p.palette);
  if (p.textSize && p.textSize !== "default") params.set("size", p.textSize);
  if (p.compare) params.set("compare", "");
  const query = params.toString();
  return query ? `?${query}` : "?";
}
