/**
 * AW-NAV-RACES (plan 15; DESIGN_SYSTEM §2.5 "Screen change", §4 focus): five race paths in the
 * frame's navigation. A change to another screen can wait to commit (here: a view transition whose
 * update the test runs when it chooses, `flush`); a read the frame waits on (the deck's name, core's
 * current deck, Study's deck) can land while it waits, or after the user has moved on.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { useEffect, useState } from "react";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type AppSettings, AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, overlayName } from "./AppFrame";
import { sentenceName } from "./unavailable";
import { followHeading } from "./follow-heading";
import type { Route } from "./navigation";
import type { OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

// The real focus follow, counted: a settle runs it once per screen shown.
vi.mock("./follow-heading", async (actual) => {
  const real = await actual<typeof import("./follow-heading")>();
  return { ...real, followHeading: vi.fn(real.followHeading) };
});

const NAMES: Record<number, string> = { 1: "Spanish", 2: "French", 7: "Custom Study Session" };
/** Core's current deck: what building a custom study sets. */
const core = { current: null as number | null };
/** Decks whose name can't be read (`decks_get` fails). */
const unreadable = new Set<number>();
/** While set, every deck-name read (`decks_get`) waits for it. */
let namesHeld: Promise<void> | null = null;

/** Study All and the Today screen's Study button open the settings' last deck: Spanish. */
const SETTINGS: AppSettings = { ui: DEFAULT_UI_PREFS, prefs: null, lastDeckId: 1, loaded: true };

/** Each Study mount is a new session. */
let sessions = 0;
/** Study's read of the deck it studies (StudyScreen's `curDeck` read). */
let studyRead: () => Promise<number | null> = () => Promise.resolve(core.current);

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function FakeStudy({ param, onStudyDeck }: ScreenContext) {
  const [session] = useState(() => (sessions += 1));
  useEffect(() => {
    onStudyDeck?.(studyRead());
    return () => {
      onStudyDeck?.(Promise.resolve(null));
    };
  }, [onStudyDeck]);
  return (
    <>
      <h1>{`study ${param ?? ""}`}</h1>
      <p>{`session ${String(session)}`}</p>
      <button type="button">In the card</button>
    </>
  );
}

const SCREENS: ScreenRegistry = {
  today: () => <h1>today screen</h1>,
  decks: () => <h1>decks screen</h1>,
  study: (context: ScreenContext) => <FakeStudy {...context} />,
};

const OVERLAYS: OverlayRegistry = {
  import: ({ open }) =>
    open ? (
      <div role="dialog" aria-label="Import">
        fake import
      </div>
    ) : null,
  cardInfo: ({ open }) =>
    open ? (
      <div role="dialog" aria-label="Card Info">
        fake card info
      </div>
    ) : null,
  // Closes before it reports the build, as CustomStudyDialog does.
  customStudy: ({ open, onOpenChange, deckId, onStudy }) =>
    open ? (
      <div role="dialog" aria-label="Custom Study">
        <p>{`fake custom study ${String(deckId)}`}</p>
        <button
          type="button"
          onClick={() => {
            core.current = 7;
            onOpenChange(false);
            onStudy?.();
          }}
        >
          Build
        </button>
      </div>
    ) : null,
};

/** View transitions started and not yet run: their changes wait to commit until `flush`. */
let queued: (() => Promise<void> | void)[] = [];

function installHeldApi() {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      const done = deferred<undefined>();
      queued.push(async () => {
        await update();
        done.resolve(undefined);
      });
      return { skipTransition: () => undefined, finished: done.promise, ready: done.promise };
    },
  });
}

/** Runs the waiting transitions' updates (a skipped one's too, as the browser does). */
const flush = () =>
  act(async () => {
    while (queued.length > 0) {
      const batch = queued;
      queued = [];
      for (const update of batch) await update();
    }
  });

/** Lets every pending read (IPC, the frame's `.then`s) land, inside one act: one render after. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });

let bus: CommandBus;
let uninstall: () => void = () => undefined;

function launch(options: { initialRoute?: Route; insightsEnabled?: boolean } = {}) {
  mockIPC(async (cmd, args) => {
    if (cmd === "decks_get") {
      const id = (args as { id: number }).id;
      if (namesHeld) await namesHeld;
      if (unreadable.has(id)) throw new Error("backend down");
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
          storage={null}
          screens={SCREENS}
          overlays={OVERLAYS}
          initialRoute={options.initialRoute}
          insightsEnabled={options.insightsEnabled}
        />
      </CommandBusContext>
    </AppSettingsContext>,
    { platform: "linux" },
  );
}

beforeEach(() => {
  core.current = 1;
  sessions = 0;
  unreadable.clear();
  namesHeld = null;
  queued = [];
  studyRead = () => Promise.resolve(core.current);
});

afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.removeAttribute("data-nav");
  document.documentElement.removeAttribute("data-screen-kind");
});

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const session = () => screen.getByText(/^session \d+$/).textContent;
const dispatch = (action: Parameters<CommandBus["dispatch"]>[0]) => {
  act(() => {
    bus.dispatch(action, "menu");
  });
};

/** Today → Study Now (Spanish), committed. */
async function studySpanish() {
  launch();
  await heading("today screen");
  dispatch("studyNow");
  await settle();
  await flush();
  await heading("study Spanish");
}

