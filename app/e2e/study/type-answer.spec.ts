/// <reference lib="dom" />
/**
 * STUDY-WIRE A2: "type in the answer" in Study, in the mock app (`?typeAnswer=1`: three typed cards,
 * then an ordinary one), with real key presses into the sandboxed card frame (DESIGN_SYSTEM §5.3,
 * ADR-0006). Runs in the `chromium` and `webkit` projects: WebKit is the engine family of the Linux
 * and macOS webviews, and the one that may refuse to focus a frame the user has never touched.
 * The comparison itself is the core's and tested there; the mock's stands in for it.
 *
 * `TYPE_SHOTS=<dir>` also saves pictures of a back with right, wrong and missing letters in light,
 * dark and forced colours.
 */
import { join } from "node:path";
import process from "node:process";
import { type Page, expect, test } from "@playwright/test";
import { axeViolations } from "../a11y/helpers";
import { waitForCardFrames } from "../gallery-helpers";
import { modKey } from "../keys";

const frame = (page: Page) => page.frameLocator('[data-slot-role="active"] iframe');
const box = (page: Page) => frame(page).locator("input#typeans");
const comparison = (page: Page) => frame(page).locator("code#typeans");
const good = (page: Page) => page.getByRole("button", { name: /^Good\b/ });
const status = (page: Page) => page.getByRole("region", { name: "Card area" }).getByRole("status");
const texts = (page: Page, cls: string) => comparison(page).locator(`.${cls}`).allTextContents();

/** Opens the Typing deck's Study with the keyboard only, so nothing has touched the card frame. */
async function openTyping(page: Page, theme: "light" | "dark" | "auto" = "light") {
  await page.addInitScript((colorScheme) => {
    localStorage.setItem("jade.appearance.v2", JSON.stringify({ colorScheme }));
  }, theme);
  await page.goto("/?typeAnswer=1");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.getByRole("combobox", { name: "Search actions and screens" }).fill("study now");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await waitForCardFrames(page);
}

test("the first typed card has the keyboard: digits and spaces are typed, ↩ compares", async ({
  page,
}) => {
  await openTyping(page);
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("3 perros");
  await expect(box(page)).toHaveValue("3 perros");
  // Neither the digit nor the space reached the reviewer.
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await box(page).fill("perro");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("perro");
  expect(await texts(page, "typeGood")).toEqual(["perro"]);
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await expect(good(page)).toBeFocused();
});

test("a session on the keyboard: type, ↩, 3, and the next card's box is ready", async ({
  page,
}) => {
  await openTyping(page);
  await page.keyboard.type("pero");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("Answer shown. You typed pero. The answer is perro.");
  await page.keyboard.press("3");

  // {{FrontSide}}, a rule and {{type:nc:Back}}: marks are not needed, but shown.
  await expect(frame(page).getByText("tomorrow")).toBeVisible();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("");
  await page.keyboard.type("manana");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("mañana");
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await page.keyboard.press("3");

  // An empty box: just the answer.
  await expect(frame(page).getByText("butterfly")).toBeVisible();
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("mariposa");
  await expect(status(page)).toHaveText("Answer shown. The answer is mariposa.");
  await page.keyboard.press("3");

  // An ordinary card: no box, the frame has no focus, and Space reveals as ever.
  await expect(frame(page).getByText("house")).toBeVisible();
  await waitForCardFrames(page);
  await expect(box(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(frame(page).getByText("casa")).toBeVisible();
  await expect(status(page)).toHaveText("Answer shown");
});

test("Show Answer reads the box, and a theme change keeps what was typed", async ({ page }) => {
  await openTyping(page, "auto");
  await page.keyboard.type("perr");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(frame(page).locator("body")).toHaveClass(/nightMode/);
  await expect(box(page)).toHaveValue("perr");
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "Show Answer" }).click();
  await expect(status(page)).toHaveText("Answer shown. You typed perr. The answer is perro.");
});

for (const look of ["light", "dark", "forced"] as const)
  test(`right, wrong and missing letters are marked, and axe is clean (${look})`, async ({
    page,
  }) => {
    if (look === "forced") await page.emulateMedia({ forcedColors: "active" });
    await openTyping(page, look === "dark" ? "dark" : "light");
    await page.keyboard.type("x");
    await page.keyboard.press("Enter");
    await good(page).press("3");
    await expect(frame(page).getByText("tomorrow")).toBeVisible();
    await expect(box(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await good(page).press("3");
    await expect(frame(page).getByText("butterfly")).toBeVisible();
    await expect(box(page)).toBeFocused();
    await page.keyboard.type("maribsa");
    await page.keyboard.press("Enter");
    await expect(comparison(page)).toBeVisible();
    await waitForCardFrames(page);
    expect(await texts(page, "typeBad")).toEqual(["b"]);
    expect(await texts(page, "typeMissed")).toEqual(["po"]);
    // Colour is not the only mark (WCAG 1.4.1).
    await expect(comparison(page).locator(".typeBad")).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(comparison(page).locator(".typeMissed")).toHaveCSS(
      "text-decoration-line",
      "underline",
    );
    const dir = process.env.TYPE_SHOTS;
    if (dir)
      await page.locator("[data-tile]").screenshot({
        path: join(dir, `type-answer-${test.info().project.name}-${look}.png`),
      });
    expect(await axeViolations(page)).toEqual([]);
  });
