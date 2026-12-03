import { type Page, expect, test } from "@playwright/test";
import { openSection } from "./gallery-helpers";
import {
  ELSEWHERE,
  PASTE_WITH_BOOKKEEPING,
  untrustedFields,
} from "../src/features/editor/engine/__fixtures__/display-corpus";

/**
 * SEC-S03, ADR-0006: what a note field shows in the app window, checked in a real engine (jsdom's
 * document differs). A field's content never replaces the document's own functions, its links are
 * never followed, and nothing it shows paints outside the field's box.
 */
const MEMBERS = ["createElement", "getElementById", "querySelector"] as const;
const FIELDS = untrustedFields(MEMBERS);
const field = (name: string): string => {
  const found = FIELDS.find((c) => c.name === name);
  if (!found) throw new Error(`no field case: ${name}`);
  return found.html;
};

/** Puts `html` into the Front field through its HTML view, then shows the rich view again. */
async function showInFront(page: Page, html: string): Promise<void> {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  const toggle = page.getByRole("button", { name: "Edit HTML of Front" });
  await toggle.click();
  await page.getByRole("textbox", { name: "Front HTML" }).click();
  await page.keyboard.insertText(html);
  await toggle.click();
}

const front = (page: Page) => page.getByRole("textbox", { name: "Front" });

test("a field's content leaves the document's own functions in place @security", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await showInFront(page, field("images named after document members"));
  await expect(front(page).locator("img:not(.ProseMirror-separator)")).toHaveCount(3);
  const types = await page.evaluate(
    (names) => names.map((name) => typeof Reflect.get(document, name)),
    [...MEMBERS],
  );
  expect(types).toEqual(["function", "function", "function"]);
  // A render that creates elements still works: collapse a field.
  await page.getByRole("button", { name: "Collapse Back" }).click();
  await expect(page.getByRole("button", { name: "Expand Back" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a click, a middle click or a drag on a field's link leaves the window where it is @security", async ({
  page,
  context,
}) => {
  // Answered inside the browser: nothing leaves the machine.
  await page.route(`${ELSEWHERE}**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>elsewhere</title>" }),
  );
  const opened: string[] = [];
  context.on("page", (other) => opened.push(other.url()));
  await showInFront(page, field("a link with navigation, focus and layout attributes"));
  const link = front(page).locator("a");
  await expect(link).toHaveText("Open");
  const before = page.url();
  await link.click();
  await link.click({ button: "middle" });
  await link.click({ modifiers: ["ControlOrMeta"] });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(before);
  expect(opened).toEqual([]);
  await expect(link).not.toHaveAttribute("href");
  expect(await link.evaluate((a) => Reflect.get(a, "draggable") === true)).toBe(false);
  await expect(link).toHaveAttribute("title", ELSEWHERE);
});

test("a paste into a field keeps only what any paste may keep, whatever bookkeeping it brings @security", async ({
  page,
}) => {
  await openSection(page, "note-editor-empty", { reduceMotion: true });
  const box = front(page);
  await box.click();
  await box.evaluate((el, html) => {
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", "tai");
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, PASTE_WITH_BOOKKEEPING.html);
  await expect(box).toContainText("tai");
  const shown = await box.evaluate((el) =>
    Array.from(el.querySelectorAll("[class], [tabindex], [target], [id], [href], [style]"))
      .filter((e) => !(e.getAttribute("class") ?? "").startsWith("ProseMirror-"))
      .map((e) => e.outerHTML),
  );
  expect(shown).toEqual([]);
  await page.getByRole("button", { name: "Edit HTML of Front" }).click();
  await expect(page.getByRole("textbox", { name: "Front HTML" })).toHaveText(
    PASTE_WITH_BOOKKEEPING.stored,
  );
});

test("a field's media picture loads from the media protocol, not the app document @security", async ({
  page,
}) => {
  await showInFront(page, '<img src="x.png">');
  const img = front(page).locator("img:not(.ProseMirror-separator)");
  await expect(img).toHaveCount(1);
  const src = await img.getAttribute("src");
  // The gallery runs the mock IPC (which defines __TAURI_INTERNALS__), so the app picks the
  // webview's media protocol form; any of the three media bases is right, the app origin is not.
  expect(src).toMatch(
    /^(jade-media:\/\/localhost\/|http:\/\/jade-media\.frame\.localhost\/|https?:\/\/[^/]+\/media\/)x\.png$/,
  );
  expect(src).not.toBe(new URL("x.png", page.url()).href);
  // The stored HTML keeps the bare filename.
  await page.getByRole("button", { name: "Edit HTML of Front" }).click();
  await expect(page.getByRole("textbox", { name: "Front HTML" })).toContainText('src="x.png"');
});

test("nothing a field shows paints outside the field's box @security", async ({ page }) => {
  await showInFront(page, field("styles that load resources or cover the window"));
  const box = front(page);
  await expect(box).toContainText("b");
  const host = box.locator("xpath=..");
  const style = await host.evaluate((el) => {
    const computed = getComputedStyle(el);
    return { contain: computed.contain, overflow: computed.overflow };
  });
  expect(style.contain).toContain("paint");
  expect(style.overflow).not.toBe("visible");
  const outer = await host.boundingBox();
  const inner = await box.locator("b").boundingBox();
  if (!outer || !inner) throw new Error("field not laid out");
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
});
