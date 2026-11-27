import { chromium, type FullConfig } from "@playwright/test";
import { GALLERY_PATH } from "./gallery-helpers";

/** How long the first, cold page load may take: the dev server compiles every module on demand. */
const COLD_START_MS = 120_000;

/**
 * Warms the dev server before any test runs (SIZE-2). The server starts with nothing compiled, so
 * the first pages requested paid for compiling the whole app, and whichever tests came first could
 * miss the 5 s "gallery is ready" wait: axe on `toggle`, `checkbox` or `icon-button` failed in one
 * run and passed alone. Loading the gallery and the app once here makes every test start from a
 * compiled server. No test or timeout is changed.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) throw new Error("playwright.config.ts sets no baseURL");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // The navigation itself gets the cold-start allowance too: on a busy machine the default
    // 30 s passed before the gallery had even loaded, and every test was then skipped.
    await page.goto(`${baseURL}${GALLERY_PATH}?theme=light&section=toggle`, {
      timeout: COLD_START_MS,
    });
    await page.locator("[data-gallery-ready]").waitFor({ timeout: COLD_START_MS });
    await page.goto(`${baseURL}/`, { timeout: COLD_START_MS });
    await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: COLD_START_MS });
  } finally {
    await browser.close();
  }
}
