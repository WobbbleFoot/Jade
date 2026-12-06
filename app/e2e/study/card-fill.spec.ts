/// <reference lib="dom" />
/**
 * STUDY-CARD-FILL (DESIGN_SYSTEM §5.3 card surface; owner: "Card fills the frame"): the study tile
 * has no padding, so the note's `.card` colour reaches the tile's hairline on every side, clipped to
 * the tile radius; the card's text keeps an inset of at least 20 px from inside the card (the
 * frame's body margin, 20 px as in Anki, or the note's own padding). A note whose `.card` is
 * transparent shows the tile's content colour (the fallback).
 *
 * The card colour is set by an init script in the card frame that appends one `.card` rule to each
 * `render` payload's CSS before the runtime reads it (as e2e/study/reveal.spec.ts adds its image):
 * the collection's note types are untouched. Pixels are read from a CSS-scale screenshot.
 *
 * Runs in the `chromium` and `webkit` projects (the Linux webview's engine clips iframes in rounded
 * containers its own way). Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import { type Page, expect, test } from "@playwright/test";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { japaneseTile } from "../nav/helpers";
import { note, openSmooth } from "../smooth/helpers";

/** A colour no theme token uses. */
const CARD = "rgb(204, 0, 51)";
const CARD_RGB = [204, 0, 51];
/** Per-channel tolerance for antialiasing and colour management. */
const LEVELS = 2;
/** The least inset of the card's text from the tile's inner edge (Anki's body margin). */
const MIN_INSET_PX = 20;

type Rgb = number[];

/** Appends `css` to every note type's CSS the card frame renders. */
async function appendCardCss(page: Page, css: string) {
  await page.addInitScript((extra) => {
    if (!location.pathname.endsWith("/card-frame/frame.html")) return;
    addEventListener(
      "message",
      (e) => {
        const d = e.data as { type?: unknown; payload?: { css?: unknown } } | null;
        if (d?.type !== "render" || !d.payload || typeof d.payload.css !== "string") return;
        d.payload.css += `\n${extra}`;
      },
      true,
    );
  }, css);
}

/** Appends `.card { background: … }` to every note type's CSS the card frame renders. */
async function cardBackground(page: Page, background: string) {
  await appendCardCss(page, `.card { background: ${background}; }`);
}

async function openStudy(page: Page) {
  await openSmooth(page);
  await expect(japaneseTile(page).study).toBeVisible();
  await japaneseTile(page).study.click();
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
}

interface Geometry {
  left: number;
  top: number;
  width: number;
  height: number;
  border: number;
  radius: number;
  /** The tile's own background (`--bg-content`) as sRGB. */
  tileRgb: Rgb;
  /** The active card iframe's top-left corner. */
  frame: { left: number; top: number };
}

async function tileGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const iframe = document.querySelector('[data-slot-role="active"] iframe');
    const tile = iframe?.closest("[data-tile]");
    if (!iframe || !tile) throw new Error("no active card tile");
    const r = tile.getBoundingClientRect();
    const f = iframe.getBoundingClientRect();
    const cs = getComputedStyle(tile);
    // Resolve the token colour (it may be oklch or color()) to sRGB through a canvas.
    const ctx = new OffscreenCanvas(1, 1).getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = cs.backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      border: Number.parseFloat(cs.borderLeftWidth),
      radius: Number.parseFloat(cs.borderTopLeftRadius),
      tileRgb: Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)),
      frame: { left: f.left, top: f.top },
    };
  });
}

/** The sRGB colour at each point (CSS pixels) of a screenshot of the page. */
async function pixels(page: Page, points: [number, number][]): Promise<Rgb[]> {
  const png = (await page.screenshot({ animations: "disabled", scale: "css" })).toString("base64");
  return page.evaluate(
    async ({ png, points }) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob(),
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)));
    },
    { png, points },
  );
}

/** The largest per-channel difference. */
const distance = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));

/** Points 2 px inside the tile's inner edge: top-left just past the radius, and mid-left. */
function edgePoints(g: Geometry): { topLeft: [number, number]; midLeft: [number, number] } {
  const inner = { left: g.left + g.border, top: g.top + g.border };
  return {
    topLeft: [Math.round(inner.left + g.radius), Math.round(inner.top + 2)],
    midLeft: [Math.round(inner.left + 2), Math.round(g.top + g.height / 2)],
  };
}