describe("AW-NAV-RACES 1: Study chosen again while a change away waits", () => {
  it("reveals bug: Study → Decks (waiting) → Study leaves the history and the session as they were", async () => {
    installHeldApi();
    await studySpanish();
    expect(session()).toBe("session 1");
    // Decks waits to commit; Study Now again, its deck name read landing while Decks still waits.
    dispatch("goDecks");
    dispatch("studyNow");
    await settle();
    await flush();
    await settle();
    expect(screen.getByRole("heading", { level: 1, name: "study Spanish" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "decks screen" })).toBeNull();
    // The same session: Study was not mounted anew.
    expect(session()).toBe("session 1");
    // No Decks entry: Back goes to Today, and there is nothing ahead to go Forward to.
    dispatch("goForward");
    await flush();
    await settle();
    expect(session()).toBe("session 1");
    dispatch("goBack");
    await flush();
    await heading("today screen");
    dispatch("goForward");
    await flush();
    await heading("study Spanish");
    dispatch("goForward");
    await flush();
    await settle();
    expect(screen.queryByRole("heading", { name: "decks screen" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "study Spanish" })).toBeInTheDocument();
  });
});

describe("AW-NAV-RACES 2: Build while a change away from Study waits", () => {
  it("reveals bug: the waiting entry stays the change's, and the Study entry stays Study's", async () => {
    installHeldApi();
    await studySpanish();
    dispatch("customStudy");
    await settle();
    await flush();
    expect(await screen.findByText("fake custom study 1")).toBeInTheDocument();
    // From a control: under an open sheet a menu item no longer leaves the screen (KEYS-GUARD).
    act(() => {
      bus.dispatch("goDecks", "program");
    });
    // Build while Decks waits: the user is leaving Study, so Build doesn't move them.
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    await settle();
    await flush();
    await settle();
    await flush();
    await heading("decks screen");
    expect(screen.queryByRole("heading", { name: /^study/ })).toBeNull();
    dispatch("goBack");
    await flush();
    await heading("study Spanish");
    dispatch("goBack");
    await flush();
    await heading("today screen");
  });
});

describe("AW-NAV-RACES 3: the deck is read after a build inside Study, its name isn't", () => {
  it("reveals bug: Study keeps its heading", async () => {
    await studySpanish();
    const first = session();
    dispatch("customStudy");
    unreadable.add(7);
    fireEvent.click(await screen.findByRole("button", { name: "Build" }));
    await waitFor(() => {
      expect(session()).not.toBe(first);
    });
    expect(screen.getByRole("heading", { level: 1, name: "study Spanish" })).toBeInTheDocument();
  });
});

describe("AW-NAV-RACES 4: custom study asked with a sheet open", () => {
  const notAvailable = "Close Import to open Custom Study.";

  it("reveals bug: asked with Import already open, Import stays and a toast says so", async () => {
    await studySpanish();
    dispatch("import");
    expect(await screen.findByText("fake import")).toBeInTheDocument();
    dispatch("customStudy");
    await settle();
    expect(await screen.findAllByText(notAvailable)).not.toHaveLength(0);
    expect(screen.getByText("fake import")).toBeInTheDocument();
    expect(screen.queryByText(/fake custom study/)).toBeNull();
  });

  it("reveals bug: Import opened in the same frame as the press stays, and a toast says so", async () => {
    await studySpanish();
    // Both before React renders (or runs its effects): the press sees Import open.
    act(() => {
      bus.dispatch("import", "menu");
      bus.dispatch("customStudy", "menu");
    });
    await settle();
    expect(await screen.findAllByText(notAvailable)).not.toHaveLength(0);
    expect(screen.getByText("fake import")).toBeInTheDocument();
    expect(screen.queryByText(/fake custom study/)).toBeNull();
  });

  it("names every sheet by its action's title, without the trailing ellipsis", () => {
    expect(
      (["import", "export", "cardInfo", "newFilteredDeck", "customStudy"] as const).map(
        overlayName,
      ),
    ).toEqual(["Import", "Export", "Card Info", "New Filtered Deck", "Custom Study"]);
  });

  it("reveals bug: a title's trailing ellipsis goes in any spelling, and the space before it", () => {
    expect(["Import…", "Import...", "Import …", "Card Info"].map(sentenceName)).toEqual([
      "Import",
      "Import",
      "Import",
      "Card Info",
    ]);
  });

  it("Card Info opened while the read is pending stays, with no toast (a guard)", async () => {
    const read = deferred<number | null>();
    studyRead = () => read.promise;
    await studySpanish();
    dispatch("customStudy");
    dispatch("openCardInfo");
    expect(await screen.findByText("fake card info")).toBeInTheDocument();
    await act(async () => {
      read.resolve(1);
      await read.promise;
    });
    await settle();
    expect(screen.getByText("fake card info")).toBeInTheDocument();
    expect(screen.queryByText(/fake custom study/)).toBeNull();
    expect(screen.queryByText(notAvailable)).toBeNull();
  });
});

