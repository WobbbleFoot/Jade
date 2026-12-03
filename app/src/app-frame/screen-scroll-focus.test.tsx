/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Screen change", Scroll; §4 focus): Back and Forward bring a
 * screen back where it was scrolled, a new visit starts at the top, and focus follows the user
 * to the new screen's heading unless it was in the frame's own chrome (the sidebar). Run once
 * with a fake View Transitions API and once without it (the plain swap).
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

/** A screen with a field that takes focus as it mounts, before the screen change ends. */
function SearchScreen() {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);
  return (
    <div data-screen-scroller="">
      <input ref={field} aria-label="Search field" />
    </div>
  );
}

const registry: ScreenRegistry = {
  today: ({ onOpenDeck, onOpenStats, onBrowse }) => (
    <div data-screen-scroller="">
      <h1>Today screen</h1>
      <button
        type="button"
        onClick={() => {
          onOpenDeck(7);
        }}
      >
        Open deck
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenStats(7);
        }}
      >
        Open statistics
      </button>
      <button
        type="button"
        onClick={() => {
          onBrowse("deck:current");
        }}
      >
        Find cards
      </button>
    </div>
  ),
  browse: () => <SearchScreen />,
  decks: () => (
    <div data-screen-scroller="">
      <h1>Decks screen</h1>
    </div>
  ),
  deck: () => (
    <div data-screen-scroller="">
      <h1>Deck screen</h1>
    </div>
  ),
  // Tab panels that keep inactive tabs mounted hide them: their headings are not the page's.
  stats: () => (
    <div data-screen-scroller="">
      <div hidden>
        <h1>Hidden tab</h1>
      </div>
      <div inert>
        <h1>Inert tab</h1>
      </div>
      <h1>Statistics screen</h1>
    </div>
  ),
};

let uninstall: (() => void) | undefined;

function installFakeApi() {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      const done = Promise.resolve(update());
      return { skipTransition: () => undefined, finished: done, ready: done };
    },
  });
}

afterEach(() => {
  uninstall?.();
  Reflect.deleteProperty(document, "startViewTransition");
});

function renderFrame() {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={registry}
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

describe.each([
  ["with the View Transitions API", installFakeApi],
  ["without the View Transitions API", () => undefined],
])("screen changes %s", (_label, setup) => {
  beforeEach(() => {
    setup();
  });

  it("Back restores the scroll position the screen was left at", async () => {
    const user = userEvent.setup();
    const bus = renderFrame();
    await heading("Today screen");
    scroller().scrollTop = 120;
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    scroller().scrollTop = 40;
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await heading("Today screen");
    await waitFor(() => {
      expect(scroller().scrollTop).toBe(120);
    });
    await act(async () => {
      bus.dispatch("goForward", "menu");
      await Promise.resolve();
    });
    await heading("Decks screen");
    await waitFor(() => {
      expect(scroller().scrollTop).toBe(40);
    });
  });

  it("a new visit to a screen starts at the top", async () => {
    const user = userEvent.setup();
    renderFrame();
    await heading("Today screen");
    scroller().scrollTop = 120;
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await heading("Decks screen");
    await user.click(screen.getByRole("treeitem", { name: "Today" }));
    await heading("Today screen");
    // Past the longest wait for readiness: nothing restores a position later.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(scroller().scrollTop).toBe(0);
  });

  it("a button inside the screen that navigates moves focus to the new screen's heading", async () => {
    const user = userEvent.setup();
    renderFrame();
    await heading("Today screen");
    await user.click(screen.getByRole("button", { name: "Open deck" }));
    const h1 = await heading("Deck screen");
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
    expect(h1).toHaveAttribute("tabindex", "-1");
  });

  it("focus skips headings in hidden or inert parts of the new screen", async () => {
    const user = userEvent.setup();
    renderFrame();
    await heading("Today screen");
    await user.click(screen.getByRole("button", { name: "Open statistics" }));
    const h1 = await heading("Statistics screen");
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
  });

  it("a sidebar item keeps focus on the sidebar item", async () => {
    const user = userEvent.setup();
    renderFrame();
    await heading("Today screen");
    const item = screen.getByRole("treeitem", { name: "Decks" });
    await user.click(item);
    await heading("Decks screen");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(document.activeElement).toBe(item);
  });

  it("reveals bug: a field in the new screen that has focus before the change ends keeps it", async () => {
    const user = userEvent.setup();
    renderFrame();
    await heading("Today screen");
    await user.click(screen.getByRole("button", { name: "Find cards" }));
    const field = await screen.findByRole("textbox", { name: "Search field" });
    // Past the hold: the screen change has ended.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(document.activeElement).toBe(field);
  });

  it("reveals bug: focus left on nothing by the change (a palette whose opener is gone) goes to the heading", async () => {
    const bus = renderFrame();
    await heading("Today screen");
    // A control outside the page, like the palette's list, has focus as the navigation starts;
    // closing returns focus to an element the swap removed, so it falls to <body>.
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    await act(async () => {
      bus.dispatch("goDecks", "menu");
      outside.remove();
      await Promise.resolve();
    });
    const h1 = await heading("Decks screen");
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
  });
});
