/// <reference lib="dom" />
import { expect, test, type Page } from "../impact";
import {
  type GalleryOpenParams,
  test as galleryTest,
  waitForCardFrames,
  waitUntilSettled,
} from "../gallery-helpers";
import { type AppOptions, type ScreenKey, SCREEN_TITLES, goTo, openApp } from "./helpers";

/**
 * Documented exceptions (owner-reviewable): screens whose own scroll area still scrolls sideways at
 * 200 %. Empty since the sidebar folds away below 700 px (A11Y-FOLLOWUPS); it was Settings and
 * Note Types, squeezed to ~420 px beside the 220 px sidebar.
 * Each entry must still reproduce: when a fix lands the test fails and the entry is deleted.
 * See docs/orchestration/reports/P15.04a.md finding F1.
 */
const SIDEWAYS_AT_200: readonly ScreenKey[] = [];

/**
 * P15.04a: text size and zoom (WCAG 1.4.4 Resize Text, 1.4.10 Reflow) and the increased-contrast
 * look, per screen. Checks: no page-level horizontal scroll, no text clipped without an ellipsis,
 * no two controls overlapping. Screenshots are written to $A11Y_SHOTS when it is set.
 *   xlarge: the text-size preference Extra Large (×1.25, §2.2) on the 1280×800 window, seeded in
 *           the real settings store (P15.04c). Type tokens are px × --text-scale, so a root
 *           font-size of 125 % (the P15.04a setup) left every type size unchanged.
 *   200 %:  the same window zoomed to 200 % is a 640×400 CSS-pixel viewport.
 */
const SCREENS = Object.keys(SCREEN_TITLES) as ScreenKey[];
/** The walker's "Extra Large" look (gallery-walker.spec.ts LOOKS): the same open path. */
const EXTRA_LARGE = { theme: "light", textSize: "xlarge" } as const satisfies GalleryOpenParams;
/** Reading text at Extra Large: 17 px × 1.25 (§2.2). At the default size it is 17 px. */
const XLARGE_READING_PX = 21.25;
/** The root text at Extra Large: 14 px × 1.25 (tokens.css --root-text-size). */
const XLARGE_ROOT_PX = 17.5;
/**
 * Screens that are not a "Go To" destination, at Extra Large through the gallery: the deck page,
 * Study with the question and with the answer, the end of a session and the Insights dashboard.
 */
const GALLERY_SCREENS = [
  "deck-overview",
  "study-reviewer",
  "study-reviewer-answer",
  "study-end",
  "insights-dashboard",
] as const;
const SHOTS = process.env.A11Y_SHOTS;

interface Problems {
  scrollX: number;
  /** How far the screen's own scroll area (main) scrolls sideways. */
  mainScrollX: number;
  clipped: string[];
  overlaps: string[];
}

async function layoutProblems(page: Page): Promise<Problems> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      // Visually hidden text (sr-only is 1 px) is clipped on purpose.
      return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none";
    };
    const label = (el: Element) =>
      `${el.tagName.toLowerCase()}[${el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 24)}]`;
    const clipped: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el) || !el.textContent.trim()) continue;
      const s = getComputedStyle(el);
      const hides = s.overflowX === "hidden" || s.overflowX === "clip";
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      // Truncation with an ellipsis or a line clamp is the design; silent clipping is the bug.
      const ellipsis = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none";
      if (hides && ownText && !ellipsis && el.scrollWidth > el.clientWidth + 1) {
        clipped.push(label(el));
      }
    }
    const controls = [
      ...document.querySelectorAll("button, a[href], input, select, textarea, [role=tab]"),
    ].filter(visible);
    const overlaps: string[] = [];
    controls.forEach((a, i) => {
      const ra = a.getBoundingClientRect();
      for (const b of controls.slice(i + 1)) {
        if (a.contains(b) || b.contains(a)) continue;
        const rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) overlaps.push(`${label(a)} x ${label(b)}`);
      }
    });
    return {
      scrollX: document.documentElement.scrollWidth - window.innerWidth,
      mainScrollX: (() => {
        const main = document.querySelector("main");
        return main ? main.scrollWidth - main.clientWidth : 0;
      })(),
      clipped,
      overlaps,
    };
  });
}