describe("AW-NAV-RACES 5: two same-route moves before one render", () => {
  it("reveals bug: a replaced Study then a change away before one render settles the new screen once", async () => {
    const user = userEvent.setup();
    installHeldApi();
    await studySpanish();
    dispatch("customStudy");
    await user.click(await screen.findByRole("button", { name: "Build" }));
    await settle();
    await flush();
    await heading("study Custom Study Session");
    dispatch("customStudy");
    await screen.findByRole("button", { name: "Build" });
    vi.mocked(followHeading).mockClear();
    // The same-route rebuild (a new entry), then Today, whose change commits before React renders
    // the rebuild: the commit's render is the change's, and only its own `after` settles it.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build" }));
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
      // From a control: the sheet is closing but React hasn't rendered that yet, so a menu item is
      // still refused (KEYS-GUARD).
      bus.dispatch("goToday", "program");
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
      while (queued.length > 0) {
        const batch = queued;
        queued = [];
        for (const update of batch) await update();
      }
    });
    await heading("today screen");
    await settle();
    expect(vi.mocked(followHeading)).toHaveBeenCalledTimes(1);
  });

  it("reveals bug: a replaced Study then a no-op move still settles the new entry (focus to its heading)", async () => {
    const user = userEvent.setup();
    await studySpanish();
    dispatch("customStudy");
    await user.click(await screen.findByRole("button", { name: "Build" }));
    await heading("study Custom Study Session");
    const first = session();
    dispatch("customStudy");
    await screen.findByRole("button", { name: "Build" });
    // Focus in the old session, which the rebuild takes away.
    screen.getByRole("button", { name: "In the card" }).focus();
    // The same-route rebuild (a new entry), then Forward with nothing ahead (the same entry),
    // before React renders either.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build" }));
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
      // From a control: the sheet is closing but React hasn't rendered that yet, so a menu item is
      // still refused (KEYS-GUARD).
      bus.dispatch("goForward", "program");
    });
    await waitFor(() => {
      expect(session()).not.toBe(first);
    });
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe("H1");
    });
    expect(document.activeElement?.closest("main")).not.toBeNull();
  });
});

describe("AW-NAV-RACES review: a late Study Now gives way to a newer move", () => {
  it("reveals bug: Study Now whose deck read lands after Decks was pressed leaves Decks going", async () => {
    installHeldApi();
    await studySpanish();
    const names = deferred<undefined>();
    namesHeld = names.promise;
    // Study Now (its deck name read held), then Decks (waiting to commit), then the read lands.
    dispatch("studyNow");
    dispatch("goDecks");
    await act(async () => {
      names.resolve(undefined);
      await names.promise;
    });
    await settle();
    await flush();
    await heading("decks screen");
    // No Study entry after Decks: Back goes to Study, then Today.
    dispatch("goForward");
    await flush();
    await settle();
    expect(screen.getByRole("heading", { level: 1, name: "decks screen" })).toBeInTheDocument();
    dispatch("goBack");
    await flush();
    await heading("study Spanish");
    dispatch("goBack");
    await flush();
    await heading("today screen");
  });
});

describe("AW-NAV-RACES review: the screen on show is the one chosen again", () => {
  it("reveals bug: with Insights off (Today on show), Decks waiting, Today again pushes no entry", async () => {
    installHeldApi();
    launch({ initialRoute: { screen: "insights" }, insightsEnabled: false });
    await heading("today screen");
    dispatch("goDecks");
    dispatch("goToday");
    await flush();
    await settle();
    expect(screen.getByRole("heading", { level: 1, name: "today screen" })).toBeInTheDocument();
    // The history is as it was: one entry, nothing to go Back or Forward to.
    dispatch("goBack");
    await flush();
    await settle();
    expect(screen.queryByRole("heading", { name: "decks screen" })).toBeNull();
    dispatch("goForward");
    await flush();
    await settle();
    expect(screen.queryByRole("heading", { name: "decks screen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });
});
