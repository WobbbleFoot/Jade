import type { Page } from "@playwright/test";

/** The app picks ⌘ or Ctrl from the page's user agent (not the host OS), so tests must too. */
export async function modKey(page: Page): Promise<"Meta" | "Control"> {
  const ua = await page.evaluate(() => navigator.userAgent);
  return /Mac OS X|Macintosh/.test(ua) ? "Meta" : "Control";
}
