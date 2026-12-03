/**
 * AW-MOTION review r1 (DESIGN_SYSTEM §2.5 "Screen change", Scroll): Back restores the position a
 * screen was left at even when its content arrives after the screen is ready, stops trying once
 * the user takes over, and never puts one tab's position into another tab's scroller.
 *
 * jsdom has no layout, so the scrollers here clamp `scrollTop` the way a browser does: each child
 * is 100 px tall in a 100 px viewport.
 */
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, useSyncExternalStore } from "react";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { createScrollMemory } from "./scroll-memory";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const ROW = 100;
const VIEW = 100;

/** A child's height, when it isn't `ROW` (it grew without a DOM change: an image, a reflow). */
const heights = new WeakMap<Element, number>();
const contentOf = (element: HTMLElement) =>
  Array.from(element.children).reduce((sum, child) => sum + (heights.get(child) ?? ROW), 0);

/** Makes `element` clamp its offset to its content, as a browser's scroller does. */
function clampLikeABrowser(element: HTMLElement | null) {
  if (!element || Object.hasOwn(element, "scrollTop")) return;
  let top = 0;
  const max = () => Math.max(0, contentOf(element) - VIEW);
  Object.defineProperties(element, {
    clientHeight: { configurable: true, get: () => VIEW },
    scrollHeight: { configurable: true, get: () => contentOf(element) },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(Math.max(0, value), max());
      },
    },
  });
}

