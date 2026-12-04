/// <reference lib="dom" />
import { expect, test, type Page } from "../impact";
import { modKey } from "../keys";
import { openApp } from "./helpers";

/**
 * PALETTE-OPENER (R16): the toolbar's tooltip code loads lazily and, once in, rebuilds each button
 * (lazy-popup swap). When that lands while the palette is open, the element that had focus before
 * the palette is replaced. A sheet opened from the palette must still hand focus back to the
 * real (rebuilt) button when it closes, not to <body>.
 */
const CASES = [
  { rebuiltWhile: "palette", slowExit: false, slowFrames: false },
  { rebuiltWhile: "sheet", slowExit: false, slowFrames: false },
  // A slow machine: the sheet is open and focused long before the palette has finished closing.
  { rebuiltWhile: "palette", slowExit: true, slowFrames: false },
  // A slow machine: frames arrive late, so effects that wait for the next frame (Preact's) run late.
  { rebuiltWhile: "palette", slowExit: false, slowFrames: true },
] as const;
for (const { rebuiltWhile, slowExit, slowFrames } of CASES) {
  test(`a sheet opened from the palette returns focus to the opener, rebuilt while the ${rebuiltWhile} is open${slowExit ? " (palette exit stretched)" : ""}${slowFrames ? " (late frames)" : ""}`, async ({
    page,
  }) => {
    if (slowFrames)
      await page.addInitScript(() => {
        const frame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) =>
          frame(() => {
            setTimeout(() => {
              callback(performance.now());
            }, 1000);
          });
      });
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
    if (slowExit)
      await page.addStyleTag({
        content: "[data-command-palette] { transition: opacity 4s linear !important; }",
      });
    await page.getByRole("button", { name: "Add" }).focus();
    await page.evaluate(() => {
      (window as unknown as { __opener: Element | null }).__opener = document.activeElement;
    });
    await page.keyboard.press(`${await modKey(page)}+K`);
    await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
    if (rebuiltWhile === "palette") await rebuild(page, release);
    // Switch Profile… opens a lazily loaded sheet (v1 has no Sync, V1-HIDE-b).
    await page.keyboard.type("Switch Profile");
    // Typed text is only in the input once the page has handled every key: wait for the value.
    await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toHaveValue(
      "Switch Profile",
    );
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Profiles and Backups" });
    await expect(dialog).toBeVisible();
    // Visible is not yet usable: Base UI moves focus in and starts listening for Escape in passive
    // effects, which React runs before the next key but Preact runs after the next frame (up to
    // ~100 ms later, more under load). Focus inside the sheet is the signal that both have run.
    await expect
      .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    if (slowExit) {
      // The palette goes away only now. It must not take focus back from the sheet on its way out.
      await expect(page.locator("[data-command-palette]")).toHaveCount(0, { timeout: 15_000 });
      expect(
        await dialog.evaluate((el) => el.contains(document.activeElement)),
        "focus is still inside the sheet after the palette unmounted",
      ).toBe(true);
    }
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
