/**
 * DEEPLINK-WIRE: files opened from the file manager, files dropped on a window and `jade://study`
 * links reach the frame's own Import sheet and study route. Links are queued in the mock's store
 * (first launch) or emitted as `deep_link` events (while running), as the shell does.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { vi } from "vitest";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import type { OnboardingApi } from "../features/onboarding/api";
import { commands, mockCommands, type MockCommandHandlers } from "../ipc/bindings";
import type { MockStore } from "../ipc/mock/base";
import { buildMockHandlers } from "../ipc/mock/install";
import App from "../App";
import { peekStudyScope } from "../features/study/scope";
import { tauriFiles } from "../features/import/api";
import { applyProfileSwitch, createQueryClient, IpcQueryProvider } from "../ipc/queries";
import { type CommandBus, createCommandBus } from "../platform";
import { resetDeepLinks } from "../platform/deeplinks";
import { AppFrame } from "./AppFrame";
import type { FrameMounts } from "./FrameMounts";
import type { Route } from "./navigation";
import { DEFAULT_OVERLAYS, type ScreenContext, type ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

beforeAll(async () => {
  await Promise.all([
    import("./HeadlessMounts"),
    import("./ProfilesSheet"),
    import("../features/import/ImportSheet"),
    import("../features/import/ExportSheet"),
    import("../features/filtered/CustomStudyDialog"),
    import("../features/onboarding/OnboardingHost"),
    import("../features/filtered/CustomStudyDialog"),
  ]);
});

/** Each Study mount is a new session, over the scope asked for; Keep going widens it in place. */
let sessions = 0;
function FakeStudy({ param }: ScreenContext) {
  const [session] = useState(() => (sessions += 1));
  const [scope, setScope] = useState(peekStudyScope);
  return (
    <>
      <h1>{`study ${param ?? "everything"}`}</h1>
      <p>{`session ${String(session)}`}</p>
      <p>{`scope ${scope}`}</p>
      <button
        type="button"
        onClick={() => {
          setScope("collection");
        }}
      >
        Keep going
      </button>
    </>
  );
}

const SCREENS: ScreenRegistry = {
  today: () => <h1>today screen</h1>,
  deck: ({ param }: ScreenContext) => <h1>{`deck ${param ?? ""}`}</h1>,
  study: (context: ScreenContext) => <FakeStudy {...context} />,
};

const fileLink = (path: string) => `jade://import?file=${encodeURIComponent(path)}`;
const studyLink = (deck: string) => `jade://study/${encodeURIComponent(deck)}`;

let store: MockStore;
let bus: CommandBus;

/** The mock backend, with some commands replaced. */
function backend(over: Partial<MockCommandHandlers> = {}) {
  const built = buildMockHandlers("typical");
  store = built.store;
  mockCommands({ ...built.handlers, ...over });
}

function launch({ mounts, route }: { mounts?: FrameMounts; route?: Route } = {}) {
  bus = createCommandBus();
  return renderThemed(
    <StrictMode>
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={SCREENS}
          overlays={DEFAULT_OVERLAYS}
          mounts={{ deepLinks: true, ...mounts }}
          initialRoute={route}
        />
      </CommandBusContext>
    </StrictMode>,
    { platform: "linux" },
  );
}

/** A link while the app runs, once the frame has taken the queue (the shell emits only then). */
async function arrive(...urls: string[]) {
  await act(async () => {
    for (const url of urls) await emit("deep_link", { url });
  });
}
const running = async (options?: Parameters<typeof launch>[0]) => {
  const take = vi.spyOn(commands, "appTakeDeepLinks");
  const view = launch(options);
  await waitFor(() => {
    expect(take).toHaveBeenCalled();
  });
  await settle();
  return view;
};
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
const dispatch = (action: Parameters<CommandBus["dispatch"]>[0]) => {
  act(() => {
    bus.dispatch(action, "menu");
  });
};

const sheet = () => screen.findByRole("dialog", { name: "Import" });
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const says = async (text: string) => {
  expect(await screen.findAllByText(text)).not.toHaveLength(0);
};

