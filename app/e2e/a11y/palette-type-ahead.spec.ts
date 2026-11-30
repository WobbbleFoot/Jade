/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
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
  await pressShortcutThenType(page, "sync");
  release();
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
  await expect(page.locator(INPUT)).toHaveValue("sync");
  await expect(page.getByRole("option").first()).toContainText("Sync");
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
  await pressShortcutThenType(page, "sync");
  await expect(page.locator(INPUT)).toHaveValue("sync");
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
});

test("Escape pressed straight after the shortcut closes the palette again", async ({ page }) => {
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
  await page.getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.keyboard.press("Escape");
  // A palette that wrongly stayed in the queue appears only after its code has loaded, it has
  // mounted and its queued frame has run. Wait for each by state: the network idle (the palette
  // chunk is in), then a probe frame queued now. Every frame is a second late here, so the probe
  // fires after the palette has mounted and run its own queued frame. (Not "no frame pending": the
  // app keeps requesting frames, and under CPU throttle that never reaches zero.)
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
  await expect(page.locator("[data-command-palette]")).toHaveCount(0);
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
