import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";
import {
  AXE_DISABLED_RULES,
  AXE_EXCLUDE,
  AXE_TAGS,
  SECTION_IDS,
  AXE_THEMES,
  openSection,
  test,
  waitForCardFrames,
} from "./gallery-helpers";

/**
 * axe-core on every gallery entry in every theme: zero violations (P10.07, gate G6). WCAG 2.2 A/AA
 * plus best practices; colour contrast is checked per theme, so a token that fails in dark or
 * increased contrast fails here. Exceptions are listed (with reasons) in gallery-helpers.ts.
 *
 * GALLERY-AXE-FAST: the per-theme tests walk one page per worker (`galleryWalker`, see
 * `resetGallery`) instead of reloading for each. The cold-boot tests at the end keep the fresh-page
 * path (`parseGalleryParams`, the popup preload) covered once per theme.
 */

/** The scan every test runs, on whatever page is showing the section. */
async function expectNoViolations(page: Page) {
  // Cost control (AXE-HEAVY). Every rule still runs on every element; only what is carried
  // back to the test changes. The default mode returns each rule's result for every node
  // (passes included), merges them in a second page, and cost 5 to 30 s on a page of 560
  // tiles against 0.7 s for the scan itself. Legacy mode runs axe in the page and returns the
  // result directly; `resultTypes: ["violations"]` stops it serialising the passes, which
  // this test never reads. Same violations as the default mode (seeded control, see the
  // report). Legacy mode cannot reach into opaque-origin frames (the sandboxed card frame),
  // so an entry with any iframe at scan time keeps the default mode.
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
}

for (const theme of AXE_THEMES) {
  test.describe(`axe ${theme}`, { tag: "@a11y" }, () => {
    for (const section of SECTION_IDS) {
      test(section, async ({ galleryWalker }) => {
        const { page } = galleryWalker;
        await galleryWalker.open(section, { theme });
        // Stricter than the per-page run: a card frame must have drawn before it is scanned.
        if ((await page.locator("iframe").count()) > 0) await waitForCardFrames(page);
        await expectNoViolations(page);
      });
    }
  });
}

// Cold boot: one fresh page per theme through `openSection`, so every pull-request run still
// loads a section the way a user's first visit does (URL params, the popup chunks preloaded
// before the first render). The hosted PR job skips gallery.visual.spec.ts.
for (const theme of AXE_THEMES) {
  test.describe(`axe cold boot ${theme}`, { tag: "@a11y" }, () => {
    test("button", async ({ page }) => {
      await openSection(page, "button", { theme });
      await expectNoViolations(page);
    });
  });
}
