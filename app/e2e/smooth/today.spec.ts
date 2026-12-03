/// <reference lib="dom" />
/**
 * Smoothness of Today (AW-REF-a plan change 2, rows 3, 7, 16, 17, 21, 22), in the mock app.
 * The `control:` tests inject the defect each check exists for and show the probe reports it;
 * they live here once, since Decks uses the same probes.
 */
import { type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import {
  CHROMIUM_ONLY,
  WIDTHS,
  hoverLift,
  longTasks,
  markTime,
  nav,
  note,
  openSmooth,
  readShifts,
  resetShifts,
  runningAnimations,
  sweep,
  waitForScreen,
} from "./helpers";

const tiles = (page: Page) => page.locator("[data-deck-tile]");

/** Pushes the hero down by 200 px, as content arriving above it would. */
const pushHeroDown = () => {
  const block = document.createElement("div");
  block.style.height = "200px";
  document.querySelector("main section")?.before(block);
};

test.describe("Today: layout shift", () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== "chromium", CHROMIUM_ONLY);
  });

  test("row 3: with data delayed 300 ms the screen moves less than 0.05", async ({ page }) => {
    await openSmooth(page, { latency: 300 });
    await waitForScreen(page, "Today");
    await expect(tiles(page).first()).toBeVisible();
    await waitUntilSettled(page);
    const { sum, entries } = await readShifts(page);
    note("shifts", { sum, moved: entries.flatMap((e) => e.sources.map((s) => s.node)) });
    note("long-tasks", await longTasks(page));
    expect(sum, JSON.stringify(entries)).toBeLessThan(0.05);
  });

  test("row 3: a warm Today does not move at all", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await nav(page, "Decks");
    await waitUntilSettled(page);
    await resetShifts(page);
    await nav(page, "Today");
    await waitForScreen(page, "Today");
    await expect(tiles(page).first()).toBeVisible();
    await waitUntilSettled(page);
    const { entries } = await readShifts(page, { includeInput: true, mainOnly: true });
    expect(entries).toEqual([]);
  });

  test("row 22: nothing swaps in during the first second after the title", async ({ page }) => {
    // The Insights switch is saved as on, so a saved setting arrives late too.
    await openSmooth(page, { latency: 300, insights: true });
    // The row's own window: one second of the page's clock after the first h1 is drawn.
    await page.waitForFunction(() => {
      const h1 = performance.getEntriesByName("smooth:h1")[0];
      return h1 !== undefined && performance.now() >= h1.startTime + 1000;
    });
    const h1 = (await markTime(page, "smooth:h1")) ?? Number.NaN;
    const data = (await markTime(page, "jade:first-screen")) ?? Number.NaN;
    // The window must contain the data's arrival, or it measured nothing.
    expect(data - h1).toBeLessThan(1000);
    const { sum, entries } = await readShifts(page, { from: h1, to: h1 + 1000 });
    note("first-screen-after-h1-ms", Math.round(data - h1));
    note("shifts", { sum, moved: entries.flatMap((e) => e.sources.map((s) => s.node)) });
    expect(sum, JSON.stringify(entries)).toBeLessThan(0.05);
  });

  test("row 17: resizing from 600 to 1600 px reflows once per step", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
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

  // The other way into the fold: the sidebar hidden by choice in a wide window, then opened as a
  // narrow window's peek. Widening must restore the hidden sidebar in the same layout.
  test("row 17: widening from an open peek lays out once", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    const frame = page.locator("[data-app-frame]");
    const toggle = page.getByRole("button", { name: "Toggle Sidebar" });
    const today = page.getByRole("treeitem", { name: "Today", exact: true });
    await toggle.click();
    await expect(today).toBeHidden();
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(frame).toHaveAttribute("data-narrow", "true");
    await toggle.click();
    await expect(today).toBeVisible();
    await waitUntilSettled(page);
    // One big step: across 699/700 alone the content barely moves before the fold, so a late
    // fold would show as one entry, not two. Jumping to 1280 moves it first, as row 17's 600 does.
    const steps = await sweep(page, [1280]);
    note(
      "entries-per-step",
      steps.map((s) => `${String(s.width)}:${String(s.entries.length)}`),
    );
    const twice = steps.filter((s) => s.entries.length > 1);
    expect(twice, JSON.stringify(twice)).toEqual([]);
    await expect(today).toBeHidden();
  });

  test("control: an injected shift is counted, inside main", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await waitUntilSettled(page);
    await resetShifts(page);
    await page.evaluate(pushHeroDown);
    await waitUntilSettled(page);
    const { sum } = await readShifts(page, { mainOnly: true });
    expect(sum).toBeGreaterThanOrEqual(0.05);
  });

  test("control: a shift right after a key is flagged as input", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await waitUntilSettled(page);
    await resetShifts(page);
    await page.evaluate(() => {
      document.addEventListener(
        "keydown",
        () => {
          const block = document.createElement("div");
          block.style.height = "200px";
          document.querySelector("main section")?.before(block);
        },
        { once: true },
      );
    });
    await page.keyboard.press("Shift");
    await waitUntilSettled(page);
    expect((await readShifts(page)).sum).toBe(0);
    expect((await readShifts(page, { includeInput: true })).sum).toBeGreaterThanOrEqual(0.05);
  });

  test("control: a shift in the first second after the title is counted", async ({ page }) => {
    await page.addInitScript(() => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector("main section")) return;
        seen.disconnect();
        setTimeout(() => {
          const block = document.createElement("div");
          block.style.height = "200px";
          document.querySelector("main section")?.before(block);
        }, 500);
      });
      seen.observe(document, { childList: true, subtree: true });
    });
    await openSmooth(page, { latency: 300 });
    await page.waitForFunction(() => {
      const h1 = performance.getEntriesByName("smooth:h1")[0];
      return h1 !== undefined && performance.now() >= h1.startTime + 1000;
    });
    const h1 = (await markTime(page, "smooth:h1")) ?? Number.NaN;
    expect((await readShifts(page, { from: h1, to: h1 + 1000 })).sum).toBeGreaterThanOrEqual(0.05);
  });

  test("control: a second reflow after a resize shows as a second entry", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await waitUntilSettled(page);
    await page.evaluate(() => {
      let last = window.innerWidth;
      new ResizeObserver(() => {
        if (window.innerWidth === last) return;
        last = window.innerWidth;
        // One frame later, as a layout fixed up by script after the resize would.
        requestAnimationFrame(() => {
          const h1 = document.querySelector<HTMLElement>("main h1");
          if (h1) h1.style.marginTop = h1.style.marginTop ? "" : "40px";
        });
      }).observe(document.documentElement);
    });
    const steps = await sweep(page, [1100, 1000]);
    expect(
      steps.some((s) => s.entries.length > 1),
      JSON.stringify(steps),
    ).toBe(true);
  });
});

