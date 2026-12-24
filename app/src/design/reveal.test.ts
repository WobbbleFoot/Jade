/**
 * AW-MOTION-b b2, review item 7 (DESIGN_SYSTEM §2.5 "Scroll"): only a tile wholly below its
 * screen's fold when it is first drawn takes the below-the-fold reveal. A tile in view or cut by
 * the fold shows its static look from its first frame, and is never read half-faded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCROLL_RESTORED } from "../app-frame/scroll-memory";
import { REVEAL_DONE_AT, revealBelowFold, settleReveals, stillBelowFold } from "./reveal";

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

describe("stillBelowFold: which charts don't grow (PERF-START)", () => {
  it.each([
    ["wholly below the fold", FOLD, true],
    ["cut by the fold", FOLD - 1, false],
  ])("a tile %s", (_, top, marked) => {
    const tile = screenWithTile(top);
    stillBelowFold(tile);
    expect(tile.hasAttribute("data-below-fold")).toBe(marked);
  });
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

/**
 * AW-MOTION-c m5 (DESIGN_SYSTEM §2.5 "Scroll"): the reveal runs once. A marked tile is unmarked
 * when its reveal is done (`entry 40%`), so it never replays and carries no animation after; a
 * scroll restore or a resize that leaves a marked tile across the fold shows it settled at once.
 * jsdom has neither observer: these fakes keep the callback and are driven by hand.
 */
class FakeIntersectionObserver {
  static all = new Set<FakeIntersectionObserver>();
  readonly observed = new Set<Element>();
  disconnected = false;
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeIntersectionObserver.all.add(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
    this.disconnected = true;
  }
  takeRecords() {
    return [];
  }
  /** Reports `target` with `shown` px of its `HEIGHT` inside a `FOLD`-tall root. */
  report(target: Element, shown: number, height = HEIGHT) {
    const entry = {
      target,
      isIntersecting: shown > 0,
      intersectionRatio: shown / height,
      intersectionRect: box(0, shown),
      boundingClientRect: box(FOLD - shown, height),
      rootBounds: box(0, FOLD),
      time: 0,
    } as IntersectionObserverEntry;
    this.callback([entry], this as unknown as IntersectionObserver);
  }
}

