/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from "../impact";
import { openSection, waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { openInsightsApp, openInsightsDashboard } from "../insights/helpers";
import { modKey } from "../keys";
import { containsFocus, expectFocusVisible, goTo, openApp, settleFocus } from "./helpers";

/**
 * P15.04f: the core tasks done to the end with the keyboard only: import a package, study a deck to
 * its last card, add notes, edit a note in Browse, save deck options, change the text size, and walk
 * Insights. Each control is reached with Tab or arrow keys (never a scripted click), shows its
 * focus, and after every step focus is on a real element, never dropped to the page (WCAG 2.1.1,
 * 2.4.3, 2.4.7). One look is enough: these are key and focus rules, and the ring's colours are
 * checked per look in keyboard.flows, the axe specs and forced-colors.
 */

const focusOnPage = (page: Page) =>
  page.evaluate(() => document.activeElement === null || document.activeElement === document.body);

/** Focus rests on a real element. Polled: a screen hands focus on in an effect after its commit. */
async function expectFocusKept(page: Page, after: string) {
  await expect
    .poll(() => focusOnPage(page), { message: `focus dropped to the page after: ${after}` })
    .toBe(false);
}

/** Presses Tab (or Shift+Tab) until `target` has focus, and checks its focus shows. */
async function tabTo(page: Page, target: Locator, what: string, { key = "Tab", max = 40 } = {}) {
  const focused = () => target.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < max && !(await focused()); i++) {
    await page.keyboard.press(key);
    await settleFocus(page);
  }
  expect(await focused(), `${what}: reached with ${key}`).toBe(true);
  await expectFocusVisible(page, what);
}

