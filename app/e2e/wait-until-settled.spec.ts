/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { waitUntilSettled } from "./gallery-helpers";

/**
 * Self-test of the settle helper every gallery shot, axe run and `goTo` depends on
 * (E2E-NO-TIMEOUTS). Each case states what "settled" must and must not mean; a stub that returns at
 * once fails the first and the third.
 */
test.describe("waitUntilSettled", () => {
  test("does not resolve while a finite animation is running", async ({ page }) => {
    await page.setContent('<div id="box" style="width:10px;height:10px">x</div>');
    await page.evaluate(() => {
      const box = document.getElementById("box");
      const a = box?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1200 });
      (window as unknown as { __a: Animation | undefined }).__a = a;
    });
    await waitUntilSettled(page);
    const state = await page.evaluate(
      () => (window as unknown as { __a: Animation }).__a.playState,
    );
    expect(state).toBe("finished");
  });

  test("resolves although an infinite animation never stops", async ({ page }) => {
    await page.setContent('<div id="spin" style="width:10px;height:10px">x</div>');
    await page.evaluate(() => {
      document
        .getElementById("spin")
        ?.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], {
          duration: 500,
          iterations: Infinity,
        });
    });
    await waitUntilSettled(page);
    const running = await page.evaluate(() =>
      document.getAnimations().filter((a) => a.playState === "running"),
    );
    expect(running.length).toBeGreaterThan(0);
  });

  test("does not resolve while the DOM is still changing frame by frame", async ({ page }) => {
    await page.setContent('<div id="log"></div>');
    await page.evaluate(() => {
      const w = window as unknown as { __n: number };
      w.__n = 0;
      const step = () => {
        w.__n++;
        document.getElementById("log")?.append("."); // a mutation every frame...
        if (w.__n < 30) requestAnimationFrame(step); // ...for 30 frames, then still
      };
      requestAnimationFrame(step);
    });
    await waitUntilSettled(page);
    expect(await page.evaluate(() => (window as unknown as { __n: number }).__n)).toBe(30);
  });
});