class FakeResizeObserver {
  static all = new Set<FakeResizeObserver>();
  readonly observed = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.add(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
  static resize(target: Element) {
    for (const o of FakeResizeObserver.all) if (o.observed.has(target)) o.callback([], o);
  }
}

/** The one observer watching `tile` (fails the test when there is none). */
function observerOf(tile: Element): FakeIntersectionObserver {
  const found = [...FakeIntersectionObserver.all].find((o) => o.observed.has(tile));
  if (!found) throw new Error("tile not observed");
  return found;
}

/** Moves a tile's drawn box (as a scroll would). */
function drawAt(tile: Element, top: number) {
  vi.spyOn(tile, "getBoundingClientRect").mockReturnValue(box(top, HEIGHT));
}

describe("the reveal runs once, and then the tile carries no animation", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });
  afterEach(() => {
    FakeIntersectionObserver.all.clear();
    FakeResizeObserver.all.clear();
    vi.unstubAllGlobals();
  });

  it("watches a marked tile in its screen scroller, at the end of the reveal's range", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const observer = observerOf(tile);
    expect(observer.options.root).toBe(tile.closest("[data-screen-scroller]"));
    expect(observer.options.threshold).toContain(REVEAL_DONE_AT);
    // theme.css: `animation-range: entry 0% entry 40%`.
    expect(REVEAL_DONE_AT).toBe(0.4);
  });

  it("keeps the mark while the reveal runs, and drops it once the reveal is done", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const observer = observerOf(tile);
    observer.report(tile, HEIGHT * 0.2);
    expect(tile.hasAttribute("data-reveal")).toBe(true);
    observer.report(tile, HEIGHT * REVEAL_DONE_AT);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
    expect(observer.observed.has(tile)).toBe(false);
  });

  it("a tile taller than the screen is done at 40% of the screen, as `entry 40%` is", () => {
    const tall = FOLD * 2;
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const observer = observerOf(tile);
    observer.report(tile, FOLD * 0.3, tall);
    expect(tile.hasAttribute("data-reveal")).toBe(true);
    observer.report(tile, FOLD * REVEAL_DONE_AT, tall);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("never marks a done tile again: it leaves and comes back static", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const observer = observerOf(tile);
    observer.report(tile, HEIGHT);
    // It scrolls out and back in (no observer watches it any more), and the ref runs again with
    // the tile below the fold.
    observer.report(tile, 0);
    observer.report(tile, HEIGHT);
    revealBelowFold(tile);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
    expect([...FakeIntersectionObserver.all].some((o) => o.observed.has(tile))).toBe(false);
  });

  it("settleReveals unmarks a tile across the fold and leaves one wholly below it marked", () => {
    const across = screenWithTile(600);
    revealBelowFold(across);
    const scroller = across.closest<HTMLElement>("[data-screen-scroller]");
    const below = document.createElement("li");
    across.parentElement?.append(below);
    vi.spyOn(below, "getBoundingClientRect").mockReturnValue(box(900, HEIGHT));
    revealBelowFold(below);
    expect(below.hasAttribute("data-reveal")).toBe(true);

    // A restore puts the first tile across the fold, half in view.
    drawAt(across, FOLD - 100);
    if (scroller) settleReveals(scroller);
    expect(across.hasAttribute("data-reveal")).toBe(false);
    expect(below.hasAttribute("data-reveal")).toBe(true);
    expect(observerOf(below).observed.has(across)).toBe(false);
  });

  it("settles on a resize of the screen scroller", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const scroller = tile.closest("[data-screen-scroller]");
    if (!scroller) throw new Error("no screen scroller");
    // The window grows: the tile now shows 50 px above the new fold.
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(box(0, 650));
    FakeResizeObserver.resize(scroller);
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("forgets a removed tile: its cleanup unobserves it, and the last one ends the watch", () => {
    const tile = screenWithTile(600);
    const cleanup = revealBelowFold(tile);
    const observer = observerOf(tile);
    const scroller = tile.closest("[data-screen-scroller]");
    tile.remove();
    cleanup?.();
    expect(observer.observed.size).toBe(0);
    expect(observer.disconnected).toBe(true);
    expect([...FakeResizeObserver.all].some((o) => scroller && o.observed.has(scroller))).toBe(
      false,
    );
  });

  it("settles when scroll memory reports a restore on the scroller", () => {
    const tile = screenWithTile(600);
    revealBelowFold(tile);
    const scroller = tile.closest("[data-screen-scroller]");
    if (!scroller) throw new Error("no screen scroller");
    // Back put the tile across the fold.
    drawAt(tile, FOLD - 100);
    scroller.dispatchEvent(new Event(SCROLL_RESTORED));
    expect(tile.hasAttribute("data-reveal")).toBe(false);
  });

  it("stops listening for restores once the scroller's last tile is gone", () => {
    const tile = screenWithTile(600);
    const scroller = tile.closest("[data-screen-scroller]");
    if (!scroller) throw new Error("no screen scroller");
    const added = vi.spyOn(scroller, "addEventListener");
    const removed = vi.spyOn(scroller, "removeEventListener");
    const cleanup = revealBelowFold(tile);
    const listener = added.mock.calls.find(([type]) => type === SCROLL_RESTORED)?.[1];
    expect(listener).toBeTypeOf("function");
    cleanup?.();
    expect(removed).toHaveBeenCalledWith(SCROLL_RESTORED, listener);
  });

  it("settleReveals on a scroller with no marked tile does nothing", () => {
    const scroller = document.createElement("div");
    expect(() => {
      settleReveals(scroller);
    }).not.toThrow();
  });
});
