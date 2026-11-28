/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { modKey } from "../keys";
import { openApp } from "./helpers";

/**
 * PALETTE-OPENER (R16): the toolbar's tooltip code loads lazily and, once in, rebuilds each button
 * (lazy-popup swap). When that lands while the palette is open, the element that had focus before
 * the palette is replaced. A sheet opened from the palette must still hand focus back to the
 * real (rebuilt) button when it closes, not to <body>.
 */
for (const rebuiltWhile of ["palette", "sheet"] as const) {
  test(`a sheet opened from the palette returns focus to the opener, rebuilt while the ${rebuiltWhile} is open`, async ({
    page,
  }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Hold the tooltip chunk back until the palette (or the sheet) is open: the slow-machine order.
    await page.route(/TooltipPopup/, async (route) => {
      await held;
      await route.continue();
    });
    await openApp(page);
    await page.getByRole("button", { name: "Add" }).focus();
    await page.evaluate(() => {
      (window as unknown as { __opener: Element | null }).__opener = document.activeElement;
    });
    await page.keyboard.press(`${await modKey(page)}+K`);
    await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
    if (rebuiltWhile === "palette") await rebuild(page, release);
    await page.keyboard.type("Sync");
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Sign in to sync" });
    await expect(dialog).toBeVisible();
    if (rebuiltWhile === "sheet") await rebuild(page, release);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Add" })).toBeFocused();
  });
}

/** Lets the held tooltip code in and waits until the remembered opener has been replaced. */
async function rebuild(page: Page, release: () => void) {
  release();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __opener: Element }).__opener.isConnected),
    )
    .toBe(false); // the swap has happened: the remembered element is gone
}
