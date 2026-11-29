/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { goTo, openApp } from "../a11y/helpers";
import { modKey } from "../keys";
import {
  dashboardRem,
  ipcCalls,
  layoutProblems,
  openInsightsApp,
  openInsightsDashboard,
  recordIpc,
  visibleColumns,
} from "./helpers";

/**
 * P18.08a: the Insights states the flow spec does not cover: switched off, "Wrong only", the
 * Dashboard's column drops, the map's colour theme, Reduce Motion. Mock backend. Roles, labels and
 * data attributes only, so the owner's restyle does not break them.
 */

const openDeck = async (page: Page, name: string) => {
  await page.getByRole("button", { name: `Open Insights for ${name}`, exact: true }).click();
  await expect(page.getByRole("grid", { name: "Card map" })).toBeVisible();
};

test("Insights switched off (fresh profile): no entry, no palette option, no Insights calls", async ({
  page,
}) => {
  await recordIpc(page);
  await openApp(page); // no `insights=on`: a fresh profile
  await expect(page.getByRole("treeitem", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "Insights" })).toHaveCount(0);

  await page.keyboard.press(`${await modKey(page)}+K`);
  const dialog = page.getByRole("dialog", { name: "Command Palette" });
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Insights");
  await expect(dialog.getByRole("combobox")).toHaveValue("Insights");
  await expect(dialog.getByRole("option", { name: /Insights/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  const calls = await ipcCalls(page);
  // Non-vacuity: the recorder really saw the app's calls, so "no Insights call" means something.
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter((c) => c.startsWith("stats_insights_"))).toEqual([]);
});

test("Wrong only keeps the tiles whose last answer was wrong, not every card ever wrong", async ({
  page,
}) => {
  await openInsightsApp(page);
  await openInsightsDashboard(page);
  await openDeck(page, "Biology");
  const map = page.getByRole("grid", { name: "Card map" });
  const tiles = map.getByRole("gridcell");
  const chip = page.getByRole("button", { name: "Wrong only" });

  const total = await tiles.count();
  const lastWrong = await map.locator('[role="gridcell"][data-state="wrong"]').count();
  const everWrong = await tiles.evaluateAll(
    (els) => els.filter((el) => /wrong [1-9]/.test(el.getAttribute("aria-label") ?? "")).length,
  );
  // The seeded history has cards whose last answer was right after an earlier wrong one.
  expect(lastWrong, "tiles wrong last time").toBeGreaterThan(0);
  expect(lastWrong, "last-wrong must differ from ever-wrong").toBeLessThan(everWrong);

  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(tiles).toHaveCount(lastWrong);
  await expect(map.locator('[role="gridcell"]:not([data-state="wrong"])')).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /cards$/ })).toHaveText(
    `${String(lastWrong)} of ${String(total)} cards`,
  );

  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(tiles).toHaveCount(total);
});

/** Column breakpoints (container width, rem) and their drop order (A-INSIGHTS-COLUMNS). */
const DROPS = [
  { name: "Time total", below: 76 },
  { name: "Active days", below: 68 },
  { name: "Average time per card", below: 60 },
  { name: "Well-known cards", below: 53 },
] as const;
const ALWAYS = ["Deck", "How often you remember", "Due today", "Time today"] as const;
const ORDER = [
  "Deck",
  "How often you remember",
  "Well-known cards",
  "Due today",
  "Average time per card",
  "Time today",
  "Time total",
  "Active days",
];

const expectedColumns = (rem: number) =>
  ORDER.filter((c) => (DROPS.find((d) => d.name === c)?.below ?? 0) <= rem);

test.describe("Dashboard columns drop with the container's width", () => {
  for (const [rem, dropped] of [
    [80, []],
    [70, ["Time total"]],
    [62, ["Time total", "Active days"]],
    [55, ["Time total", "Active days", "Average time per card"]],
    [48, ["Time total", "Active days", "Average time per card", "Well-known cards"]],
  ] as const) {
    test(`about ${String(rem)} rem wide drops: ${dropped.join(", ") || "nothing"}`, async ({
      page,
    }) => {
      await openInsightsApp(page);
      await openInsightsDashboard(page);
      const root = await page.evaluate(() =>
        parseFloat(getComputedStyle(document.documentElement).fontSize),
      );
      const offset = 1280 - (await dashboardRem(page)) * root; // sidebar and paddings, in px
      await page.setViewportSize({ width: Math.round(rem * root + offset), height: 800 });
      await expect.poll(async () => (await visibleColumns(page)).length).toBeGreaterThan(0);

      const width = await dashboardRem(page);
      const shown = await visibleColumns(page);
      expect(shown).toEqual(expectedColumns(width));
      for (const name of dropped) expect(shown, name).not.toContain(name);
      for (const name of ALWAYS) expect(shown, name).toContain(name);
      expect(await layoutProblems(page)).toEqual([]);
    });
  }

  test("minimum window (900 x 600): retention, due and time today stay", async ({ page }) => {
    await openInsightsApp(page, { size: [900, 600] });
    await openInsightsDashboard(page);
    const shown = await visibleColumns(page);
    for (const name of ALWAYS) expect(shown, name).toContain(name);
    expect(shown).toEqual(expectedColumns(await dashboardRem(page)));
    expect(await layoutProblems(page)).toEqual([]);
  });

  test("the container counts, not the window: hiding the sidebar brings columns back", async ({
    page,
  }) => {
    await openInsightsApp(page);
    await openInsightsDashboard(page);
    const root = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    const offset = 1280 - (await dashboardRem(page)) * root;
    await page.setViewportSize({ width: Math.round(66 * root + offset), height: 800 });
    await expect.poll(async () => (await visibleColumns(page)).length).toBeGreaterThan(0);
    const open = await visibleColumns(page);
    expect(open).not.toContain("Time total");
    const openRem = await dashboardRem(page);

    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    await expect(page.getByRole("treeitem", { name: "Today" })).toBeHidden();
    await expect.poll(() => dashboardRem(page)).toBeGreaterThan(openRem + 5);
    const closed = await visibleColumns(page);
    expect(closed).toEqual(expectedColumns(await dashboardRem(page)));
    expect(closed).toContain("Time total");
    expect(closed.length).toBeGreaterThan(open.length);
    expect(await layoutProblems(page)).toEqual([]);
  });
});

