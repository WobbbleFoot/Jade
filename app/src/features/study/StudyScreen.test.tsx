// Study route entry: the scope handed over by Today ("Study All", A-P11.01) reaches the core command.
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { createCommandBus, installCommandBus } from "../../platform";
import { peekStudyScope, requestStudyScope } from "./scope";
import type { StudyScope } from "./scope";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

async function mount() {
  const f = fakeApi(2);
  const scopes: (StudyScope | undefined)[] = [];
  const api = {
    ...f.api,
    queuedCards: (limit: number, scope?: StudyScope) => {
      scopes.push(scope);
      return f.api.queuedCards(limit, scope);
    },
  };
  renderThemed(<StudyScreen deckName="Spanish" api={api} />);
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
  return scopes;
}

describe("StudyScreen scope", () => {
  afterEach(() => {
    requestStudyScope("currentDeck");
  });

  it("asks the core for the whole collection after Study All, and names it", async () => {
    requestStudyScope("collection");
    const scopes = await mount();
    expect(scopes.length).toBeGreaterThan(0);
    expect(new Set(scopes)).toEqual(new Set(["collection"]));
    expect(screen.getByText("All decks")).toBeInTheDocument();
    // One-shot: the next session goes back to the current deck.
    expect(peekStudyScope()).toBe("currentDeck");
  });

  it("studies the current deck by default", async () => {
    const scopes = await mount();
    expect(new Set(scopes)).toEqual(new Set(["currentDeck"]));
    expect(screen.getByText("Spanish")).toBeInTheDocument();
  });
});

// WIRE-STUDY-ACTIONS: Deck Options (O) and Card Info (I) work while studying. The reviewer's
// handlers shadow the frame's on the command bus, so StudyScreen has to supply the real ones.
describe("StudyScreen actions", () => {
  const REAL_CARD = 1_790_000_001_001;

  function setup(windowsOpen: (args: { window: string }) => unknown = () => null) {
    const { handlers } = buildMockHandlers("typical");
    const windowsOpenSpy = vi.fn(windowsOpen);
    const statsCalls: number[] = [];
    mockCommands({
      ...handlers,
      windowsOpen: windowsOpenSpy as never,
      // The fake queue's card ids are not in the mock collection: answer with a real card's
      // figures but remember which id was asked for.
      statsCard: ({ cardId }) => {
        statsCalls.push(cardId);
        return handlers.statsCard({ cardId: REAL_CARD });
      },
    });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    const f = fakeApi(3);
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <StudyScreen deckName="Spanish" api={f.api} />
        <ToastViewport label="Notifications" closeLabel="Close" />
      </CommandBusContext.Provider>,
    );
    return {
      bus,
      off,
      windowsOpen: windowsOpenSpy,
      statsCalls,
      answers: f.answers,
      user: userEvent.setup(),
    };
  }
  const settled = () =>
    act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

  // The sheet is a lazy chunk; load it up front so a slow gate machine cannot race the dialog.
  beforeAll(async () => {
    await import("../card-info/CardInfoSheet");
  });

  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    clearMocks();
  });

  it("opens the Deck Options window for the openDeckOptions action", async () => {
    const t = setup();
    await settled();
    act(() => {
      t.bus.dispatch("openDeckOptions", "keyboard");
    });
    await waitFor(() => {
      expect(t.windowsOpen).toHaveBeenCalledWith({ window: "deckOptions" });
    });
    expect(screen.queryByText(/isn.t available yet/)).not.toBeInTheDocument();
    t.off();
  });

  it("opens the window exactly once when the platform defaults are registered too", async () => {
    const t = setup();
    await settled();
    act(() => {
      t.bus.dispatch("openDeckOptions", "menu");
    });
    await settled();
    expect(t.windowsOpen).toHaveBeenCalledTimes(1);
    t.off();
  });

  it("shows a toast when the window cannot be opened", async () => {
    const t = setup(() => {
      throw new Error("no window");
    });
    await settled();
    act(() => {
      t.bus.dispatch("openDeckOptions", "keyboard");
    });
    const shown = await screen.findAllByText("Couldn’t open that window. Try again.");
    expect(shown.length).toBeGreaterThan(0);
    t.off();
  });

  it("I opens Card Info for the card being studied", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    await waitFor(() => {
      expect(t.statsCalls).toEqual([1]);
    });
    expect(within(dialog).queryByText(/No card selected/)).not.toBeInTheDocument();
    t.off();
  });

  it("the ••• menu item opens Card Info too", async () => {
    const t = setup();
    await settled();
    await t.user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu", { name: "More actions" });
    await t.user.click(within(menu).getByRole("menuitem", { name: /Card Info/ }));
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    expect(within(dialog).queryByText(/No card selected/)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(t.statsCalls).toEqual([1]);
    });
    t.off();
  });

  // KEY-GUARD: the reviewer's keydown handler ignores keys that come from inside a dialog.
  it("key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    const inner = await within(dialog).findAllByRole("button");
    const target = inner[0];
    if (!target) throw new Error("no button in the sheet");
    act(() => {
      target.focus();
    });
    await t.user.keyboard("1");
    await t.user.keyboard(" ");
    await settled();
    expect(t.answers).toEqual([]);
    // Closing the sheet hands the keys back to the reviewer.
    await t.user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Card Info" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    await t.user.keyboard(" ");
    expect(screen.getByRole("button", { name: /^Good, next in/ })).toBeInTheDocument();
    await t.user.keyboard("1");
    await settled();
    expect(t.answers.map((a) => a.rating)).toEqual(["again"]);
    t.off();
  });
});

