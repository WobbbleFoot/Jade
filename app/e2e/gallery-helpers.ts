import { type Page, devices, expect, test as base } from "./impact";
import process from "node:process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  FEATURE_GALLERIES,
  SECTION_IDS as BASE_SECTION_IDS,
} from "../src/features/dev-gallery/section-ids";

/** Feature galleries only exist once their branch is merged (FRAME-WIRE-3). */
const FEATURE_IDS: string[] = FEATURE_GALLERIES.filter(({ dir }) =>
  existsSync(fileURLToPath(new URL(`../src/features/${dir}/gallery.tsx`, import.meta.url))),
).flatMap(({ ids }) => [...ids]);
const ALL_SECTION_IDS: readonly string[] = [...BASE_SECTION_IDS, ...FEATURE_IDS];

/** The dev gallery (P10.07), served by the Vite dev server only. */
export const GALLERY_PATH = "/src/features/dev-gallery/index.html";

/** Themes every component is checked in (DESIGN_SYSTEM §7: light, dark, increased contrast). */
export const THEMES = ["light", "dark", "light-hc"] as const;
/** The axe walk adds dark with increased contrast (P15.04d); the visual baselines stay on THEMES. */
export const AXE_THEMES = [...THEMES, "dark-hc"] as const;

/** Every section, including isolated ones (open overlays, the app frame); the iframe preview
 * duplicates `frame`. */
export const SECTION_IDS = ALL_SECTION_IDS.filter((id) => id !== "frame-preview");

/** axe rule tags: WCAG 2.0–2.2 A/AA and best practices. */
export const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
] as const;

/**
 * `region` (best practice: all content inside landmarks) is a page-level rule: isolated gallery
 * entries and portalled popups (tooltips, menus, toasts) legitimately sit outside a landmark.
 * The app's landmark structure is audited per screen in P15.04.
 */
export const AXE_DISABLED_RULES = ["region"] as const;

/**
 * Base UI focus guards: invisible `tabindex=0 aria-hidden` sentinels around open popups that
 * bounce focus straight back inside (the focus trap). axe flags them as aria-hidden-focus, but no
 * user ever lands on one.
 */
export const AXE_EXCLUDE = ["[data-base-ui-focus-guard]"] as const;

/** The fixed moment every gallery screenshot is taken at (a Wednesday morning). */
export const GALLERY_NOW = new Date("2026-11-25T09:30:00");

/**
 * How many finite animations are still unfinished (running or paused) inside the page's child
 * frames. The answer reveal fades in inside the card frame (120 ms, CARDFRAME-REVEAL): a
 * screenshot is safe (`animations: "disabled"` finishes it), but axe reads the half-faded text as
 * a contrast failure. A paused fade counts: it is still half-faded.
 *
 * Only a frame that went away mid-read (detached, or its execution context destroyed by a
 * navigation) counts as 0. Any other evaluate error is thrown, so the poll cannot pass on nothing.
 */
export async function cardFrameAnimationCount(page: Page): Promise<number> {
  const counts = await Promise.all(
    page
      .frames()
      .filter((f) => f !== page.mainFrame())
      .map((f) =>
        f
          .evaluate(
            () =>
              document
                .getAnimations()
                .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0))
                .filter((a) => a.playState === "running" || a.playState === "paused").length,
          )
          .catch((error: unknown) => {
            const gone = /execution context was destroyed|frame was detached/i.test(String(error));
            if (gone || f.isDetached()) return 0;
            throw error;
          }),
      ),
  );
  return counts.reduce((a, b) => a + b, 0);
}

/** Waits until no card frame has an unfinished fade: state, not a sleep. */
export async function waitForCardFrameAnimations(page: Page) {
  await expect.poll(() => cardFrameAnimationCount(page)).toBe(0);
}

/**
 * The frame's first screen, Today, is in: its own h1 and its first data. Today is a lazy
 * component, so `main` shows first with the Suspense fallback, whose stand-in h1 (`SrH1`,
 * `sr-only`) is visible to Playwright and is replaced when Today renders. A page can be quiet for
 * a few frames inside that fallback, so `waitUntilSettled` alone doesn't rule it out: under load a
 * test found the stand-in, and it was detached before or just after the test focused it
 * (FLAKE-FC-HEADING). Then Today's loading line (`aria-busy`) goes when the data is in.
 */
async function expectFrameReady(page: Page) {
  const main = page.getByRole("main", { name: "Today" });
  await expect(main).toBeVisible();
  await expect(main.locator("h1:not(.sr-only)")).toBeVisible();
  await expect(main.locator('[aria-busy="true"]')).toHaveCount(0);
}

/**
 * Waits until every card frame (sandboxed iframe) on the page has drawn its card at its final size.
 * The frame's `data-ready` is that signal: it turns true only when the frame acknowledged the
 * latest render (HTML, scripts, fonts and images in, size measured), and the reviewer uses the
 * same signal to swap its placeholder for the card. Without this a screenshot races the frame.
 */
