/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { waitForCardFrames } from "../gallery-helpers";
import { openLocale } from "../i18n/helpers";
import { type InsightsLevel, layoutProblems, openInsightsApp, openInsightsLevel } from "./helpers";

/**
 * P18.08b: Insights at 200 % zoom and in the right-to-left pseudo-locale ar-XB (and the chart
 * direction on Statistics). Mock backend; roles and data attributes, not styling.
 * Owner answer A-INSIGHTS-RTL-CHARTS: time axes stay left to right in RTL; cards, legends,
 * labels, titles and tables mirror.
 */
const LEVELS: readonly InsightsLevel[] = ["dashboard", "deck", "card"];
const SHOTS = process.env.A11Y_SHOTS;

/** Text drawn through a box that clips it without an ellipsis (the bug reflow.spec.ts looks for). */
async function clippedText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || s.visibility === "hidden" || s.display === "none")
        continue;
      const hides = s.overflowX === "hidden" || s.overflowX === "clip";
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      const ellipsis = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none";
      if (hides && own && !ellipsis && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${el.tagName.toLowerCase()}[${el.textContent.trim().slice(0, 24)}]`);
      }
    }
    return out;
  });
}

test.describe("insights at 200 percent", { tag: "@a11y" }, () => {
  for (const level of LEVELS) {
    test(`${level}: no sideways scroll, no clipped text, no overlaps`, async ({ page }) => {
      test.setTimeout(90_000);
      await openInsightsApp(page);
      await openInsightsLevel(page, level);
      await page.setViewportSize({ width: 640, height: 400 });
      await waitForCardFrames(page);
      expect(await layoutProblems(page)).toEqual([]);
      expect(await clippedText(page), "text clipped without an ellipsis").toEqual([]);
      // The screen's own scroll area must not scroll sideways either.
      const main = await page.evaluate(() => {
        const m = document.querySelector("main");
        return m ? m.scrollWidth - m.clientWidth : 0;
      });
      expect(main, "main scrolls sideways").toBeLessThanOrEqual(1);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/insights-${level}-200pct.png` });
    });
  }

  // Control: the detectors can fail. A wide box and an overlapping pair of buttons are seeded.
  test("the detectors flag a seeded overflow, overlap and clipped label", async ({ page }) => {
    await openInsightsApp(page);
    await openInsightsLevel(page, "dashboard");
    await page.setViewportSize({ width: 640, height: 400 });
    expect(await layoutProblems(page)).toEqual([]);
    await page.evaluate(() => {
      const wide = document.createElement("div");
      wide.style.cssText = "width:900px;height:4px";
      const a = document.createElement("button");
      const b = document.createElement("button");
      for (const [btn, name] of [
        [a, "seed-a"],
        [b, "seed-b"],
      ] as const) {
        btn.textContent = name;
        btn.style.cssText = "position:fixed;top:50px;left:50px;width:60px;height:30px";
      }
      const clip = document.createElement("div");
      clip.textContent = "a label that is far too long for its box";
      clip.style.cssText = "width:20px;overflow:hidden;white-space:nowrap";
      document.body.append(wide, a, b, clip);
    });
    const problems = await layoutProblems(page);
    expect(problems.some((p) => p.includes("sideways"))).toBe(true);
    expect(problems.some((p) => p.includes("overlaps"))).toBe(true);
    expect((await clippedText(page)).some((c) => c.startsWith("div[a label that is far"))).toBe(
      true,
    );
  });
});

/** Opens Insights in ar-XB at a level. Names are pseudo-localised, so match by role and pattern. */
async function openRtlLevel(page: Page, level: InsightsLevel) {
  await openLocale(page, "ar-XB", [1280, 800], "insights=on");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("treeitem", { name: /Insights/ }).click();
  await expect(page.getByRole("treegrid")).toBeVisible();
  if (level === "dashboard") return;
  await page
    .getByRole("button", { name: /Open Insights for Biology/ })
    .first()
    .click();
  await expect(page.getByRole("grid").first()).toBeVisible();
  if (level === "deck") return;
  await page.getByRole("gridcell").first().click();
  await expect(page.locator("iframe[sandbox]").first()).toBeVisible();
}