beforeEach(() => {
  backend();
});
afterEach(() => {
  cleanup();
  act(() => {
    toast.dismiss();
  });
  vi.restoreAllMocks();
  resetDeepLinks();
  clearMocks();
});

describe("a file opened from outside", () => {
  it("its finished import goes at a profile switch, and the same file opens again", async () => {
    await running();
    await arrive(fileLink("/home/me/Spanish.apkg"));
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await within(dialog).findByText("Import complete")).toBeInTheDocument();
    act(() => {
      applyProfileSwitch(createQueryClient());
    });
    expect(screen.getByRole("dialog", { name: "Import" })).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: "Choose File…" })).toBeInTheDocument();
    await arrive(fileLink("/home/me/Spanish.apkg"));
    expect(await within(dialog).findByText("Spanish.apkg")).toBeInTheDocument();
  });

  it("first launch: a queued .apkg opens the Import sheet at that file, once", async () => {
    store.deepLinks.push(fileLink("/home/me/My Deck (1).apkg"));
    launch();
    const dialog = await sheet();
    expect(within(dialog).getByText("My Deck (1).apkg")).toBeInTheDocument();
    expect(within(dialog).getByText("Deck package")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("while running: the event opens the sheet, and Import imports that file", async () => {
    const importApkg = vi.spyOn(commands, "importApkg");
    await running();
    await arrive(fileLink("/x/French.apkg"));
    const dialog = await sheet();
    expect(importApkg).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledTimes(1);
    expect(importApkg.mock.calls[0]?.[0]).toBe("/x/French.apkg");
  });

  it("a .colpkg waits for the same replace confirmation as a picked one", async () => {
    const importColpkg = vi.spyOn(commands, "importColpkg");
    await running();
    await arrive(fileLink("/x/backup.colpkg"));
    const dialog = await sheet();
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    await settle();
    expect(importColpkg).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: /^Replace/ }));
    await waitFor(() => {
      expect(importColpkg).toHaveBeenCalledTimes(1);
    });
  });

  it("no profile is open: the sheet opens and the import says it didn't finish", async () => {
    const closed = () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- typed command error
      throw { kind: "CollectionNotOpen", message: "no collection" };
    };
    backend({ importInspectPackage: closed, importApkg: closed, configGetJson: closed });
    store.deepLinks.push(fileLink("/x/French.apkg"));
    launch({ mounts: { onboarding: {} } });
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Import" }));
    expect(await within(await sheet()).findByRole("alert")).toHaveAttribute("data-error-kind");
  });

  it("the file is gone: Import shows the sheet's own error, with a way back", async () => {
    await running();
    await arrive(fileLink("/x/broken.apkg"));
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Import" }));
    expect(await within(await sheet()).findByRole("alert")).toHaveAttribute(
      "data-error-kind",
      "ImportFailed",
    );
    expect(screen.getByRole("button", { name: "Choose Another File…" })).toBeInTheDocument();
  });

  it("a file type the app can't import: the sheet says so", async () => {
    await running();
    await arrive(fileLink("/x/photo.png"));
    expect(within(await sheet()).getByRole("alert")).toHaveTextContent("photo.png");
  });

  it("over a study session: the sheet opens and the session stays", async () => {
    await running({ route: { screen: "study", param: "Japanese" } });
    await arrive(fileLink("/x/French.apkg"));
    await sheet();
    expect(screen.getByText("study Japanese")).toBeInTheDocument();
  });
});