/**
 * The size reading text computes to: a `text-reading` probe placed in `where` (or the body), read
 * and removed. 17 px at the default size, 21.25 px at Extra Large (17 x 1.25, §2.2).
 */
async function readingSize(page: Page, where = "main"): Promise<number> {
  return page.evaluate((selector) => {
    const probe = document.createElement("span");
    probe.className = "text-reading";
    probe.textContent = "Aa";
    (document.querySelector(selector) ?? document.body).append(probe);
    const size = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return size;
  }, where);
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.describe("reflow", { tag: "@a11y" }, () => {
  const VARIANTS: readonly {
    name: string;
    open: AppOptions;
    setup: (page: Page) => Promise<void>;
  }[] = [
    {
      name: "xlarge",
      open: { textSize: EXTRA_LARGE.textSize },
      setup: async (page) => {
        // The preference is applied when the type tokens say so, not when <html> says so.
        await expect
          .poll(() => readingSize(page), { message: "reading text size" })
          .toBe(XLARGE_READING_PX);
        expect(
          await page.evaluate(() => getComputedStyle(document.documentElement).fontSize),
          "root text size",
        ).toBe(`${String(XLARGE_ROOT_PX)}px`);
      },
    },
    {
      name: "200pct",
      open: {},
      setup: async (page) => {
        await page.setViewportSize({ width: 640, height: 400 });
        // The frame folds its sidebar away below 700 px and says so.
        await expect(page.locator("[data-app-frame]")).toHaveAttribute("data-narrow", "true");
      },
    },
  ];
  for (const { name, open, setup } of VARIANTS) {
    for (const screen of SCREENS) {
      test(`${screen} at ${name}`, async ({ page }) => {
        test.setTimeout(90_000);
        await openApp(page, open);
        await goTo(page, screen);
        await setup(page);
        await waitUntilSettled(page);
        await shot(page, `${screen}-${name}`);
        const problems = await layoutProblems(page);
        expect(problems.scrollX, "page scrolls sideways").toBeLessThanOrEqual(1);
        const known = name === "200pct" && SIDEWAYS_AT_200.includes(screen);
        if (known) expect(problems.mainScrollX, "exception no longer needed").toBeGreaterThan(1);
        else expect(problems.mainScrollX, "screen scrolls sideways").toBeLessThanOrEqual(1);
        expect(problems.clipped, "text clipped without an ellipsis").toEqual([]);
        expect(problems.overlaps, "controls overlap").toEqual([]);
      });
    }
  }

  for (const screen of SCREENS) {
    test(`${screen} in increased contrast`, async ({ page }) => {
      test.setTimeout(90_000);
      await openApp(page, { theme: "light-hc" });
      await goTo(page, screen);
      await shot(page, `${screen}-light-hc`);
      expect(
        await page.evaluate(() => document.documentElement.classList.contains("contrast-more")),
      ).toBe(true);
    });
  }
});

galleryTest.describe("reflow, gallery screens at Extra Large", { tag: "@a11y" }, () => {
  for (const section of GALLERY_SCREENS) {
    galleryTest(`${section} at xlarge`, async ({ galleryWalker }) => {
      galleryTest.setTimeout(90_000);
      await galleryWalker.open(section, EXTRA_LARGE);
      const { page } = galleryWalker;
      await waitForCardFrames(page);
      await waitUntilSettled(page);
      expect(await readingSize(page, "[data-gallery-section]"), "reading text size").toBe(
        XLARGE_READING_PX,
      );
      await shot(page, `${section}-xlarge`);
      const problems = await layoutProblems(page);
      expect(problems.scrollX, "page scrolls sideways").toBeLessThanOrEqual(1);
      expect(problems.mainScrollX, "screen scrolls sideways").toBeLessThanOrEqual(1);
      expect(problems.clipped, "text clipped without an ellipsis").toEqual([]);
      expect(problems.overlaps, "controls overlap").toEqual([]);
    });
  }
});
