/**
 * "Tweak a setting today, close the app, open it tomorrow: it is still applied."
 *
 * Each case saves a value through the Settings window's own code (`useSettings`) in one session,
 * then starts a second session (a new window: new query cache, new component tree) on the same
 * collection and checks the feature that the setting controls. The collection here is the mock
 * backend's store; that the real one keeps config across a close and reopen is the core's test
 * (crates/core, `config_survives_reopen`).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { AppFrame, type FrameStorage } from "../../app-frame/AppFrame";
import type { ScreenRegistry } from "../../app-frame/screens";
import SyncMount from "../../app-frame/SyncMount";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast } from "../../design/primitives/Toast";
import { ThemeProvider } from "../../design/theme/ThemeProvider";
import { commands, type Preferences } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { IpcQueryProvider, createQueryClient } from "../../ipc/queries";
import { createCommandBus } from "../../platform";
import { FieldEditor } from "../editor/FieldEditor";
import { StudyScreen } from "../study/StudyScreen";
import { fakeApi } from "../study/test-fixtures";
import type { SyncApi } from "../sync/api";
import { AppSettingsProvider, useAppSettings } from "./AppSettings";
import { useSettings } from "./api";
import type { UiPrefs } from "./model";
import { SettingsWindow } from "./SettingsWindow";

// jsdom has no layout: ProseMirror's scroll-into-view asks ranges/text nodes for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  for (const proto of [Text.prototype, Element.prototype] as unknown as Element[]) {
    if (typeof (proto as Partial<Element>).getClientRects !== "function") {
      (proto as { getClientRects: unknown }).getClientRects = empty;
    }
  }
});

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  act(() => {
    toast.dismiss();
  });
});

/** One session of the app: its own query cache over the (shared) collection. */
function session(children: ReactNode) {
  return (
    <IpcQueryProvider client={createQueryClient()}>
      <AppSettingsProvider>
        <ThemeProvider root={null} platform="linux">
          {children}
        </ThemeProvider>
      </AppSettingsProvider>
    </IpcQueryProvider>
  );
}

/** Today: change settings the way the Settings window does, wait for the save, close the app. */
async function today(change: { ui?: Partial<UiPrefs>; prefs?: Partial<Preferences> }) {
  const { result, unmount } = renderHook(() => useSettings(commands), {
    wrapper: ({ children }) => session(children),
  });
  await waitFor(() => {
    expect(result.current.state.state).toBe("ok");
  });
  if (change.ui) {
    const patch = change.ui;
    act(() => {
      result.current.setUi(patch);
    });
    await waitFor(() => {
      expect(result.current.status).toBe("saved");
    });
  }
  if (change.prefs) {
    const patch = change.prefs;
    act(() => {
      result.current.setPrefs(patch);
    });
    await waitFor(() => {
      expect(result.current.status).toBe("saved");
    });
  }
  unmount();
}

/** Tomorrow: a new session; resolves once it has read the saved settings. */
async function tomorrow(children: ReactNode) {
  function Loaded() {
    return <output aria-label="settings loaded">{String(useAppSettings().loaded)}</output>;
  }
  const view = render(
    session(
      <>
        <Loaded />
        {children}
      </>,
    ),
  );
  await waitFor(() => {
    expect(screen.getByLabelText("settings loaded")).toHaveTextContent("true");
  });
  return view;
}

async function studying() {
  await tomorrow(<StudyScreen deckName="Spanish" api={fakeApi(3).api} />);
  await screen.findByRole("button", { name: /Show Answer/ });
}
const answerButtons = async () => {
  await userEvent.keyboard(" ");
  return within(await screen.findByRole("group", { name: "Answer" })).getAllByRole("button");
};

