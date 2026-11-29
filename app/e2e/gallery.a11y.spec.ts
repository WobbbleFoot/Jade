import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  AXE_DISABLED_RULES,
  AXE_EXCLUDE,
  AXE_TAGS,
  SECTION_IDS,
  THEMES,
  openSection,
} from "./gallery-helpers";

/**
 * axe-core on every gallery entry in every theme: zero violations (P10.07, gate G6). WCAG 2.2 A/AA
 * plus best practices; colour contrast is checked per theme, so a token that fails in dark or
 * increased contrast fails here. Exceptions are listed (with reasons) in gallery-helpers.ts.
 */
for (const theme of THEMES) {
  test.describe(`axe ${theme}`, { tag: "@a11y" }, () => {
    for (const section of SECTION_IDS) {
      test(section, async ({ page }) => {
        await openSection(page, section, { theme });
        // Cost control (AXE-HEAVY). Every rule still runs on every element; only what is carried
        // back to the test changes. The default mode returns each rule's result for every node
        // (passes included), merges them in a second page, and cost 5 to 30 s on a page of 560
        // tiles against 0.7 s for the scan itself. Legacy mode runs axe in the page and returns the
        // result directly; `resultTypes: ["violations"]` stops it serialising the passes, which
        // this test never reads. Same violations as the default mode, including inside iframes
        // (checked with a seeded control, see the report).
        // Legacy mode cannot reach into cross-origin frames (the sandboxed card frame has an
        // opaque origin), so an entry with any iframe at scan time keeps the default mode.
        const hasFrame = (await page.locator("iframe").count()) > 0;
        let builder = new AxeBuilder({ page });
        // `options()` replaces the whole option object: call it before withTags/disableRules.
        if (!hasFrame) builder = builder.setLegacyMode(true).options({ resultTypes: ["violations"] });
        builder = builder.withTags([...AXE_TAGS]).disableRules([...AXE_DISABLED_RULES]);
        for (const selector of AXE_EXCLUDE) builder = builder.exclude(selector);
        const results = await builder.analyze();
        const summary = results.violations.map(
          (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
        );
        expect(summary).toEqual([]);
      });
    }
  });
}
