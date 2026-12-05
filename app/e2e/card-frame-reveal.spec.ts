import { expect, test } from "./impact";
import {
  cardFrameAnimationCount,
  openSection,
  waitForCardFrameAnimations,
} from "./gallery-helpers";

/**
 * CARDFRAME-REVEAL: the answer fades in inside the sandboxed frame (120 ms). The a11y/visual specs
 * wait for the fade with `waitForCardFrameAnimations`; this proves that wait really sees into the
 * frame (it cannot pass on nothing), by holding the fade at 60 ms (about half opacity).
 */
test("the card-frame animation wait sees a fade held half-way inside the frame", async ({
  page,
}) => {
  // Runs in every frame (the card frame included) before its scripts: hold each opacity fade at
  // 60 ms (and keep it there when the runtime would play it). Passed as a string because the e2e tsconfig has no DOM lib.
  await page.addInitScript(`(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const animation = original.call(this, keyframes, options);
      animation.pause();
      animation.currentTime = 60;
      // STUDY-REVEAL-JITTER: the runtime plays a reveal it held for the frame's height; keep it held.
      animation.play = () => {};
      return animation;
    };
  })()`);
  await openSection(page, "study-reviewer");
  await page.getByRole("button", { name: "Show Answer" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Good\s*,\s*in / })).toBeVisible();

  // The poll's input: above 0 while the fade is held, so a passing wait is not a vacuous one.
  await expect.poll(() => cardFrameAnimationCount(page)).toBeGreaterThan(0);

  // Let it finish: the wait now passes.
  for (const frame of page.frames().filter((f) => f !== page.mainFrame())) {
    await frame.evaluate(() => {
      for (const a of document.getAnimations()) a.finish();
    });
  }
  await waitForCardFrameAnimations(page);
  expect(await cardFrameAnimationCount(page)).toBe(0);
});
