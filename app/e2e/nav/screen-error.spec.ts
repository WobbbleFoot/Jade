/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen), in the mock app:
 * Statistics' code fails to download (its module request is aborted), so the screen shows the
 * error state in the content area while the sidebar keeps working; once the code can load again,
 * Try Again opens Statistics. Chromium (the slot the nav specs run in).
 */
import { expect, test } from "@playwright/test";
import { openSmooth, waitForScreen } from "../smooth/helpers";
import { MODULES, sidebarItem } from "./helpers";

const TITLE = "This screen couldn’t open";
const RETRY = "Try Again";

/** Statistics' module, as the dev server serves it (with or without a query). */
const STATS_MODULE = new RegExp(`${MODULES.stats.replaceAll(".", "\\.")}(\\?.*)?$`);

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "nav specs run in Chromium");
});

test("a screen whose code fails to load shows the error state; Try Again opens it", async ({
  page,
}) => {
  // Each request for Statistics' code is counted, then fails as a dropped download would.
  let asked = 0;
  await page.route(STATS_MODULE, (route) => {
    asked += 1;
    return route.abort();
  });
  await openSmooth(page);
  await waitForScreen(page, "Today");

  await sidebarItem(page, "Statistics").click();
  const main = page.getByRole("main", { name: "Statistics" });
  const alert = main.getByRole("alert");
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();
  // The screen's h1 is there for screen readers (Statistics owns a visible one when it opens).
  await expect(main.getByRole("heading", { level: 1, name: "Statistics" })).toHaveCount(1);
  const retry = alert.getByRole("button", { name: RETRY });
  await expect(retry).toBeEnabled();

  // The frame is alive: the sidebar leads to another screen and back.
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await sidebarItem(page, "Statistics").click();
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();

  // Still failing: Try Again asks for the code again (the premise), then ends with the error
  // state and a usable button.
  const before = asked;
  await retry.click();
  await expect
    .poll(() => asked, { message: "the premise: Try Again asked again" })
    .toBeGreaterThan(before);
  await expect(retry).not.toHaveAttribute("aria-busy");
  await expect(retry).toBeEnabled();
  await expect(alert.getByRole("heading", { level: 2, name: TITLE })).toBeVisible();

  // The code can load now: Try Again opens Statistics.
  await page.unroute(STATS_MODULE);
  await retry.click();
  await expect(alert).toHaveCount(0);
  await waitForScreen(page, "Statistics");
});
