import { type Page, expect } from "@playwright/test";
import { SECTION_IDS as ALL_SECTION_IDS } from "../src/features/dev-gallery/section-ids";

/** The dev gallery (P10.07), served by the Vite dev server only. */
export const GALLERY_PATH = "/src/features/dev-gallery/index.html";

/** Themes every component is checked in (DESIGN_SYSTEM §7: light, dark, increased contrast). */
export const THEMES = ["light", "dark", "light-hc"] as const;

/** Every section, including isolated ones (open overlays, the app frame); the iframe preview
 * duplicates `frame`. */
export const SECTION_IDS = ALL_SECTION_IDS.filter((id) => id !== "frame-preview");

export async function openSection(
  page: Page,
  section: string,
  { theme = "light", reduceMotion = false }: { theme?: string; reduceMotion?: boolean } = {},
) {
  const query = new URLSearchParams({ theme, section });
  if (reduceMotion) query.set("motion", "reduce");
  await page.goto(`${GALLERY_PATH}?${query.toString()}`);
  if (section === "frame") {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
  } else {
    await expect(page.locator("[data-gallery-ready]")).toBeVisible();
  }
  // Fonts and spring animations settle before a screenshot or an axe run.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
}
