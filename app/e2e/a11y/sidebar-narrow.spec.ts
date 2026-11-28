/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** P15.04a F1: below 700 px the sidebar folds away; the toggle brings it back, from the keyboard. */
test(
  "the sidebar folds away in a narrow window and returns when widened",
  { tag: "@a11y" },
  async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 400 });
    await openApp(page);
    const today = page.getByRole("treeitem", { name: "Today" });
    const toggle = page.getByRole("button", { name: "Toggle Sidebar" });
    await expect(today).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(today).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(today).toBeVisible();
    await page.setViewportSize({ width: 640, height: 400 });
    await expect(today).toBeHidden();
  },
);
