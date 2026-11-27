import { expect, test } from "@playwright/test";
import { modKey } from "./keys";
import { openSection } from "./gallery-helpers";

/**
 * Image occlusion editor in a real browser (P12.03b): jsdom has no layout or pointer geometry, so
 * drawing with the pointer is only covered here. Uses the gallery entry with four mask shapes (three groups).
 */
test("draw a rectangle, move it with the arrow keys, group two masks, undo", async ({ page }) => {
  await openSection(page, "occlusion-filled", { reduceMotion: true });
  const canvas = page.getByRole("group", { name: "Image with occlusion masks" });
  const masks = canvas.getByRole("button");
  await expect(masks).toHaveCount(4);

  // Draw in the empty top-right area of the picture with the Rectangle tool.
  await page.getByRole("radiogroup", { name: "Drawing tool" }).getByText("Rectangle").click();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no box");
  const at = (fx: number, fy: number) => ({
    x: box.x + box.width * fx,
    y: box.y + box.height * fy,
  });
  const from = at(0.7, 0.1);
  const to = at(0.9, 0.3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(masks).toHaveCount(5);
  await expect(page.getByRole("status").filter({ hasText: "Rectangle added" })).toBeAttached();

  // Move it with the arrow keys: the announced position changes.
  const drawn = canvas.locator('[role="button"][aria-label^="Rectangle 5,"]');
  const before = await drawn.getAttribute("aria-label");
  await drawn.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  const after = await drawn.getAttribute("aria-label");
  expect(after).not.toBe(before);
  const left = (label: string | null) => Number(/(\d+)% from the left/.exec(label ?? "")?.[1]);
  expect(left(after)).toBeGreaterThan(left(before));

  // Group it with mask 1: both now share group 1.
  // A drawn mask is selected already; Space on mask 1 adds it to the selection.
  await expect(drawn).toHaveAttribute("aria-pressed", "true");
  const first = canvas.locator('[role="button"][aria-label^="Rectangle 1,"]');
  await first.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("g");
  await expect(page.getByRole("status").filter({ hasText: "Masks grouped" })).toBeAttached();
  await expect(drawn).toHaveAttribute("aria-label", /group 1,/);

  // Undo restores the drawn mask's own group.
  await page.keyboard.press(`${await modKey(page)}+z`);
  await expect(page.getByRole("status").filter({ hasText: "Undone" })).toBeAttached();
  await expect(drawn).toHaveAttribute("aria-label", /group 4,/);
});
