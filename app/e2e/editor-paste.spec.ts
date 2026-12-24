import { type Page, expect, test } from "@playwright/test";
import { openSection } from "./gallery-helpers";

/**
 * EDITOR-PASTE: the real clipboard and real keys. What a field holds survives a cut and a paste
 * into another field (audit 44), and code blocks, tables and spreadsheet cells from outside keep
 * their lines and cells (audit 45, 46, 52).
 */
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const htmlToggle = (page: Page, name: string) =>
  page.getByRole("button", { name: `Edit HTML of ${name}` });

async function setHtml(page: Page, name: string, html: string): Promise<void> {
  await htmlToggle(page, name).click();
  await field(page, `${name} HTML`).click();
  await page.keyboard.insertText(html);
  await htmlToggle(page, name).click();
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

/** The field's stored HTML, as its HTML view shows it. */
async function expectHtml(page: Page, name: string, html: string): Promise<void> {
  await htmlToggle(page, name).click();
  await expect
    .poll(async () => {
      const lines = await field(page, `${name} HTML`).locator(".cm-line").allTextContents();
      return lines.join("\n");
    })
    .toBe(html);
  await htmlToggle(page, name).click();
}

const MIXED =
  "Before<table><tbody><tr><td>Paris</td><td>France</td></tr></tbody></table><hr>" +
  '<video src="v.mp4"></video><s>old</s> <kbd>Ctrl</kbd><kbd>C</kbd>';

test("a table, a line and a video cut from one field paste into another unchanged", async ({
  page,
}) => {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await setHtml(page, "Front", MIXED);
  await field(page, "Front").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+x");
  await expect(field(page, "Front")).toHaveText("");
  await field(page, "Back").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(field(page, "Back")).toContainText("Before");
  await expectHtml(page, "Back", MIXED);
});

test("a line cut and pasted within a code block leaves one block", async ({ page }) => {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await setHtml(page, "Front", "<pre>a\nb\nc\nd</pre>");
  await field(page, "Front").click();
  await move(page, "ControlOrMeta+Home", "ArrowDown", "Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+x");
  await expect(field(page, "Front")).toHaveText("a\nc\nd");
  await move(page, "ArrowDown");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(field(page, "Front")).toContainText("b");
  await expectHtml(page, "Front", "<pre>a\nc\nb\nd</pre>");
});

test("a table pasted right before a line: typing goes between them", async ({ page }) => {
  const table = "<table><tbody><tr><td>Paris</td><td>France</td></tr></tbody></table>";
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await setHtml(page, "Front", "a<hr>b");
  await setHtml(page, "Back", table);
  await field(page, "Back").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await field(page, "Front").click();
  await move(page, "ControlOrMeta+Home", "End");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(field(page, "Front")).toContainText("Paris | France");
  await page.keyboard.type("z");
  await expectHtml(page, "Front", `a${table}z<hr>b`);
});

async function pasteOutside(page: Page, html: string, text: string, picture = false) {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await field(page, "Front").click();
  await field(page, "Front").evaluate(
    (el, clip) => {
      const data = new DataTransfer();
      data.setData("text/html", clip.html);
      data.setData("text/plain", clip.text);
      if (clip.picture) data.items.add(new File(["x"], "image.png", { type: "image/png" }));
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    { html, text, picture },
  );
}

test("a pasted code block keeps its lines", async ({ page }) => {
  await pasteOutside(page, "<pre><code>if x:\n    return 1</code></pre>", "if x:\n    return 1");
  await expectHtml(page, "Front", "<pre><code>if x:\n    return 1</code></pre>");
});

test("spreadsheet cells with a picture beside them paste as a table", async ({ page }) => {
  const cells =
    "<html><body><table><!--StartFragment--><col><col><tr><td>Paris</td><td>France</td></tr>" +
    "<!--EndFragment--></table></body></html>";
  await pasteOutside(page, cells, "Paris\tFrance", true);
  await expect(field(page, "Front")).toContainText("Paris | France");
  await expectHtml(
    page,
    "Front",
    "<table><tbody><tr><td>Paris</td><td>France</td></tr></tbody></table>",
  );
  await expect(field(page, "Front").locator("img:not(.ProseMirror-separator)")).toHaveCount(0);
});

const stored = (n: string, a: Record<string, unknown>) =>
  `data-jade-attrs="${Buffer.from(JSON.stringify({ n, a })).toString("base64")}"`;
const MARKED =
  '<b data-z="1" style="position:fixed">bold</b> <a href="tel:+999" class="zz">call</a>' +
  "<table data-k=1><tr><td style='position:fixed'>1</td><td>2</td></tr></table>" +
  `<a ${stored("link", {
    htmlAttrs: [
      ["href", "javascript:evil()"],
      ["onclick", "evil()"],
    ],
  })}>L</a>` +
  `<span ${stored("rawInline", { html: "<script>evil()</script>" })}>R</span>` +
  `<div ${stored("rawBlock", { html: "<script>evil()</script>" })}>R</div>`;
const OPEN = Array.from({ length: 400 }, (_, i) => `<b id="${String(i)}">word<p>`).join("");

/** Pastes `clip` into Back with real keys. */
async function pasteCleaned(page: Page, clip: string, before?: () => Promise<void>) {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await setHtml(page, "Front", "seed");
  await page.evaluate((html) => {
    window.addEventListener(
      "copy",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.clipboardData?.setData("text/html", html);
        event.clipboardData?.setData("text/plain", "bold call");
      },
      { capture: true, once: true },
    );
  }, clip);
  await field(page, "Front").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await field(page, "Back").click();
  await before?.();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(field(page, "Back")).toContainText("bold");
  await htmlToggle(page, "Back").click();
  const source = field(page, "Back HTML");
  await expect(source).toContainText("bold");
  await expect(source).not.toContainText(
    /data-|position|tel:|class=|<form|<input|evil|<script|onclick|javascript:/,
  );
}

// The browser never pastes by itself. jsdom has no paste of its own, so this needs a real one.
for (const [name, clip] of [
  ["with a form in a code block", `<pre><form><input name="childNodes">x</form></pre>${MARKED}`],
  ["with a form in open formatting", `<form><input name="matches">x</form>${OPEN}${MARKED}`],
  ["formatting only", MARKED],
] as const) {
  test(`the editor cleans every paste: ${name}`, async ({ page }) => {
    await pasteCleaned(page, clip);
  });
}

test("the editor cleans every paste: while an input method composes", async ({ page }) => {
  await pasteCleaned(page, MARKED, async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "ka", selectionStart: 2, selectionEnd: 2 });
    await expect(field(page, "Back")).toContainText("ka");
  });
});

test("Shift pastes the line breaks and formulas of a copy as plain text", async ({ page }) => {
  const html = "Paris<br>France \\(\\pi\\)";
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  await setHtml(page, "Front", html);
  await field(page, "Front").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+x");
  await field(page, "Back").click();
  await page.keyboard.press("ControlOrMeta+Shift+v");
  await expect(field(page, "Back")).toContainText("France");
  await expectHtml(page, "Back", html);
});