const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    });

test.describe("insights in ar-XB", { tag: "@a11y" }, () => {
  for (const level of LEVELS) {
    test(`${level}: rtl document, sidebar on the right, nothing clipped`, async ({ page }) => {
      test.setTimeout(90_000);
      await openRtlLevel(page, level);
      await waitForCardFrames(page);
      const main = await box(page, "main");
      const tree = await box(page, '[role="tree"]');
      expect(tree.left, "sidebar is right of the content").toBeGreaterThan(main.left);
      // The reading start is the right: the screen's title ends nearer the right edge of main.
      const title = await page
        .getByRole("heading", { level: 1 })
        .last()
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          const m = document.querySelector("main")?.getBoundingClientRect();
          return { toRight: (m?.right ?? 0) - r.right, toLeft: r.left - (m?.left ?? 0) };
        });
      expect(title.toRight, "the title starts at the right").toBeLessThan(title.toLeft);
      expect(await layoutProblems(page)).toEqual([]);
      expect(await clippedText(page)).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/insights-${level}-rtl.png` });
    });
  }

  test("the Dashboard's columns mirror: the deck name is on the right, the figures follow it leftwards", async ({
    page,
  }) => {
    await openRtlLevel(page, "dashboard");
    const row = page.getByRole("row").nth(1);
    const cells = await row
      .getByRole("gridcell")
      .evaluateAll((els) =>
        els
          .filter((e) => e.getBoundingClientRect().width > 1)
          .map((e) => e.getBoundingClientRect().left),
      );
    const opener = await row
      .getByRole("button", { name: /Open Insights for/ })
      .evaluate((el) => el.getBoundingClientRect().left);
    expect(cells.length).toBeGreaterThan(1);
    expect(Math.min(...cells), "first figure is left of the name").toBeLessThan(opener);
  });

  // Finding 1 (see the report): deck names on the Dashboard are bare text in a button, not wrapped
  // in <bdi>, so a name with "::" or punctuation next to Arabic text can reorder. The Deck title is
  // isolated already. This pins today's behaviour so the test goes red when the fix lands; then
  // flip `dashboard` to true.
  test("deck names on the Dashboard and Deck screen are not yet inside <bdi> (finding 1)", async ({
    page,
  }) => {
    await openRtlLevel(page, "dashboard");
    const isolated = (el: Element) =>
      el.closest("bdi") !== null || getComputedStyle(el).unicodeBidi.includes("isolate");
    const opener = page.getByRole("button", { name: /Open Insights for Biology/ }).first();
    const dashboard = await opener.evaluate(isolated);
    await opener.click();
    await expect(page.getByRole("grid").first()).toBeVisible();
    const title = page
      .getByRole("main")
      .getByRole("heading", { level: 1 })
      .filter({ hasText: "Biology" });
    await expect(title).toHaveCount(1);
    const deck = await title.evaluate(isolated);
    // The Deck title is already isolated (the measured control that the check can say true).
    expect({ dashboard, deck }).toEqual({ dashboard: false, deck: true });
  });

  // Control for the test above: the check can pass, on the sidebar, whose names are in <bdi>.
  test("control: the sidebar's deck names are isolated, the detector sees it", async ({ page }) => {
    await openRtlLevel(page, "dashboard");
    const names = page.getByRole("tree").locator("bdi");
    expect(await names.count()).toBeGreaterThan(0);
  });
});

test.describe("chart direction in ar-XB", { tag: "@a11y" }, () => {
  async function statsPlot(page: Page) {
    await openLocale(page, "ar-XB", [1280, 800], "insights=on");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    // Statistics through its sidebar entry (the palette names are pseudo-localised).
    await page.getByRole("treeitem", { name: /Statistics/ }).click();
    // The bar group is an empty wrapper (hidden to Playwright): wait for the axis labels.
    await expect(page.getByTestId("chart-bar").first()).toBeAttached();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .querySelector<SVGGElement>('[data-testid="chart-bar"]')
              ?.ownerSVGElement?.querySelectorAll('text[text-anchor="middle"]').length ?? 0,
        ),
      )
      .toBeGreaterThan(2);
  }

  test("Statistics: plot is ltr, x labels increase left to right, title mirrors", async ({
    page,
  }) => {
    await statsPlot(page);
    const r = await page.evaluate(() => {
      const bar = document.querySelector<SVGGElement>('[data-testid="chart-bar"]');
      const svg = bar?.ownerSVGElement;
      if (!svg) return null;
      const xs = [...svg.querySelectorAll('text[text-anchor="middle"]')].map(
        (t) => t.getBoundingClientRect().left,
      );
      const fig = svg.closest("figure");
      // The heading is a full-width block: measure where its text is drawn.
      const headingEl = fig?.querySelector("h2, h3");
      const range = document.createRange();
      if (headingEl) range.selectNodeContents(headingEl);
      const heading = headingEl ? range.getBoundingClientRect() : undefined;
      const figBox = fig?.getBoundingClientRect();
      return {
        dir: getComputedStyle(svg).direction,
        xs,
        titleToRight: heading && figBox ? figBox.right - heading.right : null,
        titleToLeft: heading && figBox ? heading.left - figBox.left : null,
        pageDir: document.documentElement.dir,
      };
    });
    expect(r).not.toBeNull();
    expect(r?.pageDir).toBe("rtl");
    expect(r?.dir, "plot svg direction").toBe("ltr");
    const xs = r?.xs ?? [];
    expect(xs.length, "x labels drawn").toBeGreaterThan(2);
    expect(
      xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0)),
      `x labels increase left to right: ${xs.map(Math.round).join(",")}`,
    ).toBe(true);
    // The title is a block: it starts at the right.
    expect(r?.titleToRight ?? 0).toBeLessThan(r?.titleToLeft ?? 0);
  });

  // The data table is screen-reader-only unless the user shows it (it is `sr-only` by default), so
  // its mirroring is left to the jsdom test (`design/rtl-isolation.test.tsx`), not asserted here.
  test("Statistics: the legend mirrors while the plot does not", async ({ page }) => {
    await statsPlot(page);
    // A chart with two or more series has a legend; the review chart does.
    const fig = page.locator("figure", { has: page.getByTestId("chart-bar") }).filter({
      has: page.locator("table"),
    });
    const withLegend = await fig.evaluateAll((figs) =>
      figs
        .map((f) => {
          const legend = f.querySelector('[role="list"], ul');
          const svg = f.querySelector("svg");
          if (!legend || !svg) return null;
          const items = [...legend.children]
            .filter((c) => c.getBoundingClientRect().width > 1)
            .map((c) => c.getBoundingClientRect().left);
          return { items, svgDir: getComputedStyle(svg).direction };
        })
        .find((x) => x && x.items.length > 1),
    );
    expect(withLegend, "a chart with a legend").toBeTruthy();
    expect(withLegend?.svgDir).toBe("ltr");
    // Legend items run right to left: the first item is the rightmost.
    const items = withLegend?.items ?? [];
    expect(items[0] ?? 0, "legend starts at the right").toBeGreaterThan(items.at(-1) ?? 0);
  });

  // Control: the time-axis check fails for a plot that mirrors, so it is not trivially true.
  test("control: a mirrored plot would be caught", async ({ page }) => {
    await statsPlot(page);
    await page.evaluate(() => {
      const svg = document.querySelector<SVGGElement>('[data-testid="chart-bar"]')?.ownerSVGElement;
      if (svg) svg.style.transform = "scaleX(-1)";
    });
    const xs = await page.evaluate(() => {
      const svg = document.querySelector<SVGGElement>('[data-testid="chart-bar"]')?.ownerSVGElement;
      return [...(svg?.querySelectorAll('text[text-anchor="middle"]') ?? [])].map(
        (t) => t.getBoundingClientRect().left,
      );
    });
    expect(xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0))).toBe(false);
  });
});
