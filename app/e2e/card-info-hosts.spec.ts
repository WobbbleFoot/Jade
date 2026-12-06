import { type Locator, expect, test } from "./impact";
import { openSection } from "./gallery-helpers";

/**
 * Card Info in both of its hosts (AW-READ-b1, DESIGN_SYSTEM §3 Tile, §5.11). In its own window
 * the screen title is its one visible heading; in a sheet the sheet's own title is the only one.
 * Either way every section is a flat tile (no shadow at rest; checked in light, where increased
 * contrast's hairline ring is off).
 */

/** The `box-shadow` of every tile under `root`; at least one tile must be there. */
async function tileShadows(root: Locator): Promise<string[]> {
  const tiles = root.locator("[data-tile]");
  await expect(tiles.first()).toBeVisible();
  return tiles.evaluateAll((els) => els.map((el) => getComputedStyle(el).boxShadow));
}

test("in its own window, Card Info has one visible title and flat tiles", async ({ page }) => {
  await openSection(page, "card-info");
  // The component itself, not the gallery's own section heading (which shares its name).
  const host = page.locator('[data-gallery-section="card-info"] > div');
  await expect(host).toHaveCount(1);
  await expect(host.getByRole("table", { name: "Review history" })).toBeVisible();

  const titles = host.getByRole("heading", { name: "Card Info", exact: true });
  await expect(titles).toHaveCount(1);
  await expect(titles).toBeVisible();

  const sections = host.locator("section");
  expect(await sections.count()).toBeGreaterThanOrEqual(4);
  expect(await host.locator("section:not([data-tile])").count()).toBe(0);
  expect(await host.locator("[data-tile] [data-tile]").count()).toBe(0);
  const shadows = await tileShadows(host);
  expect(shadows.length).toBeGreaterThanOrEqual(4);
  expect(shadows.filter((s) => s !== "none")).toEqual([]);
});

test("in a sheet, the sheet's title is Card Info's only title and the tiles sit inside it", async ({
  page,
}) => {
  await openSection(page, "card-info-sheet");
  const dialog = page.getByRole("dialog", { name: "Card Info" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("table", { name: "Review history" })).toBeVisible();

  const titles = dialog.getByRole("heading", { name: "Card Info", exact: true });
  await expect(titles).toHaveCount(1);
  await expect(titles).toBeVisible();
  // No level-1 screen title of Card Info's own inside the sheet.
  await expect(dialog.getByRole("heading", { level: 1 })).toHaveCount(0);

  expect(await dialog.locator("section:not([data-tile])").count()).toBe(0);
  expect(await dialog.locator("[data-tile] [data-tile]").count()).toBe(0);
  const shadows = await tileShadows(dialog);
  expect(shadows.length).toBeGreaterThanOrEqual(4);
  expect(shadows.filter((s) => s !== "none")).toEqual([]);
});
