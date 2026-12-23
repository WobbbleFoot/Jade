/// <reference lib="dom" />
/**
 * The Reviewer's spoken status (§7, P15.04g) is visually hidden with `position: absolute`. It must
 * be positioned inside the scrolling card area: placed against anything outside it, it is not
 * clipped there, and a long card stretches the whole page by an empty stretch below (STUDY-WIRE A2).
 */
import { expect, test } from "../impact";
import { openSection, waitForCardFrames } from "../gallery-helpers";

test("the hidden status region adds no height to the page under a long card", async ({ page }) => {
  await openSection(page, "study-reviewer-worst");
  await waitForCardFrames(page);
  const status = page.getByRole("region", { name: "Card area" }).getByRole("status");
  await expect(status).toHaveCount(1);
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const withStatus = await height();
  // The case is real: the card is longer than its area, so the status sits below the fold.
  expect(
    await page
      .getByRole("region", { name: "Card area" })
      .evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeGreaterThan(100);
  await status.evaluate((el) => {
    el.remove();
  });
  expect(withStatus).toBe(await height());
});
