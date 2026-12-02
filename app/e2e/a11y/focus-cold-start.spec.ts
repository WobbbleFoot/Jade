/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/**
 * FOCUS-COLD-START: the Windows-style "Menu" button is a lazy Menu trigger wrapped in a lazy
 * Tooltip. When the menu code arrives, the button is rebuilt; a keyboard user who has just Tabbed
 * onto it must keep focus on the rebuilt button (WCAG 2.4.3, 2.4.7), not drop to <body>.
 */
test.use({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
});

test(
  "Menu button keeps focus when the menu code arrives after Tab",
  { tag: "@a11y" },
  async ({ page }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/MenuPopup|TooltipPopup/, async (route) => {
      await held;
      await route.continue();
    });
    await openApp(page);
    const button = page.getByRole("button", { name: "Menu" });
    await button.focus();
    await page.evaluate(() => {
      (window as unknown as { __menu: Element | null }).__menu = document.activeElement;
    });
    release();
    // The rebuild has happened: the element that had focus is gone from the page.
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __menu: Element }).__menu.isConnected),
      )
      .toBe(false);
    await expect(button).toBeFocused();
  },
);
