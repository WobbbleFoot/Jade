import { type Page, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  FEATURE_GALLERIES,
  SECTION_IDS as BASE_SECTION_IDS,
} from "../src/features/dev-gallery/section-ids";

/** Feature galleries only exist once their branch is merged (FRAME-WIRE-3). */
const FEATURE_IDS: string[] = FEATURE_GALLERIES.filter(({ dir }) =>
  existsSync(fileURLToPath(new URL(`../src/features/${dir}/gallery.tsx`, import.meta.url))),
).flatMap(({ ids }) => [...ids]);
const ALL_SECTION_IDS: readonly string[] = [...BASE_SECTION_IDS, ...FEATURE_IDS];

/** The dev gallery (P10.07), served by the Vite dev server only. */
export const GALLERY_PATH = "/src/features/dev-gallery/index.html";

/** Themes every component is checked in (DESIGN_SYSTEM §7: light, dark, increased contrast). */
export const THEMES = ["light", "dark", "light-hc"] as const;

/** Every section, including isolated ones (open overlays, the app frame); the iframe preview
 * duplicates `frame`. */
export const SECTION_IDS = ALL_SECTION_IDS.filter((id) => id !== "frame-preview");

/** axe rule tags: WCAG 2.0–2.2 A/AA and best practices. */
export const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
] as const;

/**
 * `region` (best practice: all content inside landmarks) is a page-level rule: isolated gallery
 * entries and portalled popups (tooltips, menus, toasts) legitimately sit outside a landmark.
 * The app's landmark structure is audited per screen in P15.04.
 */
export const AXE_DISABLED_RULES = ["region"] as const;

/**
 * Base UI focus guards: invisible `tabindex=0 aria-hidden` sentinels around open popups that
 * bounce focus straight back inside (the focus trap). axe flags them as aria-hidden-focus, but no
 * user ever lands on one.
 */
export const AXE_EXCLUDE = ["[data-base-ui-focus-guard]"] as const;

/** The fixed moment every gallery screenshot is taken at (a Wednesday morning). */
export const GALLERY_NOW = new Date("2026-11-25T09:30:00");

export async function openSection(
  page: Page,
  section: string,
  { theme = "light", reduceMotion = false }: { theme?: string; reduceMotion?: boolean } = {},
) {
  const query = new URLSearchParams({ theme, section });
  if (reduceMotion) query.set("motion", "reduce");
  // Screens that read the clock (Today's greeting and 12-week heatmap) must look the same on every
  // run: freeze "now" so baselines don't change at midnight or with the hour. Timers still run.
  await page.clock.setFixedTime(GALLERY_NOW);
  await page.goto(`${GALLERY_PATH}?${query.toString()}`);
  if (section === "frame") {
    await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText("Today");
  } else {
    await expect(page.locator("[data-gallery-ready]")).toBeVisible();
  }
  // Fonts and spring animations settle before a screenshot or an axe run.
  await page.evaluate("document.fonts.ready.then(() => true)");
  await page.waitForTimeout(600);
}
