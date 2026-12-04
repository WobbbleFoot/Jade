/**
 * AW-MOTION review r1 (DESIGN_SYSTEM §2.5 "Screen change"): navigations that overlap. The app's
 * own screens have code to fetch, so the old screen holds while it loads (`preloadScreen`, faked
 * here); the browser calls a transition's update callback on a later frame, a skipped one too.
 *
 * - Choosing the screen on show while a change waits cancels that change.
 * - A newer navigation starts from the state the older one would have produced (two Backs go two
 *   steps back, whether the first is still in the hold or not yet swapped), and each change waits
 *   for its own screen.
 * - A route shown as another screen (Insights while it is off shows Today) waits for that screen.
 *
 * Time is the test's (FLAKE-UNDER-LOAD): the hold is wall-clock time (`setTimeout`,
 * `performance.now`), so on a loaded machine one slow step (a click, a render) could outlast it and
 * a second action meant to land inside the hold would land after it. Both are faked here, so the
 * hold ends only when `wait` moves the clock; `findBy…`/`waitFor` poll on the real `setInterval`.
 */ import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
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

const registry: ScreenRegistry = {
  today: () => <h1>Today screen</h1>,
  decks: () => <h1>Decks screen</h1>,
  // Browse has no h1 of its own: the frame gives it one (`Screen`).
  browse: () => <p>Browse screen</p>,
  insights: () => <h1>Insights screen</h1>,
};
Object.assign(app.screens, registry);

let uninstall: (() => void) | undefined;

/** The clocks the hold reads, faked so it ends only when a test moves them. */
const TIME: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: ["setTimeout", "clearTimeout", "performance"],
};

beforeEach(() => {
  app.loading.clear();
  // As the browser does: the update callback runs on a later frame, and a skipped transition's
  // update callback still runs.
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      const done = new Promise<void>((resolve) => {
        setTimeout(() => {
          void Promise.resolve(update()).then(resolve);
        }, 0);
      });
      return { skipTransition: () => undefined, finished: done, ready: done };
    },
  });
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

function renderFrame(options: { initialRoute?: Route; insightsEnabled?: boolean } = {}) {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        overlays={{}}
        initialRoute={options.initialRoute}
        insightsEnabled={options.insightsEnabled ?? false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return bus;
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

/** Lets promise callbacks run (a preload that has settled, the hold's race), but no timers. */
const microtasks = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const heading = () => screen.getByRole("heading", { level: 1 });

/** Today → Browse → Decks, each change finished; focus then goes nowhere. */
async function visitBrowseThenDecks(bus: CommandBus) {
  await todayOnShow();
  for (const action of ["openBrowse", "goDecks"] as const) {
    await act(async () => {
      bus.dispatch(action, "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS + 20);
  }
  expect(heading()).toHaveTextContent("Decks screen");
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

describe("overlapping screen changes", () => {
  it("reveals bug: choosing the screen on show while a change waits in the hold cancels it", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const bus = renderFrame();
    await todayOnShow();
    app.loading.add("decks");
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    // Go › Today (a shortcut or the menu).
    await act(async () => {
      bus.dispatch("goToday", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS + 50);
    expect(heading()).toHaveTextContent("Today screen");
  });

  it("reveals bug: Today in the sidebar while a change to Decks waits in the hold stays on Today", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderFrame();
    await todayOnShow();
    const row = (name: string) => screen.getByRole("treeitem", { name });
    app.loading.add("decks");
    await user.click(row("Decks"));
    // The sidebar follows the click at once; the title names the screen on show until the swap.
    expect(row("Decks")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("main", { name: "Today" })).toBeInTheDocument();
    await user.click(row("Today"));
    expect(row("Today")).toHaveAttribute("aria-selected", "true");
    await wait(SCREEN_HOLD_MS + 50);
    expect(heading()).toHaveTextContent("Today screen");
    expect(row("Today")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("main", { name: "Today" })).toBeInTheDocument();
  });

  it("reveals bug: two Backs during the hold land two steps back", async () => {
    const bus = renderFrame();
    await visitBrowseThenDecks(bus);
    app.loading.add("browse").add("today");
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS / 3);
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS * 2);
    expect(heading()).toHaveTextContent("Today screen");
    expect(document.documentElement.getAttribute("data-screen-kind")).toBe("title");
  });

  it("reveals bug: two Backs within one frame land two steps back and wait for the right screen", async () => {
    const bus = renderFrame();
    await visitBrowseThenDecks(bus);
    await act(async () => {
      bus.dispatch("goBack", "menu");
      // The first change has started its transition; its update callback waits for a frame.
      await microtasks();
      bus.dispatch("goBack", "menu");
      await microtasks();
    });
    // Both update callbacks have run (a frame), well within the hold.
    await wait(SCREEN_HOLD_MS / 5);
    const today = heading();
    expect(today).toHaveTextContent("Today screen");
    // Today, a title screen, enters as one (not as Browse, a tool screen, would).
    expect(document.documentElement.getAttribute("data-screen-kind")).toBe("title");
    // The change waited for Today, which is ready once mounted, not out the hold for Browse:
    // focus, which had nowhere to be, is on Today's heading already.
    expect(document.activeElement).toBe(today);
  });

  it("reveals bug: with Insights off, Back to an Insights visit waits for Today, the screen it shows", async () => {
    const bus = renderFrame({ initialRoute: { screen: "insights" }, insightsEnabled: false });
    await todayOnShow();
    await act(async () => {
      bus.dispatch("goDecks", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS + 20);
    expect(heading()).toHaveTextContent("Decks screen");
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await wait(SCREEN_HOLD_MS / 5);
    const today = heading();
    expect(today).toHaveTextContent("Today screen");
    // Today is ready once mounted: the change didn't wait out the hold for Insights.
    expect(document.activeElement).toBe(today);
  });
});
