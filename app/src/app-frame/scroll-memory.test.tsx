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
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const ROW = 100;
const VIEW = 100;

/** Makes `element` clamp its offset to its content, as a browser's scroller does. */
function clampLikeABrowser(element: HTMLElement | null) {
  if (!element || Object.hasOwn(element, "scrollTop")) return;
  let top = 0;
  const max = () => Math.max(0, element.children.length * ROW - VIEW);
  Object.defineProperties(element, {
    clientHeight: { configurable: true, get: () => VIEW },
    scrollHeight: { configurable: true, get: () => element.children.length * ROW },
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
