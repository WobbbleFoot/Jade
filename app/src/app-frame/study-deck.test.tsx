/**
 * Custom study from Study (AW-REF-c3 r1): the frame opens it for the deck Study reports it is
 * studying (`onStudyDeck`), never a deck it remembered itself; no deck means the "open a deck"
 * toast. Custom study built from inside Study replaces the Study entry rather than stacking one.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { useEffect } from "react";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage } from "./AppFrame";
import type { Route } from "./navigation";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const NAMES: Record<number, string> = { 1: "Spanish", 2: "French", 7: "Custom Study Session" };
/** Core's current deck: what `decksSetCurrent` (and building a custom study) sets. */
const core = { current: null as number | null };

function memoryStorage(): FrameStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

/** The settings' current deck lags behind core's (the stale read the frame must not use). */
const SETTINGS: AppSettings = {
  ui: DEFAULT_UI_PREFS,
  prefs: null,
  lastDeckId: 1,
  loaded: true,
};

let todayStudy: ScreenContext["onStudy"] = () => undefined;

/** Like StudyScreen: reports the deck core studies while it shows, and none once it goes. */
function FakeStudy({ param, onExit, onStudyDeck }: ScreenContext) {
  useEffect(() => {
    onStudyDeck?.(core.current);
    return () => {
      onStudyDeck?.(null);
    };
  }, [onStudyDeck]);
  return (
    <>
      <h1>{`study ${param ?? ""}`}</h1>
      <button type="button" onClick={onExit}>
        End Session
      </button>
      <button
        type="button"
        onClick={() => {
          onStudyDeck?.(null);
        }}
      >
        Keep going
      </button>
    </>
  );
}

const SCREENS: ScreenRegistry = {
  today: ({ onStudy }: ScreenContext) => {
    todayStudy = onStudy;
    return <h1>today screen</h1>;
  },
  deck: ({ param }: ScreenContext) => <h1>{`deck ${param ?? ""}`}</h1>,
  study: (context: ScreenContext) => <FakeStudy {...context} />,
};

const OVERLAYS: OverlayRegistry = {
  customStudy: ({ open, deckId, onStudy }) =>
    open ? (
      <div role="dialog" aria-label="Custom Study">
        <p>{`fake custom study ${String(deckId)}`}</p>
        <button
          type="button"
          onClick={() => {
            core.current = 7;
            onStudy?.();
          }}
        >
          Build
        </button>
      </div>
    ) : null,
};

let bus: CommandBus;
let uninstall: () => void = () => undefined;

function launch(initialRoute?: Route) {
  mockIPC((cmd, args) => {
    if (cmd === "decks_get") {
      const id = (args as { id: number }).id;
      return { id, name: NAMES[id] ?? "" };
    }
    if (cmd === "config_get_json")
      return (args as { key: string }).key === "curDeck" ? core.current : null;
    return null;
  });
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <AppSettingsContext value={SETTINGS}>
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={memoryStorage()}
          screens={SCREENS}
          overlays={OVERLAYS}
          initialRoute={initialRoute}
        />
      </CommandBusContext>
    </AppSettingsContext>,
    { platform: "linux" },
  );
}

beforeEach(() => {
  core.current = null;
});

afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const customStudy = () => {
  act(() => {
    bus.dispatch("customStudy", "menu");
  });
};
const toastShown = async () => {
  expect(await screen.findAllByText("Open a deck to use Custom Study.")).not.toHaveLength(0);
  expect(screen.queryByText(/fake custom study/)).not.toBeInTheDocument();
};

async function studyFrench() {
  launch();
  core.current = 2;
  act(() => {
    todayStudy(2);
  });
  await heading("study French");
}

describe("custom study from Study opens for the deck Study studies", () => {
  it("French studied while the settings still say Spanish: the heading and the sheet say French", async () => {
    await studyFrench();
    customStudy();
    expect(await screen.findByText("fake custom study 2")).toBeInTheDocument();
  });

  it("a Study entry the frame did not open itself (a restored route) uses the reported deck", async () => {
    core.current = 2;
    launch({ screen: "study", param: "French" });
    await heading("study French");
    customStudy();
    expect(await screen.findByText("fake custom study 2")).toBeInTheDocument();
  });

  it("Back and Forward: the deck comes from the Study shown, the toast elsewhere", async () => {
    await studyFrench();
    act(() => {
      bus.dispatch("goBack", "menu");
    });
    await heading("today screen");
    customStudy();
    await toastShown();
    act(() => {
      toast.dismiss();
    });
    core.current = 1;
    act(() => {
      bus.dispatch("goForward", "menu");
    });
    await heading("study French");
    customStudy();
    expect(await screen.findByText("fake custom study 1")).toBeInTheDocument();
  });

  it("Study reached from the deck page's custom study (the overlay's onStudy) uses the new deck", async () => {
    core.current = 1;
    launch({ screen: "deck", param: "1" });
    await heading("deck 1");
    customStudy();
    await userEvent.click(await screen.findByRole("button", { name: "Build" }));
    await heading("study Custom Study Session");
    customStudy();
    expect(await screen.findByText("fake custom study 7")).toBeInTheDocument();
  });

  it("no deck reported: the toast", async () => {
    launch({ screen: "study" });
    await heading("study");
    customStudy();
    await toastShown();
  });

  it("after Keep going (no deck): the menu and the palette say to open a deck", async () => {
    const user = userEvent.setup();
    await studyFrench();
    await user.click(screen.getByRole("button", { name: "Keep going" }));
    customStudy();
    await toastShown();
    act(() => {
      toast.dismiss();
    });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Command Palette" });
    await user.type(within(palette).getByRole("combobox"), "Custom Study");
    await user.keyboard("{Enter}");
    await toastShown();
  });

  it("custom study built from inside Study replaces the entry: End Session lands before Study", async () => {
    const user = userEvent.setup();
    await studyFrench();
    customStudy();
    await user.click(await screen.findByRole("button", { name: "Build" }));
    await heading("study Custom Study Session");
    await user.click(screen.getByRole("button", { name: "End Session" }));
    await heading("today screen");
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: /^study/ })).toBeNull();
    });
  });
});