// EDITNOTE-OUTSIDE-STUDY: Card Info's Edit opens the edit sheet over the Study screen, and a
// save re-renders the card being studied.
describe("StudyScreen Card Info Edit", { timeout: 30_000 }, () => {
  const REAL_CARD = 1_790_000_001_001;

  function setup() {
    const { handlers } = buildMockHandlers("typical");
    mockCommands({
      ...handlers,
      // The fake queue's card ids are not in the mock collection: answer with a real card's figures.
      statsCard: () => handlers.statsCard({ cardId: REAL_CARD }),
    });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    const f = fakeApi(3);
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <StudyScreen deckName="Spanish" api={f.api} />
        <ToastViewport label="Notifications" closeLabel="Close" />
      </CommandBusContext.Provider>,
    );
    return { off, calls: f.calls, answers: f.answers, user: userEvent.setup() };
  }
  const settled = () =>
    act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

  beforeAll(async () => {
    const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
    Range.prototype.getClientRects = empty;
    Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    await import("../card-info/CardInfoSheet");
    await import("../editor/EditNoteSheet");
  });
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    clearMocks();
  });

  async function typeIntoFront(text: string) {
    const box = await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    const editor = (box as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("no editor");
    await act(async () => {
      editor.chain().focus().selectAll().insertContent(text).run();
      await Promise.resolve();
    });
  }

  it("I, then Edit, then Save re-fetches the current card", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    await t.user.click(await screen.findByRole("button", { name: "Edit Note" }));
    await screen.findByRole("dialog", { name: "Edit Note" });
    await typeIntoFront("edited");
    const before = t.calls.render;
    await t.user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(t.calls.render).toBeGreaterThan(before);
    });
    expect(await screen.findByRole("dialog", { name: "Card Info" })).toBeInTheDocument();
    t.off();
  });

  it("the Reviewer keys are inert behind both sheets", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    await screen.findByRole("dialog", { name: "Card Info" });
    await t.user.click(await screen.findByRole("button", { name: "Edit Note" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Note" });
    await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    await t.user.keyboard(" ");
    await t.user.keyboard("1");
    await settled();
    expect(t.answers).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Good, next in/ })).not.toBeInTheDocument();
    t.off();
  });

  it("E with no Card Info open still opens the Reviewer's edit sheet", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("e");
    expect(await screen.findByRole("dialog", { name: "Edit Note" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Card Info" })).not.toBeInTheDocument();
    t.off();
  });
});