export async function waitForCardFrames(page: Page) {
  await expect(page.locator('iframe[data-ready="false"]')).toHaveCount(0);
  await waitForCardFrameAnimations(page);
  // The reviewer scrolls a tall card to its answer (smooth scroll, which `animations: "disabled"`
  // does not stop): wait until no card area moves.
  await page.waitForFunction(async () => {
    const read = () =>
      Array.from(document.querySelectorAll('[aria-label="Card area"]'), (e) => e.scrollTop).join();
    const before = read();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return before === read();
  });
}

export async function openSection(
  page: Page,
  section: string,
  { theme = "light", reduceMotion = false }: { theme?: string; reduceMotion?: boolean } = {},
) {
  const query = new URLSearchParams({ theme, section });
  if (reduceMotion) query.set("motion", "reduce");
  // Screens that read the clock (Today's greeting and 12-week heatmap) must look the same on every
  // run: freeze "now" so baselines don't change at midnight or with the hour. Timers still run.
  await page.clock.setFixedTime(GALLERY_NOW);
  const navigationStart = Date.now();
  await page.goto(`${GALLERY_PATH}?${query.toString()}`);
  if (section === "frame") {
    await expectFrameReady(page);
  } else {
    await expect(page.locator("[data-gallery-ready]")).toBeVisible();
    // Only a number for the CI report (tools/ci/pw-slowest.py reads this type); nothing asserts it.
    base.info().annotations.push({
      type: "gallery-ready-ms",
      description: String(Date.now() - navigationStart),
    });
  }
  // The section is ready (above); now fonts and spring animations settle before a screenshot or an
  // axe run. Order matters: a quiet page can come before its content.
  await waitUntilSettled(page);
}

/**
 * Portalled nodes that may legitimately survive an unmount, as a selector each with the reason.
 * Empty: every Base UI popup, toast and palette in the gallery cleans up its portal. A node that
 * is left behind is a component leaking on unmount, so `resetGallery` fails on it rather than
 * deleting it (GALLERY-AXE-FAST).
 */
export const PORTAL_ALLOWLIST: readonly { selector: string; reason: string }[] = [];

const VIEWPORT = { width: 1280, height: 800 } as const;
const PORT = Number(process.env.PW_PORT ?? "1430");

/** The keys of `GalleryParams` (dev-gallery/params.ts) except `section` and `compare`; restated so e2e does not import app code that needs JSX. */
export interface GalleryOpenParams {
  theme?: "light" | "dark" | "light-hc" | "dark-hc";
  reduceMotion?: boolean;
  reduceTransparency?: boolean;
  palette?: "default" | "deep-jade" | "graphite" | "paper";
  textSize?: "small" | "default" | "large" | "xlarge";
}

/** The hook `dev-gallery/main.tsx` installs (typed there; restated here so e2e does not import the app entry). */
interface GalleryHook {
  unmount: () => string[];
  mount: (params: object) => void;
  restoreHtml: () => void;
  reinstall: () => void;
}
type HookWindow = Window & { __gallery?: GalleryHook };

/** Selector of anything a user can dismiss with Escape. */
const OPEN_POPUPS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-base-ui-popup]';

/** Consecutive animation frames the page must stay still for (about 50 ms at 60 Hz). */
const QUIET_FRAMES = 3;

/**
 * Waits until the page is still, from state and not from a clock: fonts loaded, then
 * `QUIET_FRAMES` animation frames in a row with no DOM mutation and no running document animation
 * or transition. A section settles over several frames (a toast is added by an effect, then
 * enters from a frame callback, then its transition starts), so one or two frames is not enough.
 *
 * Only animations with a FINITE iteration count count (`iterations !== Infinity`): spinners, the
 * skeleton pulse and indeterminate progress run forever, and waiting for them would never end on a
 * `*-loading` section. Only animations on the document's clock count: a scroll-driven one (the
 * below-the-fold reveal, §2.5 Scroll) stays "running" while its tile waits below the fold, and it
 * moves only when the page scrolls.
 */
