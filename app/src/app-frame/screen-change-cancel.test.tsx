/**
 * AW-MOTION review r2 (DESIGN_SYSTEM §2.5 "Screen change"; §4 focus): a change that is cancelled
 * after an earlier one has committed. The earlier change's screen stays on show, so its `after`
 * (scroll restore, focus to the heading) still runs, once, and a wait for the heading it already
 * started goes on. Also: the history a cancelled change leaves, an unmount during the hold, and
 * (without the API) two navigations in one tick, where the second commit finds the DOM unrendered.
 *
 * The app's own screens have code to fetch, so the old screen holds while it loads
 * (`preloadScreen`, faked here); the browser calls a transition's update callback on a later frame.
 * Today can be held loading (`gate`): it suspends, so its change waits for it within the hold.
 *
 * Time is the test's (FLAKE-UNDER-LOAD): the hold is wall-clock time (`setTimeout`,
 * `performance.now`), so on a loaded machine one slow step (a click, a render) could outlast it and
 * a second action meant to land inside the hold would land after it. Both are faked here, so the
 * hold ends only when `wait` moves the clock; `findBy…`/`waitFor` poll on the real `setInterval`.
 */ import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use, useEffect, useState } from "react";
import { renderThemed } from "../design/testing";
import type { MenuAction } from "../ipc/bindings";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import type { Route, ScreenId } from "./navigation";
import { SCREEN_HOLD_MS } from "./screen-transition";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const app = vi.hoisted(() => {
  /** The app's screens, as the frame finds them (filled below). */
  const screens: Record<string, unknown> = {};
  /** Screens whose code is still loading: their preload never settles. */
  const loading = new Set<string>();
  return { screens, loading };
});

vi.mock(import("./screens"), async (importOriginal) => ({
  ...(await importOriginal()),
  DEFAULT_SCREENS: app.screens as ScreenRegistry,
  preloadScreen: (id: ScreenId) =>
    app.loading.has(id) ? new Promise<boolean>(() => undefined) : Promise.resolve(true),
}));

/** While set, Today is still loading (it suspends until the promise settles). */
let gate: Promise<void> | null = null;

function TodayScreen() {
  if (gate) use(gate);
  return (
    <div data-screen-scroller="">
      <h1>Today screen</h1>
    </div>
  );
}

const registry: ScreenRegistry = {
  today: () => <TodayScreen />,
  decks: () => (
    <div data-screen-scroller="">
      <h1>Decks screen</h1>
    </div>
  ),
  browse: () => (
    <div data-screen-scroller="">
      <p>Browse screen</p>
    </div>
  ),
  insights: () => (
    <div data-screen-scroller="">
      <h1>Insights screen</h1>
    </div>
  ),
};
Object.assign(app.screens, registry);

let uninstall: (() => void) | undefined;
/** How many view transitions the fake API has started. */
let started = 0;

/** As the browser does: the update callback runs on a later frame, a skipped one's too. */
function installFakeApi() {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      started += 1;
      const done = new Promise<void>((resolve) => {
        setTimeout(() => {
          void Promise.resolve(update()).then(resolve);
        }, 0);
      });
      return { skipTransition: () => undefined, finished: done, ready: done };
    },
  });
}

/** The clocks the hold reads, faked so it ends only when a test moves them. */
const TIME: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: ["setTimeout", "clearTimeout", "performance"],
};

beforeEach(() => {
  app.loading.clear();
  gate = null;
  started = 0;
});

afterEach(() => {
  // Before anything else, so a failed test never leaves the next one on a fake clock.
  vi.useRealTimers();
  vi.unstubAllGlobals();
  uninstall?.();
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.removeAttribute("data-nav");
  document.documentElement.removeAttribute("data-screen-kind");
});

/** Switches Insights on or off in the frame on show (the setting changed while it runs). */
let setInsights: (enabled: boolean) => void = () => undefined;

function Frame({
  initialRoute,
  insightsEnabled,
}: {
  initialRoute?: Route | undefined;
  insightsEnabled: boolean;
}) {
  const [enabled, setEnabled] = useState(insightsEnabled);
  useEffect(() => {
    setInsights = setEnabled;
  }, []);
  return (
    <AppFrame
      platform="linux"
      tauri={false}
      storage={null}
      overlays={{}}
      initialRoute={initialRoute}
      insightsEnabled={enabled}
    />
  );
}

