/// <reference lib="dom" />
/**
 * The below-the-fold reveal (AW-MOTION-b b2, DESIGN_SYSTEM §2.5 "Scroll"), in the mock app: a
 * deck tile that starts below the fold on Today fades in and rises as it scrolls into view, on a
 * view timeline, with no layout shift; a tile in view at load never rises a second time, and one
 * cut by the fold at load is not revealed at all (never half-faded at rest); under Reduce Motion
 * nothing moves. Chromium only (layout-shift entries; WebKit comes with row 23).
 * Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { CHROMIUM_ONLY, openSmooth, readShifts, resetShifts, waitForScreen } from "./helpers";

/** A short window: the typical dataset's due decks then start below the fold. */
const SHORT = [1280, 480] as const;

const tiles = (page: Page) => page.locator("main [data-deck-tile]");

/**
 * Time-based animations are done (the screen change and the entrance). The reveal runs on a
 * scroll timeline, never on time, so it is left out: it moves only when the screen scrolls.
 */
async function entranceDone(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.timeline instanceof DocumentTimeline &&
                a.playState === "running" &&
                a.effect?.getComputedTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);
}

/** Today with its deck tiles shown and the entrance over. */
async function openToday(page: Page, opts: Parameters<typeof openSmooth>[1]) {
  await openSmooth(page, opts);
  await waitForScreen(page, "Today");
  await expect(tiles(page).first()).toBeVisible();
  await entranceDone(page);
}

/** The first deck tile wholly below the screen's fold. */
async function firstBelowFold(page: Page): Promise<Locator> {
  const index = await page.evaluate(() => {
    const scroller = document.querySelector("main [data-screen-scroller]");
    if (!scroller) throw new Error("no screen scroller");
    const fold = scroller.getBoundingClientRect().bottom;
    return [...document.querySelectorAll("main [data-deck-tile]")].findIndex(
      (t) => t.getBoundingClientRect().top >= fold,
    );
  });
  expect(index, "a deck tile starts below the fold").toBeGreaterThanOrEqual(0);
  return tiles(page).nth(index);
}

/** Scrolls the screen so `fraction` of the tile's height shows above the fold (1: all of it). */
async function scrollTileIn(tile: Locator, fraction: number) {
  await tile.evaluate((el, f) => {
    const scroller = el.closest("[data-screen-scroller]");
    if (!scroller) throw new Error("tile outside the screen scroller");
    // The layout box, not the animated one (the rise moves the drawn tile by a few px).
    const r = el.getBoundingClientRect();
    const rise = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
    const top = r.top - rise;
    const fold = scroller.getBoundingClientRect().bottom;
    scroller.scrollTop += top - fold + f * r.height + (f >= 1 ? 1 : 0);
  }, fraction);
}

/**
 * The tile's opacity, and whether its transform moves it at all. At the end of its range the
 * reveal holds the identity transform (Chromium reports `matrix(1, 0, 0, 1, 0, 0)`, not `none`):
 * that is the static look.
 */
const look = (tile: Locator) =>
  tile.evaluate((el) => {
    const s = getComputedStyle(el);
    const still = s.transform === "none" || new DOMMatrixReadOnly(s.transform).isIdentity;
    return { opacity: Number(s.opacity), still };
  });

const revealOn = (tile: Locator) =>
  tile.evaluate((el) =>
    el
      .getAnimations()
      .filter((a) => a instanceof CSSAnimation && a.animationName === "tile-reveal")
      .map((a) => a.playState),
  );

