/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change"; §4 focus): a screen change into a
 * screen that fails settles like any other, and focus follows to the h1 the error state carries.
 * Run with a fake View Transitions API and without it (the plain swap).
 */
import type { MockInstance } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import type { ScreenRegistry } from "./screens";
import { STRINGS } from "./strings";
import { CommandBusContext } from "./useActionHandlers";

const registry: ScreenRegistry = {
  today: ({ onOpenStats }) => (
    <div data-screen-scroller="">
      <h1>Today screen</h1>
      <button
        type="button"
        onClick={() => {
          onOpenStats(7);
        }}
      >
        Open statistics
      </button>
    </div>
  ),
  stats: () => {
    throw new Error("render failed");
  },
};

let uninstall: (() => void) | undefined;
let errors: MockInstance<typeof console.error>;

function installFakeApi() {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      const done = Promise.resolve(update());
      return { skipTransition: () => undefined, finished: done, ready: done };
    },
  });
}

beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  uninstall?.();
  errors.mockRestore();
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
}

describe.each([
  ["with the View Transitions API", installFakeApi],
  ["without the View Transitions API", () => undefined],
])("a screen change into a failing screen %s", (_label, setup) => {
  beforeEach(() => {
    setup();
  });

  it("settles, and focus follows to the error state's h1", async () => {
    const user = userEvent.setup();
    renderFrame();
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    // A keyboard user: focus is on the old screen, which goes.
    screen.getByRole("button", { name: "Open statistics" }).focus();
    await user.keyboard("{Enter}");

    await within(screen.getByRole("main")).findByRole("alert");
    const h1 = screen.getByRole("heading", { level: 1, name: STRINGS.screens.stats });
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
    // The frame shows the failed screen: the change committed and nothing is left waiting.
    expect(screen.getByRole("treeitem", { name: "Statistics" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