describe("something else is open", () => {
  it("the welcome flow: the file opens once the welcome is finished", async () => {
    const onboarding = {
      ...commands,
      configGetJson: () => Promise.resolve({ status: "ok" as const, data: null }),
    } as OnboardingApi;
    store.deepLinks.push(fileLink("/x/French.apkg"));
    launch({ mounts: { onboarding: { api: onboarding } } });
    await screen.findByRole("dialog", { name: "Remember more, review less" });
    await settle();
    expect(screen.queryByText("French.apkg")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    await userEvent.click(screen.getByRole("button", { name: /^Start empty/ }));
    expect(within(await sheet()).getByText("French.apkg")).toBeInTheDocument();
  });

  it("the welcome's own Import choice opens one sheet, at the waiting file", async () => {
    const onboarding = {
      ...commands,
      configGetJson: () => Promise.resolve({ status: "ok" as const, data: null }),
    } as OnboardingApi;
    store.deepLinks.push(fileLink("/x/French.apkg"));
    launch({ mounts: { onboarding: { api: onboarding } } });
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    await userEvent.click(screen.getByRole("button", { name: /^Import a deck/ }));
    expect(await screen.findByText("French.apkg")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it.each([
    ["fails", () => Promise.resolve({ status: "error", error: { kind: "Internal", message: "" } })],
    ["rejects", () => Promise.reject(new Error("backend down"))],
    ["says it is done", () => Promise.resolve({ status: "ok", data: true })],
  ])("the welcome's own check %s: the file still opens", async (_, second) => {
    // StrictMode runs the frame's check twice; the ones after that are the welcome's own.
    let reads = 0;
    const configGetJson = () =>
      (reads += 1) <= 2 ? Promise.resolve({ status: "ok", data: null }) : second();
    store.deepLinks.push(fileLink("/x/French.apkg"));
    launch({ mounts: { onboarding: { api: { ...commands, configGetJson } as OnboardingApi } } });
    expect(await screen.findByText("French.apkg")).toBeInTheDocument();
    expect(reads).toBeGreaterThan(2);
  });

  it("a finished welcome holds nothing back", async () => {
    store.config.set("onboardingDone", true);
    store.deepLinks.push(fileLink("/x/French.apkg"));
    launch({ mounts: { onboarding: {} } });
    expect(within(await sheet()).getByText("French.apkg")).toBeInTheDocument();
  });

  it("the Import sheet with no file yet takes the file, without opening again", async () => {
    await running();
    dispatch("import");
    const dialog = await sheet();
    await arrive(fileLink("/x/French.apkg"));
    expect(await within(dialog).findByText("French.apkg")).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });

  it("the Import sheet with a file keeps it; the next file waits, says so, then opens", async () => {
    await running();
    await arrive(fileLink("/x/a.apkg"));
    const dialog = await sheet();
    await arrive(fileLink("/x/b.apkg"));
    await says("Close Import to open b.apkg.");
    expect(within(dialog).getByText("a.apkg")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(await sheet()).getByText("b.apkg")).toBeInTheDocument();
  });

  it("a file the user picked keeps its place too", async () => {
    vi.spyOn(tauriFiles, "pickImport").mockResolvedValue("/x/picked.apkg");
    await running();
    dispatch("import");
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Choose File…" }));
    await screen.findByText("picked.apkg");
    await arrive(fileLink("/x/b.apkg"));
    await says("Close Import to open b.apkg.");
    expect(screen.getByText("picked.apkg")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("b.apkg")).toBeInTheDocument();
  });

  it.each([
    ["picks one: it stays, the other waits", "/x/picked.apkg", "picked.apkg"],
    ["cancels: the sheet takes the other", null, "b.apkg"],
  ])("a file arrives while the user is choosing one, who %s", async (_, picked, shown) => {
    let answer: (path: string | null) => void = () => undefined;
    vi.spyOn(tauriFiles, "pickImport").mockReturnValue(new Promise((r) => (answer = r)));
    await running();
    dispatch("import");
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Choose File…" }));
    await arrive(fileLink("/x/b.apkg"));
    await settle();
    expect(screen.queryByText("b.apkg")).toBeNull();
    await act(async () => {
      answer(picked);
      await Promise.resolve();
    });
    expect(await screen.findByText(shown)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    if (picked) {
      expect(await screen.findByText("b.apkg")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    }
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a picker that outlives its sheet changes nothing in the next one", async () => {
    let answer: (path: string | null) => void = () => undefined;
    vi.spyOn(tauriFiles, "pickImport").mockReturnValue(new Promise((r) => (answer = r)));
    await running();
    dispatch("import");
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Choose File…" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await arrive(fileLink("/x/a.apkg"));
    await screen.findByText("a.apkg");
    await act(async () => {
      answer(null);
      await Promise.resolve();
    });
    await arrive(fileLink("/x/b.apkg"));
    await settle();
    expect(screen.getByText("a.apkg")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("b.apkg")).toBeInTheDocument();
  });

  it("a study link right behind a file waits for the sheet still on its way", async () => {
    store.deepLinks.push(fileLink("/x/a.apkg"), studyLink("Japanese"));
    launch();
    const dialog = await sheet();
    await says("Close Import to open Japanese.");
    await settle();
    expect(screen.queryByText("study Japanese")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await heading("study Japanese");
  });

  it("Custom Study closed by leaving its deck holds nothing back", async () => {
    await running({ route: { screen: "deck", param: "1001" } });
    dispatch("customStudy");
    await screen.findByRole("dialog", { name: /Custom Study/ });
    // From a control: under an open sheet a menu item no longer leaves the screen (KEYS-GUARD).
    act(() => {
      bus.dispatch("goToday", "program");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await arrive(fileLink("/x/French.apkg"));
    expect(await screen.findByText("French.apkg")).toBeInTheDocument();
  });

  it("a running import is never interrupted", async () => {
    let finish: () => void = () => undefined;
    const importApkg = vi.fn(async (args: Parameters<MockCommandHandlers["importApkg"]>[0]) => {
      if (args.path.endsWith("a.apkg")) await new Promise<void>((r) => (finish = r));
      return buildMockHandlers("typical").handlers.importApkg(args);
    });
    backend({ importApkg });
    const cancel = vi.spyOn(commands, "jobsCancel");
    await running();
    await arrive(fileLink("/x/a.apkg"));
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
    await arrive(fileLink("/x/b.apkg"));
    // The menu's Import… while the sheet is up changes nothing either.
    dispatch("import");
    await settle();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(cancel).not.toHaveBeenCalled();
    // Nothing asks to close it, and Escape doesn't: its result would be lost.
    expect(screen.queryByText("Close Import to open b.apkg.")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await settle();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    await says("Close Import to open b.apkg.");
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByText("b.apkg")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledTimes(1);
  });

  it("another sheet or dialog keeps its place; the file opens when it closes", async () => {
    await running({ mounts: { profiles: {} } });
    dispatch("switchProfile");
    await screen.findByRole("tab", { name: "Profiles" });
    await arrive(fileLink("/x/French.apkg"));
    await says("Close Profiles and Backups to open French.apkg.");
    expect(screen.queryByRole("dialog", { name: "Import" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(within(await sheet()).getByText("French.apkg")).toBeInTheDocument();
  });

  it("several files at once open one after another, in order", async () => {
    store.deepLinks.push(fileLink("/x/a.apkg"), fileLink("/x/b.apkg"), fileLink("/x/c.colpkg"));
    launch();
    for (const name of ["a.apkg", "b.apkg", "c.colpkg"]) {
      expect(await screen.findByText(name)).toBeInTheDocument();
      await userEvent.click(within(await sheet()).getByRole("button", { name: "Cancel" }));
    }
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a study link", () => {
  it("makes the deck current and opens Study on it", async () => {
    store.deepLinks.push(studyLink("Japanese"));
    launch();
    await heading("study Japanese");
    expect(store.decks.find((d) => d.id === store.currentDeckId)?.name).toBe("Japanese");
  });

  it("finds a subdeck by its full name, whatever the case", async () => {
    const sub = store.decks.find((d) => d.name.includes("::"));
    if (!sub) throw new Error("the fixture has no subdeck");
    await running();
    await arrive(studyLink(sub.name.toUpperCase()));
    await heading(`study ${sub.name}`);
  });

  it("during another session: Study moves to the linked deck", async () => {
    await running({ route: { screen: "study", param: "Spanish" } });
    await arrive(studyLink("Japanese"));
    await heading("study Japanese");
  });

  it("to the deck on show: a new session on that deck, also after Keep going", async () => {
    await running({ route: { screen: "study", param: "Japanese" } });
    const before = screen.getByText(/^session/).textContent;
    await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(screen.getByText("scope collection")).toBeInTheDocument();
    await arrive(studyLink("Japanese"));
    await screen.findByText("scope currentDeck");
    expect(screen.getByText(/^session/).textContent).not.toBe(before);
  });

  it("closes an open command palette", async () => {
    await running();
    dispatch("commandPalette");
    await screen.findByRole("dialog", { name: "Command Palette" });
    await arrive(studyLink("Japanese"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull();
    });
    await heading("study Japanese");
  });

  it.each([
    ["a link", () => arrive(fileLink("/x/a.apkg"))],
    [
      "its shortcut, pressed again,",
      async () => {
        dispatch("commandPalette");
        await settle();
        dispatch("import");
      },
    ],
  ])(
    "reveals bug: Escape works after %s closes the palette before its input has focus",
    async (_, close) => {
      await running();
      // The input takes focus in an animation frame: hold the frames until it has closed.
      const held: FrameRequestCallback[] = [];
      const frames = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((f) => held.push(f));
      dispatch("commandPalette");
      const palette = await screen.findByRole("dialog", { name: "Command Palette" });
      expect(within(palette).getByRole("combobox")).not.toHaveFocus();
      await close();
      frames.mockRestore();
      act(() => {
        for (const frame of held) frame(performance.now());
      });
      await sheet();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Import" })).toBeNull();
      });
    },
  );

  it("waits for an open sheet", async () => {
    await running();
    dispatch("import");
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Cancel" }));
    dispatch("export");
    await screen.findByRole("dialog", { name: "Export" });
    await arrive(studyLink("Japanese"));
    await says("Close Export to open Japanese.");
    await userEvent.keyboard("{Escape}");
    await heading("study Japanese");
  });

  it.each([
    ["a deck that doesn't exist", studyLink("No Such Deck")],
    ["a name that can't be decoded", "jade://study/%E0%A4%A"],
  ])("%s: says so and stays where it is", async (_, url) => {
    await running();
    await arrive(url);
    await says("Couldn’t open this deck");
    await says("This deck no longer exists.");
    expect(screen.getByRole("heading", { name: "today screen" })).toBeInTheDocument();
  });

  it("the decks can't be read: says so", async () => {
    await running();
    vi.spyOn(commands, "decksGetAll").mockRejectedValue(new Error("backend down"));
    await arrive(studyLink("Japanese"));
    await says("Couldn’t open the deck. Try again.");
  });
});

describe("the real entry point", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });
  const openApp = (search: string) => {
    window.history.replaceState(null, "", `/${search}`);
    store.config.set("onboardingDone", true);
    store.deepLinks.push(fileLink("/x/French.apkg"));
    renderThemed(
      <IpcQueryProvider>
        <App />
      </IpcQueryProvider>,
    );
  };

  it("the main window opens the file", async () => {
    openApp("");
    expect(await screen.findByText("French.apkg", {}, { timeout: 20_000 })).toBeInTheDocument();
  });

  it("another window leaves the queue to the main one", async () => {
    const take = vi.spyOn(commands, "appTakeDeepLinks");
    openApp("?window=settings");
    await screen.findByRole("tablist", {}, { timeout: 20_000 });
    await settle();
    expect(take).not.toHaveBeenCalled();
    expect(store.deepLinks).toHaveLength(1);
  });
});

describe("mounting again", () => {
  it("a frame mounted anew handles each link once, and the ones left waiting", async () => {
    const first = await running();
    await arrive(fileLink("/x/a.apkg"), fileLink("/x/b.apkg"));
    expect(within(await sheet()).getByText("a.apkg")).toBeInTheDocument();
    first.unmount();
    await arrive(fileLink("/x/c.apkg"));
    launch();
    for (const name of ["b.apkg", "c.apkg"]) {
      expect(await screen.findByText(name)).toBeInTheDocument();
      await userEvent.click(within(await sheet()).getByRole("button", { name: "Cancel" }));
    }
    await arrive(fileLink("/x/d.apkg"));
    expect(await screen.findByText("d.apkg")).toBeInTheDocument();
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Cancel" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
