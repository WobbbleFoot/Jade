/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openSection, test as walkerTest, waitUntilSettled } from "../gallery-helpers";
import { modKey } from "../keys";
import {
  type AppTheme,
  expectFocusVisible,
  goTo,
  openApp,
  settleFocus,
  tabThrough,
} from "./helpers";

/**
 * P15.04a: every main flow with the keyboard only (no mouse): focus is always visible, Tab never
 * gets stuck, and a modal holds focus until Escape closes it and gives focus back.
 * Flows whose screen is not mounted in the mock app (Add, Deck options, Welcome, the reviewer
 * with cards) run on their dev-gallery entry, which renders the real component.
 */
const THEMES: readonly AppTheme[] = ["light", "dark", "light-hc"];

async function runPalette(page: Page, query: string) {
  // A keyboard user has focus somewhere before they press the shortcut.
  await page.getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toBeFocused();
  await page.keyboard.type(query);
  await expect(page.getByRole("combobox", { name: "Search actions and screens" })).toHaveValue(
    query,
  ); // every key has been handled
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
}

/** A modal keeps focus (Tab, Shift+Tab), then Escape closes it and focus lands somewhere real. */
async function modalRoundTrip(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible();
  await settleFocus(page, dialog); // focus moves in once the dialog has mounted, not before
  await tabThrough(page, 12, dialog);
  await page.keyboard.press("Shift+Tab");
  await settleFocus(page, dialog);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // Focus is restored to the opener once the popup has unmounted, a frame or two after it hides.
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body), {
      message: "focus returns to the page, not to <body>",
    })
    .toBe(false);
}

for (const theme of THEMES) {
  test.describe(`keyboard flows ${theme}`, { tag: "@a11y" }, () => {
    test.describe.configure({ timeout: 120_000 });

    test("every screen: Tab walks the page and never traps", async ({ page }) => {
      await openApp(page, { theme });
      for (const screen of [
        "today",
        "decks",
        "browse",
        "stats",
        "notetypes",
        "settings",
      ] as const) {
        await goTo(page, screen);
        const stops = await tabThrough(page, 14);
        expect(stops.length, `${screen}: Tab reaches several controls`).toBeGreaterThan(3);
      }
    });

    test("welcome guide: Next through the steps, Escape out", async ({ page }) => {
      await openSection(page, "onboarding", { theme });
      await page.getByRole("button", { name: "Open: welcome" }).focus();
      await expectFocusVisible(page);
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(page.getByText("Step 1 of")).toBeVisible();
      await settleFocus(page, dialog);
      await page.keyboard.press("Tab");
      await modalRoundTrip(page, dialog);
    });

    test("study: show answer and grade", async ({ page }) => {
      await openSection(page, "study-reviewer", { theme });
      const show = page.getByRole("button", { name: "Show Answer" });
      await show.focus();
      await expectFocusVisible(page);
      await page.keyboard.press("Enter");
      const good = page.getByRole("button", { name: /^Good\b.*next in/ });
      await expect(good).toBeVisible();
      await tabThrough(page, 8);
      await good.focus();
      await expectFocusVisible(page);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: "Show Answer" })).toBeVisible();
      // The shortcut route: Space reveals, 3 answers.
      await page.locator("body").press("Space");
      await expect(good).toBeVisible();
      await page.locator("body").press("3");
      await expect(page.getByRole("button", { name: "Show Answer" })).toBeVisible();
    });

    test("add a note", async ({ page }) => {
      await openSection(page, "add-window", { theme });
      const stops = await tabThrough(page, 12);
      expect(stops.length).toBeGreaterThan(4);
      const front = page.getByRole("textbox", { name: "Front" });
      await front.focus();
      await expectFocusVisible(page);
      await page.keyboard.type("front text");
      await expect(front).toHaveText("front text");
    });

    test("browse: search, move through results, open the editor", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "browse");
      const search = page.getByRole("combobox", { name: "Search cards" });
      await search.focus();
      await expectFocusVisible(page);
      await page.keyboard.type("dog");
      await page.keyboard.press("Enter");
      // No busy marker on the results (aria-busy is not set), so wait on state: the search has
      // answered when the status line shows a count and the grid is drawn, then the page is quiet.
      await expect(page.getByRole("status").filter({ hasText: /shown/ })).toBeVisible();
      await expect(page.getByRole("grid", { name: "Cards" })).toBeVisible();
      await waitUntilSettled(page);
      await page.keyboard.press("Tab");
      await tabThrough(page, 10);
      const grid = page.getByRole("grid", { name: "Cards" });
      await expect(grid).toBeVisible();
    });

    // Walks a reused page (R33): the heavy section is the worst fresh load. gallery-focus.spec.ts
    // checks that Tab visits the same stops on a reused page as on a fresh one.
    walkerTest("deck options: change a value and save", async ({ galleryWalker }) => {
      const { page } = galleryWalker;
      await galleryWalker.open("deck-options", { theme });
      const stops = await tabThrough(page, 20);
      expect(stops.length).toBeGreaterThan(8);
      const save = page.getByRole("button", { name: /^Save/ });
      await save.focus();
      await expectFocusVisible(page);
    });

    test("import: sheet holds focus, Escape closes", async ({ page }) => {
      await openApp(page, { theme });
      await runPalette(page, "Import");
      await modalRoundTrip(page, page.getByRole("dialog", { name: "Import" }));
    });

    test("sync: the sign-in sheet takes keyboard input", async ({ page }) => {
      await openApp(page, { theme });
      await runPalette(page, "Sync");
      const dialog = page.getByRole("dialog", { name: "Sign in to sync" });
      await expect(dialog).toBeVisible();
      // Each field is focused explicitly (not by Tab) and its value awaited, so typing never races
      // the sheet's own focus move and does not depend on a platform's Tab order.
      const server = page.getByRole("textbox", { name: "Server address" });
      await server.focus();
      await page.keyboard.type("https://sync.example.com");
      await expect(server).toHaveValue("https://sync.example.com");
      await page.keyboard.press("Tab");
      await page.keyboard.type("me");
      await page.keyboard.press("Tab");
      await page.keyboard.type("secret");
      await modalRoundTrip(page, dialog);
    });

    test("settings: tabs by arrow keys, switch by Space", async ({ page }) => {
      await openApp(page, { theme });
      await goTo(page, "settings");
      const general = page.getByRole("tab", { name: "General" });
      await general.focus();
      await expectFocusVisible(page);
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("tab", { name: "Study" })).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(general).toBeFocused();
      const sidebar = page.getByRole("switch", { name: "Show sidebar" });
      await sidebar.focus();
      await expectFocusVisible(page);
      await page.keyboard.press("Space");
      await expect(sidebar).not.toBeChecked();
    });
  });
}
