import { expect, test, type Page } from "./impact";
import { modKey } from "./keys";

/**
 * LAST-KEYSTROKE (findings 51, 60, 61): the keyboard way to save, with the caret still in a field
 * that commits its text later, in a real browser (focus, blur and the suggestion list are real).
 */

/** Keeps every command the page sends from here on. */
async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => unknown };
      sent: { cmd: string; args: unknown }[];
    };
    const real = w.__TAURI_INTERNALS__.invoke;
    w.sent = [];
    w.__TAURI_INTERNALS__.invoke = (cmd, ...rest) => {
      w.sent.push({ cmd, args: rest[0] });
      return real(cmd, ...rest);
    };
  });
}
const sent = (page: Page, cmd: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { sent: { cmd: string; args: unknown }[] }).sent
        .filter((s) => s.cmd === name)
        .map((s) => s.args),
    cmd,
  );

for (const tag of ["zzverbs", "bio"]) {
  test(`Add: ${tag} still being typed goes with the note`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/?window=add");
    const front = page.getByRole("textbox").first();
    await front.click({ timeout: 45_000 });
    await page.keyboard.type("casa");
    const tags = page.getByRole("combobox", { name: "Tags" });
    await tags.click();
    await page.keyboard.type(tag);
    if (tag === "bio") await expect(page.getByRole("option").first()).toBeVisible();
    await record(page);
    await page.keyboard.press(`${await modKey(page)}+Enter`);
    await expect(page.getByText("Added", { exact: true }).first()).toBeVisible();
    const added = (await sent(page, "notes_add")) as { note: { tags: string[] } }[];
    expect(added.map((a) => a.note.tags)).toEqual([[tag]]);
    // The next note keeps the tag, as a tag.
    await expect(page.locator(`[data-token="${tag}"]`)).toBeVisible();
    await expect(tags).toHaveValue("");
  });
}

test("Deck Options: the save shortcut saves the steps still being typed", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?window=deck-options");
  const steps = page.getByRole("textbox", { name: "Steps for new cards" });
  await steps.click({ timeout: 45_000 });
  await page.keyboard.press("End");
  await page.keyboard.type(" 1d");
  await record(page);
  await page.keyboard.press(`${await modKey(page)}+s`);
  await expect
    .poll(async () => (await sent(page, "decks_save_options")).length, { timeout: 10_000 })
    .toBe(1);
  const [saved] = (await sent(page, "decks_save_options")) as {
    save: { presets: { config: { inner: { learnSteps: number[] } } }[] };
  }[];
  expect(saved?.save.presets[0]?.config.inner.learnSteps).toEqual([1, 10, 1440]);
  await expect(steps).toBeFocused();
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});
