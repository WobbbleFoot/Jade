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

    // The peek and the wide sidebar look the same, so `today` cannot tell them apart. The frame
    // says what it has seen (`data-narrow`): wait for it to see the wide window before narrowing
    // again, because narrowing before that is no change at all, and the peek rightly stays open.
    const frame = page.locator("[data-app-frame]");
    await expect(frame).toHaveAttribute("data-narrow", "true");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(frame).toHaveAttribute("data-narrow", "false");
    await expect(today).toBeVisible();
    await page.setViewportSize({ width: 640, height: 400 });
    await expect(frame).toHaveAttribute("data-narrow", "true");
    await expect(today).toBeHidden();
  },
);
