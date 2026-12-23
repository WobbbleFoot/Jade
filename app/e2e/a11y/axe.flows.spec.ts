/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from "../impact";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { modKey } from "../keys";
import { type AppTheme, axeViolations, goTo, openApp, settleFocus } from "./helpers";

/**
 * P15.04e: axe (WCAG 2.2 AA + best practices) on the states a screen scan never reaches: the deck
 * page and its sheets, Study (question, answer, undo chip, Card Info, the end of the session, the
 * time-limit sheet), the palette, the Import / Export / New Deck sheets and the Browse bulk
 * dialogs. Every state is opened with the keyboard, in the mock app. One scan per state, as a soft
 * check named after it, so one run lists every state that fails.
 * ExportDeckDialog (options/extras) has no caller in the app or the gallery: see the P15.04e report.
 */
const LOOKS: readonly AppTheme[] = ["light", "dark", "dark-hc"];

/** The 8 Browse bulk dialogs (browser/BulkDialogs.tsx): the Actions menu item and the dialog title. */
const BULK_DIALOGS = [
  ["Change Deck…", "Change Deck"],
  ["Change Note Type…", "Change Note Type"],
  ["Add Tags…", "Add Tags"],
  ["Reset to New…", "Reset to New"],
  ["Set Due Date…", "Set Due Date"],
  ["Reposition…", "Reposition New Cards"],
  ["Find and Replace…", "Find and Replace"],
  ["Find Duplicates…", "Find Duplicates"],
] as const;

async function scan(page: Page, what: string) {
  await waitUntilSettled(page);
  expect.soft(await axeViolations(page), what).toEqual([]);
}

/** Focuses `control` (as Tab would) and presses Enter. */
async function press(page: Page, control: Locator, key = "Enter") {
  await control.focus();
  await expect(control).toBeFocused();
  await page.keyboard.press(key);
}

/** In an open menu, moves the highlight with ArrowDown to the item whose text starts with `name`, then Enter. */
async function pickMenuItem(page: Page, name: string) {
  const menu = page.getByRole("menu").last();
  await expect(menu).toBeVisible();
  const highlighted = () =>
    menu.evaluate((el) => el.querySelector("[data-highlighted]")?.textContent.trim() ?? "");
  for (let i = 0; i < 30 && !(await highlighted()).startsWith(name); i++) {
    await page.keyboard.press("ArrowDown");
  }
  expect((await highlighted()).startsWith(name), `menu item ${name}`).toBe(true);
  await page.keyboard.press("Enter");
}

/** ⌘K, the query, Enter on the first result. */
async function runPalette(page: Page, query: string) {
  await page.keyboard.press(`${await modKey(page)}+K`);
  const input = page.getByRole("combobox", { name: "Search actions and screens" });
  await expect(input).toBeFocused();
  await page.keyboard.type(query);
  await expect(input).toHaveValue(query); // every key has been handled
  await expect(page.getByRole("option").first()).toContainText(query);
  await page.keyboard.press("Enter");
}

/** A dialog that opened is scanned, then Escape closes it. */
async function scanDialog(page: Page, name: string | RegExp, what = String(name)) {
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog).toBeVisible();
  await settleFocus(page, dialog);
  await scan(page, what);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

const japanese = (page: Page) => page.getByRole("article", { name: "Japanese" });
const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });

/** Today → the Japanese tile's Study button, with the first card drawn. */
async function startStudy(page: Page) {
  await goTo(page, "today");
  await press(page, japanese(page).getByRole("button", { name: "Study Japanese", exact: true }));
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
}

for (const theme of LOOKS) {
  test.describe(`axe flows ${theme}`, { tag: "@a11y" }, () => {
    test.describe.configure({ timeout: 120_000 });

    test("deck page with its More menu sheets", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "today");
      await press(page, japanese(page).getByRole("button", { name: "Japanese", exact: true }));
      await expect(page.getByRole("heading", { level: 1, name: "Japanese" })).toBeVisible();
      await expect(page.getByRole("main").locator("dl").first()).toBeVisible();
      await scan(page, "deck overview");
      const more = page.getByRole("button", { name: "More actions for Japanese" });
      for (const [item, dialog] of [
        ["Rename…", "Rename Deck"],
        ["Edit Description…", "Edit Description"],
        ["Export…", "Export"],
      ] as const) {
        await press(page, more);
        await pickMenuItem(page, item);
        await scanDialog(page, dialog, `deck page ${item}`);
      }
    });

    test("study: question, answer, undo chip, Card Info, end", async ({ page }) => {
      await openApp(page, { theme });
      await startStudy(page);
      await scan(page, "study question");
      await page.keyboard.press("Space");
      await expect(page.getByRole("button", { name: /^Good\b/ })).toBeVisible();
      await waitForCardFrames(page);
      await scan(page, "study answer");
      await runPalette(page, "Card Info");
      await scanDialog(page, "Card Info", "study Card Info");
      await page.keyboard.press("4");
      await expect(page.getByRole("button", { name: /^Undo / })).toBeVisible();
      await scan(page, "study undo chip");
      const end = page.getByRole("heading", { name: "Session complete" });
      // Enabled ones only: while the next card loads, Show Answer is on screen but disabled, and
      // it stays so until the end screen replaces it after the last card.
      const ready = page.getByRole("button", { name: "Show Answer", disabled: false });
      const easy = page.getByRole("button", { name: /^Easy\b/, disabled: false });
      for (let i = 0; i < 20; i++) {
        await expect(ready.or(end)).toBeVisible();
        if (await end.isVisible()) break;
        await page.keyboard.press("Space");
        await expect(easy).toBeVisible();
        await page.keyboard.press("4");
      }
      await expect(end).toBeAttached();
      await scan(page, "study end");
    });

    test("study: the time-limit sheet", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "settings");
      await press(page, page.getByRole("tab", { name: "General" }), "ArrowRight");
      await expect(page.getByRole("tab", { name: "Study" })).toBeFocused();
      await page.keyboard.press("Space");
      const limit = page.getByRole("textbox", { name: "Session time limit", exact: true });
      await press(page, limit, "ArrowUp");
      await expect(limit).toHaveValue("1");
      await page.keyboard.press("Tab");
      await startStudy(page);
      // The limit is checked when the next card shows: two minutes pass, then one answer.
      await page.clock.setFixedTime(new Date("2026-11-25T09:32:00"));
      await page.keyboard.press("Space");
      await page.keyboard.press("4");
      await scanDialog(page, "Time’s up", "time-limit sheet");
    });

    test("palette, Import, Export and New Deck", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "decks");
      await page.keyboard.press(`${await modKey(page)}+K`);
      await expect(page.getByRole("option").first()).toBeVisible();
      await scanDialog(page, "Command Palette", "palette");
      await runPalette(page, "Import");
      await scanDialog(page, "Import");
      await runPalette(page, "Export");
      await scanDialog(page, "Export");
      await runPalette(page, "New Deck");
      await scanDialog(page, "New Deck");
    });

    test("Browse: the 8 bulk dialogs", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "browse");
      await expect(page.getByRole("status").filter({ hasText: /shown/ })).toBeVisible();
      const grid = page.getByRole("grid", { name: "Cards" });
      await press(page, grid, "ArrowDown");
      await expect(grid.locator("[aria-selected=true]").first()).toBeVisible();
      const actions = page.getByRole("button", { name: "Actions", exact: true });
      for (const [item, dialog] of BULK_DIALOGS) {
        await press(page, actions);
        await pickMenuItem(page, item);
        await scanDialog(page, dialog, `Browse ${dialog}`);
      }
    });
  });
}
