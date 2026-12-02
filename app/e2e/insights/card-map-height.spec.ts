import { expect, test } from "@playwright/test";
import { openSection } from "../gallery-helpers";

/** INSIGHTS-POLISH-1: the Card Map is as tall as its rows up to a maximum; big decks still scroll. */
const MAX_HEIGHT = 384; // max-h-96

test("a 60-card map is short; the 50,000-card map is capped and virtualised", async ({ page }) => {
  await openSection(page, "insights-map");
  const small = page.getByRole("grid", { name: "Card map" }).first();
  await expect(small).toBeVisible();
  const smallHeight = (await small.boundingBox())?.height ?? 0;
  expect(smallHeight).toBeGreaterThan(0);
  expect(smallHeight).toBeLessThan(MAX_HEIGHT / 2);

  await openSection(page, "insights-map-worst");
  const big = page.getByRole("grid", { name: "Card map" });
  await expect(big).toBeVisible();
  const bigHeight = (await big.boundingBox())?.height ?? 0;
  expect(bigHeight).toBeGreaterThan(MAX_HEIGHT - 2);
  expect(bigHeight).toBeLessThanOrEqual(MAX_HEIGHT + 2);
  const tiles = await big.getByRole("gridcell").count();
  expect(tiles).toBeGreaterThan(0);
  expect(tiles).toBeLessThan(1000); // a window, not 50,000
});

test("the Deck gallery entry shows Trouble spots and the top of the Card Map", async ({ page }) => {
  await openSection(page, "insights-deck");
  for (const name of ["Trouble spots", "Card map"]) {
    const heading = page.getByRole("heading", { name }).first();
    await expect(heading).toBeVisible();
    const frame = heading.locator('xpath=ancestor::div[contains(@class,"overflow-hidden")][1]');
    const inner = await heading.boundingBox();
    const outer = await frame.boundingBox();
    expect(inner && outer).toBeTruthy();
    if (inner && outer) expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  }
});