// The Today screen's data: how many rows it has loaded.
let rows = 10;
const listeners = new Set<() => void>();
function loadRows(count: number) {
  rows = count;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function Rows({ name, count }: { name: string; count: number }) {
  return (
    <div data-screen-scroller={name} ref={clampLikeABrowser}>
      {Array.from({ length: count }, (_, i) => (
        <p key={i}>Row {i}</p>
      ))}
    </div>
  );
}

function SlowToday() {
  const count = useSyncExternalStore(subscribe, () => rows);
  return (
    <>
      <h1>Today screen</h1>
      <Rows name="" count={count} />
    </>
  );
}

/** A screen with a scroller per tab that comes back on its first tab, as Settings does. */
function TabbedToday() {
  const [tab, setTab] = useState("a");
  return (
    <>
      <h1>Today screen</h1>
      <button
        type="button"
        onClick={() => {
          setTab("b");
        }}
      >
        Tab B
      </button>
      {tab === "a" ? <Rows key="a" name="a" count={10} /> : <Rows key="b" name="b" count={10} />}
    </>
  );
}

const decks = () => (
  <div data-screen-scroller="">
    <h1>Decks screen</h1>
  </div>
);

/** Decks with rows that load late, like `SlowToday`. */
function SlowDecks() {
  const count = useSyncExternalStore(subscribe, () => rows);
  return (
    <>
      <h1>Decks screen</h1>
      <Rows name="" count={count} />
    </>
  );
}

const plainToday = () => (
  <div data-screen-scroller="">
    <h1>Today screen</h1>
  </div>
);
const browse = () => (
  <div data-screen-scroller="">
    <h1>Browse screen</h1>
  </div>
);

let uninstall: (() => void) | undefined;

beforeEach(() => {
  loadRows(10);
});

afterEach(() => {
  uninstall?.();
});

function renderFrame(screens: ScreenRegistry) {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={screens}
        overlays={{}}
        insightsEnabled={false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return bus;
}

const scroller = () => {
  const el = document.querySelector<HTMLElement>("main [data-screen-scroller]");
  if (!el) throw new Error("no screen scroller");
  return el;
};

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

/** Past the longest wait for readiness: the screen change's own restore has run. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
  });

/** Leaves Today scrolled to `top` for Decks, lets Today's data shrink to `loaded`, comes Back. */
async function leaveAndComeBack(bus: CommandBus, top: number, loaded: number) {
  const user = userEvent.setup();
  await heading("Today screen");
  scroller().scrollTop = top;
  expect(scroller().scrollTop).toBe(top);
  await user.click(screen.getByRole("treeitem", { name: "Decks" }));
  await heading("Decks screen");
  loadRows(loaded);
  await act(async () => {
    bus.dispatch("goBack", "menu");
    await Promise.resolve();
  });
  await heading("Today screen");
  await settle();
}

describe("scroll memory", () => {
  it("lands on the saved offset when the content grows after the screen is ready", async () => {
    const bus = renderFrame({ today: SlowToday, decks });
    await leaveAndComeBack(bus, 600, 0);
    // The data is still loading: nothing to scroll yet.
    expect(scroller().scrollTop).toBe(0);

    act(() => {
      loadRows(10);
    });
    await settle();
    expect(scroller().scrollTop).toBe(600);
  });

  it("stops trying once the user scrolls", async () => {
    const bus = renderFrame({ today: SlowToday, decks });
    await leaveAndComeBack(bus, 600, 3);
    expect(scroller().scrollTop).toBe(200);

    // A scroll the restore didn't cause (a scrollbar drag has no wheel or key).
    scroller().scrollTop = 100;
    fireEvent.scroll(scroller());
    act(() => {
      loadRows(10);
    });
    await settle();
    expect(scroller().scrollTop).toBe(100);
  });

  it("stops trying once the user turns the wheel over the page", async () => {
    const bus = renderFrame({ today: SlowToday, decks });
    await leaveAndComeBack(bus, 600, 3);
    expect(scroller().scrollTop).toBe(200);

    fireEvent.wheel(scroller());
    act(() => {
      loadRows(10);
    });
    await settle();
    expect(scroller().scrollTop).toBe(200);
  });

  it("keeps the saved offset when the page is left while its restore still waits for content", async () => {
    const user = userEvent.setup();
    const bus = renderFrame({ today: SlowToday, decks });
    await leaveAndComeBack(bus, 600, 3);
    // Clamped: the restore waits for the rest of the rows.
    expect(scroller().scrollTop).toBe(200);

    // Left before the rows came: 200 is where the content stopped, not where the user was.
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await heading("Today screen");
    act(() => {
      loadRows(10);
    });
    await settle();
    expect(scroller().scrollTop).toBe(600);
  });

  it("keeps the saved offset when Back is pressed again before the restore reached it", async () => {
    const user = userEvent.setup();
    const bus = renderFrame({ today: plainToday, decks: SlowDecks, browse });
    await heading("Today screen");
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    scroller().scrollTop = 600;
    await user.click(screen.getByRole("treeitem", { name: "Browse" }));
    await heading("Browse screen");
    loadRows(3);
    // Focus on nothing (as after the menu's Back): the screen change sends it to the heading.
    act(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await heading("Decks screen");
    await settle();
    expect(scroller().scrollTop).toBe(200);

    // Back again with the keyboard, from the page (focus went to its heading): a key isn't a scroll.
    expect(document.activeElement).toBe(await heading("Decks screen"));
    await user.keyboard("{Control>}[[{/Control}");
    await heading("Today screen");
    loadRows(10);
    await act(async () => {
      bus.dispatch("goForward", "menu");
      await Promise.resolve();
    });
    await heading("Decks screen");
    await settle();
    expect(scroller().scrollTop).toBe(600);
  });

  it("saves where the user scrolled to once they took over a restore", async () => {
    const bus = renderFrame({ today: SlowToday, decks });
    await leaveAndComeBack(bus, 600, 3);
    expect(scroller().scrollTop).toBe(200);
    scroller().scrollTop = 100;
    fireEvent.scroll(scroller());

    const user = userEvent.setup();
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    loadRows(10);
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await heading("Today screen");
    await settle();
    expect(scroller().scrollTop).toBe(100);
  });

  it("doesn't put one tab's position into another tab's scroller", async () => {
    const user = userEvent.setup();
    const bus = renderFrame({ today: TabbedToday, decks });
    await heading("Today screen");
    await user.click(screen.getByRole("button", { name: "Tab B" }));
    scroller().scrollTop = 200;
    expect(scroller().dataset["screenScroller"]).toBe("b");
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await heading("Today screen");
    await settle();
    // Today came Back on its first tab: tab B's 200 isn't its position.
    expect(scroller().dataset["screenScroller"]).toBe("a");
    expect(scroller().scrollTop).toBe(0);
  });
});

/** A page holding a screen scroller with `count` rows, clamped as a browser does. */
function page(count: number): { page: HTMLElement; scroller: HTMLElement } {
  const root = document.createElement("main");
  const scroller = document.createElement("div");
  scroller.dataset["screenScroller"] = "";
  for (let i = 0; i < count; i += 1) scroller.append(document.createElement("p"));
  clampLikeABrowser(scroller);
  root.append(scroller);
  document.body.append(root);
  return { page: root, scroller };
}

/** Lets the MutationObserver's records arrive. */
const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Reports resizes only for what it was asked to observe, as the browser's does. */
class FakeResizeObserver {
  static all = new Set<FakeResizeObserver>();
  readonly observed = new Set<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {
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
    for (const observer of FakeResizeObserver.all)
      if (observer.observed.has(target)) observer.callback([], observer);
  }
}

describe("createScrollMemory", () => {
  afterEach(() => {
    document.body.replaceChildren();
    FakeResizeObserver.all.clear();
    vi.unstubAllGlobals();
  });

  it("keeps the saved offset when the entry is left before its restore started", () => {
    const memory = createScrollMemory(10);
    const left = page(10);
    left.scroller.scrollTop = 600;
    memory.save(1, left.page);

    // Back to entry 1, and Back again before its restore ran (a superseded change runs no
    // `after`): the screen is there, at the top, its rows not loaded yet.
    const fresh = page(0);
    memory.save(1, fresh.page);

    const back = page(10);
    memory.restore(1, back.page);
    expect(back.scroller.scrollTop).toBe(600);
  });

  it("follows a row that grows after it was added", async () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const memory = createScrollMemory(10);
    const left = page(10);
    left.scroller.scrollTop = 600;
    memory.save(1, left.page);

    const back = page(3);
    memory.restore(1, back.page);
    expect(back.scroller.scrollTop).toBe(200);

    // A row arrives empty (its image or text not laid out yet) and grows with no DOM change.
    const late = document.createElement("p");
    heights.set(late, 0);
    back.scroller.append(late);
    await mutationsDelivered();
    expect(back.scroller.scrollTop).toBe(200);

    heights.set(late, 500);
    FakeResizeObserver.resize(late);
    expect(back.scroller.scrollTop).toBe(600);
  });
});
