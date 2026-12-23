import { type Page, expect, test } from "./impact";
import { openSection } from "./gallery-helpers";
import { modKey } from "./keys";

/**
 * EDITOR-MARKS in a real browser: jsdom has no keyboard, clipboard or native selection. The stored
 * HTML is read (and set) through the field's own HTML view.
 */
const front = (page: Page) => page.getByRole("textbox", { name: "Front", exact: true });
const source = (page: Page) => page.getByRole("textbox", { name: "Front HTML" });
const toggleSource = (page: Page) => page.getByRole("button", { name: "Edit HTML of Front" });

/** Presses a key that moves the native caret and waits until the page has been told about it. */
async function move(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
}

async function open(page: Page, html = ""): Promise<"Meta" | "Control"> {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  if (html !== "") {
    await toggleSource(page).click();
    await source(page).click();
    await page.keyboard.insertText(html);
    await toggleSource(page).click();
  }
  await front(page).click();
  return modKey(page);
}

async function stored(page: Page): Promise<string> {
  await toggleSource(page).click();
  const html = await source(page).innerText();
  await toggleSource(page).click();
  return html;
}

for (const [name, key, tag] of [
  ["Bold", "b", "b"],
  ["Italic", "i", "i"],
  ["Underline", "u", "u"],
] as const) {
  test(`${name} turns off again: shortcut and button, while typing and on a selection`, async ({
    page,
  }) => {
    const mod = await open(page);
    const button = page
      .getByRole("toolbar", { name: "Formatting for Front" })
      .getByRole("button", { name, exact: true });

    await page.keyboard.press(`${mod}+${key}`);
    await page.keyboard.type("on");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press(`${mod}+${key}`);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.type("off");
    expect(await stored(page)).toBe(`<${tag}>on</${tag}>off`);

    await front(page).click();
    await move(page, "End");
    await button.click();
    await page.keyboard.type("on");
    await button.click();
    await page.keyboard.type("off");
    expect(await stored(page)).toBe(`<${tag}>on</${tag}>off<${tag}>on</${tag}>off`);

    await front(page).click();
    await page.keyboard.press(`${mod}+a`);
    await button.click();
    expect(await stored(page)).toBe(`<${tag}>onoffonoff</${tag}>`);
    await button.click();
    expect(await stored(page)).toBe("onoffonoff");
  });
}

test("plain text from the clipboard keeps its blank lines and indentation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const mod = await open(page);
  await page.evaluate(() => navigator.clipboard.writeText("one\n\ntwo\n  three"));
  await page.keyboard.press(`${mod}+v`);
  await expect(front(page)).toContainText("three");
  expect(await stored(page)).toBe("one<br><br>two<br>&nbsp; three");
});

test("paste as plain text (with Shift) keeps the line breaks of a formatted copy", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const mod = await open(page);
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob(["one\n\ntwo"], { type: "text/plain" }),
        "text/html": new Blob(["<p><b>one</b></p><p>two</p>"], { type: "text/html" }),
      }),
    ]),
  );
  await page.keyboard.press(`${mod}+Shift+v`);
  await expect(front(page)).toContainText("two");
  expect(await stored(page)).toBe("one<br><br>two");
});

test("select all, then Cloze: one cloze around the text, the caret after it", async ({ page }) => {
  const mod = await open(page);
  await page.keyboard.type("Paris");
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+Shift+c`);
  await page.keyboard.type("!");
  expect(await stored(page)).toBe("{{c1::Paris}}!");
});

test("select all, then Cloze: a bold first word stays whole inside the cloze", async ({ page }) => {
  const mod = await open(page, "<b>Paris</b> is the capital");
  await move(page, "End");
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+Shift+c`);
  await page.keyboard.type("!");
  expect(await stored(page)).toBe("{{c1::<b>Paris</b> is the capital}}!");
});

test("a new cloze counts the one inside a formula", async ({ page }) => {
  const mod = await open(page, "\\({{c1::x}}\\) y");
  await move(page, "End");
  await move(page, "Shift+ArrowLeft");
  await page.keyboard.press(`${mod}+Shift+c`);
  expect(await stored(page)).toBe("\\({{c1::x}}\\) {{c2::y}}");
});

test("a field with an odd tag name opens with its content", async ({ page }) => {
  await open(page, "<constructor>kept</constructor>");
  await expect(front(page)).toContainText("kept");
  await move(page, "End");
  await page.keyboard.type("!");
  expect(await stored(page)).toBe("<constructor>kept</constructor>!");
});
