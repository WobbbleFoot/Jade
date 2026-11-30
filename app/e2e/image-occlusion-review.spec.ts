import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { waitForCardFrames, waitUntilSettled } from "./gallery-helpers";
import { modKey } from "./keys";

/**
 * IO-FRAME-CHECK: Image Occlusion cards in the real sandboxed card frame during review (ADR-0006,
 * P12.03b script, P15.03 CSP). The mock study scenario (`?io=1`) adds an "Anatomy" deck whose
 * note has two shapes: c1 = rect over a red area, c2 = ellipse over a blue area, both `oi=1`.
 */

/** The production frame CSP (csp.rs `card_frame_csp`), with the custom-scheme sources swapped for
 * the dev server's origin: the document is the same, only where its scripts come from differs. */
const FRAME_CSP = [
  "default-src 'none'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "style-src 'unsafe-inline' 'self'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "sandbox allow-scripts",
].join("; ");

async function openReviewer(page: Page, query = "?io=1", slowPaletteExit = false) {
  // Only the production frame CSP is injected; the frame's scripts load through the dev server's
  // own CORS answer for the opaque origin (vite.config `server.cors`, guarded by frame-cors.spec).
  // A document answered by `route.fulfill` is no longer "from loopback" to Chromium, which would
  // refuse its requests to the dev server (Local Network Access): allow them for this page.
  await page.context().grantPermissions(["local-network-access"]);
  await page.route("**/src/card-frame/frame.html", async (route) => {
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": FRAME_CSP },
    });
  });
  await page.goto(`/${query}`);
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  // The case under test needs the reviewer ready while the palette is still closing (IO-MAC-SPACE).
  // A fixed budget (4 s) lost that race whenever the card took longer than the budget to draw, so
  // the exit lasts an hour instead: it outlasts every timeout in this test, however late the card
  // draws. The shorthand form is the one that takes effect here (see palette-opener.spec.ts).
  if (slowPaletteExit)
    await page.addStyleTag({
      content: "[data-command-palette] { transition: opacity 3600s linear !important; }",
    });
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.getByRole("combobox", { name: "Search actions and screens" }).fill("study now");
  // Proof that the stretch applies in this setup, on every run (not just assumed).
  if (slowPaletteExit)
    await expect(page.locator("[data-command-palette]")).toHaveCSS("transition-duration", "3600s");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeVisible();
}

const frame = (page: Page) => page.frameLocator('[data-slot-role="active"] iframe');

/** RGBA of the frame's occlusion canvas at a normalised point (null until drawn). */
async function maskPixel(page: Page, x: number, y: number): Promise<number[] | null> {
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const f = await handle.contentFrame();
  if (!f) throw new Error("card frame is gone");
  const value = await f.evaluate<number[] | null>(`(() => {
    const c = document.getElementById("image-occlusion-canvas");
    if (!c || c.width === 0) return null;
    return Array.from(c.getContext("2d").getImageData(Math.floor(${String(x)} * c.width), Math.floor(${String(y)} * c.height), 1, 1).data);
  })()`);
  return value;
}

const RECT = [0.25, 0.35] as const; // centre of c1's rect
const ELLIPSE = [0.7, 0.5] as const; // centre of c2's ellipse
const alpha = (p: number[] | null) => p?.[3] ?? -1;

