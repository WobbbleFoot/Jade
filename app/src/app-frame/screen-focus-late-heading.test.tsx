/**
 * AW-MOTION (DESIGN_SYSTEM §4: focus lands where the user expects after every navigation; §2.5
 * "Hold, then swap"). The new screen's heading may not be there when the screen change moves
 * focus: its code is still loading (the loading fallback's heading stands in, then goes), or its
 * data is (the deck page has no h1 while it loads). Focus then reaches the heading when it
 * appears, unless the user has moved on. Run with a fake View Transitions API and without it.
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, lazy, useEffect, useState } from "react";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { SCREEN_HOLD_MS } from "./screen-transition";
import type { ScreenComponent } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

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

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

/** Shows its heading only when the test says so (the deck page while its data loads). */
let showHeading: (() => void) | undefined;
function LateHeading() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    showHeading = () => {
      setShown(true);
    };
  }, []);
  return (
    <div data-screen-scroller="">
      {shown && <h1>Deck screen</h1>}
      <button type="button">Deck control</button>
    </div>
  );
}

const today: ScreenComponent = ({ onOpenDeck }) => (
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
  </div>
);

function renderFrame(deck: ScreenComponent) {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={{ today, deck }}
        overlays={{}}
        insightsEnabled={false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return bus;
}

/** Opens the deck from a button on Today, as a keyboard user does (focus is on the page). */
async function openDeck(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { level: 1, name: "Today screen" });
  screen.getByRole("button", { name: "Open deck" }).focus();
  await user.keyboard("{Enter}");
  // Past the hold: the screen change has run its `after` (scroll, focus).
  await wait(SCREEN_HOLD_MS + 50);
}

describe.each([
  ["with the View Transitions API", installFakeApi],
  ["without the View Transitions API", () => undefined],
])("a heading that arrives after the screen change %s", (_label, setup) => {
  beforeEach(() => {
    setup();
    showHeading = undefined;
  });

  it("reveals bug: focus reaches a heading that appears after the swap (its data loads late)", async () => {
    const user = userEvent.setup();
    renderFrame(() => <LateHeading />);
    await openDeck(user);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    act(() => {
      showHeading?.();
    });
    const h1 = await screen.findByRole("heading", { level: 1, name: "Deck screen" });
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
  });

  it("reveals bug: focus moves on to the screen's heading when the loading heading it reached goes", async () => {
    const user = userEvent.setup();
    let loadCode: ((module: { default: ComponentType }) => void) | undefined;
    const Deck = lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          loadCode = resolve;
        }),
    );
    renderFrame(() => <Deck />);
    await openDeck(user);
    // The code is still loading past the hold: the fallback's heading has focus (§4).
    const standIn = screen.getByRole("heading", { level: 1, name: "Deck" });
    expect(document.activeElement).toBe(standIn);
    // The code arrives; the screen shows its heading once its data is in.
    await act(async () => {
      loadCode?.({ default: LateHeading });
      await Promise.resolve();
    });
    expect(standIn.isConnected).toBe(false);
    act(() => {
      showHeading?.();
    });
    const h1 = await screen.findByRole("heading", { level: 1, name: "Deck screen" });
    await waitFor(() => {
      expect(document.activeElement).toBe(h1);
    });
  });

  it("does not take focus that went elsewhere while the heading was loading", async () => {
    const user = userEvent.setup();
    renderFrame(() => <LateHeading />);
    await openDeck(user);
    // The screen (or anything but the user's keys and pointer) puts focus on one of its controls.
    const control = screen.getByRole("button", { name: "Deck control" });
    act(() => {
      control.focus();
    });
    act(() => {
      showHeading?.();
    });
    await screen.findByRole("heading", { level: 1, name: "Deck screen" });
    await wait(50);
    expect(document.activeElement).toBe(control);
  });

  it("does not take focus after any key is pressed, even with focus left on the page", async () => {
    const user = userEvent.setup();
    renderFrame(() => <LateHeading />);
    await openDeck(user);
    await user.keyboard("{Shift}");
    act(() => {
      showHeading?.();
    });
    await screen.findByRole("heading", { level: 1, name: "Deck screen" });
    await wait(50);
    expect(document.activeElement).toBe(document.body);
  });
});
