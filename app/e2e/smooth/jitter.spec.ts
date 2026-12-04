/// <reference lib="dom" />
/**
 * The jitter probe (jitter.ts, JITTER-E2E-HELPER): first on a page made for it (what it must and
 * must not report), then on the mock app's screen changes with data 300 ms late (NAV-JITTER A3's
 * guard: no visible part starts over or dims, layout shift under 0.05).
 */
import { type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import { toolbarBack } from "../nav/helpers";
import {
  type JitterReport,
  formatOffenders,
  installJitter,
  installJitterProbe,
  measureJitter,
  startJitter,
  stopJitter,
} from "./jitter";
import { CHROMIUM_ONLY, nav, note, openSmooth, waitForScreen } from "./helpers";

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", CHROMIUM_ONLY);
});

const FIXTURE = `<!doctype html>
<style>
  body { margin: 0; font: 16px sans-serif; }
  div { width: 200px; height: 40px; }
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } }
  .rise { animation: rise 200ms ease-out both; }
  #hover { background: white; transition: background-color 150ms; }
  #hover.on { background: black; }
</style>
<div id="stay">already on screen</div>
<div id="hidden" style="opacity: 0">not shown yet</div>
<div id="dim">dims</div>
<div id="hover">hover feedback</div>
<div id="script">script animation</div>
<div id="below" style="position: absolute; top: 3000px">below the fold</div>`;

/** Two frames, so the armed probe has a baseline before anything changes. */
const frames = (page: Page, n = 2) =>
  page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const tick = () => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    n,
  );

/** Everything the probe should and should not see, in one window. */
async function changeFixture(page: Page) {
  await frames(page);
  await page.evaluate(() => {
    const byId = (id: string) => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`fixture lacks #${id}`);
      return el;
    };
    byId("stay").classList.add("rise");
    byId("hidden").classList.add("rise");
    byId("below").classList.add("rise");
    byId("dim").style.opacity = "0.3";
    byId("hover").classList.add("on");
    byId("script").animate([{ transform: "translateY(4px)" }, { transform: "none" }], 200);
    const fresh = document.createElement("div");
    fresh.id = "fresh";
    fresh.className = "rise";
    fresh.textContent = "appears with its entrance";
    document.body.append(fresh);
  });
  await frames(page);
}

const summary = (r: JitterReport) =>
  r.offenders.map((o) => `${o.kind}|${o.name}|${o.selector.split(".")[0] ?? ""}`).sort();

test.describe("the jitter probe itself", () => {
  test.beforeEach(async ({ page }) => {
    await page.setContent(FIXTURE);
    await page.evaluate(installJitterProbe);
  });

  test("reports parts that start over or dim, and nothing else", async ({ page }) => {
    const r = await measureJitter(page, () => changeFixture(page));
    expect(r.frames).toBeGreaterThan(3);
    expect(r.shifts).toBeNull();
    expect(summary(r), formatOffenders(r).join("\n")).toEqual([
      "opacity-drop|opacity 1 → 0.3|div#dim",
      "opacity-drop|opacity 1 → 0|div#stay",
      "restart|rise|div#stay",
      "restart|script|div#script",
    ]);
    const stay = r.offenders.find((o) => o.kind === "restart" && o.name === "rise");
    expect(stay?.text).toBe("already on screen");
    expect(stay?.inMain).toBe(false);
    expect(stay?.visibleFor).toBeGreaterThan(0);
  });

  test("counts CSS transitions only when asked", async ({ page }) => {
    const r = await measureJitter(page, () => changeFixture(page), { includeTransitions: true });
    expect(summary(r)).toContain("restart|transition:background-color|div#hover");
  });

  test("a scope leaves the rest of the page out", async ({ page }) => {
    const r = await measureJitter(page, () => changeFixture(page), { scope: "#dim" });
    // Restarts are read page-wide but only for parts seen visible, i.e. inside the scope.
    expect(summary(r)).toEqual(["opacity-drop|opacity 1 → 0.3|div#dim"]);
  });

  test("a view transition's own crossfade is not an offender", async ({ page }) => {
    const r = await measureJitter(
      page,
      async () => {
        await frames(page);
        await page.evaluate(async () => {
          const stay = document.getElementById("stay");
          if (!stay) throw new Error("fixture lacks #stay");
          stay.style.viewTransitionName = "stay";
          await document.startViewTransition(() => {
            stay.textContent = "changed in a view transition";
          }).finished;
        });
        // From the root: the pseudo-elements' animations target <html>, which must count as visible.
      },
      { scope: ":root" },
    );
    expect(r.offenders).toEqual([]);
  });

  test("an animation already running when a window starts is not new", async ({ page }) => {
    await measureJitter(page, () => frames(page, 4));
    // Between two windows: a long rise starts on a part the first window saw visible.
    await page.evaluate(() => {
      document.getElementById("stay")?.animate([{ opacity: 0.5 }, { opacity: 1 }], 60_000);
    });
    const r = await startJitter(page).then(async (from) => {
      await frames(page, 4);
      return stopJitter(page, from);
    });
    expect(r.offenders).toEqual([]);
  });

  test("a quiet window reports nothing", async ({ page }) => {
    const r = await measureJitter(page, () => frames(page, 4));
    expect(r.frames).toBeGreaterThan(3);
    expect(r.offenders).toEqual([]);
  });
});

/** Opens the mock app on Today, data 300 ms late (past the 150 ms hold), with both probes. */
async function openLate(page: Page) {
  await installJitter(page);
  await openSmooth(page, { latency: 300 });
  await waitForScreen(page, "Today");
  await waitUntilSettled(page);
}

function expectSmooth(r: JitterReport) {
  note("jitter", {
    frames: r.frames,
    ms: r.ms,
    offenders: formatOffenders(r),
    shifts: r.shifts?.sum,
  });
  expect(r.frames, "the probe watched the change").toBeGreaterThan(5);
  expect(formatOffenders(r), "visible parts that started over or dimmed").toEqual([]);
  expect(r.shifts?.sum ?? 0, JSON.stringify(r.shifts?.entries)).toBeLessThan(0.05);
}

test.describe("screen changes with data 300 ms late (NAV-JITTER A3 guard)", () => {
  test("Today → Decks", async ({ page }) => {
    await openLate(page);
    const r = await measureJitter(page, async () => {
      await nav(page, "Decks");
      await waitForScreen(page, "Decks");
    });
    expectSmooth(r);
  });

  test("Decks → Today", async ({ page }) => {
    await openLate(page);
    await nav(page, "Decks");
    await waitForScreen(page, "Decks");
    await waitUntilSettled(page);
    const r = await measureJitter(page, async () => {
      await nav(page, "Today");
      await waitForScreen(page, "Today");
    });
    expectSmooth(r);
  });

  test("Decks → a deck → Back", async ({ page }) => {
    await openLate(page);
    await nav(page, "Decks");
    await waitForScreen(page, "Decks");
    await waitUntilSettled(page);
    const deck = await measureJitter(page, async () => {
      // A leaf row (no expander) opens its deck page.
      await page
        .getByRole("main", { name: "Decks" })
        .locator('[role="treeitem"][data-tree-id]:not([aria-expanded])')
        .first()
        .click();
      await waitForScreen(page, "Deck");
    });
    const back = await measureJitter(page, async () => {
      await toolbarBack(page).click();
      await waitForScreen(page, "Decks");
    });
    note("deck", formatOffenders(deck));
    expectSmooth(deck);
    expectSmooth(back);
  });
});