test("the card's colour fills the tile to its hairline, clipped to the radius, text inset ≥ 20 px", async ({
  page,
}) => {
  await cardBackground(page, CARD);
  await openStudy(page);
  const g = await tileGeometry(page);
  const { topLeft, midLeft } = edgePoints(g);
  // Inside the tile's box but outside the rounded corner: the radius clips the card there.
  const corner: [number, number] = [Math.round(g.left + 3), Math.round(g.top + 3)];
  const [atTopLeft = [], atMidLeft = [], atCorner = []] = await pixels(page, [
    topLeft,
    midLeft,
    corner,
  ]);

  // The text's inset from the tile's inner edge (the iframe's box plus the text's box in it).
  const frameHandle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const frame = await frameHandle.contentFrame();
  if (!frame) throw new Error("no active card frame");
  const text = await frame.evaluate(() => {
    const qa = document.getElementById("qa");
    if (!qa) return null;
    const walker = document.createTreeWalker(qa, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent ?? "").trim() || n.parentElement?.closest("script,style")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const box = range.getBoundingClientRect();
      return { left: box.left, top: box.top };
    }
    return null;
  });
  expect(text, "the card has text").not.toBeNull();
  const inset = {
    left: g.frame.left + (text?.left ?? 0) - (g.left + g.border),
    top: g.frame.top + (text?.top ?? 0) - (g.top + g.border),
  };
  note("card-fill", { tile: g, topLeft: atTopLeft, midLeft: atMidLeft, corner: atCorner, inset });

  // Not vacuous: the card colour is not the tile's own colour.
  expect(distance(CARD_RGB, g.tileRgb), "card colour vs --bg-content").toBeGreaterThan(LEVELS);
  expect(distance(atTopLeft, CARD_RGB), `top-left ${atTopLeft.join(",")}`).toBeLessThanOrEqual(
    LEVELS,
  );
  expect(distance(atMidLeft, CARD_RGB), `mid-left ${atMidLeft.join(",")}`).toBeLessThanOrEqual(
    LEVELS,
  );
  expect(distance(atCorner, CARD_RGB), `corner ${atCorner.join(",")}`).toBeGreaterThan(LEVELS);
  expect(inset.left, "text inset from the left edge").toBeGreaterThanOrEqual(MIN_INSET_PX);
  expect(inset.top, "text inset from the top edge").toBeGreaterThanOrEqual(MIN_INSET_PX);
});

test("a note with a transparent .card shows the tile's content colour (the fallback)", async ({
  page,
}) => {
  await cardBackground(page, "transparent");
  await openStudy(page);
  const g = await tileGeometry(page);
  const { topLeft, midLeft } = edgePoints(g);
  const [atTopLeft = [], atMidLeft = []] = await pixels(page, [topLeft, midLeft]);
  note("card-fill-transparent", { tile: g, topLeft: atTopLeft, midLeft: atMidLeft });
  expect(distance(atTopLeft, g.tileRgb), `top-left ${atTopLeft.join(",")}`).toBeLessThanOrEqual(
    LEVELS,
  );
  expect(distance(atMidLeft, g.tileRgb), `mid-left ${atMidLeft.join(",")}`).toBeLessThanOrEqual(
    LEVELS,
  );
});

/** The stock note types' box (crates/core/src/notetype/stock.rs STOCK_CSS): margin and padding. */
const STOCK_BOX = ".card { margin: 0 auto; padding: 24px 20px; }";

test("a note's .card padding applies once: the content sits exactly 24 px down and 20 px in (CARD-QA-CLASS)", async ({
  page,
}) => {
  // `.card` is on the frame's body only, as the reference reviewer (anki-ref qt/aqt/reviewer.py:338,
  // ts/reviewer/index.ts:238-241). On #qa as well, the padding applied twice (48 px top, 40 px sides).
  await appendCardCss(page, STOCK_BOX);
  await openStudy(page);
  const g = await tileGeometry(page);
  const frameHandle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const frame = await frameHandle.contentFrame();
  if (!frame) throw new Error("no active card frame");
  const content = await frame.evaluate(() => {
    const qa = document.getElementById("qa");
    if (!qa) return null;
    const r = qa.getBoundingClientRect();
    const cs = getComputedStyle(qa);
    const px = (v: string) => Number.parseFloat(v) || 0;
    return {
      left: r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft),
      top: r.top + px(cs.borderTopWidth) + px(cs.paddingTop),
    };
  });
  expect(content, "the card has #qa").not.toBeNull();
  const inset = {
    left: g.frame.left + (content?.left ?? 0) - (g.left + g.border),
    top: g.frame.top + (content?.top ?? 0) - (g.top + g.border),
  };
  note("card-fill-stock-box", { tile: g, inset });
  expect(inset.left, "content inset from the left edge").toBeCloseTo(20, 0);
  expect(inset.top, "content inset from the top edge").toBeCloseTo(24, 0);
});
