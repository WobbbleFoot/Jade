/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen), in the mock app:
 * Statistics' code fails to download (its module request is aborted), so the screen shows the
 * error state in the content area while the sidebar keeps working. Once the code can load again,
 * leaving and coming back opens Statistics (a new visit makes a fresh attempt, and waits for code
 * still on its way), and so does Try Again. Nothing here is Chromium-only: in WebKit (AW-MOTION-c) it
 * also shows whether a failed dynamic import is retried.
 */
import { expect, type Page, test } from "@playwright/test";
import { openSmooth, waitForScreen } from "../smooth/helpers";
import { MODULES, sidebarItem } from "./helpers";

const TITLE = "This screen couldn’t open";
const RETRY = "Try Again";

/** Statistics' module, as the dev server serves it (with or without a query). */
const STATS_MODULE = new RegExp(`${MODULES.stats.replaceAll(".", "\\.")}(\\?.*)?$`);

/** Fails every request for Statistics' code, as a dropped download would; counts them. */
async function failStatistics(page: Page) {
  const requests = { asked: 0 };
  await page.route(STATS_MODULE, (route) => {
    requests.asked += 1;
    return route.abort();
  });
  return requests;
}

/** How long the first request for Statistics' code takes: well past the screen change's hold. */
const SLOW_LOAD_MS = 400;

/** Lets Statistics' code load again, its first request only after `SLOW_LOAD_MS`. */
async function delayFirstStatistics(page: Page) {
  let first = true;
  await page.route(STATS_MODULE, async (route) => {
    if (first) {
      first = false;
      await new Promise((resolve) => setTimeout(resolve, SLOW_LOAD_MS));
    }
    await route.continue();
  });
}

/** Opens Statistics from Today while its code fails; returns the error state's parts. */
async function openFailingStatistics(page: Page) {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await sidebarItem(page, "Statistics").click();
  const main = page.getByRole("main", { name: "Statistics" });
  const alert = main.getByRole("alert");
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();
  return { main, alert, retry: alert.getByRole("button", { name: RETRY }) };
}

/** Statistics itself is on show: its own h1, no error state. */
async function expectStatistics(page: Page) {
  await waitForScreen(page, "Statistics");
  const main = page.getByRole("main", { name: "Statistics" });
  await expect(main.getByRole("alert")).toHaveCount(0);
  await expect(main.getByRole("heading", { level: 1, name: "Statistics" })).toBeVisible();
}

test("a screen whose code fails to load shows the error state; coming back opens it once the code loads", async ({
  page,
}) => {
  const requests = await failStatistics(page);
  const { main, alert, retry } = await openFailingStatistics(page);
  // The screen's h1 is there for screen readers (Statistics owns a visible one when it opens).
  await expect(main.getByRole("heading", { level: 1, name: "Statistics" })).toHaveCount(1);
  await expect(retry).toBeEnabled();

  // The frame is alive: the sidebar leads to another screen and back; the code still fails, so
  // the error state is back.
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await sidebarItem(page, "Statistics").click();
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();

  // Still failing: Try Again asks for the code again (the premise), then ends with the error
  // state and a usable button.
  const before = requests.asked;
  await retry.click();
  await expect
    .poll(() => requests.asked, { message: "the premise: Try Again asked again" })
    .toBeGreaterThan(before);
  await expect(retry).not.toHaveAttribute("aria-busy");
  await expect(retry).toBeEnabled();
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();

  // The code can load now, but slowly: its first request takes longer than the screen change's
  // hold (150 ms) waits, so the visit mounts before the code arrives, as on a busy machine.
  // Leaving and coming back still opens Statistics, with no Try Again.
  await page.unroute(STATS_MODULE);
  await delayFirstStatistics(page);
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await sidebarItem(page, "Statistics").click();
  await expectStatistics(page);
});

test("Try Again opens a screen whose code failed to load, once it loads", async ({ page }) => {
  await failStatistics(page);
  const { alert, retry } = await openFailingStatistics(page);

  await page.unroute(STATS_MODULE);
  await retry.click();
  await expect(alert).toHaveCount(0);
  await expectStatistics(page);
});
