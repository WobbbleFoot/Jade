import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { useEffect } from "react";
import { toast } from "../design/primitives/Toast";
import { APP_NAME } from "../config/brand";
import { renderThemed } from "../design/testing";
import type { Platform } from "../design/theme";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage, SIDEBAR_COLLAPSED_KEY } from "./AppFrame";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { RECENTS_KEY } from "./palette-model";
import type { Route } from "./navigation";
import { CommandBusContext } from "./useActionHandlers";
import shipped from "../platform/features.json";

// The build's feature switches (V1-HIDE-b): the shipped values unless a test turns one on.
const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../platform/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform/features")>()),
  featureEnabled: (feature: "sync" | "plugins") => flags[feature],
}));
beforeEach(() => {
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});

function memoryStorage(): FrameStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

let bus: CommandBus;
let uninstall: () => void;

/** Feature screens stay out of frame tests: an empty registry renders the placeholders. */
function renderFrame(
  storage = memoryStorage(),
  screens: ScreenRegistry = {},
  overlays: OverlayRegistry = {},
  initialRoute?: Route,
  platform: Platform = "linux",
) {
  bus = createCommandBus();
  // The browser mock has no native menu: the keyboard layer handles every shortcut.
  uninstall = installKeyboardShortcuts(bus, window, { platform, nativeMenu: false });
  const result = renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform={platform}
        tauri={false}
        storage={storage}
        screens={screens}
        overlays={overlays}
        initialRoute={initialRoute}
      />
    </CommandBusContext>,
    { platform },
  );
  return { ...result, storage };
}

afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const title = () => screen.getByRole("heading", { level: 1 });
/** Waits for the route to change rather than for a fixed tick (robust under load). */
const routeIs = (name: string) =>
  waitFor(() => {
    expect(title()).toHaveTextContent(name);
  });

describe("AppFrame page tint (DESIGN_SYSTEM §2.1)", () => {
  it("draws one still tint layer behind the frame, outside main, and nothing opaque over it", () => {
    renderFrame();
    const frame = document.querySelector("[data-app-frame]");
    const tints = document.querySelectorAll("[data-page-tint]");
    expect(tints).toHaveLength(1);
    const tint = tints[0];
    expect(tint?.parentElement).toBe(frame);
    expect(tint).toHaveAttribute("aria-hidden", "true");
    expect(tint).toHaveClass("bg-page-tint");
    expect(tint).toBeEmptyDOMElement();
    const main = screen.getByRole("main", { name: "Today" });
    expect(main.contains(tint ?? null)).toBe(false);
    // The frame paints the page colour once; the column around main adds no fill of its own.
    expect(frame).toHaveClass("bg-window");
    expect(main.parentElement).not.toHaveClass("bg-content");
    expect(main.parentElement).not.toHaveClass("bg-window");
  });
});

