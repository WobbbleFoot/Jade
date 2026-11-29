/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import {
  SCREENS,
  SIZE_KEYS,
  SIZES,
  WINDOWS,
  goToScreen,
  layout,
  openLocale,
  settled,
} from "./helpers";

/**
 * P15.05b: the screenshot pass, as assertions. Every main screen and every secondary window is
 * opened in the `en-XA` pseudo-locale (accented, about 30 % longer, each message wrapped in
 * `[` `]`) at its default and at its minimum window size, and must show no sideways page scroll
 * and no clipped label: the closing bracket of every message has to be on screen, not cut by an
 * `overflow: hidden` ancestor, an ellipsis, a line clamp or the window edge.
 *
 * Window sizes and the layout helpers are shared with `rtl.spec.ts` (`helpers.ts`).
 */
const SHOTS = process.env.A11Y_SHOTS;

/**
 * Documented exceptions (owner-reviewable): a screen or window that still fails here. Each entry
 * must still reproduce: when a fix lands the test fails and the entry is deleted.
 */
const KNOWN: Readonly<Record<string, string>> = {};

async function check(page: Page, name: string, minMessages = 3) {
  await expect
    .poll(() => page.evaluate(() => document.body.innerText.includes("[")), {
      message: "pseudo text",
    })
    .toBe(true);
  await settled(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/xa-${name}.png` });
  const result = await layout(page);
  expect(result.messages, "the pseudo-locale is active").toBeGreaterThanOrEqual(minMessages);
  const known = KNOWN[name];
  if (known) {
    expect(
      result.scrollX > 1 || result.mainScrollX > 1 || result.clipped.length > 0,
      `${name}: exception no longer needed`,
    ).toBe(true);
    return;
  }
  expect(result.scrollX, "page scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.mainScrollX, "screen scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.clipped, "label clipped (closing bracket not visible)").toEqual([]);
}

test("the clipped-label check sees a label cut by its box", async ({ page }) => {
  await openLocale(page, "en-XA", SIZES.main.default);
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.style.cssText = "width:20px;overflow:hidden;white-space:nowrap;position:fixed;top:0;left:0";
    box.innerHTML = "<button>[Lóóñgéér lááběl]</button>";
    document.body.append(box);
  });
  expect((await layout(page)).clipped.join()).toContain("Lóóñgéér");
});

test.describe("pseudo-locale layout", () => {
  for (const [label, key] of SIZE_KEYS) {
    for (const screen of SCREENS) {
      test(`${screen} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openLocale(page, "en-XA", SIZES.main[key]);
        await goToScreen(page, screen);
        await check(page, `${screen}-${label}`);
      });
    }
    for (const win of WINDOWS) {
      test(`window ${win} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openLocale(page, "en-XA", SIZES[win][key], `window=${win}`);
        // Secondary windows are placeholders in the browser build: one message each.
        await check(page, `window-${win}-${label}`, 1);
      });
    }
  }
});
