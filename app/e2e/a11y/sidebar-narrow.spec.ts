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
    // The peek and the wide sidebar look the same, so wait until the page has seen the wide
    // window (the media query changed and its change event was delivered, a frame later); narrowing
    // again before that is no change at all, and the peek rightly stays open.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const query = window.matchMedia("(max-width: 699px)");
          const done = () => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                resolve();
              });
            });
          };
          if (query.matches) query.addEventListener("change", done, { once: true });
          else done();
        }),
    );
    await page.setViewportSize({ width: 640, height: 400 });
    await expect(today).toBeHidden();
  },
);
