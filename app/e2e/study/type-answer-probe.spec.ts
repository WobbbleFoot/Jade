/// <reference lib="dom" />
/**
 * STUDY-WIRE A2 probe: can the host put the keyboard into a text box of a sandboxed frame the user
 * has never touched? A bare opaque-origin frame like the card frame's, no app code. Each variant is
 * judged by real key presses: they either land in the box or not.
 *
 * - `frame`: the frame focuses its box when told to by a message (what the card frame did).
 * - `host+frame`: the host focuses the iframe element first, then sends the message.
 * Each with and without a click on the host page before it (Study is always opened by the user).
 */
import { type Page, expect, test } from "@playwright/test";

const SRCDOC = `<input id="typeans"><script>
addEventListener("message", (e) => {
  if (e.data === "focus") document.getElementById("typeans").focus({ preventScroll: true });
});
</script>`;

type Variant = "frame" | "host+frame";

async function probe(page: Page, variant: Variant, click: boolean, sandbox: string) {
  await page.goto("/src/card-frame/frame.html");
  await page.evaluate(
    ({ srcdoc, flags }) => {
      document.body.innerHTML = '<button id="host">Study</button>';
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", flags);
      frame.srcdoc = srcdoc;
      return new Promise<void>((resolve) => {
        frame.onload = () => {
          resolve();
        };
        document.body.append(frame);
      });
    },
    { srcdoc: SRCDOC, flags: sandbox },
  );
  if (click) await page.click("#host");
  await page.evaluate((hostFirst) => {
    const frame = document.querySelector("iframe");
    if (hostFirst) frame?.focus({ preventScroll: true });
    frame?.contentWindow?.postMessage("focus", "*");
  }, variant === "host+frame");
  const frame = await (await page.$("iframe"))?.contentFrame();
  if (!frame) throw new Error("no frame");
  // The message has been handled once a later round trip through the frame's task queue is done.
  await frame.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
  await page.keyboard.type("a 3");
  return {
    value: await frame.evaluate(() => document.querySelector("input")?.value),
    box: await frame.evaluate(() => document.activeElement?.id ?? ""),
    host: await page.evaluate(() => document.activeElement?.tagName ?? ""),
  };
}

for (const click of [false, true])
  for (const variant of ["frame", "host+frame"] as const)
    test(`${variant}, host clicked first: ${String(click)}`, async ({ page, browserName }) => {
      const seen = await probe(page, variant, click, "allow-scripts");
      console.warn(
        `[probe] ${browserName} ${variant} click=${String(click)}`,
        JSON.stringify(seen),
      );
      // Only the design's own path must hold; the others are recorded.
      if (variant === "host+frame") expect(seen.value).toBe("a 3");
    });
