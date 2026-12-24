import { axeViolations, openApp } from "./a11y/helpers";
import { expect, type Page, test } from "./impact";
import { japaneseTile } from "./nav/helpers";

/**
 * The way out when a profile can't be opened (DAMAGED-WAY-OUT D), through the real start of the
 * main window: `main.tsx`, the gate and the lazily loaded screen. The states and words are unit
 * tests (features/profiles/recovery.test.tsx); `?openProblem=` is the mock's (scenarios/profiles.ts).
 */
const heading = (page: Page) =>
  page.getByRole("alert").getByRole("heading", { name: "“User 1” can’t be opened" });

for (const theme of ["light", "dark-hc"] as const) {
  test(`a damaged profile: the screen and its list have no axe findings (${theme})`, async ({
    page,
  }) => {
    await openApp(page, { theme, query: "openProblem=damaged&backups=30" });
    await expect(heading(page)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Restore Backup…" }).click();
    const sheet = page.getByRole("dialog", { name: "Restore a backup" });
    await expect(sheet.getByRole("radio")).toHaveCount(30);
    // Thirty backups scroll inside the sheet: its buttons stay in the window.
    await expect(sheet.getByRole("button", { name: "Restore…" })).toBeInViewport({ ratio: 1 });
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("restoring a backup with the keyboard opens the app afresh", async ({ page }) => {
  await openApp(page, { query: "openProblem=damaged" });
  await expect(page.getByRole("button", { name: "Restore Backup…" })).toBeFocused();
  // Nothing of the app is behind the screen.
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Restore a backup" });
  await expect(sheet.getByRole("radio").first()).toBeChecked();
  await sheet.getByRole("button", { name: "Restore…" }).press("Enter");
  const question = page.getByRole("alertdialog");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await question.getByRole("button", { name: "Restore" }).press("Enter");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByText("Backup restored.", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("another profile opens the app too", async ({ page }) => {
  await openApp(page, { query: "openProblem=inUse" });
  await page.getByRole("button", { name: "Open Another Profile…" }).click();
  await page.getByRole("button", { name: "Open Work" }).click();
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
});

test("failing backups: the message stays, keeps off the answers and leads to Check Database", async ({
  page,
}) => {
  await openApp(page, { query: "backupTrouble=data&studyQueue=long" });
  const notice = page.locator("[data-toast-id]", { hasText: "Automatic backups aren’t working" });
  await expect(notice).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await japaneseTile(page).study.click();
  await page.getByRole("button", { name: "Show Answer" }).click();
  const good = page.getByRole("button", { name: /^Good\b/ });
  await expect(good).toBeVisible();
  const gap = async () => {
    const [message, answer] = [await notice.boundingBox(), await good.boundingBox()];
    return message && answer ? answer.y - (message.y + message.height) : -1;
  };
  await expect.poll(gap).toBeGreaterThan(0);
  await notice.getByRole("button", { name: "Check Database" }).click();
  await expect(page.getByRole("dialog", { name: "Maintenance" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