export async function waitUntilSettled(page: Page, quietFrames = QUIET_FRAMES) {
  await page.evaluate("document.fonts.ready.then(() => true)");
  await page.evaluate(
    (needed) =>
      new Promise<void>((resolve) => {
        let dirty = false;
        const observer = new MutationObserver(() => {
          dirty = true;
        });
        observer.observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
        let quiet = 0;
        const tick = () => {
          const moving = document
            .getAnimations()
            .some(
              (a) =>
                a.playState === "running" &&
                a.timeline instanceof DocumentTimeline &&
                a.effect?.getComputedTiming().iterations !== Infinity,
            );
          quiet = dirty || moving ? 0 : quiet + 1;
          dirty = false;
          if (quiet >= needed) {
            observer.disconnect();
            resolve();
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    quietFrames,
  );
}

/** Exactly what the new page must show: the requested section alone, and the theme on `<html>`. */
async function assertGalleryState(page: Page, section: string, params: GalleryOpenParams) {
  if (section === "frame") {
    await expectFrameReady(page);
  } else {
    await expect(page.locator("[data-gallery-ready]")).toBeVisible();
    await expect(page.locator("[data-gallery-section]")).toHaveCount(1);
    await expect(page.locator("[data-gallery-section]")).toHaveAttribute(
      "data-gallery-section",
      section,
    );
  }
  const theme = params.theme ?? "light";
  const expected = [
    theme.startsWith("dark") ? "theme-dark" : "theme-light",
    "platform-linux",
    ...(theme.endsWith("-hc") ? ["contrast-more"] : []),
    ...(params.reduceMotion ? ["reduce-motion"] : []),
    ...(params.reduceTransparency ? ["reduce-transparency"] : []),
  ].sort();
  const html = await page.evaluate(() => ({
    classes: [...document.documentElement.classList].sort(),
    theme: document.documentElement.dataset.theme,
  }));
  expect(html).toEqual({ classes: expected, theme: params.palette ?? "default" });
}

/**
 * Brings a page that already hosts the gallery to the state a fresh page load would give, then
 * mounts `section` (GALLERY-AXE-FAST). Everything a new browser context used to reset is reset
 * here, in this order; none of it uses a fixed wait.
 */
export async function resetGallery(page: Page, section: string, params: GalleryOpenParams = {}) {
  // 1. Close whatever is open the way a user would.
  for (let i = 0; i < 3 && (await page.locator(OPEN_POPUPS).count()) > 0; i++) {
    await page.keyboard.press("Escape");
  }
  // 2. Unmount, and fail on anything the unmount left outside #root (never delete it).
  const leftovers = await page.evaluate(
    () => (window as HookWindow).__gallery?.unmount() ?? ["no hook"],
  );
  const allowed = await page.evaluate(
    (selectors) =>
      Array.from(document.body.children).filter((n) => selectors.some((s) => n.matches(s))).length,
    PORTAL_ALLOWLIST.map((p) => p.selector),
  );
  if (leftovers.length > allowed) {
    throw new Error(
      `gallery reset: ${String(leftovers.length)} node(s) left outside #root after unmount ` +
        `(a component leaks its portal): ${leftovers.join(", ")}`,
    );
  }
  // 3. What a fresh browser context reset: storage, <html>, focus, scroll, pointer, emulation,
  //    viewport, and the mock backend with its command bus (always re-installed).
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    (window as HookWindow).__gallery?.restoreHtml();
    (window as HookWindow).__gallery?.reinstall();
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({
    colorScheme: null,
    reducedMotion: null,
    forcedColors: null,
    contrast: null,
  });
  await page.mouse.move(0, 0);
  // 4. Mount the section in a fresh theme provider, then wait for a still page and check it.
  await page.evaluate(
    ([id, next]) => {
      (window as HookWindow).__gallery?.mount({ ...(next as object), section: id });
    },
    [section, params] as const,
  );
  await assertGalleryState(page, section, params);
  await waitUntilSettled(page);
}

export interface GalleryWalker {
  readonly page: Page;
  /** Shows `section` as a fresh load of `?section=&theme=...` would. First call boots the page. */
  open: (section: string, params?: GalleryOpenParams) => Promise<void>;
}

/**
 * One page per worker that walks the gallery through `window.__gallery` instead of reloading for
 * every test. A failing test makes Playwright discard the worker, and this fixture with it, so a
 * broken page never reaches the next test. Cold boot stays covered by tests that call `openSection`.
 */
export const test = base.extend<object, { galleryWalker: GalleryWalker }>({
  galleryWalker: [
    async ({ browser }, use) => {
      const context = await browser.newContext({
        ...devices["Desktop Chrome"],
        viewport: VIEWPORT,
        baseURL: `http://localhost:${String(PORT)}`,
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(GALLERY_NOW);
      let booted = false;
      await use({
        page,
        async open(section, params = {}) {
          if (!booted) {
            const query = new URLSearchParams({ theme: params.theme ?? "light", section });
            if (params.reduceMotion) query.set("motion", "reduce");
            if (params.reduceTransparency) query.set("transparency", "reduce");
            if (params.palette && params.palette !== "default")
              query.set("palette", params.palette);
            if (params.textSize && params.textSize !== "default")
              query.set("size", params.textSize);
            await page.goto(`${GALLERY_PATH}?${query.toString()}`);
            booted = true;
            await assertGalleryState(page, section, params);
            await waitUntilSettled(page);
          } else {
            await resetGallery(page, section, params);
          }
        },
      });
      await context.close();
    },
    { scope: "worker", timeout: 120_000 },
  ],
});
