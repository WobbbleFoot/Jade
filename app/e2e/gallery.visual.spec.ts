import { expect, test } from "@playwright/test";
import { SECTION_IDS, THEMES, openSection } from "./gallery-helpers";

/**
 * Screenshot diffs of every gallery entry in light, dark and increased contrast (P10.07, gate G6).
 * Baselines are Linux (the CI runner); refresh with `pnpm exec playwright test --grep @visual
 * --update-snapshots` and review every changed image.
 */
for (const theme of THEMES) {
  test.describe(`gallery ${theme}`, { tag: "@visual" }, () => {
    for (const section of SECTION_IDS) {
      test(section, async ({ page }) => {
        await openSection(page, section, { theme });
        await expect(page).toHaveScreenshot(`${section}-${theme}.png`, { fullPage: true });
      });
    }
  });
}

test.describe("reduced motion", { tag: "@visual" }, () => {
  // Reduce Motion swaps travel for fades: progress bars pulse in place, charts fade in, springs
  // crossfade. These snapshots catch a component that ignores the preference.
  for (const section of ["progress", "bar-chart", "motion-lab", "frame"]) {
    test(section, async ({ page }) => {
      await openSection(page, section, { reduceMotion: true });
      await expect(page.locator("html")).toHaveClass(/reduce-motion/);
      await expect(page).toHaveScreenshot(`${section}-reduced-motion.png`, { fullPage: true });
    });
  }

  test("motion lab ball crossfades instead of travelling", async ({ page }) => {
    await openSection(page, "motion-lab", { reduceMotion: true });
    const ball = page.getByTestId("motion-ball");
    const before = await ball.boundingBox();
    await page.getByRole("button", { name: "Play" }).click();
    await page.waitForTimeout(400);
    expect(await ball.boundingBox()).toEqual(before);
  });
});