test("row 7: once Today is ready no finite animation is left running", async ({ page }) => {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await expect(tiles(page).first()).toBeVisible();
  // 1 s bounds the longest motion token (450 ms) plus a stagger; animations run on wall time.
  await expect
    .poll(() => runningAnimations(page), { timeout: 1000 })
    .toEqual({ finite: [], infinite: [] });
});

test("control: held, paused and looping animations are reported", async ({ page }) => {
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await page.evaluate(() => {
    const h1 = document.querySelector("main h1");
    if (!h1) throw new Error("no h1");
    const frames = [{ opacity: 1 }, { opacity: 0.99 }];
    h1.animate(frames, 60_000);
    h1.animate(frames, 60_000).pause();
    h1.animate(frames, { duration: 1000, iterations: Infinity });
  });
  // Only the injected ones (the screen's own entrance may still be running here).
  const found = await runningAnimations(page);
  const injected = (list: string[]) => list.filter((a) => a.includes("|script|")).length;
  expect([injected(found.finite), injected(found.infinite)]).toEqual([2, 1]);
});

test.describe("Today: the deck tile's hover lift (row 16)", () => {
  test("it lifts by transform only, at once, and settles within 120 ms", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(true);
    const r = await hoverLift(page, tiles(page).first());
    note("lift-out", r.outRuns);
    expect(r.inRuns, "the lift must appear at once").toEqual([]);
    expect(r.hovered.translate).toBe("0px -2px");
    expect(r.hovered.tile.y).toBeCloseTo(r.rest.tile.y - 2, 1);
    expect([r.hovered.tile.w, r.hovered.tile.h]).toEqual([r.rest.tile.w, r.rest.tile.h]);
    expect(r.hovered.li).toEqual(r.rest.li);
    expect(r.back).toEqual(r.rest);
    expect(r.outRuns.map((x) => `${x.pseudo}${x.property}`).sort()).toEqual([
      "::beforeopacity",
      "translate",
    ]);
    for (const run of r.outRuns) expect(run.endTime).toBeLessThanOrEqual(120);
  });

  test("under Reduce Motion it does not move", async ({ page }) => {
    await openSmooth(page, { reduceMotion: true });
    await waitForScreen(page, "Today");
    const r = await hoverLift(page, tiles(page).first());
    expect(r.hovered.translate).toBe("none");
    expect(r.hovered.tile).toEqual(r.rest.tile);
    expect(r.hovered.li).toEqual(r.rest.li);
  });

  test("control: a lift that resizes, eases in and leaves slowly is caught", async ({ page }) => {
    await openSmooth(page);
    await waitForScreen(page, "Today");
    await page.addStyleTag({
      content: `[data-deck-tile]:hover { padding-bottom: 48px }
        [data-deck-tile], [data-deck-tile]::before { transition-duration: 400ms !important }`,
    });
    const r = await hoverLift(page, tiles(page).first());
    expect(r.inRuns.length).toBeGreaterThan(0);
    expect(r.hovered.li.h).not.toBe(r.rest.li.h);
    expect(Math.max(...r.outRuns.map((x) => x.endTime))).toBe(400);
  });
});

test.describe("Today right to left (row 21)", () => {
  const order = async (page: Page) => {
    const [a, b] = await tiles(page).evaluateAll((els) =>
      els.slice(0, 2).map((el) => el.getBoundingClientRect()),
    );
    if (!a || !b) throw new Error("fewer than two deck tiles");
    expect(Math.abs(a.top - b.top), "the first two tiles share a row").toBeLessThan(1);
    return a.left > b.left ? "first on the right" : "first on the left";
  };

  test("the tiles mirror and the lift stays vertical", async ({ page }) => {
    await openSmooth(page, { locale: "ar-XB" });
    await waitForScreen(page);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(tiles(page).nth(1)).toBeVisible();
    expect(await order(page)).toBe("first on the right");
    const r = await hoverLift(page, tiles(page).first());
    expect(r.hovered.translate).toBe("0px -2px");
    expect(r.hovered.tile.x).toBe(r.rest.tile.x);
    expect(r.hovered.li).toEqual(r.rest.li);
  });

  test("control: left to right, the first tile is on the left", async ({ page }) => {
    await openSmooth(page, { locale: "en" });
    await waitForScreen(page, "Today");
    await expect(tiles(page).nth(1)).toBeVisible();
    expect(await order(page)).toBe("first on the left");
  });
});
