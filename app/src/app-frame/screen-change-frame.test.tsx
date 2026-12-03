/**
 * AW-MOTION in the frame: every route change goes through `changeScreen`. Where the View
 * Transitions API exists, each navigation is one transition with its direction on <html>, set
 * inside the update callback (the old snapshot is taken under the previous one), the swap commits
 * inside it, and the new screen is in the DOM by the time the update callback returns.
 */
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const registry: ScreenRegistry = {
  today: () => <h1>Today screen</h1>,
  decks: () => <h1>Decks screen</h1>,
};

let uninstall: (() => void) | undefined;
let runs: { atSnapshot: string | null; direction: string | null; h1After: string | null }[] = [];

beforeEach(() => {
  runs = [];
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      const nav = () => document.documentElement.getAttribute("data-nav");
      const run = {
        atSnapshot: nav(),
        direction: null as string | null,
        h1After: null as string | null,
      };
      runs.push(run);
      const done = Promise.resolve(update()).then(() => {
        run.direction = nav();
        run.h1After = document.querySelector("h1")?.textContent ?? null;
      });
      return {
        skipTransition: () => undefined,
        finished: done,
        ready: done,
        updateCallbackDone: done,
      };
    },
  });
});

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

describe("screen changes in the frame", () => {
  it("runs one transition per navigation, forward then back, swapping inside it", async () => {
    const user = userEvent.setup();
    const bus = renderFrame();
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await screen.findByRole("heading", { level: 1, name: "Decks screen" });
    await act(async () => {
      bus.dispatch("goBack", "menu");
      await Promise.resolve();
    });
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(runs).toEqual([
      { atSnapshot: null, direction: "forward", h1After: "Decks screen" },
      { atSnapshot: "forward", direction: "back", h1After: "Today screen" },
    ]);
  });
});
