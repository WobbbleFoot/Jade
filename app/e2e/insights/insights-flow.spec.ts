import { expect, test, type Page } from "@playwright/test";
import { APP_THEMES, axeViolations, goTo, openApp } from "../a11y/helpers";

/**
 * P18.05c: sidebar > Insights > a deck > a card from the map (keyboard) > next, previous > Back
 * twice, with focus landing on the element that opened each level. Axe on every level in light,
 * dark and light-hc. Runs against the mock backend.
 */
async function openInsights(page: Page) {
  await page.getByRole("treeitem", { name: "Insights" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
  await expect(page.getByRole("treegrid")).toBeVisible();
}

/**
 * The opaque-origin card frame loads its module scripts with CORS, which the dev server does not
 * send (the app's custom protocol does); same workaround as image-occlusion-review.spec.ts.
 */
async function allowFrameScripts(page: Page) {
  await page.route("**/*", async (route) => {
    if (route.request().headers().origin !== "null") return route.continue();
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": "*" },
    });
  });
}

/** The screen's own Back (the frame toolbar has one too). */
const back = (page: Page) =>
  page.getByRole("main", { name: "Insights" }).getByRole("button", { name: "Back" });

const deckButton = (page: Page) =>
  page.getByRole("button", { name: /^Open Insights for / }).first();

for (const theme of APP_THEMES) {
  test(`Insights: deck, card, next, previous, Back twice, axe (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await allowFrameScripts(page);
    await openApp(page, { theme, query: "insights=on" });
    await openInsights(page);
    expect(await axeViolations(page), "dashboard").toEqual([]);

    // Dashboard > deck.
    const opener = deckButton(page);
    await opener.focus();
    await page.keyboard.press("Enter");
    const map = page.getByRole("grid", { name: "Card map" });
    await expect(map).toBeVisible();
    expect(await axeViolations(page), "deck").toEqual([]);

    // Deck > card, by keyboard: into the grid, one tile along, Enter.
    await map.getByRole("gridcell").first().focus();
    await page.keyboard.press("ArrowRight");
    const tile = page.locator(":focus");
    const tileName = await tile.getAttribute("aria-label");
    await page.keyboard.press("Enter");
    const frame = page.getByTitle("Card, question");
    await expect(frame).toBeVisible();
    await expect(map).toBeHidden();
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    // The question is drawn inside the frame (and only there).
    await expect(page.frameLocator("iframe[title='Card, question']").locator("body")).toHaveText(
      /\S/,
    );
    const position = page.getByText(/^Card \d+ of \d+$/);
    await expect(position).toHaveText(/^Card 2 of \d+$/);

    // Show answer swaps the frame; the stats block starts with the tally.
    await page.getByRole("button", { name: "Show answer" }).click();
    await expect(page.getByTitle("Card, answer")).toBeVisible();
    const stats = page.getByRole("group", { name: "Card statistics" });
    await expect(stats.locator("dt").first()).toHaveText("Right");
    await expect(stats.locator("dt").nth(1)).toHaveText("Wrong");
    expect(await axeViolations(page), "card").toEqual([]);

    // Next, then previous (Right and Left arrow keys), staying out of the frame's keys.
    await page.getByRole("button", { name: "Show question" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(position).toHaveText(/^Card 3 of \d+$/);
    await page.keyboard.press("ArrowLeft");
    await expect(position).toHaveText(/^Card 2 of \d+$/);
    await page.getByRole("button", { name: "Next card" }).click();
    await expect(position).toHaveText(/^Card 3 of \d+$/);
    await page.getByRole("button", { name: "Previous card" }).click();
    await expect(position).toHaveText(/^Card 2 of \d+$/);

    // Back to the map: same tile focused, map still there.
    await back(page).click();
    await expect(map).toBeVisible();
    await expect(page.locator(":focus")).toHaveAttribute("aria-label", tileName ?? "");
    // Back to the Dashboard: focus on the deck button that opened the deck.
    await back(page).click();
    await expect(page.getByRole("treegrid")).toBeVisible();
    await expect(page.locator(":focus")).toHaveAttribute(
      "aria-label",
      (await opener.getAttribute("aria-label")) ?? "",
    );
  });
}

test("Insights: 'Open in Browser' lands on Browse with the search filled", async ({ page }) => {
  await openApp(page, { query: "insights=on" });
  await openInsights(page);
  await deckButton(page).click();
  await expect(page.getByRole("grid", { name: "Card map" })).toBeVisible();
  await page.getByRole("link", { name: "Open in Browser" }).click();
  await expect(page.getByRole("main", { name: "Browse" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Search cards" })).toHaveValue(/^deck:/);
});

test("Insights: Back restores the map's filter and sort after a card", async ({ page }) => {
  await openApp(page, { query: "insights=on" });
  await openInsights(page);
  await deckButton(page).click();
  const map = page.getByRole("grid", { name: "Card map" });
  await expect(map).toBeVisible();
  await page.getByRole("radio", { name: "Most wrong" }).click();
  await page.getByRole("button", { name: "Hide inactive" }).click();
  await map.getByRole("gridcell").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTitle("Card, question")).toBeVisible();
  await back(page).click();
  await expect(page.getByRole("radio", { name: "Most wrong" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Hide inactive" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Insights: Full card info opens the Card Info sheet; Detailed charts opens Statistics", async ({
  page,
}) => {
  await openApp(page, { query: "insights=on" });
  await openInsights(page);
  await deckButton(page).click();
  const map = page.getByRole("grid", { name: "Card map" });
  await expect(map).toBeVisible();
  await map.getByRole("gridcell").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTitle("Card, question")).toBeVisible();
  await page.getByRole("link", { name: "Full card info" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Times forgotten").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await back(page).click();
  await page.getByRole("link", { name: "Detailed charts" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Statistics" })).toBeVisible();
});

test("Insights: off on a fresh profile; the Settings switch shows and hides the entry", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openApp(page);
  const entry = page.getByRole("treeitem", { name: "Insights" });
  await expect(entry).toHaveCount(0);

  await goTo(page, "settings");
  await page.getByRole("tab", { name: "Appearance" }).click();
  const show = page.getByRole("switch", { name: "Show Insights" });
  const streak = page.getByRole("switch", { name: "Show study streak on deck screens" });
  await expect(show).not.toBeChecked();
  await expect(streak).toBeDisabled();
  expect(await axeViolations(page), "settings, off").toEqual([]);
  await show.focus();
  await page.keyboard.press("Space");
  await expect(show).toBeChecked();
  await expect(streak).toBeEnabled();
  expect(await axeViolations(page), "settings, on").toEqual([]);

  // The entry appears without a restart and leads to the screen.
  await entry.click();
  await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();

  await goTo(page, "settings");
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("switch", { name: "Show Insights" }).click();
  await expect(entry).toHaveCount(0);
});
