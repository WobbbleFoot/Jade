import { chromium, type FullConfig } from "@playwright/test";
import { GALLERY_PATH } from "./gallery-helpers";
import { lazyModuleUrls } from "./lazy-modules";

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
  // TEST-OPT-1c-SETUP: with PW_IMPACT=1 the impact recorder notes what this setup loads and runs
  // (the map's `setup`); otherwise the recorder module is never loaded and the page is the same.
  let recorder: Awaited<ReturnType<typeof import("./impact").setupRecorder>>;
  let complete = false;
  try {
    try {
      const impact = process.env.PW_IMPACT === "1" ? await import("./impact") : undefined;
      recorder = await impact?.setupRecorder(browser, baseURL);
    } catch (error) {
      // Recording never fails the setup (round 2): no record, today's page.
      process.stderr.write(`impact: setup unrecorded: ${String(error)}\n`);
      recorder = undefined;
    }
    const page = recorder ? await recorder.newPage() : await browser.newPage();
    // The navigation itself gets the cold-start allowance too: on a busy machine the default
    // 30 s passed before the gallery had even loaded, and every test was then skipped.
    await page.goto(`${baseURL}${GALLERY_PATH}?theme=light&section=toggle`, {
      timeout: COLD_START_MS,
    });
    await page.locator("[data-gallery-ready]").waitFor({ timeout: COLD_START_MS });
    await page.goto(`${baseURL}/`, { timeout: COLD_START_MS });
    await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: COLD_START_MS });
    // Import every lazy module once (R33): the server compiles each one's whole closure here, not
    // inside whichever test touches it first. A module that throws fails the setup and is named.
    const failed = await page.evaluate(async (urls) => {
      const errors: string[] = [];
      await Promise.all(
        urls.map((url) =>
          import(/* @vite-ignore */ url).catch((error: unknown) => {
            errors.push(`${url}: ${String(error)}`);
          }),
        ),
      );
      return errors;
    }, lazyModuleUrls());
    if (failed.length > 0) throw new Error(`warm-up import failed:\n${failed.join("\n")}`);
    // Insights is a lazy screen with a heavy module graph (about 190 modules; the card level pulls
    // in the Reviewer and CardFrame). Walk it once so the first Insights test is not the one that
    // pays for the compile (R30): dashboard, a deck's card map, a card with its frame drawn.
    await page.goto(`${baseURL}/?insights=on`, { timeout: COLD_START_MS });
    await page.getByRole("treeitem", { name: "Insights" }).click({ timeout: COLD_START_MS });
    await page.getByRole("treegrid").waitFor({ timeout: COLD_START_MS });
    await page
      .getByRole("button", { name: "Open Insights for Biology", exact: true })
      .click({ timeout: COLD_START_MS });
    const map = page.getByRole("grid", { name: "Card map" });
    await map.waitFor({ timeout: COLD_START_MS });
    await map.getByRole("gridcell").first().click({ timeout: COLD_START_MS });
    await page.getByTitle("Card, question").waitFor({ timeout: COLD_START_MS });
    complete = true;
  } finally {
    await recorder?.flushSetup(complete);
    await browser.close();
  }
}
