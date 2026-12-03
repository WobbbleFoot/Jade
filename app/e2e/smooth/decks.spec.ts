/// <reference lib="dom" />
/**
 * Smoothness of the Decks page (AW-REF-a plan change 2, rows 3, 7, 17, 21), in the mock app.
 * The probes' controls are in today.spec.ts. Decks has no tiles and no lift (its rows reveal
 * their actions by opacity), so row 21 checks that the list mirrors.
 */
import { type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import { goToScreen } from "../i18n/helpers";
import {
  CHROMIUM_ONLY,
  WIDTHS,
  longTasks,
  nav,
  note,
  openSmooth,
  readShifts,
  resetShifts,
  runningAnimations,
  sweep,
  waitForScreen,
} from "./helpers";

/** The list is in: the Decks page has its data (its lead line exists from the first frame). */
const listShown = (page: Page) =>
  expect(page.getByRole("main").getByRole("treeitem").first()).toBeVisible();

test.describe("Decks: layout shift", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", CHROMIUM_ONLY);
  });

  test("row 3: with data delayed 300 ms the page moves less than 0.05", async ({ page }) => {
    await openSmooth(page, { latency: 300 });
    await waitForScreen(page, "Today");
    await waitUntilSettled(page);
    await resetShifts(page);
    await nav(page, "Decks");
    await listShown(page);
    await waitUntilSettled(page);
    // A click flags shifts as input for 500 ms, and the data lands inside that: count them.
    const { sum, entries } = await readShifts(page, { includeInput: true, mainOnly: true });
    note("shifts", { sum, moved: entries.flatMap((e) => e.sources.map((s) => s.node)) });
    note("long-tasks", await longTasks(page));
    expect(sum, JSON.stringify(entries)).toBeLessThan(0.05);
  });

  test("row 3: a warm Decks page does not move at all", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await nav(page, "Decks");
    await listShown(page);
    await nav(page, "Today");
    await waitUntilSettled(page);
    await resetShifts(page);
    await nav(page, "Decks");
    await listShown(page);
    await waitUntilSettled(page);
    const { entries } = await readShifts(page, { includeInput: true, mainOnly: true });
    expect(entries).toEqual([]);
  });

  test("row 17: resizing from 600 to 1600 px reflows once per step", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await nav(page, "Decks");
    await listShown(page);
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

test("row 7: once Decks is ready no finite animation is left running", async ({ page }) => {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await nav(page, "Decks");
  await listShown(page);
  // 1 s bounds the longest motion token (450 ms) plus a stagger; animations run on wall time.
  await expect
    .poll(() => runningAnimations(page), { timeout: 1000 })
    .toEqual({ finite: [], infinite: [] });
});

test.describe("Decks right to left (row 21)", () => {
  /** Where the first deck's name sits against the "New" count column. */
  const side = (page: Page) =>
    page.getByRole("main").evaluate((main) => {
      const name = main.querySelector('[role="treeitem"] .truncate > bdi');
      const column = main.querySelector('[data-tile] > div[aria-hidden="true"] > span');
      if (!name || !column) throw new Error("no deck name or count column");
      const n = name.getBoundingClientRect();
      const c = column.getBoundingClientRect();
      if (n.left > c.right) return "name right of the counts";
      return n.right < c.left ? "name left of the counts" : "they overlap";
    });

  test("the list mirrors", async ({ page }) => {
    await openSmooth(page, { locale: "ar-XB" });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await goToScreen(page, "decks");
    await listShown(page);
    expect(await side(page)).toBe("name right of the counts");
  });

  test("control: left to right, the name is left of the counts", async ({ page }) => {
    await openSmooth(page, { locale: "en" });
    await nav(page, "Decks");
    await listShown(page);
    expect(await side(page)).toBe("name left of the counts");
  });
});
