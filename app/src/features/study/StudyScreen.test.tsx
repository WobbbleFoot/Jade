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
      expect(t.windowsOpen).toHaveBeenCalledWith({
        window: "deckOptions",
        deck: 1,
        suggested: false,
      });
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
    const target = await within(dialog).findByRole("button", { name: "Technical details" });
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
    expect(screen.getByRole("button", { name: /^Good, in / })).toBeInTheDocument();
    await t.user.keyboard("1");
    await settled();
    expect(t.answers.map((a) => a.rating)).toEqual(["again"]);
    t.off();
  });

  // STUDY-ANSWER-MENU: the real keyboard layer is installed here (installCommandBus). Keys inside
  // the sheet belong to the sheet, and the answer handlers must not turn Space into a reveal.
  it("Space on a button inside the Card Info sheet is not defaultPrevented (test 11)", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    const inner = await within(dialog).findAllByRole("button");
    const target = inner[0];
    if (!target) throw new Error("no button in the sheet");
    const event = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      target.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(t.answers).toEqual([]);
    // The sheet hides the screen behind it from the accessibility tree.
    expect(screen.getByRole("button", { name: /Show Answer/, hidden: true })).toBeInTheDocument();
    t.off();
  });

  // CARDINFO-FOCUS-RETURN: closing the study Card Info sheet gives focus back (WCAG 2.4.3).
  describe("Card Info focus return", () => {
    const closed = () =>
      waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

    it("goes back to the ••• button after opening from the menu and pressing Esc (test 15)", async () => {
      const t = setup();
      await settled();
      const more = screen.getByRole("button", { name: "More actions" });
      await t.user.click(more);
      const menu = await screen.findByRole("menu", { name: "More actions" });
      await t.user.click(within(menu).getByRole("menuitem", { name: /Card Info/ }));
      await screen.findByRole("dialog", { name: "Card Info" });
      await t.user.keyboard("{Escape}");
      await closed();
      await waitFor(() => {
        expect(more).toHaveFocus();
      });
      t.off();
    });

    it("goes back to the card area after opening with I and pressing Esc (test 16)", async () => {
      const t = setup();
      await settled();
      await t.user.keyboard("i");
      await screen.findByRole("dialog", { name: "Card Info" });
      await t.user.keyboard("{Escape}");
      await closed();
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Card area" })).toHaveFocus();
      });
      t.off();
    });

    it("fetches the next card's info when reopened for the next card (test 17)", async () => {
      const t = setup();
      await settled();
      await t.user.keyboard("i");
      await screen.findByRole("dialog", { name: "Card Info" });
      await waitFor(() => {
        expect(t.statsCalls).toEqual([1]);
      });
      await t.user.keyboard("{Escape}");
      await closed();
      await t.user.keyboard(" ");
      await t.user.keyboard("3");
      await settled();
      await t.user.keyboard("i");
      await screen.findByRole("dialog", { name: "Card Info" });
      await waitFor(() => {
        expect(t.statsCalls.at(-1)).toBe(2);
      });
      t.off();
    });

    it("leaves no dialog behind, however often it is opened and closed (test 18)", async () => {
      const t = setup();
      await settled();
      for (let i = 0; i < 3; i += 1) {
        await t.user.keyboard("i");
        await screen.findByRole("dialog", { name: "Card Info" });
        await t.user.keyboard("{Escape}");
        await closed();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
      }
      t.off();
    });
  });
});