test.describe("Card map colour theme", () => {
  const legend = (page: Page) => page.getByRole("list", { name: "Legend" });

  test("Last answer and Ratio label the legend differently", async ({ page }) => {
    await openInsightsApp(page);
    await openInsightsDashboard(page);
    await openDeck(page, "Biology");
    const colourBy = page.getByRole("radiogroup", { name: "Colour by" });
    await expect(colourBy.getByRole("radio", { name: "Last answer" })).toBeChecked();
    await expect(legend(page)).toContainText("Right last time");
    await expect(legend(page)).toContainText("Wrong last time");
    await expect(legend(page)).not.toContainText("Mostly right");

    await colourBy.getByRole("radio", { name: "Ratio" }).click();
    await expect(colourBy.getByRole("radio", { name: "Ratio" })).toBeChecked();
    await expect(legend(page)).toContainText("Mostly right");
    await expect(legend(page)).toContainText("Mostly wrong");
    await expect(legend(page)).not.toContainText("Right last time");
    await expect(legend(page)).toContainText("Suspended or buried");
  });

  test("the Settings choice is the map's starting theme", async ({ page }) => {
    await openInsightsApp(page);
    await goTo(page, "settings");
    await page.getByRole("tab", { name: "Appearance" }).click();
    const group = page.getByRole("radiogroup", { name: "Card map colours" });
    await group.scrollIntoViewIfNeeded();
    await expect(group.getByRole("radio", { name: "Last answer" })).toBeChecked();
    await group.getByRole("radio", { name: "Ratio" }).click();
    await expect(group.getByRole("radio", { name: "Ratio" })).toBeChecked();

    await page.getByRole("treeitem", { name: "Insights" }).click();
    await expect(page.getByRole("treegrid")).toBeVisible();
    await openDeck(page, "Biology");
    await expect(
      page.getByRole("radiogroup", { name: "Colour by" }).getByRole("radio", { name: "Ratio" }),
    ).toBeChecked();
    await expect(legend(page)).toContainText("Mostly right");
  });
});

test.describe("Reduce Motion", () => {
  /** Running animations and transitions that move something (transform, translate, scale...). */
  const movingAnimations = (page: Page) =>
    page.evaluate(() =>
      document.getAnimations().flatMap((a) => {
        const effect = a.effect as KeyframeEffect | null;
        const props = new Set(effect?.getKeyframes().flatMap((k) => Object.keys(k)) ?? []);
        return [...props].filter((p) => /transform|translate|scale|rotate/i.test(p));
      }),
    );

  test("screen changes and tile hover do not move anything", async ({ page }) => {
    await openInsightsApp(page); // the helper turns Reduce Motion on
    await expect(page.locator("html")).toHaveClass(/reduce-motion/);
    await openInsightsDashboard(page);
    expect(await movingAnimations(page), "dashboard entrance").toEqual([]);
    await openDeck(page, "Biology");
    expect(await movingAnimations(page), "deck entrance").toEqual([]);

    const tile = page.getByRole("grid", { name: "Card map" }).getByRole("gridcell").first();
    await tile.hover();
    const look = () =>
      tile.evaluate((el) => {
        const s = getComputedStyle(el);
        return { scale: s.scale, translate: s.translate, transform: s.transform };
      });
    expect(await look()).toEqual({ scale: "none", translate: "none", transform: "none" });
    expect(await movingAnimations(page), "tile hover").toEqual([]);

    // Control: with the class removed the same hover does scale, so the check can fail.
    await page.evaluate(() => {
      document.documentElement.classList.remove("reduce-motion");
    });
    const other = page.getByRole("grid", { name: "Card map" }).getByRole("gridcell").nth(1);
    await other.hover();
    await expect.poll(() => other.evaluate((el) => getComputedStyle(el).scale)).not.toBe("none");
  });
});
