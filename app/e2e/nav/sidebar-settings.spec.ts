/**
 * SIDEBAR-SETTINGS (A-SIDEBAR-SETTINGS, DESIGN_SYSTEM §4), in the mock app: Settings is pinned to
 * the bottom of the sidebar. Its row opens Settings as a screen change, says it is the current page
 * while Settings shows, and Back returns to Today with the tree's selection.
 */
import { expect, type Page, test } from "@playwright/test";
import { openSmooth, waitForScreen } from "../smooth/helpers";
import { sidebarItem, toolbarBack } from "./helpers";

/** The sidebar's pinned Settings row (not a button inside a screen). */
const settingsRow = (page: Page) =>
  page.getByRole("button", { name: "Settings", exact: true }).and(page.locator(":not(main *)"));

test("the pinned Settings row opens Settings; Back returns to Today", async ({ page }) => {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  const row = settingsRow(page);
  await expect(row).toBeVisible();
  // Pinned: below the last screen in the tree, at the sidebar's bottom edge.
  const last = await sidebarItem(page, "Statistics").boundingBox();
  const box = await row.boundingBox();
  expect(box && last && box.y > last.y + last.height).toBe(true);
  await expect(row).not.toHaveAttribute("aria-current");

  await row.click();
  await waitForScreen(page, "Settings");
  await expect(row).toHaveAttribute("aria-current", "page");
  await expect(sidebarItem(page, "Today")).toHaveAttribute("aria-selected", "false");

  await toolbarBack(page).click();
  await waitForScreen(page, "Today");
  await expect(row).not.toHaveAttribute("aria-current");
  await expect(sidebarItem(page, "Today")).toHaveAttribute("aria-selected", "true");
});
