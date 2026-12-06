import { expect, test } from "./impact";

/**
 * ADR-0006 / ANALYSIS §14: card JS runs in `<iframe sandbox="allow-scripts">` (no
 * allow-same-origin) and must not reach the app window, its DOM or its IPC bridge.
 */
const PROBE = `
<div id="probe">pending</div>
<script>
  const out = {};
  const tryIt = (name, fn) => { try { out[name] = String(fn()); } catch (e) { out[name] = "blocked:" + e.name; } };
  tryIt("parentDocument", () => window.parent.document.title);
  tryIt("parentIpc", () => typeof window.parent.__TAURI_INTERNALS__);
  tryIt("parentInvoke", () => window.parent.__TAURI_INTERNALS__.invoke("collection_close"));
  tryIt("topLocation", () => window.top.location.href);
  tryIt("ownTauri", () => typeof window.__TAURI__ + "/" + typeof window.__TAURI_INTERNALS__);
  tryIt("origin", () => window.origin);
  tryIt("cookie", () => document.cookie);
  tryIt("localStorage", () => window.localStorage.length);
  document.getElementById("probe").textContent = JSON.stringify(out);
</script>`;

test("card scripts cannot reach the parent window or IPC @security", async ({ page }) => {
  // The opaque-origin frame loads its module scripts with CORS. Until jade-card:// (P09.04)
  // serves the frame, stand in for it by allowing the "null" origin on dev-server responses.
  await page.route("**/*", async (route) => {
    if (route.request().headers().origin !== "null") return route.continue();
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const parentHasIpc = await page.evaluate<string>("typeof window.__TAURI_INTERNALS__");

  // Runs in the page; passed as a string because the e2e tsconfig has no DOM lib.
  await page.evaluate(`((html) => {
    const frame = document.createElement("iframe");
    frame.id = "card-under-test";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = "/src/card-frame/frame.html";
    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data || {};
      if (data.type !== "ready") return;
      frame.contentWindow.postMessage(
        {
          v: 1,
          type: "render",
          payload: {
            html,
            css: "",
            side: "question",
            ord: 0,
            theme: "dark",
            platform: "linux",
            fontScale: 1,
            avTags: [],
            autoplay: false,
            mediaBase: "/media/",
            // The render number the frame echoes in its "drawn" message (required by the protocol).
            seq: 1,
          },
        },
        "*",
      );
    });
    document.body.appendChild(frame);
  })(${JSON.stringify(PROBE)})`);

  const probe = page.frameLocator("#card-under-test").locator("#probe");
  await expect(probe).not.toHaveText("pending");
  const result = JSON.parse((await probe.textContent()) ?? "{}") as Record<string, string>;

  expect(result.parentDocument).toMatch(/^blocked:/);
  expect(result.parentIpc).toMatch(/^blocked:/);
  expect(result.parentInvoke).toMatch(/^blocked:/);
  expect(result.topLocation).toMatch(/^blocked:/);
  expect(result.ownTauri).toBe("undefined/undefined");
  expect(result.origin).toBe("null");
  expect(result.cookie).toMatch(/^blocked:/);
  expect(result.localStorage).toMatch(/^blocked:/);
  // Sanity: the parent really does expose the (mock) IPC bridge the card is kept away from.
  expect(parentHasIpc).toBe("object");

  // Night mode classes land on .card inside the frame: <body>, as the reference reviewer (anki-ref
  // ts/reviewer/index.ts:238-241); #qa is a bare div (qt/aqt/reviewer.py:338; CARD-QA-CLASS).
  await expect(page.frameLocator("#card-under-test").locator("body")).toHaveClass(
    "card card1 linux nightMode night_mode",
  );
  await expect(page.frameLocator("#card-under-test").locator("#qa")).toHaveClass("");
});
