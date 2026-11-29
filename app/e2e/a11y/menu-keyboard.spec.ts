/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** WCAG 2.1.1: the Windows-style "Menu" button opens from the keyboard and Escape gives focus back. */
test.use({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
});

/** Visible is not usable: Base UI moves focus in and listens for Escape in passive effects, which
 * Preact runs after the next frame. Focus inside the popup says both have happened. */
const hasFocusInside = (el: Element) => el.contains(document.activeElement);

// The audit path: Tab onto the button, then Enter at once, before the menu code has loaded.
test("Menu button opens with Enter straight after Tab", { tag: "@a11y" }, async ({ page }) => {
  await openApp(page);
  const button = page.getByRole("button", { name: "Menu" });
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    if (await button.evaluate((el) => el === document.activeElement)) break;
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu").first()).toBeVisible();
});

// The menu code arrives late: the stand-in button must still open it, and keep focus.
for (const key of ["Enter", "Space", "ArrowDown"]) {
  test(
    `Menu button opens with ${key} while its code is still loading`,
    { tag: "@a11y" },
    async ({ page }) => {
      await page.route(/MenuPopup/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
      await openApp(page);
      const button = page.getByRole("button", { name: "Menu" });
      await button.focus();
      await page.keyboard.press(key);
      const menu = page.getByRole("menu").first();
      await expect(menu).toBeVisible({ timeout: 10_000 });
      await expect.poll(() => menu.evaluate(hasFocusInside)).toBe(true); // Escape is live by now
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(button).toBeFocused();
    },
  );
}

for (const key of ["Enter", "Space", "ArrowDown"]) {
  test(
    `Menu button opens with ${key}, Escape closes and returns focus`,
    { tag: "@a11y" },
    async ({ page }) => {
      await openApp(page);
      const button = page.getByRole("button", { name: "Menu" });
      await button.focus();
      await page.keyboard.press(key);
      const menu = page.getByRole("menu").first();
      await expect(menu).toBeVisible();
      await expect.poll(() => menu.evaluate(hasFocusInside)).toBe(true); // Escape is live by now
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(button).toBeFocused();
    },
  );
}
