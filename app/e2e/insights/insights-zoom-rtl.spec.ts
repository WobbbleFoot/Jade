/// <reference lib="dom" />
import { expect, test, type Page } from "../impact";
import { waitForCardFrames } from "../gallery-helpers";
import { openLocale } from "../i18n/helpers";
import {
  type InsightsLevel,
  layoutProblems,
  openInsightsApp,
  openInsightsDashboard,
  openInsightsLevel,
} from "./helpers";

/**
 * P18.08b: Insights at 200 % zoom and in the right-to-left pseudo-locale ar-XB (and the chart
 * direction on Statistics). Mock backend; roles and data attributes, not styling.
 * Owner answer A-RTL-CHARTS (overrules A-INSIGHTS-RTL-CHARTS): time axes run right to left in
 * RTL, like cards, legends, labels, titles and tables; left to right is unchanged (controls).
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
  await openInsightsDashboard(page, { name: /Insights/ });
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

  // Finding 1 (P18.08b report): deck names on the Dashboard buttons were bare text, so a name with
  // "::" or punctuation next to Arabic text could reorder. Fixed at integration (BATCH-9): the name
  // is wrapped in <bdi>, like the Deck title and the sidebar.
  test("deck names on the Dashboard and Deck screen are inside <bdi> (finding 1, fixed at integration)", async ({
    page,
  }) => {
    await openRtlLevel(page, "dashboard");
    const isolated = (el: Element) =>
      el.closest("bdi") !== null ||
      el.querySelector("bdi") !== null ||
      getComputedStyle(el).unicodeBidi.includes("isolate");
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
    expect({ dashboard, deck }).toEqual({ dashboard: true, deck: true });
  });

  // Control for the test above: the check can pass, on the sidebar, whose names are in <bdi>.
  test("control: the sidebar's deck names are isolated, the detector sees it", async ({ page }) => {
    await openRtlLevel(page, "dashboard");
    const names = page.getByRole("tree").locator("bdi");
    expect(await names.count()).toBeGreaterThan(0);
  });
});

test.describe("chart direction in ar-XB", { tag: "@a11y" }, () => {
  async function statsPlot(page: Page, locale = "ar-XB", dir = "rtl") {
    await openLocale(page, locale, [1280, 800], "insights=on");
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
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

  /** Direction, x labels and title placement of the first bar chart on Statistics. */
  const plotFacts = (page: Page) =>
    page.evaluate(() => {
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

  test("Statistics: plot is rtl, x labels decrease, title mirrors", async ({ page }) => {
    await statsPlot(page);
    const r = await plotFacts(page);
    expect(r).not.toBeNull();
    expect(r?.pageDir).toBe("rtl");
    expect(r?.dir, "plot svg direction").toBe("rtl");
    const xs = r?.xs ?? [];
    expect(xs.length, "x labels drawn").toBeGreaterThan(2);
    expect(
      xs.every((x, i) => i === 0 || x < (xs[i - 1] ?? 0)),
      `x labels decrease, right to left: ${xs.map(Math.round).join(",")}`,
    ).toBe(true);
    // The title is a block: it starts at the right.
    expect(r?.titleToRight ?? 0).toBeLessThan(r?.titleToLeft ?? 0);
  });

  // Control: left to right keeps the old reading (labels increase, the title starts at the left).
  test("control: Statistics in an LTR locale runs left to right", async ({ page }) => {
    await statsPlot(page, "en", "ltr");
    const r = await plotFacts(page);
    expect(r?.dir).toBe("ltr");
    const xs = r?.xs ?? [];
    expect(xs.length, "x labels drawn").toBeGreaterThan(2);
    expect(xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0))).toBe(true);
    expect(r?.titleToLeft ?? 0).toBeLessThan(r?.titleToRight ?? 0);
  });

  // The data table is screen-reader-only unless the user shows it (it is `sr-only` by default), so
  // its mirroring is left to the jsdom test (`design/rtl-isolation.test.tsx`), not asserted here.
  test("Statistics: the legend and the plot both mirror", async ({ page }) => {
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
    expect(withLegend?.svgDir).toBe("rtl");
    // Legend items run right to left: the first item is the rightmost.
    const items = withLegend?.items ?? [];
    expect(items[0] ?? 0, "legend starts at the right").toBeGreaterThan(items.at(-1) ?? 0);
  });

  /**
   * Review round 1, finding 1: only time-axis charts mirror. The figure is found by its heading
   * (the pseudo-locale keeps the English letters inside its brackets); the facts are the svg's
   * direction, whether the x labels increase, and which side of the plot the value axis is on.
   */
  const figureFacts = async (page: Page, heading: RegExp) => {
    // A chart is drawn once it is near the view: go there, as a reader would.
    const figure = page
      .locator("figure")
      .filter({ has: page.locator("h2, h3").filter({ hasText: heading }) })
      .first();
    await figure.scrollIntoViewIfNeeded();
    await expect(figure.locator('svg text[text-anchor="middle"]').first()).toBeAttached();
    return page.evaluate(
      ({ source }) => {
        const re = new RegExp(source, "i");
        const fig = [...document.querySelectorAll("figure")].find((f) =>
          re.test(f.querySelector("h2, h3")?.textContent ?? ""),
        );
        const svg = fig?.querySelector("svg");
        if (!fig || !svg) return null;
        const xs = [...svg.querySelectorAll('text[text-anchor="middle"]')].map(
          (t) => t.getBoundingClientRect().left,
        );
        const box = svg.getBoundingClientRect();
        const tick = svg.querySelector("g.tabular-nums text")?.getBoundingClientRect();
        return {
          dir: getComputedStyle(svg).direction,
          increasing: xs.length > 2 && xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0)),
          decreasing: xs.length > 2 && xs.every((x, i) => i === 0 || x < (xs[i - 1] ?? 0)),
          axis: tick
            ? (tick.left + tick.right) / 2 < (box.left + box.right) / 2
              ? "left"
              : "right"
            : "none",
        };
      },
      { source: heading.source },
    );
  };

  test("Statistics: a time chart mirrors, a histogram is laid out as in left-to-right", async ({
    page,
  }) => {
    await statsPlot(page);
    expect(await figureFacts(page, /Coming up/)).toEqual({
      dir: "rtl",
      increasing: false,
      decreasing: true,
      axis: "right",
    });
    expect(await figureFacts(page, /Time between reviews/)).toEqual({
      dir: "ltr",
      increasing: true,
      decreasing: false,
      axis: "left",
    });
  });

  // Control: in a left-to-right locale both charts read the same way.
  test("control: in an LTR locale the time chart and the histogram agree", async ({ page }) => {
    await statsPlot(page, "en", "ltr");
    const both = [
      await figureFacts(page, /Coming up/),
      await figureFacts(page, /Time between reviews/),
    ];
    for (const f of both) {
      expect(f).toEqual({ dir: "ltr", increasing: true, decreasing: false, axis: "left" });
    }
  });

  // Control (inverted): the right-to-left check fails for a plot that is not mirrored, so it is not
  // trivially true. Flipping the svg back with scaleX(-1) undoes the mirror; the check sees it.
  test("control: an unmirrored plot in RTL would be caught", async ({ page }) => {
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
    expect(xs.every((x, i) => i === 0 || x < (xs[i - 1] ?? 0))).toBe(false);
  });

  // Control for the control: the same detector in a left-to-right locale keeps the old reading, a
  // plot mirrored by hand is flagged there.
  test("control: a mirrored plot in an LTR locale would be caught", async ({ page }) => {
    await statsPlot(page, "en", "ltr");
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
