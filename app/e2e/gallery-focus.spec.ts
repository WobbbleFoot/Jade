import { type Page, expect } from "@playwright/test";
import { THEMES, openSection, test, waitUntilSettled } from "./gallery-helpers";

/**
 * Focus equivalence of the page-reuse walker (WARMUP-SCREENS). Keyboard tests that open a section
 * through `galleryWalker` instead of a fresh page rely on Tab starting from the same place and
 * visiting the same stops. A browser keeps a "sequential focus navigation starting point" after a
 * blur; measured, the unmount in `resetGallery` already resets it (the check stays green with the
 * `blur()` removed too), so this is a guard: if a section ever keeps focus or a starting point
 * across the reset, the reused page diverges here and `resetGallery` must reset it.
 * Stops are described by tag, role and accessible name, not by position.
 */
const STOPS = 30;

async function tabStops(page: Page, count: number): Promise<string[]> {
  const stops: string[] = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Tab");
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return "(page)";
        const labelled = el.getAttribute("aria-labelledby");
        const name =
          el.getAttribute("aria-label") ??
          (labelled ? document.getElementById(labelled)?.textContent : null) ??
          el.textContent;
        return `${el.tagName}|${el.getAttribute("role") ?? ""}|${name.trim().slice(0, 40)}`;
      }),
    );
  }
  return stops;
}

/** What a previous test can leave behind: focus on a late control, or a click on plain text. */
const LEFTOVERS = {
  "focus on the last control": async (page: Page) => {
    const last = page.locator("[data-gallery-section] :is(button, input, [tabindex='0'])").last();
    await last.focus();
  },
  "a click on text low in the section": async (page: Page) => {
    await page.locator("[data-gallery-section] :is(p, h2, h3, span)").last().click({ force: true });
  },
} as const;

for (const theme of THEMES) {
  for (const [name, leave] of Object.entries(LEFTOVERS)) {
    test(`deck-options ${theme}: Tab visits the same stops on a reused page as on a fresh one (after ${name})`, async ({
      page,
      galleryWalker,
    }) => {
      await openSection(page, "deck-options", { theme });
      const fresh = await tabStops(page, STOPS);
      expect(new Set(fresh).size, "the section has enough stops to compare").toBeGreaterThan(8);

      await galleryWalker.open("form", { theme });
      await leave(galleryWalker.page);
      await galleryWalker.open("deck-options", { theme });
      await waitUntilSettled(galleryWalker.page);
      expect(await tabStops(galleryWalker.page, STOPS)).toEqual(fresh);
    });
  }
}
