import { type Page, expect, test } from "@playwright/test";
import { openSection } from "./gallery-helpers";

/** The editor reads the text back from the browser after each key: only real keys show how. */
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const htmlToggle = (page: Page) => page.getByRole("button", { name: "Edit HTML of Front" });

async function open(page: Page, html: string): Promise<void> {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await htmlToggle(page).click();
  await field(page, "Front HTML").click();
  await page.keyboard.insertText(html);
  await htmlToggle(page).click();
  await field(page, "Front").focus();
}

/** Moves the caret, and waits until the browser has told the editor (after a frame at the latest). */
async function move(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }),
  );
}

async function expectHtml(page: Page, html: string): Promise<void> {
  await htmlToggle(page).click();
  await expect
    .poll(async () => {
      const lines = await field(page, "Front HTML").locator(".cm-line").allTextContents();
      return lines.join("\n");
    })
    .toBe(html);
}

test("typing in a code block keeps its lines", async ({ page }) => {
  await open(page, "<pre>if x:\n    y = 1\n    z = 2</pre>");
  await move(page, "ControlOrMeta+End");
  await page.keyboard.type("0");
  await move(page, "ArrowUp", "End");
  await page.keyboard.type("5");
  await expectHtml(page, "<pre>if x:\n    y = 15\n    z = 20</pre>");
});

test("typing in an imported text keeps the line ends in it", async ({ page }) => {
  await open(page, "one\ntwo three");
  await move(page, "ControlOrMeta+End");
  await page.keyboard.type("!");
  await expectHtml(page, "one\ntwo three!");
});

test("a line cut with its line break lands as a line of its own", async ({ page }) => {
  await open(page, "one<br>two<br>three");
  await move(page, "ControlOrMeta+Home", "Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+x");
  await expect(field(page, "Front")).not.toContainText("one");
  await move(page, "ControlOrMeta+End", "Home");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(field(page, "Front")).toContainText("one");
  await expectHtml(page, "two<br>one<br>three");
});
