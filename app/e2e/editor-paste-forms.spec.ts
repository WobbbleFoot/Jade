import { type Page, expect, test } from "@playwright/test";
import { openSection } from "./gallery-helpers";

/** Forms never take part in a paste. jsdom reads a form's properties as they are, a browser doesn't. */
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

const clip = (box: string) => {
  const form = `<form>gone<input name="${box}"></form>`;
  return `one${form}<img src="blob:x" alt="a picture">${form}two`;
};

for (const box of ["answer", "previousSibling", "nextSibling", "parentNode"]) {
  test(`a paste with a form beside a picture it refuses: a box named ${box}`, async ({ page }) => {
    test.setTimeout(20_000);
    await openSection(page, "note-editor-empty", { reduceMotion: true });
    await field(page, "Front").click();
    await field(page, "Front").evaluate((el, html) => {
      const data = new DataTransfer();
      data.setData("text/html", html);
      data.setData("text/plain", "plain");
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, clip(box));
    await expect(field(page, "Front")).toHaveText("one a picture two");
  });
}
