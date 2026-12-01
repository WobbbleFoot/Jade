import { type Page, expect } from "@playwright/test";
import { type GalleryOpenParams, SECTION_IDS, test } from "./gallery-helpers";

/**
 * The gallery walker (APPLE_WEB_HANDOFF §9 check 3; DESIGN_SYSTEM §2.2, §2.3, §3). Not visual, so
 * hosted CI runs it on every OS. On every section that has moved to the new look (`MIGRATED`), in
 * Jade and Deep Jade, light and dark, and once more at text size Extra Large:
 *   - the smallest visible text outside card frames is at least 12 px;
 *   - tiles and buttons have no box-shadow at rest;
 *   - no tile sits inside another tile;
 *   - at Extra Large, the page never scrolls sideways.
 * A section joins `MIGRATED` in the step that moves it; at AW-CLEAN the list is every section.
 */

/** Sections in the new look (AW-PRIM). Screens join with their AW-REF/READ/WORK/REST step. */
export const MIGRATED = [
  "button",
  "icon-button",
  "toggle",
  "checkbox",
  "radio",
  "segmented",
  "badge",
  "kbd",
  "tooltip",
  "progress",
  "empty-state",
  "tile",
  "text-field",
  "search-field",
  "tag-input",
  "select",
  "stepper-slider",
  "color-picker",
  "form",
  "overlays",
  "dialog-open",
  "sheet-open",
  "alert-open",
  "popover-open",
  "menu-open",
  "toast",
  "tabs",
  "disclosure",
  "toolbar",
  "sidebar",
  "split-view",
  "table",
  "bar-chart",
  "line-chart",
  "donut-chart",
  "heatmap",
  "retention-table",
  "insights-kpi",
] as const;

const LOOKS: readonly { name: string; params: GalleryOpenParams }[] = [
  { name: "Jade light", params: { theme: "light" } },
  { name: "Jade dark", params: { theme: "dark" } },
  { name: "Deep Jade light", params: { theme: "light", palette: "deep-jade" } },
  { name: "Deep Jade dark", params: { theme: "dark", palette: "deep-jade" } },
  { name: "Extra Large", params: { theme: "light", textSize: "xlarge" } },
];

interface Measures {
  minFont: number;
  minAt: string;
  shadows: string[];
  nested: number;
  sideways: number;
}

/** Measured in the page, the way a reader meets it: visible text only, card frames excluded. */
function measure(page: Page): Promise<Measures> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && Number(cs.opacity) > 0;
    };
    let minFont = Number.POSITIVE_INFINITY;
    let minAt = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = n.textContent?.trim() ?? "";
      if (!el || text === "" || el.closest("iframe, [aria-hidden='true'], .sr-only")) continue;
      if (!visible(el)) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (size < minFont) {
        minFont = size;
        minAt = `${el.tagName.toLowerCase()} "${text.slice(0, 32)}"`;
      }
    }
    const shadows: string[] = [];
    for (const el of document.querySelectorAll("[data-tile], button, [role='button']")) {
      if (!visible(el)) continue;
      const shadow = getComputedStyle(el).boxShadow;
      if (shadow !== "none") {
        shadows.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 24)}"`);
      }
    }
    return {
      minFont,
      minAt,
      shadows,
      nested: document.querySelectorAll("[data-tile] [data-tile]").length,
      sideways: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

for (const look of LOOKS) {
  test.describe(`walker ${look.name}`, { tag: "@walker" }, () => {
    for (const section of MIGRATED) {
      test(section, async ({ galleryWalker }) => {
        await galleryWalker.open(section, look.params);
        const m = await measure(galleryWalker.page);
        expect(m.minFont, `smallest text: ${m.minAt}`).toBeGreaterThanOrEqual(12);
        expect(m.shadows, "tiles and buttons are flat at rest").toEqual([]);
        expect(m.nested, "a tile inside a tile").toBe(0);
        if (look.params.textSize === "xlarge") {
          expect(m.sideways, "the page scrolls sideways at Extra Large").toBeLessThanOrEqual(0);
        }
      });
    }
  });
}

/**
 * No number field cuts off its value, on every section, migrated or not (review AW-PRIM round 1:
 * "20 min" showed as "2C min"). Number fields only: a long name may scroll inside a text field.
 */
function clippedNumbers(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>("input[inputmode]")]
      .filter((i) => ["numeric", "decimal"].includes(i.inputMode) && i.value !== "")
      .filter((i) => i.getBoundingClientRect().width > 0 && i.scrollWidth > i.clientWidth + 1)
      .map((i) => `"${i.value}" in ${String(i.clientWidth)} px (needs ${String(i.scrollWidth)})`),
  );
}

const NUMBER_LOOKS = LOOKS.filter((l) => l.name === "Jade light" || l.name === "Extra Large");
for (const look of NUMBER_LOOKS) {
  test.describe(`walker number fields ${look.name}`, { tag: "@walker" }, () => {
    for (const section of SECTION_IDS) {
      test(section, async ({ galleryWalker }) => {
        await galleryWalker.open(section, look.params);
        expect(await clippedNumbers(galleryWalker.page)).toEqual([]);
      });
    }
  });
}
