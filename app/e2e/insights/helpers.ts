/// <reference lib="dom" />
import { expect, type Page } from "@playwright/test";
import { type AppTheme, openApp } from "../a11y/helpers";

/** What the Insights e2e specs share (P18.08a). Roles and labels only: no styling selectors. */

export interface InsightsAppOptions {
  theme?: AppTheme;
  size?: readonly [number, number];
  /** Extra query, e.g. `dataset=empty`. `insights=on` is always added. */
  query?: string;
}

/** Opens the mock app with the Insights switch already saved as on. */
export async function openInsightsApp(
  page: Page,
  { theme = "light", size = [1280, 800], query = "" }: InsightsAppOptions = {},
) {
  const q = `insights=on${query ? `&${query}` : ""}`;
  await page.setViewportSize({ width: size[0], height: size[1] });
  await openApp(page, { theme, query: q });
}

/**
 * Sidebar > Insights, waiting for the Dashboard tree, in three separate steps so a failure names
 * its stage (R30):
 *  1. click the entry;
 *  2. `aria-selected`: the route committed. The click landed, so a later failure is not a lost click;
 *  3. the h1 and the tree, at the default timeout. The first visit loads the Insights chunk from the
 *     dev server (about 190 modules, `global-setup.ts` warms it); no retry loop, nothing is re-clicked.
 *
 * `name` matches the sidebar entry and the heading: pass a pattern for a pseudo-locale (ar-XB).
 */
export async function openInsightsDashboard(
  page: Page,
  { name = "Insights" }: { name?: string | RegExp } = {},
) {
  const item = page.getByRole("treeitem", { name });
  await item.click();
  await expect(item).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("treegrid")).toBeVisible();
}

export type InsightsLevel = "dashboard" | "deck" | "card";

/**
 * Walks from the opened app to an Insights level: the Dashboard, a deck (Biology), or a card from
 * the map. The sidebar must be reachable, so open the app wide and resize afterwards.
 */
export async function openInsightsLevel(page: Page, level: InsightsLevel) {
  await openInsightsDashboard(page);
  if (level === "dashboard") return;
  await page.getByRole("button", { name: "Open Insights for Biology", exact: true }).click();
  const map = page.getByRole("grid", { name: "Card map" });
  await expect(map).toBeVisible();
  if (level === "deck") return;
  await map.getByRole("gridcell").first().click();
  await expect(page.getByTitle("Card, question")).toBeVisible();
}

/** Records every IPC command name into `window.__ipcCalls` (call before the first navigation). */
export async function recordIpc(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __ipcCalls: string[];
      __TAURI_INTERNALS__?: Record<string, unknown>;
    };
    w.__ipcCalls = [];
    // The mock installer assigns `invoke` onto this object when the app starts: wrap it then.
    const internals: Record<string, unknown> = w.__TAURI_INTERNALS__ ?? {};
    let inner: unknown;
    Object.defineProperty(internals, "invoke", {
      configurable: true,
      enumerable: true,
      get: () => inner,
      set: (fn: (cmd: string, ...rest: unknown[]) => unknown) => {
        inner = (cmd: string, ...rest: unknown[]) => {
          w.__ipcCalls.push(cmd);
          return fn(cmd, ...rest);
        };
      },
    });
    w.__TAURI_INTERNALS__ = internals;
  });
}

export const ipcCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __ipcCalls: string[] }).__ipcCalls);

/** Names of the Dashboard column headers that are on screen (hidden columns are `display: none`). */
export async function visibleColumns(page: Page): Promise<string[]> {
  const headers = page.getByRole("columnheader");
  const out: string[] = [];
  for (const h of await headers.all()) {
    if (await h.isVisible()) out.push((await h.innerText()).trim());
  }
  return out;
}

/** The Dashboard's own width in rem: the column breakpoints are container queries on it. */
export async function dashboardRem(page: Page): Promise<number> {
  return page.getByRole("treegrid").evaluate((el) => {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return el.clientWidth / root;
  });
}

/**
 * A trimmed copy of `layoutProblems` from a11y/reflow.spec.ts (not exported there): page-level
 * sideways scroll and two controls drawn over each other. The text-clipping check is left out.
 */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none";
    };
    const label = (el: Element) =>
      `${el.tagName.toLowerCase()}[${el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 24)}]`;
    const problems: string[] = [];
    const scrollX = document.documentElement.scrollWidth - window.innerWidth;
    if (scrollX > 0) problems.push(`page scrolls sideways by ${String(scrollX)} px`);
    const controls = [
      ...document.querySelectorAll("button, a[href], input, select, textarea, [role=tab]"),
    ].filter(visible);
    controls.forEach((a, i) => {
      const ra = a.getBoundingClientRect();
      for (const b of controls.slice(i + 1)) {
        if (a.contains(b) || b.contains(a)) continue;
        const rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) problems.push(`${label(a)} overlaps ${label(b)}`);
      }
    });
    return problems;
  });
}
