/**
 * CUSTOM-STUDY-DECK, fix round: building a filtered deck makes it current, so the Study entry the
 * frame keeps must follow. The real Study screen, sheets and frame run over the mock backend.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { AppSettingsContext } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
import type { MockStore } from "../ipc/mock/base";
import { installMockIpc } from "../ipc/mock/install";
import { type CommandBus, createCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { DEFAULT_OVERLAYS, DEFAULT_SCREENS } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

const SESSION = "Custom Study Session";
/** Spanish: a normal deck with cards due in the typical data. */
const HOME = 1004;

let store: MockStore;
let bus: CommandBus;

beforeAll(async () => {
  await Promise.all([
    import("../features/study/StudyScreen"),
    import("../features/filtered/CustomStudyDialog"),
    import("../features/filtered/FilteredDeckSheet"),
    import("../features/deck/DeckOverview"),
  ]);
});
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  store.currentDeckId = HOME;
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const homeName = () => store.decks.find((d) => d.id === HOME)?.name ?? "";
const current = () => store.decks.find((d) => d.id === store.currentDeckId)?.name;
const dispatch = (action: Parameters<CommandBus["dispatch"]>[0]) => {
  act(() => {
    bus.dispatch(action, "menu");
  });
};
/** Study's heading (its own mark, so no other screen's counts): the deck it says it studies. */
const studied = () => document.querySelector("[data-deck-path-shown]")?.textContent ?? null;
const studies = (name: string) =>
  waitFor(
    () => {
      expect(studied()).toBe(name);
    },
    { timeout: 5_000 },
  );

async function studyHome() {
  bus = createCommandBus();
  renderThemed(
    <AppSettingsContext
      value={{ ui: DEFAULT_UI_PREFS, prefs: null, lastDeckId: HOME, loaded: true }}
    >
      <CommandBusContext value={bus}>
        <AppFrame
          platform="linux"
          tauri={false}
          storage={null}
          screens={DEFAULT_SCREENS}
          overlays={DEFAULT_OVERLAYS}
          initialRoute={{ screen: "today" }}
        />
      </CommandBusContext>
    </AppSettingsContext>,
    { platform: "linux" },
  );
  await screen.findByRole("heading", { level: 1 }, { timeout: 10_000 });
  dispatch("studyNow");
  await studies(homeName());
}

async function buildSession() {
  const user = userEvent.setup();
  dispatch("customStudy");
  const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
  await user.click(await within(dialog).findByRole("radio", { name: /ahead/i }));
  await user.click(within(dialog).getByRole("button", { name: "Build and Study" }));
  await studies(SESSION);
}

describe("Study follows the current deck", { timeout: 30_000 }, () => {
  it("undoing the build inside its session goes back to the deck studied before; redo returns", async () => {
    await studyHome();
    await buildSession();
    expect(current()).toBe(SESSION);

    dispatch("undo");
    await studies(homeName());
    expect(current()).toBe(homeName());
    // Custom Study is asked about that deck, not the one the undo removed.
    dispatch("customStudy");
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    expect(await within(dialog).findByRole("radio", { name: /ahead/i })).toBeInTheDocument();
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Custom Study" })).toBeNull();
    });

    dispatch("redo");
    await studies(SESSION);
    expect(current()).toBe(SESSION);
  });

  it("a filtered deck made from Study takes Study's place: Back doesn't resume it on that deck", async () => {
    const user = userEvent.setup();
    await studyHome();
    dispatch("newFilteredDeck");
    const dialog = await screen.findByRole("dialog", { name: "Create Filtered Deck" });
    await user.type(await within(dialog).findByRole("textbox", { name: /^Search/ }), "is:due");
    await user.click(within(dialog).getByRole("button", { name: "Build" }));
    await waitFor(() => {
      expect(store.currentDeckId).not.toBe(HOME);
    });
    const made = current() ?? "";
    await screen.findByRole("heading", { level: 1, name: made }, { timeout: 5_000 });
    dispatch("goBack");
    // Today, where Study was started; before the fix, Study "Spanish" on the filtered deck's cards.
    await waitFor(() => {
      const title = screen.getByRole("heading", { level: 1 });
      expect(title).not.toHaveTextContent(made);
    });
    expect(studied()).toBeNull();
  });
});