// EDITNOTE-OUTSIDE-STUDY: Card Info's Edit opens the edit sheet over the Study screen, and a
// save re-renders the card being studied.
describe("StudyScreen Card Info Edit", { timeout: 30_000 }, () => {
  const REAL_CARD = 1_790_000_001_001;

  function setup() {
    const { handlers } = buildMockHandlers("typical");
    const notesRemove = vi.fn(handlers.notesRemove);
    const bury = vi.fn(handlers.schedulerBuryOrSuspend);
    mockCommands({
      ...handlers,
      notesRemove,
      schedulerBuryOrSuspend: bury,
      // The fake queue's cards and notes are not in the mock collection: answer with real ones.
      notesGet: async () =>
        handlers.notesGet({ id: (await handlers.statsCard({ cardId: REAL_CARD })).noteId }),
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
    return {
      off,
      calls: f.calls,
      answers: f.answers,
      notesRemove,
      bury,
      user: userEvent.setup(),
    };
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
    expect(screen.queryByRole("button", { name: /^Good, in / })).not.toBeInTheDocument();
    t.off();
  });

  // KEYS-GUARD with the real sheets. jsdom has no `isContentEditable`, so the rich field isn't a
  // text field here: what stops the key in this test is the open sheet alone.
  it("Ctrl+Backspace in the Edit sheet's field doesn't delete the note being studied", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("e");
    const sheet = await screen.findByRole("dialog", { name: "Edit Note" });
    const box = await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    act(() => {
      box.focus();
    });
    await t.user.keyboard("{Control>}{Backspace}{/Control}");
    await settled();
    expect(t.notesRemove).not.toHaveBeenCalled();
    await t.user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The same key with the sheet gone does delete it.
    await t.user.keyboard("{Control>}{Backspace}{/Control}");
    await waitFor(() => {
      expect(t.notesRemove).toHaveBeenCalledOnce();
    });
    t.off();
  });

  it("- with Card Info open doesn't bury the card behind it (KEYS-GUARD)", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    await screen.findByRole("dialog", { name: "Card Info" });
    await t.user.keyboard("-");
    await settled();
    expect(t.bury).not.toHaveBeenCalled();
    await t.user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await t.user.keyboard("-");
    await waitFor(() => {
      expect(t.bury).toHaveBeenCalledOnce();
    });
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

// AW-REF-c1 r1: a saved edit is a new change, so it ends the collection's redo chain; a Redo
// after it redoes something else and the session bar must not count the undone answer again.
describe("StudyScreen Redo after an edit", { timeout: 30_000 }, () => {
  const REAL_CARD = 1_790_000_001_001;

  function setup() {
    const { handlers } = buildMockHandlers("typical");
    const undoOut = {
      output: null,
      op: "answerCard" as const,
      changes: {} as never,
      undoStep: null,
    };
    mockCommands({
      ...handlers,
      // The fake queue's notes are not in the mock collection: edit a real one.
      notesGet: async () =>
        handlers.notesGet({ id: (await handlers.statsCard({ cardId: REAL_CARD })).noteId }),
      // Card Info describes a real card (the fake queue's ids are not in the mock collection).
      statsCard: () => handlers.statsCard({ cardId: REAL_CARD }),
      // The collection undoes and redoes answers (the fake queue keeps its own cards).
      collectionUndo: () => undoOut,
      collectionRedo: () => undoOut,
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
    return { bus, off, user: userEvent.setup() };
  }
  const settled = () =>
    act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
  /** Runs Undo or Redo and waits for its toast (the session has heard of it by then). */
  const run = async (bus: ReturnType<typeof createCommandBus>, action: "undo" | "redo") => {
    act(() => {
      toast.dismiss();
    });
    act(() => {
      bus.dispatch(action, "keyboard");
    });
    await screen.findAllByText(action === "undo" ? /^Undid / : /^Redid /);
    await settled();
  };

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

  async function answerGood(user: ReturnType<typeof userEvent.setup>) {
    await user.keyboard(" ");
    await user.keyboard(" ");
    await settled();
  }

  it("answer, Undo, a saved edit, Redo: the undone answer is not counted again", async () => {
    const t = setup();
    await settled();
    await answerGood(t.user);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    await run(t.bus, "undo");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
    await t.user.keyboard("e");
    const box = await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    const editor = (box as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("no editor");
    await act(async () => {
      editor.chain().focus().selectAll().insertContent("edited").run();
      await Promise.resolve();
    });
    await t.user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Note" })).not.toBeInTheDocument();
    });
    await run(t.bus, "redo");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
    t.off();
  });

  // CARDINFO-EDIT-REDO: the same holds for an edit saved from Card Info's own Edit.
  it("answer, Undo, an edit saved from Card Info, Redo: the undone answer is not counted again", async () => {
    const t = setup();
    await settled();
    await answerGood(t.user);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    await run(t.bus, "undo");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
    await t.user.keyboard("i");
    await t.user.click(await screen.findByRole("button", { name: "Edit Note" }));
    const box = await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    const editor = (box as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("no editor");
    await act(async () => {
      editor.chain().focus().selectAll().insertContent("edited").run();
      await Promise.resolve();
    });
    await t.user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Card Info" });
    await t.user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Card Info" })).not.toBeInTheDocument();
    });
    await run(t.bus, "redo");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
    t.off();
  });

  it("answer, Undo, Redo with nothing in between: the answer is counted again", async () => {
    const t = setup();
    await settled();
    await answerGood(t.user);
    await run(t.bus, "undo");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
    await run(t.bus, "redo");
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    t.off();
  });
});

// CARDINFO-BROWSE: Card Info's Browse (opened with I) hands the frame a `cid:<id>` search for the
// card being studied. Without a host handler there is no Browse button.
describe("StudyScreen Card Info Browse", { timeout: 30_000 }, () => {
  const REAL_CARD = 1_790_000_001_001;

  function setup(onBrowse?: (search: string) => void) {
    const { handlers } = buildMockHandlers("typical");
    mockCommands({ ...handlers, statsCard: () => handlers.statsCard({ cardId: REAL_CARD }) });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    const f = fakeApi(3);
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <StudyScreen deckName="Spanish" api={f.api} {...(onBrowse ? { onBrowse } : {})} />
      </CommandBusContext.Provider>,
    );
    return { off, user: userEvent.setup() };
  }
  const settled = () =>
    act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

  beforeAll(async () => {
    await import("../card-info/CardInfoSheet");
  });
  afterEach(() => {
    clearMocks();
  });

  it("I, then Browse, calls onBrowse with the studied card's cid: search", async () => {
    const onBrowse = vi.fn();
    const t = setup(onBrowse);
    await settled();
    await t.user.keyboard("i");
    await t.user.click(await screen.findByRole("button", { name: "Browse" }));
    // Card Info browses the card the backend described (statsCard is faked to REAL_CARD here).
    expect(onBrowse).toHaveBeenCalledTimes(1);
    expect(onBrowse).toHaveBeenCalledWith(`cid:${REAL_CARD}`);
    t.off();
  });

  it("without onBrowse, Card Info has no Browse button", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    expect(await screen.findByRole("button", { name: "Edit Note" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
    t.off();
  });
});
