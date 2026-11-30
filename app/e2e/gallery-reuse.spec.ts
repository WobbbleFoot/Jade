import { expect } from "@playwright/test";
import { resetGallery, test } from "./gallery-helpers";

/**
 * Self-tests of the page-reuse walker (GALLERY-AXE-FAST). The a11y spec trusts `resetGallery` to
 * give each section the state of a fresh page; these fail if it stops doing so.
 */
test.describe("gallery reuse", () => {
  test("a section opened after another shows none of the first one's DOM, state or theme", async ({
    galleryWalker,
  }) => {
    const { page } = galleryWalker;
    await galleryWalker.open("button", { theme: "dark" });
    const bootDir = await page.evaluate(() => document.documentElement.getAttribute("dir"));
    // Everything a fresh page would not have: a marker node, storage, an <html> attribute, focus.
    await page.evaluate(() => {
      const marker = document.createElement("i");
      marker.id = "stale-marker";
      document.querySelector("[data-gallery-section]")?.append(marker);
      localStorage.setItem("stale", "1");
      sessionStorage.setItem("stale", "1");
      document.documentElement.setAttribute("dir", "rtl");
      document.documentElement.setAttribute("data-stale", "1");
      window.scrollTo(0, 50);
    });

    await galleryWalker.open("toggle", { theme: "light" });

    await expect(page.locator("#stale-marker")).toHaveCount(0);
    await expect(page.locator('[data-gallery-section="button"]')).toHaveCount(0);
    await expect(page.locator("[data-gallery-section]")).toHaveCount(1);
    const state = await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
      dir: document.documentElement.getAttribute("dir"),
      stale: document.documentElement.hasAttribute("data-stale"),
      dark: document.documentElement.classList.contains("theme-dark"),
      scroll: window.scrollY,
    }));
    expect(state).toEqual({
      local: 0,
      session: 0,
      dir: bootDir,
      stale: false,
      dark: false,
      scroll: 0,
    });
  });

  test("an open overlay does not leak into the next section", async ({ galleryWalker }) => {
    const { page } = galleryWalker;
    await galleryWalker.open("dialog-open");
    await expect(page.getByRole("dialog")).toBeVisible();
    await galleryWalker.open("badge");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("resetGallery throws, naming the node, when an unmount leaves one behind", async ({
    galleryWalker,
  }) => {
    const { page } = galleryWalker;
    await galleryWalker.open("button");
    await page.evaluate(() => {
      const leak = document.createElement("div");
      leak.id = "planted-leak";
      document.body.append(leak);
    });
    await expect(resetGallery(page, "toggle")).rejects.toThrow(/planted-leak/);
    // The walker is still usable once the leak is gone (a failed reset never half-mounts).
    await page.evaluate(() => {
      document.getElementById("planted-leak")?.remove();
    });
    await galleryWalker.open("toggle");
  });
});
