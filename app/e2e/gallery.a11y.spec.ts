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
        let builder = new AxeBuilder({ page })
          .withTags([...AXE_TAGS])
          .disableRules([...AXE_DISABLED_RULES]);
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
