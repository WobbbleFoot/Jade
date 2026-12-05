import { expect, test } from "./impact";
import {
  GALLERY_NOW,
  GALLERY_PATH,
  SECTION_IDS,
  THEMES,
  openSection,
  waitForCardFrames,
  waitUntilSettled,
} from "./gallery-helpers";

// The pixel budget (64 px per shot) is set once in playwright.config.ts (G6-GLOBAL-BUDGET); the
// frame's own 64 px (G6-FRAME-SENSITIVITY) became the default for every shot.

/**
 * Screenshot diffs of every gallery entry in light, dark and increased contrast (P10.07, gate G6).
 * Baselines are Linux (the CI runner); refresh with `pnpm exec playwright test --grep @visual
 * --update-snapshots` and review every changed image.
 */
for (const theme of THEMES) {
  test.describe(`gallery ${theme}`, { tag: "@visual" }, () => {
    for (const section of SECTION_IDS) {
      test(section, async ({ page }) => {
        await openSection(page, section, { theme });
        await waitForCardFrames(page);
        await expect(page).toHaveScreenshot(`${section}-${theme}.png`, {
          fullPage: true,
        });
      });
    }
  });
}

/**
 * The reference screens in Deep Jade, light and dark (plan change 1: each reference screen gets
 * its Deep Jade pictures in its own AW-REF step). Opened the way `openSection` opens a section,
 * plus the palette; `openSection` itself is unchanged.
 */
test.describe("gallery Deep Jade", { tag: "@visual" }, () => {
  for (const theme of ["light", "dark"] as const) {
    // AW-REF-c1: Study, question and answer. AW-REF-c2: the end of a session.
    for (const section of [
      "today",
      "decks",
      "study-reviewer",
      "study-reviewer-answer",
      "study-end",
    ]) {
      test(`${section} (deep-jade ${theme})`, async ({ page }) => {
        const query = new URLSearchParams({ theme, section, palette: "deep-jade" });
        await page.clock.setFixedTime(GALLERY_NOW);
        await page.goto(`${GALLERY_PATH}?${query.toString()}`);
        await expect(page.locator("[data-gallery-ready]")).toBeVisible();
        await waitUntilSettled(page);
        await expect(page).toHaveScreenshot(`${section}-deep-jade-${theme}.png`, {
          fullPage: true,
        });
      });
    }
  }
});

test.describe("card frames in the gallery", () => {
  // The Card Detail "error" variant once showed the "card no longer exists" state: its seeded
  // failure arrived before the screen had mounted, the mount retried the query and the mock
  // backend answered NotFound. Each variant must show its own state, on every run.
  test("insights-card: the error and the deleted variants differ", async ({ page }) => {
    await openSection(page, "insights-card");
    await waitForCardFrames(page);
    await expect(page.getByText("This card no longer exists.")).toHaveCount(1);
    await expect(page.getByRole("alert").getByText(/couldn.t be read or saved/)).toHaveCount(1);
  });
});

test.describe("reduced motion", { tag: "@visual" }, () => {
  // Reduce Motion swaps travel for fades: progress bars pulse in place, charts fade in, springs
  // crossfade. These snapshots catch a component that ignores the preference.
  for (const section of ["progress", "bar-chart", "motion-lab", "frame"]) {
    test(section, async ({ page }) => {
      await openSection(page, section, { reduceMotion: true });
      await expect(page.locator("html")).toHaveClass(/reduce-motion/);
      await expect(page).toHaveScreenshot(`${section}-reduced-motion.png`, {
        fullPage: true,
      });
    });
  }

  test("motion lab ball crossfades instead of travelling", async ({ page }) => {
    await openSection(page, "motion-lab", { reduceMotion: true });
    const ball = page.getByTestId("motion-ball");
    const before = await ball.boundingBox();
    await page.getByRole("button", { name: "Play" }).click();
    // The crossfade ends at half opacity with no transform; only then is "did not travel" a claim
    // about the end state and not about a moment.
    await expect(ball).toHaveCSS("opacity", "0.5");
    await expect(ball).toHaveCSS("transform", "none");
    expect(await ball.boundingBox()).toEqual(before);
  });
});