describe("AppFrame navigation (DESIGN_SYSTEM §4)", () => {
  it("navigates from the sidebar and goes back/forward from toolbar and keyboard", async () => {
    const user = userEvent.setup();
    renderFrame();
    expect(title()).toHaveTextContent("Today");
    expect(screen.getByRole("main", { name: "Today" })).toBeInTheDocument();
    const back = screen.getByRole("button", { name: "Back" });
    expect(back).toBeDisabled();

    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await routeIs("Decks");
    await user.click(screen.getByRole("treeitem", { name: "Statistics" }));
    await routeIs("Statistics");
    expect(screen.getByRole("main", { name: "Statistics" })).toBeInTheDocument();

    await waitFor(() => {
      expect(back).toBeEnabled();
    });
    await user.click(back);
    await routeIs("Decks");
    // Ctrl+[ / Ctrl+] (⌘[ / ⌘] on macOS).
    await user.keyboard("{Control>}[[{/Control}");
    await routeIs("Today");
    await user.keyboard("{Control>}]{/Control}");
    await routeIs("Decks");
    expect(screen.getByRole("treeitem", { name: "Decks" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("dispatches the menu actions the frame owns from any source", () => {
    renderFrame();
    act(() => {
      bus.dispatch("goDecks", "menu");
    });
    expect(title()).toHaveTextContent("Decks");
    act(() => {
      bus.dispatch("studyNow", "menu");
    });
    expect(title()).toHaveTextContent("Study");
    act(() => {
      bus.dispatch("goBack", "menu");
    });
    expect(title()).toHaveTextContent("Decks");
    // Statistics opens in the main window (A-Q24), from the Window menu too.
    act(() => {
      bus.dispatch("openStats", "menu");
    });
    expect(title()).toHaveTextContent("Statistics");
  });

  it("leaves About to its window: no in-app About page (A-Q8)", () => {
    renderFrame();
    expect(bus.handles("about")).toBe(false);
    expect(screen.queryByText(/About/)).not.toBeInTheDocument();
  });

  it("opens Browse inside the main window (A-Q24), not as a new window", () => {
    renderFrame();
    act(() => {
      bus.dispatch("openBrowse", "keyboard");
    });
    expect(title()).toHaveTextContent("Browse");
  });

  it("toggles the sidebar with its shortcut and remembers it", async () => {
    const user = userEvent.setup();
    const { storage } = renderFrame();
    const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    // Ctrl+Alt+S off macOS (⌘⌃S on macOS).
    await user.keyboard("{Control>}{Alt>}s{/Alt}{/Control}");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("false");
  });

  describe("narrow window", () => {
    const listeners = new Set<() => void>();
    let narrow = true;
    const setNarrow = (value: boolean) => {
      narrow = value;
      act(() => {
        for (const listener of listeners) listener();
      });
    };
    beforeEach(() => {
      listeners.clear();
      narrow = true;
      vi.stubGlobal("matchMedia", () => ({
        get matches() {
          return narrow;
        },
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("folds the sidebar away, opens it from the toggle, and restores the saved state when widened", async () => {
      const user = userEvent.setup();
      const { storage } = renderFrame();
      const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      // A peek in a narrow window is not the saved choice.
      expect(storage.data.has(SIDEBAR_COLLAPSED_KEY)).toBe(false);
      setNarrow(false);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      setNarrow(true);
      expect(toggle).toHaveAttribute("aria-pressed", "false");
    });

    it("tells the page whether the frame has seen the narrow window (a test contract)", () => {
      const { container } = renderFrame();
      const frame = container.querySelector("[data-app-frame]");
      expect(frame).toHaveAttribute("data-narrow", "true");
      setNarrow(false);
      expect(frame).toHaveAttribute("data-narrow", "false");
      setNarrow(true);
      expect(frame).toHaveAttribute("data-narrow", "true");
    });

    // SIDEBAR-FOLD: the pane's place in the layout is the stylesheet's (`fold:` / `max-fold:`), so it
    // folds in the same layout as the resize; script state only says which of the four cases holds.
    it("leaves the fold to the stylesheet: the saved choice for wide, the peek for narrow", async () => {
      const user = userEvent.setup();
      const { container } = renderFrame();
      const pane = () => container.querySelector("[data-pane=fixed]");
      const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
      // Narrow, sidebar kept for wide windows: folded below `fold` only.
      expect(pane()).not.toHaveAttribute("hidden");
      expect(pane()).toHaveClass("max-fold:hidden");
      // The peek: shown at both widths.
      await user.click(toggle);
      expect(pane()).not.toHaveClass("max-fold:hidden");
      expect(pane()).not.toHaveClass("fold:hidden");
      // Wide, hidden by choice: hidden at both widths.
      setNarrow(false);
      await user.click(toggle);
      expect(pane()).toHaveAttribute("hidden");
      // Narrow again, peek open over a hidden choice: hidden from `fold` up, so widening restores
      // the choice in the same layout.
      setNarrow(true);
      await user.click(toggle);
      expect(pane()).not.toHaveAttribute("hidden");
      expect(pane()).toHaveClass("fold:hidden");
    });

    // Between a resize across the fold and its change event (~50 ms) the frame still thinks the
    // window is wide; a toggle then must open the peek, not overwrite the wide window's choice.
    it("never saves the wide choice from a toggle made before the narrow event arrives", async () => {
      const user = userEvent.setup();
      narrow = false;
      const { storage } = renderFrame();
      const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
      narrow = true; // the window is narrow now; its change event has not fired yet
      await user.click(toggle);
      expect(storage.data.has(SIDEBAR_COLLAPSED_KEY)).toBe(false);
      setNarrow(true);
      setNarrow(false);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
    });

    it("pads the macOS title bar where the sidebar is folded, by the same rule", () => {
      bus = createCommandBus();
      uninstall = installKeyboardShortcuts(bus, window, { platform: "mac", nativeMenu: false });
      renderThemed(
        <CommandBusContext value={bus}>
          <AppFrame platform="mac" tauri storage={memoryStorage()} screens={{}} overlays={{}} />
        </CommandBusContext>,
        { platform: "mac" },
      );
      // Narrow, sidebar kept for wide windows: the traffic lights need room below `fold` only.
      const leading = screen.getByRole("button", { name: "Toggle Sidebar" }).parentElement;
      expect(leading).toHaveClass("max-fold:ps-16");
      expect(leading).not.toHaveClass("ps-16");
    });

    it("closes the peeking sidebar after a choice", async () => {
      const user = userEvent.setup();
      renderFrame();
      await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
      await user.click(screen.getByRole("treeitem", { name: "Decks" }));
      expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });
  });

  it("says when a toolbar action has no handler yet (a build that ships sync)", async () => {
    flags.sync = true;
    const user = userEvent.setup();
    renderFrame();
    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect(await screen.findAllByText("Sync isn’t available here.")).not.toHaveLength(0);
  });

  it("has no Sync button in a build without sync (v1, A-V1-NO-SYNC-PLUGINS)", () => {
    renderFrame();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
  });

  it("lets a mounted screen override a frame action and restores it on unmount", () => {
    renderFrame();
    const screenHandler = vi.fn();
    const unregister = bus.register("goDecks", screenHandler);
    act(() => {
      bus.dispatch("goDecks", "keyboard");
    });
    expect(screenHandler).toHaveBeenCalledOnce();
    expect(title()).toHaveTextContent("Today");
    unregister();
    act(() => {
      bus.dispatch("goDecks", "keyboard");
    });
    expect(title()).toHaveTextContent("Decks");
  });
});

describe("command palette (DESIGN_SYSTEM §5.11)", () => {
  const input = () => screen.getByRole("combobox", { name: "Search actions and screens" });
  const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
  const active = () => options().find((option) => option.getAttribute("aria-selected") === "true");

  it("opens with ⌘K, filters, moves with arrows, runs with Enter and remembers recents", async () => {
    const user = userEvent.setup();
    const { storage } = renderFrame();
    const appInfo = vi.fn();
    bus.register("openSettings", appInfo);

    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    expect(screen.getByRole("group", { name: "Go To" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Actions" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
    expect(active()).toHaveTextContent("Today");
    expect(input()).toHaveAttribute("aria-activedescendant", active()?.id);

    await user.keyboard("{ArrowDown}");
    expect(active()).toHaveTextContent("Decks");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(active()).toBe(options().at(-1));

    await user.type(input(), "settings");
    expect(options()[0]).toHaveTextContent("Settings…");
    expect(active()).toHaveTextContent("Settings…");
    expect(options()[0]?.querySelector("kbd")).toHaveTextContent("Ctrl+,");
    await user.keyboard("{Enter}");

    expect(appInfo).toHaveBeenCalledWith({ action: "openSettings", source: "palette" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(storage.data.get(RECENTS_KEY)).toBe(JSON.stringify(["action:openSettings"]));

    // Reopened: the recent action comes first, in its own group.
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    expect(screen.getByRole("group", { name: "Recent" })).toBeInTheDocument();
    expect(options()[0]).toHaveTextContent("Settings…");
  });

  it("navigates to a screen, shows an empty state and closes with Escape or ⌘K", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    await user.type(input(), "zzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("No matches");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    await user.type(input(), "stats");
    await user.click(screen.getByRole("option", { name: "Statistics" }));
    expect(title()).toHaveTextContent("Statistics");
  });

  it("lists only actions something handles, and Find opens it", async () => {
    renderFrame();
    act(() => {
      bus.dispatch("find", "menu");
    });
    await screen.findByRole("dialog");
    const titles = options().map((option) => option.querySelector("span")?.textContent);
    expect(titles).toContain("Toggle Sidebar");
    expect(titles).not.toContain(`About ${APP_NAME}`);
    // No handler for Sync in this window yet, and the palette never lists itself.
    expect(titles.some((text) => text?.startsWith("Sync"))).toBe(false);
    expect(titles.some((text) => text?.startsWith("Command Palette"))).toBe(false);
  });
});

describe("AppFrame screens (FRAME-WIRE-1)", () => {
  function Fake({ name }: { name: string }) {
    return <p>{`fake ${name}`}</p>;
  }
  const exits: (() => void)[] = [];
  const browses: ((search: string) => void)[] = [];
  const params: (string | undefined)[] = [];
  const registry: ScreenRegistry = {
    today: () => <Fake name="today" />,
    study: ({ param, onExit }: ScreenContext) => {
      params.push(param);
      exits.push(onExit);
      return <Fake name="study" />;
    },
    stats: ({ onBrowse }: ScreenContext) => {
      browses.push(onBrowse);
      return <Fake name="stats" />;
    },
    browse: ({ param }: ScreenContext) => <Fake name={`browse ${param ?? ""}`} />,
  };

  it("mounts the feature screen for each route and routes studyNow to Study", async () => {
    const user = userEvent.setup();
    renderFrame(memoryStorage(), registry);
    expect(screen.getByText("fake today")).toBeInTheDocument();
    act(() => {
      bus.dispatch("studyNow", "menu");
    });
    expect(await screen.findByText("fake study")).toBeInTheDocument();
    expect(title()).toHaveTextContent("Study");
    // Study folds the sidebar away (§5.3 Focus layout); open it to see that no row is current.
    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(screen.getByRole("treeitem", { name: "Today" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    // The study screen exits with Back.
    act(() => {
      exits.at(-1)?.();
    });
    expect(await screen.findByText("fake today")).toBeInTheDocument();
  });

  // AW-REF-b: the deck page names its Back link after the screen Back returns to.
  it("tells a screen which screen Back returns to", async () => {
    const froms: (string | undefined)[] = [];
    const opens: ((id: number) => void)[] = [];
    const withDeck: ScreenRegistry = {
      today: ({ onOpenDeck }: ScreenContext) => {
        opens.push(onOpenDeck);
        return <Fake name="today" />;
      },
      deck: ({ from }: ScreenContext) => {
        froms.push(from);
        return <Fake name="deck" />;
      },
    };
    renderFrame(memoryStorage(), withDeck);
    expect(screen.getByText("fake today")).toBeInTheDocument();
    act(() => {
      opens.at(-1)?.(7);
    });
    expect(await screen.findByText("fake deck")).toBeInTheDocument();
    expect(froms.at(-1)).toBe("today");
  });

  it("tells a screen opened first that there is nothing to go back to", () => {
    const froms: (string | undefined)[] = [];
    renderFrame(
      memoryStorage(),
      {
        deck: ({ from }: ScreenContext) => {
          froms.push(from);
          return <Fake name="deck" />;
        },
      },
      {},
      { screen: "deck", param: "7" },
    );
    expect(froms.at(-1)).toBeUndefined();
  });

  it("passes the viewed deck's full name to Study", async () => {
    mockIPC((cmd, args) =>
      cmd === "decks_get" && (args as { id: number }).id === 42
        ? { id: 42, name: "Spanish::Vocabulary" }
        : null,
    );
    renderFrame(memoryStorage(), registry, {}, { screen: "deck", param: "42" });
    act(() => {
      bus.dispatch("studyNow", "menu");
    });
    expect(await screen.findByText("fake study")).toBeInTheDocument();
    expect(params.at(-1)).toBe("Spanish::Vocabulary");
  });

  it("opens Study with no name when no deck is known", async () => {
    mockIPC(() => null);
    renderFrame(memoryStorage(), registry);
    act(() => {
      bus.dispatch("studyNow", "menu");
    });
    expect(await screen.findByText("fake study")).toBeInTheDocument();
    expect(params.at(-1)).toBeUndefined();
  });

  it("opens Browse in this window on a search from Statistics", async () => {
    renderFrame(memoryStorage(), registry);
    act(() => {
      bus.dispatch("openStats", "menu");
    });
    expect(await screen.findByText("fake stats")).toBeInTheDocument();
    act(() => {
      browses.at(-1)?.("deck:French");
    });
    expect(await screen.findByText("fake browse deck:French")).toBeInTheDocument();
    expect(title()).toHaveTextContent("Browse");
  });

  it("falls back to a placeholder for a screen whose module isn't there", () => {
    renderFrame(memoryStorage(), {});
    expect(screen.getByText("Your reviews for today will appear here.")).toBeInTheDocument();
  });

  it("offers Browse in a new window from the palette (A-Q24)", async () => {
    renderFrame(memoryStorage(), registry);
    const openBrowseWindow = vi.fn();
    bus.register("openBrowseWindow", openBrowseWindow);
    act(() => {
      bus.dispatch("commandPalette", "menu");
    });
    const option = await screen.findByRole("option", { name: "Open Browse in New Window" });
    const user = userEvent.setup();
    await user.click(option);
    expect(openBrowseWindow).toHaveBeenCalledOnce();
  });
});

describe("AppFrame wired screens and sheets (FRAME-WIRE-3)", () => {
  function Fake({ name }: { name: string }) {
    return <p>{`fake ${name}`}</p>;
  }
  const opens: ((id: number) => void)[] = [];
  const registry: ScreenRegistry = {
    today: ({ onOpenDeck }: ScreenContext) => {
      opens.push(onOpenDeck);
      return <Fake name="today" />;
    },
    deck: ({ param, onExit }: ScreenContext) => (
      <button type="button" onClick={onExit}>{`fake deck ${param ?? ""}`}</button>
    ),
    notetypes: () => <Fake name="notetypes" />,
    settings: () => <Fake name="settings" />,
  };
  const overlays: OverlayRegistry = {
    import: ({ open }) => (open ? <p>fake import sheet</p> : null),
    export: ({ open }) => (open ? <p>fake export sheet</p> : null),
    cardInfo: ({ open }) => (open ? <p>fake card info</p> : null),
    newFilteredDeck: ({ open, deckId }) =>
      open ? <p>{`fake filtered ${String(deckId)}`}</p> : null,
    customStudy: ({ open, deckId }) =>
      open ? <p>{`fake custom study ${String(deckId)}`}</p> : null,
  };

  it("opens a deck from Today and goes back", async () => {
    renderFrame(memoryStorage(), registry, overlays);
    act(() => {
      opens.at(-1)?.(42);
    });
    const deck = await screen.findByText("fake deck 42");
    expect(screen.getByRole("main", { name: "Deck" })).toBeInTheDocument();
    act(() => {
      deck.click();
    });
    expect(await screen.findByText("fake today")).toBeInTheDocument();
  });

  it("routes note types and settings in the window", async () => {
    renderFrame(memoryStorage(), registry, overlays);
    act(() => {
      bus.dispatch("openNoteTypes", "menu");
    });
    expect(await screen.findByText("fake notetypes")).toBeInTheDocument();
    act(() => {
      bus.dispatch("openSettings", "menu");
    });
    expect(await screen.findByText("fake settings")).toBeInTheDocument();
  });

  it("opens import, export and card info as sheets", async () => {
    renderFrame(memoryStorage(), registry, overlays);
    act(() => {
      bus.dispatch("import", "menu");
    });
    expect(await screen.findByText("fake import sheet")).toBeInTheDocument();
    act(() => {
      bus.dispatch("export", "menu");
    });
    expect(await screen.findByText("fake export sheet")).toBeInTheDocument();
    act(() => {
      bus.dispatch("openCardInfo", "menu");
    });
    expect(await screen.findByText("fake card info")).toBeInTheDocument();
  });

  it("opens the filtered deck sheet, and custom study only on a deck", async () => {
    renderFrame(memoryStorage(), registry, overlays);
    act(() => {
      bus.dispatch("newFilteredDeck", "menu");
    });
    expect(await screen.findByText("fake filtered undefined")).toBeInTheDocument();
    act(() => {
      bus.dispatch("customStudy", "menu");
    });
    expect(screen.queryByText(/fake custom study/)).not.toBeInTheDocument();
    expect(await screen.findAllByText("Open a deck to use Custom Study.")).not.toHaveLength(0);
  });

  it("opens custom study for the current deck", async () => {
    renderFrame(memoryStorage(), registry, overlays);
    act(() => {
      opens.at(-1)?.(42);
    });
    await screen.findByText("fake deck 42");
    act(() => {
      bus.dispatch("customStudy", "menu");
    });
    expect(await screen.findByText("fake custom study 42")).toBeInTheDocument();
  });

  describe("custom study from Study (AW-REF-c3)", () => {
    /** What the Study screen reports it studies (StudyScreen: core's current deck, or none). */
    let reported: number | null = null;
    function ReportingStudy({ onStudyDeck }: ScreenContext) {
      useEffect(() => {
        onStudyDeck?.(Promise.resolve(reported));
      }, [onStudyDeck]);
      return <Fake name="study" />;
    }
    afterEach(() => {
      reported = null;
    });
    const studyFrom = async (initialRoute?: Route) => {
      renderFrame(memoryStorage(), { ...registry, study: ReportingStudy }, overlays, initialRoute);
      act(() => {
        bus.dispatch("studyNow", "menu");
      });
      await screen.findByRole("main", { name: "Study" });
      act(() => {
        bus.dispatch("customStudy", "menu");
      });
    };

    it("opens for the deck being studied", async () => {
      mockIPC((cmd) => (cmd === "decks_get" ? { id: 42, name: "Spanish" } : null));
      reported = 42;
      await studyFrom({ screen: "deck", param: "42" });
      expect(await screen.findByText("fake custom study 42")).toBeInTheDocument();
    });

    it("says to open a deck when no deck is known", async () => {
      mockIPC(() => null);
      await studyFrom();
      expect(await screen.findAllByText("Open a deck to use Custom Study.")).not.toHaveLength(0);
      expect(screen.queryByText(/fake custom study/)).not.toBeInTheDocument();
    });

    it("says to open a deck while studying the whole collection (Study reports none)", async () => {
      mockIPC((cmd) => (cmd === "decks_get" ? { id: 42, name: "Spanish" } : null));
      await studyFrom({ screen: "deck", param: "42" });
      expect(await screen.findAllByText("Open a deck to use Custom Study.")).not.toHaveLength(0);
      expect(screen.queryByText(/fake custom study/)).not.toBeInTheDocument();
    });
  });

  it("leaves the actions unhandled when the modules are missing", () => {
    renderFrame(memoryStorage(), {});
    expect(bus.dispatch("openSettings", "menu")).toBe(false);
    expect(bus.dispatch("import", "menu")).toBe(false);
  });
});

describe("one h1 per page (FRAME-H1)", () => {
  const routes = [
    ["goDecks", "Decks"],
    ["studyNow", "Study"],
    ["openStats", "Statistics"],
    ["goToday", "Today"],
  ] as const;

  it("shows the frame title as a label, not a heading, and keeps one h1 on every screen", () => {
    renderFrame();
    for (const [action, name] of routes) {
      act(() => {
        bus.dispatch(action, "menu");
      });
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(name);
      // The toolbar's title still names the main landmark without being a heading.
      expect(screen.getByRole("main", { name })).toBeInTheDocument();
    }
  });

  it("lets a screen that owns its h1 be the only one", () => {
    const Owner = () => <h1>Good morning</h1>;
    renderFrame(memoryStorage(), { today: Owner });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Good morning");
    expect(screen.getByRole("main", { name: "Today" })).toBeInTheDocument();
  });
});

describe("a quiet toolbar in Study (DESIGN_SYSTEM §5.3 Focus layout, AW-REF-c2)", () => {
  const bar = () => screen.getByRole("toolbar", { name: "Toolbar" });
  const barButtons = () =>
    within(bar())
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
  const FULL_BAR = ["Back", "Forward", "Search", "Add"];

  async function openStudy() {
    act(() => {
      bus.dispatch("studyNow", "program");
    });
    await routeIs("Study");
  }

  it("shows only the sidebar toggle in Study", async () => {
    renderFrame();
    await openStudy();
    expect(barButtons()).toEqual(["Toggle Sidebar"]);
  });

  it("keeps Sync in Study in a build that ships it", async () => {
    flags.sync = true;
    renderFrame();
    await openStudy();
    expect(barButtons()).toEqual(["Toggle Sidebar", "Sync"]);
  });

  it("keeps the Windows menu in Study on Windows", async () => {
    renderFrame(memoryStorage(), {}, {}, undefined, "win");
    await openStudy();
    expect(barButtons()).toEqual(["Menu", "Toggle Sidebar"]);
  });

  it("keeps the title in the DOM, visually hidden, so main is still named Study", async () => {
    renderFrame();
    await openStudy();
    const main = screen.getByRole("main", { name: "Study" });
    const label = document.getElementById(main.getAttribute("aria-labelledby") ?? "");
    expect(label).toHaveClass("sr-only");
    expect(label).toHaveTextContent("Study");
  });

  it("keeps the bar's height", async () => {
    renderFrame();
    await openStudy();
    expect(bar()).toHaveClass("min-h-12");
  });

  it("brings everything back on leaving Study", async () => {
    renderFrame();
    expect(barButtons()).toEqual(["Toggle Sidebar", ...FULL_BAR]);
    await openStudy();
    act(() => {
      bus.dispatch("goToday", "program");
    });
    await routeIs("Today");
    expect(barButtons()).toEqual(["Toggle Sidebar", ...FULL_BAR]);
    const main = screen.getByRole("main", { name: "Today" });
    const label = document.getElementById(main.getAttribute("aria-labelledby") ?? "");
    expect(label).not.toHaveClass("sr-only");
  });

  it("still runs Back, Search and Add by their shortcuts in Study", async () => {
    const user = userEvent.setup();
    renderFrame();
    const add = vi.fn();
    bus.register("openAdd", add);
    await openStudy();

    await user.keyboard("{Control>}n{/Control}");
    expect(add).toHaveBeenCalledWith({ action: "openAdd", source: "keyboard" });

    await user.keyboard("{Control>}f{/Control}");
    expect(await screen.findByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.keyboard("{Control>}[[{/Control}");
    await routeIs("Today");
  });

  it("still runs Forward by its shortcut in Study", async () => {
    const user = userEvent.setup();
    renderFrame();
    await openStudy();
    act(() => {
      bus.dispatch("goDecks", "program");
    });
    await routeIs("Decks");
    await user.keyboard("{Control>}[[{/Control}");
    await routeIs("Study");
    expect(screen.queryByRole("button", { name: "Forward" })).toBeNull();
    await user.keyboard("{Control>}]{/Control}");
    await routeIs("Decks");
  });
});