describe("Study settings on the next launch", () => {
  it("Two answer buttons", async () => {
    await today({ ui: { twoButtonMode: true } });
    await studying();
    expect(await answerButtons()).toHaveLength(2);
  });

  it("Show answer timer", async () => {
    await today({ ui: { showTimer: true } });
    await studying();
    expect(screen.getByRole("timer")).toBeInTheDocument();
  });

  it("Show remaining card counts, turned off", async () => {
    await today({ ui: { showRemainingCounts: false } });
    await studying();
    expect(screen.queryByRole("group", { name: "Cards left" })).toBeNull();
  });

  it("Show next review time above answer buttons, turned on", async () => {
    await today({ ui: { showIntervalLabels: true } });
    await studying();
    // fakeApi's cards: Good is due in 8 days.
    expect((await answerButtons())[2]).toHaveAccessibleName("Good, in 8 days");
  });

  it("Show next review time above answer buttons, turned off", async () => {
    await today({ ui: { showIntervalLabels: false } });
    await studying();
    for (const button of await answerButtons()) {
      expect(button).not.toHaveAccessibleName(/, in /);
    }
  });

  it("Card width", async () => {
    await today({ ui: { cardWidth: "wide" } });
    await studying();
    expect(document.querySelector("[data-card-width]")).toHaveAttribute("data-card-width", "wide");
  });

  it("Session time limit", async () => {
    await today({ prefs: { timeLimitMins: 1 } });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
      await studying();
      vi.setSystemTime(new Date("2026-01-01T10:02:00Z"));
      await userEvent.keyboard(" ");
      await userEvent.keyboard("3");
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

function memoryStorage(): FrameStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const SCREENS: ScreenRegistry = {
  today: () => <p>today screen</p>,
  deck: ({ param }) => <p>{`deck screen ${param ?? ""}`}</p>,
};

function frame(storage: FrameStorage) {
  return (
    <CommandBusContext value={createCommandBus()}>
      <AppFrame platform="linux" tauri={false} storage={storage} screens={SCREENS} overlays={{}} />
    </CommandBusContext>
  );
}

describe("General settings on the next launch", () => {
  it("Show sidebar, turned off", async () => {
    await today({ ui: { showSidebar: false } });
    await tomorrow(frame(memoryStorage()));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });
  });

  it("On launch, show: Last studied deck", async () => {
    await commands.decksSetCurrent(1);
    await today({ ui: { startupView: "lastDeck" } });
    await tomorrow(frame(memoryStorage()));
    expect(await screen.findByText(/^deck screen \d+$/)).toBeInTheDocument();
  });

  it("On launch, show: Decks (the default)", async () => {
    await commands.decksSetCurrent(1);
    await tomorrow(frame(memoryStorage()));
    expect(screen.getByText("today screen")).toBeInTheDocument();
  });
});

describe("Focus mode while studying on the next launch (STUDY-CARD-RESTYLE R3)", () => {
  /** The main window with a Study screen; opens Study the way the menu does. */
  async function studyInFrame() {
    const bus = createCommandBus();
    await tomorrow(
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={memoryStorage()}
          screens={{ ...SCREENS, study: () => <p>study screen</p> }}
          overlays={{}}
        />
      </CommandBusContext>,
    );
    act(() => {
      bus.dispatch("studyNow", "program");
    });
    await screen.findByText("study screen");
  }
  const sidebarShown = () =>
    screen.getByRole("button", { name: "Toggle Sidebar" }).getAttribute("aria-pressed");

  it("turned off: Study keeps the sidebar and the toolbar's Search and Add", async () => {
    await today({ ui: { studyFocus: false } });
    await studyInFrame();
    expect(sidebarShown()).toBe("true");
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("on (the default): Study folds the sidebar and hides Search and Add", async () => {
    await studyInFrame();
    expect(sidebarShown()).toBe("false");
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("turned off: the Settings window shows it off", async () => {
    await today({ ui: { studyFocus: false } });
    await tomorrow(<SettingsWindow initialTab="study" />);
    expect(
      await screen.findByRole("switch", { name: "Focus mode while studying" }),
    ).not.toBeChecked();
  });
});

describe("Editing settings on the next launch", () => {
  it("When pasting: plain text", async () => {
    await today({ ui: { pasteBehavior: "plainText" } });
    let html = "";
    await tomorrow(
      <FieldEditor
        name="Front"
        html=""
        onChange={(next) => {
          html = next;
        }}
        focusOnMount
      />,
    );
    const clip: Record<string, string> = {
      "text/plain": "bold move",
      "text/html": "<p><b>bold</b> move</p>",
    };
    fireEvent.paste(await screen.findByRole("textbox", { name: "Front" }), {
      clipboardData: { files: [], types: Object.keys(clip), getData: (t: string) => clip[t] ?? "" },
    });
    await waitFor(() => {
      expect(html).toContain("bold move");
    });
    expect(html).not.toContain("<b>");
  });

  it("Add cards to the current deck is saved in the collection", async () => {
    await today({ prefs: { addToCurrentDeck: false } });
    expect(await commands.configGetPreferences()).toMatchObject({
      status: "ok",
      data: { addToCurrentDeck: false },
    });
  });
});

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const noop = () => undefined;
function syncApi() {
  const api = {
    syncLogin: () => ok(null),
    syncLogout: () => ok(null),
    syncStatus: () => ok("idle" as const),
    syncWhoami: () => ok({ serverUrl: "https://sync.example.com", username: "ada" }),
    syncRegister: () => ok(null),
    syncFullSyncSummary: () => ok(null),
    syncCollection: vi.fn(() => ok("success" as const)),
    syncFull: () => ok(null),
    syncMedia: vi.fn(() => ok(null)),
    jobsCancel: () => ok(null),
    jobsNewId: () => ok(2 ** 20),
    listenProgress: () => Promise.resolve(noop),
    listenState: () => Promise.resolve(noop),
  };
  return api as typeof api & SyncApi;
}

describe("Sync settings on the next launch", () => {
  it("Sync when opening and closing, turned off: no sync at launch", async () => {
    await today({ ui: { autoSyncOnOpenClose: false } });
    const api = syncApi();
    await tomorrow(<SyncMount api={api} />);
    await act(async () => {
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(api.syncCollection).not.toHaveBeenCalled();
  });

  it("Sync when opening and closing, on (the default): syncs at launch", async () => {
    const api = syncApi();
    await tomorrow(<SyncMount api={api} />);
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(1);
    });
  });

  it("Sync media, turned off: media is left alone", async () => {
    await today({ ui: { syncMedia: false } });
    const api = syncApi();
    await tomorrow(<SyncMount api={api} />);
    await waitFor(() => {
      expect(api.syncCollection).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
    expect(api.syncMedia).not.toHaveBeenCalled();
  });
});

describe("Language", () => {
  it("is remembered on the device so the next start reads it before the first render", async () => {
    localStorage.removeItem("athena.locale.v1");
    await today({ ui: { language: "en-XA" } });
    await tomorrow(<span>app</span>);
    await waitFor(() => {
      expect(localStorage.getItem("athena.locale.v1")).toBe("en-XA");
    });
    localStorage.removeItem("athena.locale.v1");
  });
});

describe("Settings that are saved but control nothing yet", () => {
  it("Developer tools and Language are read back as saved", async () => {
    await today({ ui: { developerTools: true } });
    function Probe() {
      const { ui } = useAppSettings();
      return <output aria-label="dev">{`${String(ui.developerTools)} ${ui.language}`}</output>;
    }
    await tomorrow(<Probe />);
    expect(screen.getByLabelText("dev")).toHaveTextContent("true en");
  });
});