for (const theme of ["light", "dark"] as const) {
  test(`IO review: masks, reveal and toggle (${theme}, reduced motion)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await openReviewer(page);

    // Rendered inside the sandboxed frame, never in the app DOM.
    const iframe = page.locator('[data-slot-role="active"] iframe');
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    await expect(frame(page).locator("#image-occlusion-container img")).toBeVisible();
    await expect(page.locator("#image-occlusion-canvas, #image-occlusion-container")).toHaveCount(
      0,
    );
    await expect(frame(page).locator("#err")).toBeEmpty();

    // Question of c1: its rect is masked (tomato), the other shape is masked too (oi=1, grey).
    await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
    expect((await maskPixel(page, ...ELLIPSE))?.slice(0, 3)).toEqual([105, 105, 105]);
    expect(alpha(await maskPixel(page, 0.9, 0.9))).toBe(0); // background stays clear
    await expect(frame(page).locator("#toggle")).toHaveCount(0);

    // Show Answer (host button): the active mask lifts, the inactive one stays.
    await page.getByRole("button", { name: "Show Answer" }).click();
    await expect(frame(page).locator("#toggle")).toBeVisible();
    await expect.poll(async () => alpha(await maskPixel(page, ...RECT))).toBe(0);
    expect((await maskPixel(page, ...ELLIPSE))?.slice(0, 3)).toEqual([105, 105, 105]);
    // ...and the revealed shape is outlined (dashed gold stroke on c1's left edge, x = .1).
    let outlined = 0;
    for (let i = 0; i < 40; i++)
      outlined += alpha(await maskPixel(page, 0.1, 0.25 + i * 0.004)) > 0 ? 1 : 0;
    expect(outlined).toBeGreaterThan(0);

    // The card's own Toggle Masks button clears every mask, and again restores them.
    await frame(page).locator("#toggle").click();
    await expect.poll(async () => alpha(await maskPixel(page, ...ELLIPSE))).toBe(0);
    await frame(page).locator("#toggle").click();
    await expect.poll(async () => alpha(await maskPixel(page, ...ELLIPSE))).toBe(255);
  });
}

test("IO review: real Space reveals; the next card masks the other shape", async ({ page }) => {
  await openReviewer(page);
  await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
  await page.keyboard.press("Space");
  await expect(frame(page).locator("#toggle")).toBeVisible();
  await expect.poll(async () => alpha(await maskPixel(page, ...RECT))).toBe(0);
  await page.keyboard.press("3"); // Good
  // Card 2 (c2): the ellipse is the active mask now, the rect the inactive one.
  await expect.poll(() => maskPixel(page, ...ELLIPSE)).toEqual([255, 99, 71, 255]);
  expect((await maskPixel(page, ...RECT))?.slice(0, 3)).toEqual([105, 105, 105]);
});

test("IO review: Space reveals while the palette is still fading out", async ({ page }) => {
  await openReviewer(page, "?io=1", true);
  await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
  // The reviewer is ready and visible, and the palette is still on screen, fading out.
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(frame(page).locator("#toggle")).toBeVisible();
});

test("IO review: the frame CSP is in force and the IO script still runs", async ({ page }) => {
  await openReviewer(page);
  await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const f = await handle.contentFrame();
  if (!f) throw new Error("card frame is gone");
  const probe = await f.evaluate<Record<string, string>>(`(async () => {
    const out = {};
    out.origin = window.origin;
    try { await fetch("/media/x"); out.fetch = "allowed"; } catch { out.fetch = "blocked"; }
    try { window.parent.__TAURI_INTERNALS__.invoke("x"); out.ipc = "reachable"; } catch { out.ipc = "blocked"; }
    return out;
  })()`);
  expect(probe.origin).toBe("null");
  expect(probe.fetch).toBe("blocked");
  expect(probe.ipc).toBe("blocked");
});

test("IO review: axe finds no violations with an IO card (question and answer)", async ({
  page,
}) => {
  await openReviewer(page);
  await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
  const scan = async () =>
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
        .disableRules(["region"])
        .analyze()
    ).violations.map(
      (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
    );
  expect(await scan()).toEqual([]);
  await page.keyboard.press("Space");
  await expect(frame(page).locator("#toggle")).toBeVisible();
  expect(await scan()).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  test(`IO review visual (${theme})`, { tag: "@visual" }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2026-11-25T09:30:00"));
    await openReviewer(page);
    await expect.poll(() => maskPixel(page, ...RECT)).toEqual([255, 99, 71, 255]);
    await waitForCardFrames(page);
    await waitUntilSettled(page);
    await expect(page).toHaveScreenshot(`io-question-${theme}.png`);
    await page.keyboard.press("Space");
    await expect.poll(async () => alpha(await maskPixel(page, ...RECT))).toBe(0);
    await waitForCardFrames(page);
    await waitUntilSettled(page);
    await expect(page).toHaveScreenshot(`io-answer-${theme}.png`);
  });
}
