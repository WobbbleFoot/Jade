/// <reference lib="dom" />
/**
 * Smoothness of the deck page (AW-REF-b plan change 2, rows 3, 7, 17, 21), in the mock app. The
 * probes' controls are in today.spec.ts. The page opens from a Today tile, as most people reach it.
 */
import { type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import {
  CHROMIUM_ONLY,
  WIDTHS,
  longTasks,
  note,
  openSmooth,
  readShifts,
  resetShifts,
  runningAnimations,
  sweep,
  waitForScreen,
} from "./helpers";

/** Opens Japanese from its Today tile (the tile's name is the link to the deck page). */
async function openDeck(page: Page) {
  await page
    .getByRole("article", { name: "Japanese" })
    .getByRole("button", { name: "Japanese", exact: true })
    .click();
}

/** The deck page has its data: the counts sit beside the title. */
const deckShown = (page: Page) =>
  expect(page.getByRole("main").locator("dl").first()).toBeVisible();

test.describe("Deck page: layout shift", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", CHROMIUM_ONLY);
  });

  test("row 3: with data delayed 300 ms the page moves less than 0.05", async ({ page }) => {
    await openSmooth(page, { latency: 300 });
    await waitForScreen(page, "Today");
    await waitUntilSettled(page);
    await resetShifts(page);
    await openDeck(page);
    await deckShown(page);
    await waitUntilSettled(page);
    // A click flags shifts as input for 500 ms, and the data lands inside that: count them.
    const { sum, entries } = await readShifts(page, { includeInput: true, mainOnly: true });
    note("shifts", { sum, moved: entries.flatMap((e) => e.sources.map((s) => s.node)) });
    note("long-tasks", await longTasks(page));
    expect(sum, JSON.stringify(entries)).toBeLessThan(0.05);
  });

  test("row 17: resizing from 600 to 1600 px reflows once per step", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await openDeck(page);
    await deckShown(page);
    await waitUntilSettled(page);
    const steps = await sweep(page, WIDTHS);
    note(
      "entries-per-step",
      steps.map((s) => `${String(s.width)}:${String(s.entries.length)}`),
    );
    const twice = steps.filter((s) => s.entries.length > 1);
    expect(twice, JSON.stringify(twice)).toEqual([]);
    const late = steps.flatMap((s) => s.entries).filter((e) => !e.input);
    expect(late, "a shift no resize explains").toEqual([]);
  });
});

test("row 7: once the deck page is ready no finite animation is left running", async ({ page }) => {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await openDeck(page);
  await deckShown(page);
  // 1 s bounds the longest motion token (450 ms) plus a stagger; animations run on wall time.
  await expect
    .poll(() => runningAnimations(page), { timeout: 1000 })
    .toEqual({ finite: [], infinite: [] });
});

test.describe("Deck page right to left (row 21)", () => {
  /** Where the deck's title sits against its three counts, at the hero tile's end side. */
  const side = (page: Page) =>
    page.getByRole("main").evaluate((main) => {
      const title = main.querySelector("h1");
      const counts = main.querySelector("dl");
      if (!title || !counts) throw new Error("no title or counts");
      const t = title.getBoundingClientRect();
      const c = counts.getBoundingClientRect();
      if (t.left > c.right) return "title right of the counts";
      return t.right < c.left ? "title left of the counts" : "they overlap";
    });

  test("the hero mirrors", async ({ page }) => {
    await openSmooth(page, { locale: "ar-XB" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await openDeck(page);
    await deckShown(page);
    expect(await side(page)).toBe("title right of the counts");
  });

  test("control: left to right, the title is left of the counts", async ({ page }) => {
    await openSmooth(page, { locale: "en" });
    await openDeck(page);
    await deckShown(page);
    expect(await side(page)).toBe("title left of the counts");
  });
});
