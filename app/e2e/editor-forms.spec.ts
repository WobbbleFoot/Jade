import { type Page, expect, test } from "@playwright/test";
import { openSection } from "./gallery-helpers";

// jsdom reads a form's properties as they are; in a browser the form's own fields come first.
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const htmlToggle = (page: Page) => page.getByRole("button", { name: "Edit HTML of Front" });

for (const name of [
  "outerHTML",
  "nodeType",
  "localName",
  "childNodes",
  "attributes",
  "textContent",
  "nodeName",
]) {
  test(`a field with a form keeps it whole: a box named ${name}`, async ({ page }) => {
    const html = `a<form onsubmit="x()">form text <input name="${name}"></form>b`;
    await openSection(page, "note-editor-empty", { reduceMotion: true });
    await htmlToggle(page).click();
    await field(page, "Front HTML").click();
    await page.keyboard.insertText(html);
    await htmlToggle(page).click();
    await expect(field(page, "Front")).toContainText("form text");
    // Not a click, which could land on the form and select it. The editor hears of the caret's move
    // after a frame at the latest.
    await field(page, "Front").focus();
    await page.keyboard.press("ControlOrMeta+End");
    await page.evaluate(
      () =>
        new Promise((done) => {
          requestAnimationFrame(() => requestAnimationFrame(done));
        }),
    );
    await page.keyboard.type("!");
    await htmlToggle(page).click();
    await expect(field(page, "Front HTML")).toHaveText(`${html}!`);
  });
}
