import { expect, test } from "../impact";
import { openInsightsApp, openInsightsLevel } from "./helpers";

/**
 * P18.09 acceptance: Insights never talks to the network. Every request made while walking
 * Dashboard > week/month > a deck > a card > Show answer > Full card info stays on the app's own
 * origin (or is a data:, blob: or about: URL), and no websocket opens except the dev server's HMR
 * socket (same host as baseURL, excluded by that URL only).
 */
const LOCAL_SCHEMES = new Set(["data:", "blob:", "about:"]);

test("Insights: the whole flow makes no request off the app origin and opens no websocket", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL ?? "").origin;
  const hmrHost = new URL(baseURL ?? "").host;
  const requests: string[] = [];
  const sockets: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("websocket", (ws) => sockets.push(ws.url()));

  await openInsightsApp(page);
  await openInsightsLevel(page, "dashboard");
  await page.getByRole("radio", { name: "This month" }).click();
  await expect(page.getByRole("radio", { name: "This month" })).toBeChecked();
  await page.getByRole("radio", { name: "This week" }).click();
  await expect(page.getByRole("radio", { name: "This week" })).toBeChecked();
  await openInsightsLevel(page, "card");
  await page.getByRole("button", { name: "Show answer" }).click();
  await expect(page.getByTitle("Card, answer")).toBeVisible();
  await page.getByRole("link", { name: "Full card info" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();

  const offOrigin = (urls: string[]) =>
    urls.filter((u) => {
      const url = new URL(u);
      return !LOCAL_SCHEMES.has(url.protocol) && url.origin !== origin;
    });
  expect(requests.length).toBeGreaterThan(20); // the listener is really attached
  expect(offOrigin(requests)).toEqual([]);
  // The Vite HMR socket (ws://<baseURL host>/) is the only one allowed.
  expect(sockets.filter((u) => new URL(u).host !== hmrHost)).toEqual([]);

  // Control: a request to another origin IS seen by this listener, so the check above can fail.
  const probe = "https://example.invalid/insights-network-control";
  await page.evaluate((u) => fetch(u).catch(() => null), probe);
  await expect.poll(() => offOrigin(requests)).toEqual([probe]);
});
