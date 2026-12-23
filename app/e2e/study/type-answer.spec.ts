/// <reference lib="dom" />
/**
 * STUDY-WIRE A2: "type in the answer" in Study, in the mock app (`?typeAnswer=1`: three typed cards,
 * then an ordinary one), with real key presses into the sandboxed card frame (DESIGN_SYSTEM §5.3,
 * ADR-0006). Runs in the `chromium` and `webkit` projects: WebKit is the engine family of the Linux
 * and macOS webviews, and the one that may refuse to focus a frame the user has never touched.
 * The comparison itself is the core's and tested there; the wrong answer here is the core's own
 * output, HTML and tokens, copied from its tests (`CORE_ANSWERS` in the study mock).
 *
 * `TYPE_SHOTS=<dir>` also saves pictures of a wrong, a right and an empty answer in light, dark and
 * forced colours.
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
async function openTyping(page: Page, theme: "light" | "dark" | "system" = "light") {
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

const WRONG = "y ahora qe vamosa hacer";
const EXPECTED = "¿Y ahora qué vamos a hacer?";

/**
 * The keyboard is with the card. WebKit lets no script focus the box itself in a frame the user has
 * not acted in: there the frame has the focus, and the first key typed goes into the box.
 */
async function expectReady(page: Page, value = "") {
  await expect(page.locator('[data-slot-role="active"] iframe')).toBeFocused();
  await expect(box(page)).toHaveValue(value);
  if (test.info().project.name === "chromium") await expect(box(page)).toBeFocused();
}

/** The next typed card is up, its box empty and ready to be typed in. */
async function nextBox(page: Page, front: string) {
  await expect(frame(page).getByText(front)).toBeVisible();
  await expectReady(page);
}

test("the first typed card has the keyboard: digits and spaces are typed, ↩ compares", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  await page.keyboard.type("3 cosas");
  await expect(box(page)).toHaveValue("3 cosas");
  await expect(box(page)).toBeFocused();
  // Neither the digit nor the space reached the reviewer.
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await box(page).fill(EXPECTED);
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText(EXPECTED);
  expect(await texts(page, "typeGood")).toEqual([EXPECTED]);
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await expect(good(page)).toBeFocused();
});

test("a session on the keyboard: type, ↩, 3, and the next card's box is ready", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  await page.keyboard.type(WRONG);
  await page.keyboard.press("Enter");
  // The core's own output for this answer, dashes included.
  await expect(comparison(page)).toHaveText(
    "y ahora qe vamos-a hacer-↓¿Y ahora qué vamos a hacer?",
  );
  expect(await texts(page, "typeBad")).toEqual(["y", "e"]);
  expect(await texts(page, "typeMissed")).toEqual(["-", "-", "¿Y", "ué", " ", "?"]);
  await expect(status(page)).toHaveText(
    `Answer shown. You typed ${WRONG}. The answer is ${EXPECTED}.`,
  );
  await page.keyboard.press("3");

  // {{FrontSide}}, a rule and {{type:nc:Back}}: marks are not needed, but shown.
  await nextBox(page, "coffee");
  await page.keyboard.type("cafe");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("café");
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await page.keyboard.press("3");

  // An empty box: just the answer.
  await nextBox(page, "dog");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("perro");
  await expect(status(page)).toHaveText("Answer shown. The answer is perro.");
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
  await openTyping(page, "system");
  await expectReady(page);
  await page.keyboard.type("ahora");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(frame(page).locator("body")).toHaveClass(/nightMode/);
  await expect(box(page)).toHaveValue("ahora");
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "Show Answer" }).click();
  await expect(status(page)).toHaveText(
    `Answer shown. You typed ahora. The answer is ${EXPECTED}.`,
  );
});

// T1: a reveal moves focus from the card into the app, where the next key would grade, bury or
// delete. Only a real ↩ may cause it: a card's script can post the message or fake the key, and gets
// no further than changing the text.
test("a script in the card can't submit: no reveal, and the focus stays in the card", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const card = await handle.contentFrame();
  if (!card) throw new Error("no card frame");
  await card.evaluate(() => {
    document
      .getElementById("typeans")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    for (const submit of [true, false])
      parent.postMessage({ v: 1, type: "typeAnswer", value: "forged", submit }, "*");
  });
  // A round trip through the page: the messages above have been handled by then.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener("message", resolve, { once: true });
        postMessage("probe", "*");
      }),
  );
  await waitForCardFrames(page);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await expect(good(page)).toHaveCount(0);
  await expect(page.locator('[data-slot-role="active"] iframe')).toBeFocused();
  // The messages did arrive: their text was taken.
  await page.getByRole("button", { name: "Show Answer" }).click();
  await expect(status(page)).toHaveText(
    `Answer shown. You typed forged. The answer is ${EXPECTED}.`,
  );
});

for (const look of ["light", "dark", "forced"] as const)
  test(`wrong, right and empty answers: marks beyond colour, axe is clean (${look})`, async ({
    page,
  }) => {
    // Playwright's WebKit ignores the emulation: its pictures came out identical to the light ones.
    test.skip(look === "forced" && test.info().project.name === "webkit", "no forced colours");
    // Three cards and three axe scans: 21 s in WebKit on a free machine, past 30 s on a busy one.
    test.slow();
    if (look === "forced") await page.emulateMedia({ forcedColors: "active" });
    await openTyping(page, look === "dark" ? "dark" : "light");
    const answers = [
      ["wrong", WRONG, "coffee"],
      ["right", "cafe", "dog"],
      ["empty", "", null],
    ] as const;
    for (const [state, typed, next] of answers) {
      await expectReady(page);
      if (typed) await page.keyboard.type(typed);
      await page.keyboard.press("Enter");
      await expect(comparison(page)).toBeVisible();
      await waitForCardFrames(page);
      if (state === "wrong") {
        // Colour is not the only mark (WCAG 1.4.1).
        await expect(comparison(page).locator(".typeBad").first()).toHaveCSS(
          "text-decoration-line",
          "line-through",
        );
        await expect(comparison(page).locator(".typeMissed").first()).toHaveCSS(
          "text-decoration-line",
          "underline",
        );
      }
      const dir = process.env.TYPE_SHOTS;
      if (dir)
        await page.locator("[data-tile]").screenshot({
          path: join(dir, `type-answer-${test.info().project.name}-${look}-${state}.png`),
        });
      expect(await axeViolations(page), state).toEqual([]);
      if (next === null) continue;
      await page.keyboard.press("3");
      await nextBox(page, next);
    }
  });
