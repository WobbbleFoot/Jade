/// <reference lib="dom" />
/**
 * Messages in a short window: the buttons of Study's end screen can always be scrolled clear of a
 * message at the bottom (SMALL-ENDS).
 */
import { type Page, expect, test } from "./impact";
import { openApp } from "./a11y/helpers";
import { waitForCardFrames, waitUntilSettled } from "./gallery-helpers";

const STORE = "/src/design/primitives/toast-store.ts";

async function showMessage(page: Page) {
  await page.evaluate(async (url) => {
    const store = (await import(url)) as { toast: { show: (t: { title: string }) => void } };
    store.toast.show({ title: "A message at the bottom" });
  }, STORE);
  // The pointer on it holds its timer.
  await page.locator("[data-toast-id]").hover();
  await waitUntilSettled(page);
}

/** How far the message starts under the button (negative: it covers it). */
const room = (page: Page, button: string) =>
  page.evaluate((name) => {
    const el = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
    const message = document.querySelector("[data-toast-id]");
    if (!el || !message) throw new Error("no button or no message");
    let scroller = el.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return message.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
  }, button);

test("a message leaves the end screen's buttons free in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await openApp(page);
  await page.getByRole("button", { name: "Study Spanish", exact: true }).click();
  const show = page.locator("[data-show-answer]");
  const end = page.getByRole("button", { name: "Back to Today", exact: true });
  await expect(show).toBeEnabled({ timeout: 30_000 });
  for (let i = 0; i < 20 && !(await end.isVisible()); i += 1) {
    await waitForCardFrames(page);
    await show.click();
    await page.locator('[data-rating="easy"]').click();
    await expect(end.or(page.locator("[data-show-answer]:enabled"))).toBeVisible();
  }
  await expect(end).toBeVisible();
  await showMessage(page);
  expect(await room(page, "Back to Today")).toBeGreaterThanOrEqual(0);
});
