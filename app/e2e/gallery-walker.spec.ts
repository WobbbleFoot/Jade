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

/**
 * Sections that show a whole screen in the new look: at most one filled primary pill each
 * (DESIGN_SYSTEM §1 rule 2; APPLE_WEB_HANDOFF §9 check 3).
 */
const SCREEN_SECTIONS = [
  "today",
  "today-done",
  "today-empty",
  "today-worst",
  "today-loading",
  "today-error",
  "decks",
  "decks-worst",
  "decks-loading",
  "decks-error",
  // AW-REF-b: the deck page.
  "deck-overview",
  "deck-filtered",
  "deck-done",
  "deck-done-learning",
  "deck-done-limits",
  "deck-empty",
  "deck-worst",
  "deck-loading",
  "deck-error",
  // AW-REF-c1: Study.
  "study-reviewer",
  "study-reviewer-answer",
  "study-reviewer-worst",
  "study-reviewer-error",
  // AW-REF-c2: the end of a session.
  "study-reviewer-done",
  "study-end",
  "study-end-day-one",
  "study-end-all-again",
  "study-end-empty",
  "study-end-long",
  // AW-SETTINGS: the Settings window's titles and explanations.
  "settings",
  "settings-study",
  "settings-appearance",
  "settings-backups-worst",
  "settings-advanced",
  "settings-loading",
  "settings-error",
  // AW-READ-a: Stats and the Insights screens (dashboard, deck, card).
  "stats",
  "stats-worst",
  "stats-empty",
  "stats-error",
  "insights-dashboard",
  "insights-deck",
  // AW-READ-b: Card Info (window and sheet), Custom study and filtered decks, the onboarding steps.
  "card-info",
  "card-info-new",
  "card-info-worst",
  "card-info-empty",
  "card-info-loading",
  "card-info-error",
  "card-info-sheet",
  "filtered-create",
  "filtered-edit-preview",
  "filtered-worst",
  "filtered-loading",
  "filtered-error",
  "custom-study-empty",
  "custom-study",
  "custom-study-worst",
  "custom-study-error",
  "onboarding-slide-1",
  "onboarding-slide-2",
  "onboarding-slide-3",
  "onboarding-choices",
  // AW-WORK-a: Deck options (window), the FSRS group and the deck description editor.
  "deck-options",
  "deck-options-empty",
  "deck-options-worst",
  "deck-options-fsrs-degraded",
  "deck-options-loading",
  "deck-options-error",
  "deck-description-editor",
  "deck-description-editor-loading",
  "deck-description-editor-error",
  "deck-description-editor-worst",
  // AW-WORK-b: Browse (the bulk dialogs have no gallery entry).
  "browser",
  "browser-200k",
  "browser-empty",
  "browser-invalid",
  // AW-WORK-c: Add, the field editor and the image occlusion editor.
  "add-window",
  "add-window-loading",
  "add-window-error",
  "note-editor",
  "note-editor-worst",
  "note-editor-empty",
  "occlusion-empty",
  "occlusion-filled",
  "occlusion-image-error",
  "occlusion-worst",
  "occlusion-load-error",
  "occlusion-note",
  // AW-WORK-d: Note types.
  "notetypes",
  "notetypes-worst",
  "notetypes-error",
  // AW-WORK-e: Import / Export and Maintenance.
  "import-pick",
  "import-apkg",
  "import-csv",
  "import-colpkg",
  "import-worst",
  "import-error",
  "export-notes",
  "export-collection",
  "import-sheet",
  "maintenance",
  "maintenance-tags",
  "maintenance-media-worst",
  "maintenance-error",
  // AW-REST: About and Profiles (the Profiles gallery is registered in this step).
  "about",
  "profiles",
  "profiles-many",
  "profiles-backups",
  "profiles-error",
] as const;
const SCREENS: ReadonlySet<string> = new Set(SCREEN_SECTIONS);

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
  "info-hover",
  "info-hover-open",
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
  // AW-READ-a: the card map section (a part of the deck screen, not a whole screen), and the card
  // detail entry (four card states side by side, each with its own Show answer pill).
  "insights-map",
  "insights-map-worst",
  "insights-card",
  // Screens join with their step (AW-REF-a: Today and the Decks page; AW-REF-b: the deck page;
  // AW-REF-c1: Study).
  ...SCREEN_SECTIONS,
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
  /** Visible filled primary pills. */
  primaries: number;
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
      // aria-hidden text is still seen (an answer button's lines, a key hint): the floor is about
      // what the eye meets, so only sr-only text and card frames are skipped. Inside an inert or
      // aria-hidden subtree, text under a faded-out or hidden ancestor (a gone undo chip) is not
      // seen; elsewhere text still fading in is measured.
      if (!el || text === "" || el.closest("iframe, .sr-only")) continue;
      if (!visible(el)) continue;
      if (
        el.closest("[inert], [aria-hidden='true']") &&
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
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
      primaries: [...document.querySelectorAll("[data-variant='primary']")].filter(visible).length,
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
        if (SCREENS.has(section)) {
          expect(m.primaries, "one filled primary pill per screen").toBeLessThanOrEqual(1);
        }
      });
    }
  });
}