function renderFrame(options: { initialRoute?: Route; insightsEnabled?: boolean } = {}) {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  const view = renderThemed(
    <CommandBusContext value={bus}>
      <Frame
        initialRoute={options.initialRoute}
        insightsEnabled={options.insightsEnabled ?? false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return { bus, view };
}

/**
 * Waits for Today, the first screen, on the real clock; from then on the clock is the test's: the
 * hold (and every timer the frame starts) moves only with `wait`.
 */
async function todayOnShow() {
  await screen.findByRole("heading", { level: 1, name: "Today screen" });
  vi.useFakeTimers(TIME);
  // Testing Library drains a user action and polls `waitFor` on the fake clock only when it sees
  // Jest's timers; this is the one call it makes.
  vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
}

/** Moves the test's clock `ms` on, running what falls due (the hold, the browser's frame). */
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const press = (bus: CommandBus, action: MenuAction) =>
  act(async () => {
    bus.dispatch(action, "menu");
    await Promise.resolve();
  });

const heading = () => screen.getByRole("heading", { level: 1 });

const scroller = () => {
  const el = document.querySelector<HTMLElement>("main [data-screen-scroller]");
  if (!el) throw new Error("no screen scroller");
  return el;
};

/** Holds Today loading; returns how to let it finish. */
function holdToday(): () => Promise<void> {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  gate = held;
  return () =>
    act(async () => {
      release();
      await held;
    });
}

/**
 * Today scrolled to 120 → Decks (finished), focus on nothing. Then Back (the change to Today, A)
 * commits and waits for Today, which is still loading.
 */
async function backToLoadingToday(bus: CommandBus): Promise<() => Promise<void>> {
  await todayOnShow();
  scroller().scrollTop = 120;
  await press(bus, "goDecks");
  await wait(SCREEN_HOLD_MS + 20);
  expect(heading()).toHaveTextContent("Decks screen");
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const release = holdToday();
  await press(bus, "goBack");
  // A frame: the update callback has run and swapped in Today, which is loading.
  await wait(10);
  expect(screen.queryByText("Decks screen")).not.toBeInTheDocument();
  return release;
}

/** Today is on show at the scroll it was left at, and focus, which was nowhere, is on its h1. */
async function expectTodayRestored() {
  const today = await screen.findByRole("heading", { level: 1, name: "Today screen" });
  await waitFor(() => {
    expect(scroller().scrollTop).toBe(120);
  });
  await waitFor(() => {
    expect(document.activeElement).toBe(today);
  });
}

describe("a change cancelled after an earlier one has committed (with the View Transitions API)", () => {
  beforeEach(() => {
    installFakeApi();
  });

  it("reveals bug: Forward then Back while Back's change waits keeps that change's scroll and focus", async () => {
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    // B: Forward to Decks, whose code is loading; then Back cancels it.
    app.loading.add("decks");
    await press(bus, "goForward");
    await press(bus, "goBack");
    await release();
    await wait(SCREEN_HOLD_MS + 20);
    await expectTodayRestored();
  });

  it("reveals bug: Go › Today while a change to Browse waits keeps the on-show change's scroll and focus", async () => {
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    app.loading.add("browse");
    await press(bus, "openBrowse");
    await press(bus, "goToday");
    await release();
    await wait(SCREEN_HOLD_MS + 20);
    await expectTodayRestored();
  });

  it("reveals bug: Today in the sidebar while a change to Browse waits keeps the on-show change's scroll", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    app.loading.add("browse");
    await press(bus, "openBrowse");
    const today = screen.getByRole("treeitem", { name: "Today" });
    // Awaited in `act`: the click re-renders the frame while Today is still suspended.
    await act(async () => {
      await user.click(today);
    });
    await release();
    await wait(SCREEN_HOLD_MS + 20);
    expect(heading()).toHaveTextContent("Today screen");
    await waitFor(() => {
      expect(scroller().scrollTop).toBe(120);
    });
    // Focus is somewhere (the sidebar row just clicked): it stays there (§4).
    expect(document.activeElement).toBe(today);
  });

  it("reveals bug: Today's wait ending before the cancel still gets its `after`, once", async () => {
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    app.loading.add("decks");
    await press(bus, "goForward");
    // Today finishes loading while Forward's change waits: its `after` is withheld for now.
    await release();
    await wait(10);
    await press(bus, "goBack");
    await expectTodayRestored();
    // Run once: the user scrolls, nothing puts the page back.
    scroller().scrollTop = 30;
    await wait(SCREEN_HOLD_MS + 20);
    expect(scroller().scrollTop).toBe(30);
  });

  it("reveals bug: a change cancelled after the on-show change's `after` ran leaves its focus to the heading", async () => {
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    // The hold runs out with Today still loading: Back's `after` runs now, and focus waits for
    // Today's heading.
    await wait(SCREEN_HOLD_MS + 20);
    // Forward, held in its code load, then Back: no screen changed, so that wait goes on.
    app.loading.add("decks");
    await press(bus, "goForward");
    await press(bus, "goBack");
    await release();
    await expectTodayRestored();
  });

  it("reveals bug: with Insights off, Forward then Back during the hold returns to the entry it left", async () => {
    // History: Insights (shown as Today), Today, Decks. On show: the Today entry. Today chosen
    // while Insights shows as Today pushes nothing (AW-NAV-RACES), so the Today entry is pushed
    // while Insights is on, and Insights is switched off once Today is on show.
    const { bus } = renderFrame({ initialRoute: { screen: "insights" }, insightsEnabled: true });
    await screen.findByRole("heading", { level: 1, name: "Insights screen" });
    await act(async () => {
      bus.dispatch("goToday", "menu");
      await Promise.resolve();
    });
    await todayOnShow();
    act(() => {
      setInsights(false);
    });
    await press(bus, "goDecks");
    await wait(SCREEN_HOLD_MS + 20);
    await press(bus, "goBack");
    await wait(SCREEN_HOLD_MS + 20);
    expect(heading()).toHaveTextContent("Today screen");
    // Forward, held in its code load, then Back: the Today entry, as if neither had happened.
    app.loading.add("decks");
    await press(bus, "goForward");
    await press(bus, "goBack");
    await wait(SCREEN_HOLD_MS + 20);
    expect(heading()).toHaveTextContent("Today screen");
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Forward" })).toBeEnabled();
    // Forward goes to Decks again.
    app.loading.clear();
    await press(bus, "goForward");
    await wait(SCREEN_HOLD_MS + 20);
    expect(heading()).toHaveTextContent("Decks screen");
  });

  it("reveals bug: unmounting during the hold leaves the change uncommitted", async () => {
    const { bus, view } = renderFrame();
    await todayOnShow();
    app.loading.add("decks");
    await press(bus, "goDecks");
    view.unmount();
    await wait(SCREEN_HOLD_MS + 50);
    // No transition started and nothing was swapped in under the marks.
    expect(started).toBe(0);
    expect(document.documentElement.hasAttribute("data-nav")).toBe(false);
  });
});

describe("the same sequence without the View Transitions API", () => {
  // Each change commits at once here, so no change is ever waiting to be cancelled: Forward
  // commits Decks and Back commits Today again, whose own `after` runs. A guard, not a reveal.
  it("Forward then Back while Back's change waits restores Today's scroll and focus", async () => {
    const { bus } = renderFrame();
    const release = await backToLoadingToday(bus);
    await press(bus, "goForward");
    await press(bus, "goBack");
    await release();
    await wait(SCREEN_HOLD_MS + 20);
    await expectTodayRestored();
  });

  it("reveals bug: two navigations in one tick give no entry another screen's position", async () => {
    const { bus } = renderFrame();
    await todayOnShow();
    scroller().scrollTop = 120;
    // Decks, then Browse before React has rendered Decks: Decks is never on show.
    await act(async () => {
      bus.dispatch("goDecks", "menu");
      bus.dispatch("openBrowse", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS + 20);
    expect(screen.getByText("Browse screen")).toBeInTheDocument();
    scroller().scrollTop = 50;
    const visit = async (action: MenuAction, text: string, top: number) => {
      await press(bus, action);
      await wait(SCREEN_HOLD_MS + 20);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(scroller().scrollTop, `${action} to ${text}`).toBe(top);
    };
    // Decks was never scrolled (it never showed): it comes back at the top, not at Today's 120.
    await visit("goBack", "Decks screen", 0);
    await visit("goBack", "Today screen", 120);
    await visit("goForward", "Decks screen", 0);
    await visit("goForward", "Browse screen", 50);
  });
});
