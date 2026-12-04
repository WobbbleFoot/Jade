/**
 * TOOLBAR-MATERIAL-UNSCROLLED (DESIGN_SYSTEM §2.4, §2.5): at rest, with nothing scrolled beneath
 * it, the main window's toolbar is clear. The page (and its tint) shows through unchanged, with no
 * band where the bar is. Measured on the gallery's `frame` section: inside the bar (y = 20) against
 * just below it (y = 60), at five points between the title and the actions, every channel within
 * one level.
 *
 * Control: the same probe with the material forced back onto the bar (the old bug) must see a
 * band, so a green run is not the probe being blind.
 */
import { type Page, expect, test } from "@playwright/test";
import { GALLERY_NOW, GALLERY_PATH, waitUntilSettled } from "../gallery-helpers";

const XS = [600, 700, 800, 900, 1000] as const;
const IN_BAR = 20;
const BELOW = 60;

async function openFrame(page: Page, theme: "light" | "dark", palette: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.setFixedTime(GALLERY_NOW);
  const query = new URLSearchParams({ theme, section: "frame" });
  if (palette !== "default") query.set("palette", palette);
  await page.goto(`${GALLERY_PATH}?${query.toString()}`);
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await waitUntilSettled(page);
  // At rest: the bar's backdrop is faded out.
  await expect(page.locator("[data-toolbar-backdrop]").first()).toHaveClass(/\bopacity-0\b/);
}

/** The largest per-channel difference between y = IN_BAR and y = BELOW at each of `XS`. */
async function bandSteps(page: Page): Promise<number[]> {
  const png = (await page.screenshot({ animations: "disabled" })).toString("base64");
  return page.evaluate(
    async ({ png, xs, inBar, below }) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob(),
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bitmap, 0, 0);
      const px = (x: number, y: number) =>
        Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
      return xs.map((x) => {
        const a = px(x, inBar);
        const b = px(x, below);
        return Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));
      });
    },
    { png, xs: [...XS], inBar: IN_BAR, below: BELOW },
  );
}

for (const palette of ["default", "deep-jade"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${palette} ${theme}: the toolbar at rest shows no band (≤ 1 level)`, async ({ page }) => {
      await openFrame(page, theme, palette);
      const steps = await bandSteps(page);
      test.info().annotations.push({ type: "band-steps", description: steps.join(",") });
      for (const [i, step] of steps.entries())
        expect(step, `x = ${String(XS[i])}`).toBeLessThanOrEqual(1);
    });
  }
}

test("control: the material forced onto the bar at rest shows a band the probe sees", async ({
  page,
}) => {
  await openFrame(page, "light", "default");
  await page.addStyleTag({
    content:
      '[role="toolbar"] { -webkit-backdrop-filter: var(--material-bar-blur) !important; backdrop-filter: var(--material-bar-blur) !important; }',
  });
  await waitUntilSettled(page);
  const steps = await bandSteps(page);
  test.info().annotations.push({ type: "band-steps", description: steps.join(",") });
  expect(Math.max(...steps)).toBeGreaterThan(1);
});
