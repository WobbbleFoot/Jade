import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { AXE_DISABLED_RULES, AXE_EXCLUDE, AXE_TAGS, waitForCardFrames } from "../gallery-helpers";
import { openLocale } from "../i18n/helpers";
import { type InsightsLevel, openInsightsApp, openInsightsLevel } from "../insights/helpers";
import { APP_THEMES } from "./helpers";

/**
 * P18.08b: axe on every Insights level (Dashboard, Deck, Card) in light, dark and increased
 * contrast, plus three layout variants in light: narrow (700 px), 200 % zoom (640x400 CSS px) and
 * the right-to-left pseudo-locale ar-XB. Zero violations. The Card level holds a sandboxed iframe:
 * wait for the frame before scanning. Legacy mode with violations-only results (notes: AXE-HEAVY),
 * because the Dashboard and the map are big trees.
 */
const LEVELS: readonly InsightsLevel[] = ["dashboard", "deck", "card"];

async function scan(page: Page): Promise<string[]> {
  await waitForCardFrames(page);
  // Legacy mode cannot reach into the sandboxed (opaque-origin) card frame, so the Card level keeps
  // the default mode. `options()` replaces the whole option object: call it first.
  const hasFrame = (await page.locator("iframe").count()) > 0;
  let builder = new AxeBuilder({ page });
  if (!hasFrame) builder = builder.setLegacyMode(true).options({ resultTypes: ["violations"] });
  builder = builder.withTags([...AXE_TAGS]).disableRules([...AXE_DISABLED_RULES]);
  for (const selector of AXE_EXCLUDE) builder = builder.exclude(selector);
  const results = await builder.analyze();
  return results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
}

for (const theme of APP_THEMES) {
  test.describe(`insights axe ${theme}`, { tag: "@a11y" }, () => {
    for (const level of LEVELS) {
      test(level, async ({ page }) => {
        test.setTimeout(90_000);
        await openInsightsApp(page, { theme });
        await openInsightsLevel(page, level);
        expect(await scan(page)).toEqual([]);
      });
    }
  });
}

test.describe("insights axe, layout variants", { tag: "@a11y" }, () => {
  const VARIANTS = [
    { name: "narrow", size: [700, 900] },
    { name: "200 percent", size: [640, 400] },
  ] as const;
  for (const { name, size } of VARIANTS) {
    for (const level of LEVELS) {
      test(`${level}, ${name}`, async ({ page }) => {
        test.setTimeout(90_000);
        // Open wide (the sidebar is reachable), walk to the level, then shrink the window.
        await openInsightsApp(page);
        await openInsightsLevel(page, level);
        await page.setViewportSize({ width: size[0], height: size[1] });
        expect(await scan(page)).toEqual([]);
      });
    }
  }

  for (const level of LEVELS) {
    test(`${level}, right to left (ar-XB)`, async ({ page }) => {
      test.setTimeout(90_000);
      await openLocale(page, "ar-XB", [1280, 800], "insights=on");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      // The labels are pseudo-localised: find the entry by its role, not its English name.
      await page.getByRole("treeitem", { name: /Insights/ }).click();
      await expect(page.getByRole("treegrid")).toBeVisible();
      if (level !== "dashboard") {
        await page
          .getByRole("button", { name: /Open Insights for Biology/ })
          .first()
          .click();
        const map = page.getByRole("grid").first();
        await expect(map).toBeVisible();
        if (level === "card") {
          await page.getByRole("gridcell").first().click();
          await expect(page.locator("iframe[sandbox]").first()).toBeVisible();
        }
      }
      expect(await scan(page)).toEqual([]);
    });
  }
});

test.describe("insights axe, control", { tag: "@a11y" }, () => {
  // Without this a scan that silently inspects nothing would pass for ever.
  test("the scan flags a seeded violation on the Dashboard", async ({ page }) => {
    await openInsightsApp(page);
    await openInsightsLevel(page, "dashboard");
    expect(await scan(page)).toEqual([]);
    await page.evaluate(() => {
      const img = document.createElement("img");
      img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
      document.querySelector("main")?.append(img);
    });
    const found = await scan(page);
    expect(found.some((v) => v.startsWith("image-alt"))).toBe(true);
  });
});
