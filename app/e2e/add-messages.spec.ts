/// <reference lib="dom" />
/**
 * The Add window's messages leave its Add button free (DESIGN_SYSTEM §5.4). With the preview open
 * the button sits near the middle of the window, where "Added" shows after every note; the message
 * sits 16 px above the bar instead, whether the preview is open or closed, down to the window's
 * smallest size. One screenshot per size is attached. Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import { type Locator, expect, test } from "./impact";
import { openApp } from "./a11y/helpers";
import { waitUntilSettled } from "./gallery-helpers";
import { modKey } from "./keys";

/** The gap between a message and the bar: the toast viewport's own padding. */
const GAP_PX = 16;
/** The Add window as it opens, and its smallest size (shell/windows.rs). */
const SIZES = [
  { width: 720, height: 640 },
  { width: 520, height: 420 },
];

/** What a click at the centre of Add lands on, and where the message and the bar are. */
function aroundAdd(add: Locator) {
  return add.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const at = document.elementFromPoint(centre.x, centre.y);
    const message = document.querySelector("[data-toast-id]");
    const bar = button.parentElement;
    if (!message || !bar) throw new Error("no message or no bar");
    return {
      centre,
      hit: button.contains(at)
        ? "Add"
        : (at?.closest("[data-toast-id]")?.textContent ?? at?.tagName ?? "nothing"),
      gap: bar.getBoundingClientRect().top - message.getBoundingClientRect().bottom,
      belowBar: window.innerHeight - bar.getBoundingClientRect().bottom,
    };
  });
}

for (const size of SIZES) {
  const name = `${String(size.width)} px wide`;
  test(`"Added" leaves the Add button free with the preview open (${name})`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await openApp(page, { query: "window=add" });
    const front = page.getByRole("textbox", { name: "Front" });
    const add = page.getByRole("button", { name: "Add", exact: true });
    const preview = page.getByRole("complementary", { name: "Preview" });
    const message = page.locator("[data-toast-id]").filter({ hasText: "Added" });
    await expect(front).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(preview).toBeVisible();

    await front.click();
    await page.keyboard.type("Capital of Peru");
    await add.click();
    // The pointer on the message holds its 4 s timer, so a slow runner can't lose it.
    await message.hover();
    // The next note, so that Add can be pressed again.
    await expect(front).toHaveText("");
    await expect(front).toBeFocused();
    await page.keyboard.type("Capital of Chile");
    await expect(add).toBeEnabled();
    await expect(page.frameLocator("iframe").getByText("Capital of Chile").first()).toBeVisible({
      timeout: 20_000,
    });
    await waitUntilSettled(page);

    // Saved before the checks, so a run without the fix has its picture too.
    const file = `add-message-${String(size.width)}.png`;
    const path = testInfo.outputPath(file);
    await page.screenshot({ path });
    await testInfo.attach(file, { path, contentType: "image/png" });

    const open = await aroundAdd(add);
    expect(open.hit, "what a click at the centre of Add lands on").toBe("Add");
    expect.soft(Math.abs(open.gap - GAP_PX), "preview open: 16 px above the bar").toBeLessThan(1);
    expect.soft(open.belowBar, "the bar ends at the window's bottom edge").toBeLessThan(1);

    // Closing the preview moves Add to the end of the window; the message stays above the bar.
    const mod = await modKey(page);
    await page.keyboard.press(`${mod}+P`);
    await expect(preview).toBeHidden();
    await waitUntilSettled(page);
    const closed = await aroundAdd(add);
    expect.soft(closed.hit, "preview closed: the centre of Add").toBe("Add");
    expect.soft(Math.abs(closed.gap - GAP_PX), "preview closed: 16 px above").toBeLessThan(1);

    // Open again, with the window at its other size.
    await page.keyboard.press(`${mod}+P`);
    await expect(preview).toBeVisible();
    await page.setViewportSize(SIZES.find((other) => other !== size) ?? size);
    await message.hover();
    await waitUntilSettled(page);
    const resized = await aroundAdd(add);
    expect.soft(resized.hit, "after a resize: the centre of Add").toBe("Add");
    expect.soft(Math.abs(resized.gap - GAP_PX), "after a resize: 16 px above").toBeLessThan(1);

    // A plain click at that point, not on the locator: it goes to whatever is there.
    await page.mouse.click(resized.centre.x, resized.centre.y);
    await expect(front, "the second note was added").toHaveText("");
  });
}