test.describe("the screenshot gate itself", { tag: "@visual" }, () => {
  // DS-2: a stale light baseline once passed although a whole block was missing. Low-contrast
  // light UI fell under Playwright's default per-pixel threshold (0.2): removing the row below
  // counted only 358 px against a 2048 px budget. Removing it must fail the comparison. If this
  // test "unexpectedly passes", the gate is blind again.
  test("fails when a light-theme row disappears", async ({ page }) => {
    test.fail();
    await openSection(page, "segmented", { theme: "light" });
    await page.evaluate(
      "[...document.querySelectorAll('[role=group]')].filter((g) => g.textContent.includes('disabled, full width') && !g.textContent.includes('md, sm')).forEach((g) => g.remove())",
    );
    await expect(page).toHaveScreenshot("segmented-light.png", { fullPage: true, timeout: 3000 });
  });

  // G6-FRAME-SENSITIVITY: the frame shot once passed with a sidebar row missing (172–426 px under a
  // 2048 px budget). Removing the Settings row must fail the comparison.
  test("fails when a sidebar row disappears from the frame", async ({ page }) => {
    test.fail();
    await openSection(page, "frame", { theme: "light" });
    await page.getByRole("button", { name: "Settings", exact: true }).evaluate((row) => {
      row.remove();
    });
    await expect(page).toHaveScreenshot("frame-light.png", {
      fullPage: true,
      timeout: 3000,
    });
  });

  // G6-GLOBAL-BUDGET: a visible colour fix on a key hint (312–318 px) once passed under the shared
  // 2048 px budget. Turning the disabled Show Answer hint white again must fail the comparison.
  test("fails when a key hint changes colour", async ({ page }) => {
    test.fail();
    await openSection(page, "study-parts", { theme: "light" });
    // Every disabled Show Answer hint (the answer rows hold hidden ones too; only the Loading row's
    // is drawn). The count is asserted, so a selector that finds nothing can't fake the failure.
    const hints = page.locator("[data-show-answer]:disabled kbd");
    await expect(hints).not.toHaveCount(0);
    await hints.evaluateAll((all) => {
      for (const kbd of all) (kbd as HTMLElement).style.color = "white";
    });
    await expect(page).toHaveScreenshot("study-parts-light.png", { fullPage: true, timeout: 3000 });
  });
});

// P18.08a: Insights looks the gate did not cover. Baselines are new; the master creates them.
test.describe("insights extras", { tag: "@visual" }, () => {
  // The Ratio colour theme in all three looks (the full-page `insights-map` entry also holds it,
  // but small among five variants): just that variant, so a tint change shows up.
  for (const theme of THEMES) {
    test(`insights-map-ratio (${theme})`, async ({ page }) => {
      await openSection(page, "insights-map", { theme });
      const variant = page.getByRole("group", { name: /^Ratio theme/ });
      await expect(variant.getByRole("grid", { name: "Card map" })).toBeVisible();
      await expect(variant).toHaveScreenshot(`insights-map-ratio-${theme}.png`);
    });
  }

  // Reduce Motion on the three Insights entries: no travelling, fades only.
  for (const section of ["insights-dashboard", "insights-map", "insights-deck"]) {
    test(`${section} (reduced motion)`, async ({ page }) => {
      await openSection(page, section, { reduceMotion: true });
      await expect(page.locator("html")).toHaveClass(/reduce-motion/);
      await expect(page).toHaveScreenshot(`${section}-reduced-motion.png`, { fullPage: true });
    });
  }

  // A narrow window: the Dashboard has dropped its optional columns.
  for (const theme of ["light", "dark"]) {
    test(`insights-dashboard narrow (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 700, height: 900 });
      await openSection(page, "insights-dashboard", { theme });
      await expect(page).toHaveScreenshot(`insights-dashboard-narrow-${theme}.png`, {
        fullPage: true,
      });
    });
  }
});

// P18.08b: right-to-left layout of the Insights entries (light). The gallery does not load the
// locale catalogue, so direction is set on the document the way the app does (`dir="rtl"`): the
// layout mirrors, the text stays English. Baselines are new; the master creates them.
test.describe("insights right to left", { tag: "@visual" }, () => {
  for (const section of ["insights-dashboard", "insights-deck"]) {
    test(`${section}-rtl (light)`, async ({ page }) => {
      await openSection(page, section, { theme: "light" });
      await page.evaluate(() => {
        document.documentElement.dir = "rtl";
      });
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await waitForCardFrames(page);
      await expect(page).toHaveScreenshot(`${section}-rtl-light.png`, { fullPage: true });
    });
  }
});
