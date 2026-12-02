import { expect, test } from "@playwright/test";

/**
 * The sandboxed card frame has an opaque origin, so its module scripts are requested with
 * `Origin: null`. Vite answers only localhost origins by default; without this answer the frame's
 * scripts are blocked and every card sits on its placeholder in `just dev` (REVIEWER-SHOT-STABLE).
 * `vite.config.ts` `server.cors` allows exactly that one extra origin. Guard it, and guard that it
 * stays that narrow.
 */
const ENTRY = "/src/card-frame/main.ts";

test("the dev server lets the opaque-origin card frame load its entry script", async ({
  request,
}) => {
  const response = await request.get(ENTRY, { headers: { origin: "null" } });
  expect(response.ok()).toBe(true);
  expect(response.headers()["access-control-allow-origin"]).toBe("null");
});

test("a foreign origin gets no CORS answer for it", async ({ request }) => {
  const response = await request.get(ENTRY, { headers: { origin: "https://evil.example" } });
  expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
});
