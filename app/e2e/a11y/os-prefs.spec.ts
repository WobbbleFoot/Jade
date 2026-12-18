/// <reference lib="dom" />
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Page } from "@playwright/test";
import { expect, test } from "../impact";
import { axeViolations, openApp } from "./helpers";

/**
 * P15.04d: the OS accessibility settings reach the app when its toggles are on "system" (the
 * shipped default; DESIGN_SYSTEM §7). The OS side is emulated: `prefers-contrast: more`,
 * `prefers-reduced-motion: reduce` and `prefers-color-scheme`. Each look the OS can produce is then
 * scanned by axe. Reduce Transparency is not covered: Playwright cannot emulate
 * `prefers-reduced-transparency` (unit tests cover its query in design/theme).
 *
 * With `A11Y_SHOTS=<dir>` the increased-contrast looks are also saved as report pictures there
 * (never baselines).
 */

/** The appearance classes on `<html>` that the OS can switch. */
async function osClasses(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    ["theme-light", "theme-dark", "contrast-more", "reduce-motion"].filter((c) =>
      document.documentElement.classList.contains(c),
    ),
  );
}

async function shot(page: Page, name: string) {
  const dir = process.env.A11Y_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

test.describe("OS accessibility settings", { tag: "@a11y" }, () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`increased contrast and reduced motion from the OS, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, contrast: "more", reducedMotion: "reduce" });
      await openApp(page, { followSystem: true });
      expect(await osClasses(page)).toEqual([`theme-${scheme}`, "contrast-more", "reduce-motion"]);
      expect(await axeViolations(page)).toEqual([]);
      await shot(page, `os-${scheme}-hc`);
    });
  }

  test("a change in the OS applies while the app is open", async ({ page }) => {
    await page.emulateMedia({
      colorScheme: "light",
      contrast: "no-preference",
      reducedMotion: "no-preference",
    });
    await openApp(page, { followSystem: true });
    expect(await osClasses(page)).toEqual(["theme-light"]);

    await page.emulateMedia({ colorScheme: "dark", contrast: "more", reducedMotion: "reduce" });
    await expect
      .poll(() => osClasses(page))
      .toEqual(["theme-dark", "contrast-more", "reduce-motion"]);

    await page.emulateMedia({
      colorScheme: "light",
      contrast: "no-preference",
      reducedMotion: "no-preference",
    });
    await expect.poll(() => osClasses(page)).toEqual(["theme-light"]);
  });

  test("a toggle set to off in Settings wins over the OS", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", contrast: "more", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem(
        "jade.appearance.v2",
        JSON.stringify({ colorScheme: "light", increaseContrast: "off", reduceMotion: "off" }),
      );
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await osClasses(page)).toEqual(["theme-light"]);
  });
});
