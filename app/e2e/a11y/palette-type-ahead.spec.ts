/// <reference lib="dom" />
import { expect, test, type Page } from "../impact";
import { modKey } from "../keys";
import { openApp } from "./helpers";

/**
 * PREACT-FOCUS part 2: keys typed right after the palette shortcut must not be lost, on either
 * runtime. The palette's code, its popup and its focus arrive a moment after the shortcut (a lazy
 * chunk; Base UI's passive effects, which Preact runs after the next frame). A person chains
 * Mod+K and the first letter within tens of milliseconds.
 */
const INPUT = "[data-command-palette] input";

async function pressShortcutThenType(page: Page, text: string) {
  await page.getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.keyboard.type(text); // nothing awaited in between
}

test("letters typed straight after the shortcut reach the palette input (code still loading)", async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/CommandPalette/, async (route) => {
    await held;
    await route.continue();
  });
  await openApp(page);
  await pressShortcutThenType(page, "backup");
  release();
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
  await expect(page.locator(INPUT)).toHaveValue("backup");
  await expect(page.getByRole("option").first()).toContainText("Create Backup");
});

test("letters typed straight after the shortcut reach the palette input (late frames)", async ({
  page,
}) => {
  // Frames arrive late, so effects that wait for the next frame (Preact's) run late.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      frame(() => {
        setTimeout(() => {
          callback(performance.now());
        }, 1000);
      });
  });
  await openApp(page);
  await pressShortcutThenType(page, "backup");
  await expect(page.locator(INPUT)).toHaveValue("backup");
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
});

test("Escape pressed straight after the shortcut closes the palette again", async ({ page }) => {
  // The palette's code is held back, so when Escape is pressed there is no input yet: the key can
  // only be handled by the type-ahead buffer. Three things keep this test from passing vacuously:
  //  - a sticky MutationObserver marker records that the palette really mounted (even if it closes
  //    again at once), so "closed" below is never a pass before the palette ever existed;
  //  - an Escape counter below the type-ahead listener stays at 0: the buffer swallowed the key
  //    (a leaked Escape would reach whatever is underneath the palette);
  //  - the close is asserted with a retrying count, only after the marker is set.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/CommandPalette/, async (route) => {
    await held;
    await route.continue();
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __paletteMounted: boolean; __escapes: number };
    w.__paletteMounted = false;
    w.__escapes = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node instanceof Element &&
            (node.matches("[data-command-palette]") || node.querySelector("[data-command-palette]"))
          )
            w.__paletteMounted = true;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await openApp(page);
  // The Escape counter sits on <html> in the capture phase: just below the document-level capture
  // listener of the type-ahead buffer, so it counts an Escape only if the buffer did not take it.
  // (Not on window in the bubble phase: Base UI's floating roots stop Escape before it gets there,
  // so such a counter reads 0 even when the buffer is not armed.) Added after the page has loaded
  // because <html> does not exist yet in an init script.
  await page.evaluate(() => {
    const w = window as unknown as { __escapes: number };
    document.documentElement.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") w.__escapes += 1;
      },
      true,
    );
  });
  const state = () =>
    page.evaluate(() => {
      const w = window as unknown as { __paletteMounted: boolean; __escapes: number };
      return { mounted: w.__paletteMounted, escapes: w.__escapes };
    });
  await page.getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.keyboard.press("Escape"); // nothing awaited in between
  // While the code is held: no palette yet, and the buffered Escape did not leak to the page.
  await expect(page.locator("[data-command-palette]")).toHaveCount(0);
  expect(await state()).toEqual({ mounted: false, escapes: 0 });
  release();
  // The palette did mount (the shortcut was handled), then the buffered Escape closed it again.
  await expect.poll(async () => (await state()).mounted).toBe(true);
  await expect(page.locator("[data-command-palette]")).toHaveCount(0);
  expect((await state()).escapes).toBe(0);
  // Focus is back on the opener (Add had it before the shortcut; this holds only after a close).
  await expect(page.getByRole("button", { name: "Add" })).toBeFocused();
});

test("the shortcut still toggles and an unrelated key afterwards is not swallowed", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await expect(page.locator("[data-command-palette]")).toHaveCount(0);
  // Typing after a close goes to the page, not into a buffer.
  await page.evaluate(() => {
    const w = window as unknown as { __q: number };
    w.__q = 0;
    window.addEventListener("keydown", (event) => {
      if (event.key === "q" && !event.defaultPrevented) w.__q += 1;
    });
  });
  await page.keyboard.press("q");
  expect(await page.evaluate(() => (window as unknown as { __q: number }).__q)).toBe(1);
});