test.describe("Today: the below-the-fold reveal (§2.5 Scroll)", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", CHROMIUM_ONLY);
  });

  test("a tile below the fold fades in and rises as it scrolls in, with no layout shift", async ({
    page,
  }) => {
    await openToday(page, { size: SHORT });
    const tile = await firstBelowFold(page);
    // Waiting below the fold: transparent, a rise below its place, on the reveal's timeline.
    expect(await revealOn(tile)).toHaveLength(1);
    expect(await look(tile)).toMatchObject({ opacity: 0 });
    expect((await look(tile)).still).toBe(false);
    await resetShifts(page);

    // A tenth of it in: part way (scroll-linked, not a timed play).
    await scrollTileIn(tile, 0.1);
    await expect.poll(async () => (await look(tile)).opacity).toBeGreaterThan(0);
    const part = await look(tile);
    expect(part.opacity).toBeLessThan(1);

    // All of it in: the static look.
    await scrollTileIn(tile, 1);
    await expect.poll(() => look(tile)).toEqual({ opacity: 1, still: true });

    const { sum, entries } = await readShifts(page, { includeInput: true });
    expect(sum, JSON.stringify(entries)).toBe(0);
  });

  test("a tile in view at load shows its static look from its first frame: no second rise", async ({
    page,
  }) => {
    // Every frame from the first, the lowest opacity and any transform of each tile wholly in view.
    await page.addInitScript(() => {
      const seen: Record<string, { min: number; moved: boolean }> = {};
      (window as unknown as { __inView: typeof seen }).__inView = seen;
      const tick = () => {
        for (const el of document.querySelectorAll("main [data-deck-tile]")) {
          const scroller = el.closest("[data-screen-scroller]");
          if (!scroller) continue;
          const r = el.getBoundingClientRect();
          const box = scroller.getBoundingClientRect();
          // Wholly in view with room to spare for an 8 px rise either way.
          if (r.top < box.top + 16 || r.bottom > box.bottom - 16) continue;
          const s = getComputedStyle(el);
          const key = el.getAttribute("aria-label") ?? "?";
          const prev = seen[key] ?? { min: 1, moved: false };
          seen[key] = {
            min: Math.min(prev.min, Number(s.opacity)),
            moved:
              prev.moved ||
              (s.transform !== "none" && !new DOMMatrixReadOnly(s.transform).isIdentity),
          };
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await openToday(page, { size: [1280, 800] });
    const inView = await page.evaluate(
      () => (window as unknown as { __inView: Record<string, unknown> }).__inView,
    );
    expect(Object.keys(inView).length, "a deck tile is in view at load").toBeGreaterThan(0);
    for (const [name, value] of Object.entries(inView)) {
      expect(value, name).toEqual({ min: 1, moved: false });
      // Only a tile wholly below the fold when drawn takes the reveal (`revealBelowFold`).
      const tile = page.getByRole("article", { name, exact: true });
      expect(await revealOn(tile), name).toEqual([]);
    }
  });

  test("a tile cut by the fold at load is opaque and still, with no reveal, until and after a scroll", async ({
    page,
  }) => {
    await openToday(page, { size: SHORT });
    const index = await page.evaluate(() => {
      const scroller = document.querySelector("main [data-screen-scroller]");
      if (!scroller) throw new Error("no screen scroller");
      const fold = scroller.getBoundingClientRect().bottom;
      return [...document.querySelectorAll("main [data-deck-tile]")].findIndex((t) => {
        const r = t.getBoundingClientRect();
        return r.top < fold && r.bottom > fold;
      });
    });
    expect(index, "a deck tile is cut by the fold at load").toBeGreaterThanOrEqual(0);
    const tile = tiles(page).nth(index);
    expect(await revealOn(tile)).toEqual([]);
    expect(await look(tile)).toEqual({ opacity: 1, still: true });
    await scrollTileIn(tile, 1);
    expect(await look(tile)).toEqual({ opacity: 1, still: true });
  });

  test("under Reduce Motion a tile below the fold is opaque and still throughout", async ({
    page,
  }) => {
    await openToday(page, { size: SHORT, reduceMotion: true });
    await expect(page.locator("html")).toHaveClass(/\breduce-motion\b/);
    const tile = await firstBelowFold(page);
    expect(await revealOn(tile)).toEqual([]);
    expect(await look(tile)).toEqual({ opacity: 1, still: true });
    await scrollTileIn(tile, 0.1);
    expect(await look(tile)).toEqual({ opacity: 1, still: true });
    await scrollTileIn(tile, 1);
    expect(await look(tile)).toEqual({ opacity: 1, still: true });
  });
});
