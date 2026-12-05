/**
 * AW-MOTION-b b2, review item 7 (DESIGN_SYSTEM §2.5 "Scroll"): only a tile wholly below its
 * screen's fold when it is first drawn takes the below-the-fold reveal. A tile in view or cut by
 * the fold shows its static look from its first frame, and is never read half-faded.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { revealBelowFold } from "./reveal";

/** Scroller from 0 to 500 px; each tile 250 px tall. */
const FOLD = 500;
const HEIGHT = 250;

const box = (top: number, height: number) =>
  ({
    top,
    bottom: top + height,
    left: 0,
    right: 600,
    width: 600,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

/** A screen scroller holding a list (`translateY` px of entrance rise) and a tile drawn at `top`. */
function screenWithTile(top: number, { rise = 0, scrollerHeight = FOLD } = {}) {
  const scroller = document.createElement("div");
  scroller.setAttribute("data-screen-scroller", "");
  const list = document.createElement("ul");
  const tile = document.createElement("li");
  list.append(tile);
  scroller.append(list);
  document.body.append(scroller);
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(box(0, scrollerHeight));
  // The drawn box: the list's rise moves it down with the list.
  vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(box(top + rise, HEIGHT));
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const style = real(el, pseudo);
    if (el !== list || rise === 0) return style;
    // The entrance rises by `translate` (theme.css `screen-rise`), as Chromium reports it.
    return new Proxy(style, {
      get: (target, key) =>
        key === "getPropertyValue"
          ? (prop: string) =>
              prop === "translate" ? `0px ${String(rise)}px` : target.getPropertyValue(prop)
          : (Reflect.get(target, key) as unknown),
    });
  });
  return tile;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("revealBelowFold: which tiles take the reveal", () => {
  it("marks a tile wholly below the fold", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(true);
  });

  it("marks a tile whose top sits exactly on the fold (none of it shows)", () => {
    const tile = screenWithTile(FOLD);
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(true);
  });

  it("leaves a tile in view unmarked", () => {
    const tile = screenWithTile(100);
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("leaves a tile cut by the fold unmarked: it would rest half-faded until a scroll", () => {
    const tile = screenWithTile(400);
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("measures the tile's place, not where the entrance's rise draws it", () => {
    // 5 px of it is in view; the list's 8 px rise draws it 3 px below the fold.
    const peeking = screenWithTile(FOLD - 5, { rise: 8 });
    revealBelowFold(peeking);
    expect(peeking.hasAttribute("data-reveal")).toBe(false);
  });

  it("still marks a tile below the fold while the entrance rises", () => {
    const below = screenWithTile(FOLD + 40, { rise: 8 });
    revealBelowFold(below);
    expect(below.hasAttribute("data-reveal")).toBe(true);
  });

  it("marks nothing when the screen is not laid out (no box to measure against)", () => {
    const tile = screenWithTile(0, { scrollerHeight: 0 });
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("marks nothing outside a screen scroller (the gallery)", () => {
    const tile = document.createElement("li");
    document.body.append(tile);
    vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(box(9_000, HEIGHT));
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("is a ref callback: a detach (null) does nothing", () => {
    expect(() => {
      revealBelowFold(null);
    }).not.toThrow();
  });
});