// Control: the primary count sees a second filled pill, so the check above can fail.
test(
  "control: the walker counts a second filled primary pill",
  { tag: "@walker" },
  async ({ galleryWalker }) => {
    await galleryWalker.open("today", { theme: "light" });
    const before = (await measure(galleryWalker.page)).primaries;
    // Inside the section, and removed again: the walker reuses the page for the next test.
    await galleryWalker.page.evaluate(() => {
      const extra = document.createElement("button");
      extra.dataset.variant = "primary";
      extra.dataset.walkerControl = "";
      extra.textContent = "Second";
      document.querySelector("[data-gallery-section]")?.append(extra);
    });
    const after = (await measure(galleryWalker.page)).primaries;
    await galleryWalker.page.evaluate(() => {
      document.querySelector("[data-walker-control]")?.remove();
    });
    expect(after).toBe(before + 1);
  },
);

/**
 * No number field cuts off its value, on every section, migrated or not (review AW-PRIM round 1:
 * "20 min" showed as "2C min"). Number fields only: a long name may scroll inside a text field.
 */
function clippedNumbers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // The value drawn in a hidden copy with the field's own font and digit style, against the
    // room inside the field. (`scrollWidth` misses it: a right-aligned field hides its overflow at
    // the start, which it does not report.)
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:-9999px";
    document.body.append(probe);
    const out: string[] = [];
    for (const i of document.querySelectorAll<HTMLInputElement>("input[inputmode]")) {
      if (!["numeric", "decimal"].includes(i.inputMode) || i.value === "") continue;
      if (i.getBoundingClientRect().width === 0) continue;
      const cs = getComputedStyle(i);
      // Property by property: the `font` shorthand reads back empty here.
      for (const p of [
        "fontFamily",
        "fontSize",
        "fontWeight",
        "fontStyle",
        "fontStretch",
        "fontVariantNumeric",
        "fontFeatureSettings",
        "fontVariationSettings",
        "letterSpacing",
      ] as const) {
        probe.style[p] = cs[p];
      }
      probe.textContent = i.value;
      const need = probe.getBoundingClientRect().width;
      const room =
        i.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight);
      if (need > room + 0.5) {
        out.push(`"${i.value}" needs ${need.toFixed(1)} px, has ${room.toFixed(1)}`);
      }
      // The field's frame (a stepper's group) shows all it holds: value, unit and buttons.
      const frame = i.parentElement;
      if (frame && frame.scrollWidth > frame.clientWidth + 1) {
        out.push(
          `the frame of "${i.value}" hides ${String(frame.scrollWidth - frame.clientWidth)} px`,
        );
      }
    }
    probe.remove();
    return out;
  });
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