const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });
const grade = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}\\b`) });

/** Today → the Japanese tile's Study button, Enter, with the first card drawn. */
async function startStudy(page: Page) {
  await goTo(page, "today");
  const study = page
    .getByRole("article", { name: "Japanese" })
    .getByRole("button", { name: "Study Japanese", exact: true });
  await tabTo(page, study, "Study Japanese");
  await page.keyboard.press("Enter");
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
}

test.describe("core tasks by keyboard", { tag: "@a11y" }, () => {
  test.describe.configure({ timeout: 120_000 });

  test("import: choose a package, read its options, import it", async ({ page }) => {
    await openSection(page, "import-pick", { theme: "light" });
    await tabTo(page, page.getByRole("button", { name: "Choose File…" }), "Choose File");
    await page.keyboard.press("Enter");
    const scheduling = page.getByRole("switch").first();
    await expect(scheduling).toBeVisible();
    await tabTo(page, scheduling, "first option");
    const before = await scheduling.isChecked();
    await page.keyboard.press("Space");
    await expect(scheduling).toBeChecked({ checked: !before });
    await tabTo(page, page.getByRole("button", { name: "Import", exact: true }), "Import");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
    await tabTo(page, page.getByRole("button", { name: /^Added/ }), "the added notes");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("list", { name: "Added" })).toBeVisible();
  });

  test("import sheet: focus stays in the sheet through every step", async ({ page }) => {
    await openSection(page, "import-sheet", { theme: "light" });
    const sheet = page.getByRole("dialog", { name: "Import" });
    await expect(sheet).toBeVisible();
    await settleFocus(page, sheet);
    await tabTo(page, sheet.getByRole("button", { name: "Choose File…" }), "Choose File");
    await page.keyboard.press("Enter");
    const start = sheet.getByRole("button", { name: "Import", exact: true });
    await expect(start).toBeEnabled();
    await expect.poll(() => containsFocus(sheet), "focus in the sheet: options").toBe(true);
    await tabTo(page, start, "Import");
    await page.keyboard.press("Enter");
    await expect(start).toBeHidden();
    await expect(sheet.getByRole("progressbar")).toHaveCount(0);
    await expect.poll(() => containsFocus(sheet), "focus in the sheet: result").toBe(true);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  test("export sheet: focus stays in the sheet through every step (P15.06)", async ({ page }) => {
    await openSection(page, "import-sheet", { theme: "light" });
    await expect(page.getByRole("dialog", { name: "Import" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await tabTo(page, page.getByRole("button", { name: "Export", exact: true }), "Export");
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Export" });
    await expect(sheet).toBeVisible();
    await settleFocus(page, sheet);
    const start = sheet.getByRole("button", { name: "Export…" });
    await tabTo(page, start, "Export…");
    await page.keyboard.press("Enter");
    const done = sheet.getByRole("button", { name: "Done" });
    await expect(done).toBeVisible();
    await expect.poll(() => containsFocus(sheet), "focus in the sheet: result").toBe(true);
    await tabTo(page, done, "Done");
    await page.keyboard.press("Enter");
    await expect(sheet).toBeHidden();
  });

  test("study: keys from anywhere, undo by key and by the chip", async ({ page }) => {
    await openApp(page);
    await startStudy(page);
    await expectFocusKept(page, "Study opened");
    await page.keyboard.press("Space");
    await expect(grade(page, "Good")).toBeEnabled();
    await expectFocusKept(page, "the answer shown");
    await page.keyboard.press("3");
    const chip = page.getByRole("button", { name: /^Undo / });
    await expect(chip).toBeVisible();
    await expect(showAnswer(page)).toBeEnabled();
    await expectFocusKept(page, "the next card");
    await page.keyboard.press(`${await modKey(page)}+Z`);
    await expect(chip).toBeHidden();
    // The undo restarts the queue and hides the chip in one commit, so an enabled Show Answer
    // from here on is the restarted queue's.
    await expectFocusKept(page, "undo by key");
    await expect(showAnswer(page)).toBeEnabled();
    await page.keyboard.press("Space");
    await expect(grade(page, "Good")).toBeEnabled();
    await page.keyboard.press("3");
    await expect(chip).toBeVisible();
    // The chip offers itself for 5 s only: focus goes to it directly.
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(chip).toBeHidden();
    await expectFocusKept(page, "undo by the chip");
  });

  test("study: Tab, Space, Space grades with the buttons, to the last card and the end", async ({
    page,
  }) => {
    await openApp(page);
    await startStudy(page);
    await tabTo(page, showAnswer(page), "Show Answer");
    const end = page.getByRole("heading", { name: "Session complete" });
    await page.keyboard.press("Space");
    await expect(grade(page, "Good")).toBeFocused();
    await expectFocusVisible(page, "Good");
    await page.keyboard.press("Space");
    await expect(showAnswer(page)).toBeFocused();
    await expectFocusVisible(page, "Show Answer on the next card");
    for (let i = 0; i < 30 && !(await end.isVisible()); i++) {
      await page.keyboard.press("Space");
      await expect(grade(page, "Good")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(grade(page, "Easy")).toBeFocused();
      await page.keyboard.press("Space");
      // The next card with focus back on Show Answer, or the end.
      await expect
        .poll(
          async () =>
            (await end.isVisible()) ||
            (await showAnswer(page).evaluateAll((els) =>
              els.some((el) => el === document.activeElement),
            )),
          { message: `card ${String(i + 2)}: Show Answer has focus, or the session ended` },
        )
        .toBe(true);
    }
    await expect(end).toBeAttached();
    await expectFocusKept(page, "the last card");
    await expectFocusVisible(page, "the end screen's action");
    await tabTo(page, page.getByRole("button", { name: "Back to Today" }), "Back to Today");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
    await expectFocusKept(page, "Back to Today");
  });

  test("add: type, Mod+Enter, and type the next note", async ({ page }) => {
    await openApp(page, { query: "window=add" });
    const front = page.getByRole("textbox", { name: "Front" });
    const back = page.getByRole("textbox", { name: "Back" });
    await expect(front).toBeFocused();
    await expectFocusVisible(page, "Front");
    for (const n of ["one", "two"]) {
      await page.keyboard.type(`front ${n}`);
      await expect(front).toHaveText(`front ${n}`);
      await tabTo(page, back, "Back");
      await page.keyboard.type(`back ${n}`);
      await expect(back).toHaveText(`back ${n}`);
      await page.keyboard.press(`${await modKey(page)}+Enter`);
      await expect(page.getByText("Added", { exact: true }).first()).toBeVisible();
      // The next note: empty fields, and typing goes on in the first one.
      await expect(front).toHaveText("");
      await expect(front).toBeFocused();
    }
  });

  test("browse: edit the row's note, Escape goes back to the row", async ({ page }) => {
    await openApp(page);
    await goTo(page, "browse");
    await expect(page.getByRole("status").filter({ hasText: /shown/ })).toBeVisible();
    const grid = page.getByRole("grid", { name: "Cards" });
    await tabTo(page, grid, "the results");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const row = grid.locator("[aria-selected=true]");
    await expect(row).toHaveCount(1);
    const index = await row.getAttribute("aria-rowindex");
    const inspector = page.getByRole("complementary");
    const field = inspector.locator('[contenteditable="true"]').first();
    await expect(field).toBeVisible();
    await waitUntilSettled(page);
    await tabTo(page, field, "the note's first field");
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    await expect(field).toContainText("edited");
    await page.keyboard.press("Escape");
    await expect(grid).toBeFocused();
    await expect(row).toHaveAttribute("aria-rowindex", index ?? "");
    // Leaving the field saves it, and the row stays the way back into the note.
    await expect(inspector.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await expect(field).toContainText("edited");
    await page.keyboard.press("ArrowUp");
    await expect(row).not.toHaveAttribute("aria-rowindex", index ?? "");
  });

  test("deck options: change a value and save it", async ({ page }) => {
    await openApp(page, { query: "window=deck-options" });
    const limit = page.getByRole("textbox", { name: "New cards/day", exact: true });
    await expect(limit).toBeVisible();
    await tabTo(page, limit, "New cards/day");
    const before = Number(await limit.inputValue());
    await page.keyboard.press("ArrowUp");
    await expect(limit).toHaveValue(String(before + 1));
    const unsaved = page.getByText("Unsaved changes");
    await expect(unsaved).toBeVisible();
    const save = page.getByRole("button", { name: "Save", exact: true });
    await tabTo(page, save, "Save", { key: "Shift+Tab" });
    // Held a little past the save: the repeats must not open or press what took focus.
    await page.keyboard.down("Enter");
    await expect(unsaved).toBeHidden();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.getByRole("heading", { name: /^Options for / })).toBeFocused();
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(limit).toHaveValue(String(before + 1));
    await expectFocusKept(page, "Save");
    // The shortcut route, from inside the field.
    await tabTo(page, limit, "New cards/day");
    await page.keyboard.press("ArrowDown");
    await expect(unsaved).toBeVisible();
    await page.keyboard.press(`${await modKey(page)}+S`);
    await expect(unsaved).toBeHidden();
    await expect(limit).toHaveValue(String(before));
    await expect(limit).toBeFocused();
  });

  test("settings: a larger text size", async ({ page }) => {
    await openApp(page);
    await goTo(page, "settings");
    await tabTo(page, page.getByRole("tab", { name: "General" }), "the settings tabs");
    const appearance = page.getByRole("tab", { name: "Appearance" });
    for (let i = 0; i < 10; i++) {
      if (await appearance.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("ArrowRight");
    }
    await expect(appearance).toBeFocused();
    await page.keyboard.press("Space");
    const size = page.getByRole("combobox", { name: "Text size" });
    await tabTo(page, size, "Text size");
    const scale = () =>
      page.evaluate(() =>
        Number(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")),
      );
    const before = await scale();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect.poll(scale).toBeGreaterThan(before);
    await expect(size).toBeFocused();
  });

  test("Insights: dashboard, deck, card and back", async ({ page }) => {
    await openInsightsApp(page);
    const item = page.getByRole("treeitem", { name: "Insights" });
    // The sidebar is one tab stop: Tab into it, then the arrows.
    const tree = page.getByRole("tree").first();
    for (let i = 0; i < 20 && !(await containsFocus(tree)); i++) await page.keyboard.press("Tab");
    expect(await containsFocus(tree), "Tab reaches the sidebar").toBe(true);
    await page.keyboard.press("Home");
    for (let i = 0; i < 20; i++) {
      if (await item.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(item).toBeFocused();
    await expectFocusVisible(page, "Insights in the sidebar");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
    await expect(page.getByRole("treegrid")).toBeVisible();

    const deck = page.getByRole("button", { name: "Open Insights for Biology", exact: true });
    await tabTo(page, deck, "a deck");
    await page.keyboard.press("Enter");
    const map = page.getByRole("grid", { name: "Card map" });
    await expect(map).toBeVisible();
    await expectFocusKept(page, "the deck opened");
    // The map is one tab stop too.
    for (let i = 0; i < 40 && !(await containsFocus(map)); i++) await page.keyboard.press("Tab");
    expect(await containsFocus(map), "Tab reaches the card map").toBe(true);
    await page.keyboard.press("ArrowRight");
    const tile = await page.locator(":focus").getAttribute("aria-label");
    await expectFocusVisible(page, "a card tile");
    await page.keyboard.press("Enter");
    await expect(page.getByTitle("Card, question")).toBeVisible();
    await expectFocusKept(page, "the card opened");
    await tabTo(page, page.getByRole("button", { name: "Show Answer" }), "Show Answer");
    await page.keyboard.press("Space");
    await expect(page.getByTitle("Card, answer")).toBeVisible();
    await expectFocusKept(page, "Show answer");

    const back = page.getByRole("main", { name: "Insights" }).getByRole("button", { name: "Back" });
    await tabTo(page, back, "Back", { key: "Shift+Tab" });
    await page.keyboard.press("Enter");
    await expect(map).toBeVisible();
    await expect(page.locator(":focus")).toHaveAttribute("aria-label", tile ?? "");
    await tabTo(page, back, "Back", { key: "Shift+Tab" });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("treegrid")).toBeVisible();
    await expect(deck).toBeFocused();
  });

  test("Insights: a held Enter opens one level, and the arrows walk the cards at once", async ({
    page,
  }) => {
    /** Enter pressed and held: the first press and 5 repeats, then released. */
    const holdEnter = async () => {
      for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    };
    await openInsightsApp(page);
    await openInsightsDashboard(page);
    await page.getByRole("button", { name: "Open Insights for Biology", exact: true }).focus();
    await holdEnter();
    const heading = page.getByRole("main", { name: "Insights" }).getByRole("heading", { level: 1 });
    await expect(heading).toHaveText("Biology");
    await expect(heading).toBeFocused();
    // Like every screen's heading: focused by the program, no ring (global.css).
    expect(await heading.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
    const map = page.getByRole("grid", { name: "Card map" });
    await expect(map).toBeVisible();
    await map.getByRole("gridcell").first().focus();
    await holdEnter();
    await expect(heading).toHaveText("Card");
    await expect(heading).toBeFocused();
    const position = page.getByText(/^Card \d+ of \d+$/);
    await expect(position).toHaveText(/^Card 1 of /);
    await page.keyboard.press("ArrowRight");
    await expect(position).toHaveText(/^Card 2 of /);
    await expect(page.getByTitle("Card, question")).toBeVisible();
  });
});
