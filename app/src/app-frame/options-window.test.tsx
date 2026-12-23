/**
 * OPTIONS-WINDOW-a. Deck Options for a filtered deck is its own sheet (as Anki's
 * `display_options_for_deck`), not the options window, which can only say it has none (#22).
 * Custom Study tells Study when it raised today's limits (#28).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import { type CommandBus, createCommandBus, installCommandBus } from "../platform";
import { AppFrame, overlayName } from "./AppFrame";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const NORMAL: object = { normal: {} };
const FILTERED: object = { filtered: {} };

const SCREENS: ScreenRegistry = {
  today: () => <h1>today screen</h1>,
  deck: ({ param }: ScreenContext) => <h1>{`deck ${param ?? ""}`}</h1>,
  study: ({ limitsRaised, onStudyDeck }: ScreenContext) => (
    <>
      <h1>study</h1>
      <p>{`raised ${String(limitsRaised)}`}</p>
      <button type="button" onClick={() => onStudyDeck?.(Promise.resolve(2))}>
        report deck
      </button>
    </>
  ),
};
const OVERLAYS: OverlayRegistry = {
  import: () => <div role="dialog" aria-label="Import" />,
  filteredDeckOptions: ({ deckId, onOpenDeck, onOpenChange }) => (
    <div role="dialog" aria-label={`filtered ${String(deckId)}`}>
      <button
        type="button"
        onClick={() => {
          onOpenChange(false);
          onOpenDeck?.(deckId ?? 0);
        }}
      >
        Save
      </button>
    </div>
  ),
  customStudy: ({ onLimitsRaised }) => (
    <div role="dialog" aria-label="Custom Study">
      <button type="button" onClick={onLimitsRaised}>
        Raise
      </button>
    </div>
  ),
};

let bus: CommandBus;
let off: () => void = () => undefined;

function launch({
  kind = NORMAL,
  curDeck = (): unknown => 7,
  open = (): unknown => null,
  overlays = OVERLAYS,
} = {}) {
  const windowsOpen = vi.fn(open);
  const { handlers } = buildMockHandlers("typical");
  mockCommands({
    ...handlers,
    windowsOpen: windowsOpen as never,
    configGetJson: (({ key }: { key: string }) => (key === "curDeck" ? curDeck() : null)) as never,
    decksGet: (({ id }: { id: number }) => ({ id, name: "D", kind })) as never,
  });
  bus = createCommandBus();
  off = installCommandBus(bus, { platform: "linux", tauri: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={SCREENS}
        overlays={overlays}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return { windowsOpen };
}
const options = async () => {
  await act(async () => {
    bus.dispatch("openDeckOptions", "menu");
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};

afterEach(() => {
  off();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("Deck Options from the main window", () => {
  it("a filtered deck: its own sheet, no window; saving opens that deck", async () => {
    const t = launch({ kind: FILTERED });
    await options();
    expect(screen.getByRole("dialog", { name: "filtered 7" })).toBeInTheDocument();
    expect(t.windowsOpen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "deck 7" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a normal deck: the options window, once, and no sheet", async () => {
    const t = launch();
    await options();
    expect(t.windowsOpen).toHaveBeenCalledTimes(1);
    expect(t.windowsOpen).toHaveBeenCalledWith({
      window: "deckOptions",
      deck: null,
      suggested: false,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no current deck stored: the window, which shows the Default deck", async () => {
    const t = launch({ curDeck: () => null });
    await options();
    expect(t.windowsOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "the deck can't be read",
      {
        curDeck: () => {
          throw new Error("backend down");
        },
      },
      0,
    ],
    [
      "the window can't open",
      {
        open: () => {
          throw new Error("no window");
        },
      },
      1,
    ],
  ])("%s: a toast says so", async (_, given, opened) => {
    const t = launch(given);
    await options();
    expect(await screen.findAllByText("Couldn’t open Deck Options. Try again.")).not.toHaveLength(
      0,
    );
    expect(t.windowsOpen).toHaveBeenCalledTimes(opened);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // KEYS-GUARD: a menu item, key or palette entry never acts on what an open sheet covers.
  it("another sheet is open: it stays, and Deck Options does nothing", async () => {
    const t = launch({ kind: FILTERED });
    act(() => {
      bus.dispatch("import", "menu");
    });
    await options();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Import" })).toBeInTheDocument();
    expect(t.windowsOpen).not.toHaveBeenCalled();
  });

  it("a sheet opened while the deck is read: it stays, and a toast says to close it", async () => {
    let answer: (id: number) => void = () => undefined;
    const read = new Promise<number>((resolve) => {
      answer = resolve;
    });
    launch({ kind: FILTERED, curDeck: () => read });
    await options();
    act(() => {
      bus.dispatch("import", "menu");
    });
    answer(7);
    expect(await screen.findAllByText("Close Import to open Deck Options.")).not.toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Import" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "filtered 7" })).toBeNull();
  });

  it("asked again while its sheet is open: nothing more", async () => {
    launch({ kind: FILTERED });
    await options();
    await options();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByText(/^Close /)).toBeNull();
  });

  it("the sheet is named by its action", () => {
    expect(overlayName("filteredDeckOptions")).toBe("Deck Options");
  });
});

it("Custom Study's raised limits reach Study as a count", async () => {
  launch();
  act(() => {
    bus.dispatch("studyNow", "menu");
  });
  await userEvent.click(await screen.findByRole("button", { name: "report deck" }));
  expect(screen.getByText("raised 0")).toBeInTheDocument();
  act(() => {
    bus.dispatch("customStudy", "menu");
  });
  await userEvent.click(await screen.findByRole("button", { name: "Raise" }));
  await waitFor(() => {
    expect(screen.getByText("raised 1")).toBeInTheDocument();
  });
});
