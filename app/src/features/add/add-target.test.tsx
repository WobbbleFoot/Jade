/**
 * OPTIONS-WINDOW f: what the Add window shows for the deck it is opened for (`windows_target`),
 * also when it is already open. Nothing typed: that deck's defaults, or the usual ones when no
 * deck is named. Something typed: only a named deck changes anything, and only the deck.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { commands, type DeckId, type Notetype } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { nextCollection, useCollectionEpoch } from "../../ipc/collection-epoch";
import { connectMenuEvents, createCommandBus, registerDefaultHandlers } from "../../platform";
import { DeckOverview } from "../deck/DeckOverview";
import { wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

let win: FakeWindow;
let store: MockStore;
/** What `windows_target` answers: the deck, and whether it is only suggested. */
let target: DeckId | null;
let suggested: boolean;
const answer = () => ({
  status: "ok" as const,
  data: target === null ? null : { deck: target, suggested },
});
let addToCurrentDeck: boolean;

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => win.api }));

const BASIC = 1_700_000_000_001;
const REVERSED = 1_700_000_000_002;
const CLOZE = 1_700_000_000_003;
const SPANISH = 1004;
const BIOLOGY = 1005;

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  win = fakeWindow();
  target = null;
  suggested = false;
  addToCurrentDeck = true;
  store.config.set("curModel", BASIC);
  store.config.set(`_deck_${BIOLOGY}_lastNotetype`, CLOZE);
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

function apiFor(over: Partial<AddApi> = {}): AddApi {
  return {
    ...commands,
    windowsTarget: () => Promise.resolve(answer()),
    configGetPreferences: async () => {
      const r = await commands.configGetPreferences();
      return r.status === "ok" ? { status: "ok", data: { ...r.data, addToCurrentDeck } } : r;
    },
    ...over,
  };
}
function renderAdd(over: Partial<AddApi> = {}) {
  renderThemed(
    <>
      <AddWindow api={apiFor(over)} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
}

const field = (name: string) =>
  screen.findByRole<HTMLElement & { editor?: Editor }>("textbox", { name }, { timeout: 10_000 });
const deckBox = () => screen.getByRole("combobox", { name: "Deck" });
const typeBox = () => screen.getByRole("combobox", { name: "Note type" });
/** Lets every answer that is not held back arrive and render. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
async function type(name: string, text: string) {
  const { editor } = await field(name);
  if (!editor) throw new Error(`no editor for ${name}`);
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}
async function pick(box: HTMLElement, name: string) {
  await userEvent.click(box);
  await userEvent.click(await screen.findByRole("option", { name }));
  await settle();
}
/** The window is opened again: for `deck` (or only `hint`ing at it), or with none named (Ctrl+N). */
async function openAgain(deck: DeckId | null, hint = false) {
  target = deck;
  suggested = hint;
  act(() => {
    win.emit("window_target_changed");
  });
  await settle();
}
const clickAdd = async () => {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
};
function hold() {
  let release: () => void = () => undefined;
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release };
}
/** A filtered deck in the collection; returns its id. */
function filteredDeck(): DeckId {
  const like = store.decks.find((d) => d.id === SPANISH);
  if (!like) throw new Error("no Spanish deck");
  store.decks.push({ ...like, id: 77, name: "Cram", kind: { filtered: {} as never } });
  return 77;
}

describe("opening Add for a deck", { timeout: 30_000 }, () => {
  it.each([true, false])(
    "shows that deck and its usual note type (add to current deck: %s)",
    async (on) => {
      addToCurrentDeck = on;
      store.currentDeckId = SPANISH;
      store.config.set(`_nt_${BASIC}_lastDeck`, SPANISH);
      store.config.set(`_nt_${CLOZE}_lastDeck`, SPANISH);
      target = BIOLOGY;
      renderAdd();
      await field("Text");
      expect(typeBox()).toHaveValue("Cloze");
      expect(deckBox()).toHaveValue("Biology");
    },
  );

  it.each(["deleted", "filtered"])("a %s deck counts as none", async (which) => {
    store.currentDeckId = SPANISH;
    target = which === "deleted" ? 987_654 : filteredDeck();
    renderAdd();
    await field("Front");
    expect(typeBox()).toHaveValue("Basic");
    expect(deckBox()).toHaveValue("Spanish");
  });

  it("listens before it reads the deck, so none named meanwhile is missed", async () => {
    let listening = 0;
    renderAdd({
      windowsTarget: () => {
        listening = win.targetListeners;
        return Promise.resolve(answer());
      },
    });
    await field("Front");
    expect(listening).toBe(1);
  });
});

describe("opening Add again while it is open", { timeout: 30_000 }, () => {
  it("for a deck, nothing typed: that deck with its usual note type", async () => {
    store.currentDeckId = SPANISH;
    renderAdd();
    await field("Front");
    expect(deckBox()).toHaveValue("Spanish");
    await openAgain(BIOLOGY);
    await field("Text");
    expect(typeBox()).toHaveValue("Cloze");
    expect(deckBox()).toHaveValue("Biology");
  });

  it.each([true, false])(
    "for a deck, something typed: only the deck changes (add to current deck: %s)",
    async (on) => {
      addToCurrentDeck = on;
      store.config.set(`_nt_${BASIC}_lastDeck`, SPANISH);
      renderAdd();
      await field("Front");
      await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
      await type("Front", "la casa");
      await type("Back", "the house");
      await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "viaje ");
      await openAgain(BIOLOGY);
      expect(deckBox()).toHaveValue("Biology");
      expect(typeBox()).toHaveValue("Basic");
      expect(await field("Front")).toHaveTextContent("la casa");
      expect(await field("Back")).toHaveTextContent("the house");
      expect(screen.getByRole("button", { name: /\bviaje$/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Keep Back after adding" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    },
  );

  it("with no deck, nothing typed: the defaults again, as they are now", async () => {
    renderAdd();
    await field("Front");
    await pick(typeBox(), "Basic (and reversed card)");
    await pick(deckBox(), "Japanese");
    store.currentDeckId = BIOLOGY;
    await openAgain(null);
    await field("Text");
    expect(typeBox()).toHaveValue("Cloze");
    expect(deckBox()).toHaveValue("Biology");
  });

  it("with no deck, something typed: nothing changes", async () => {
    renderAdd();
    await type("Front", "la casa");
    await pick(deckBox(), "Japanese");
    store.currentDeckId = BIOLOGY;
    await openAgain(null);
    expect(deckBox()).toHaveValue("Japanese");
    expect(typeBox()).toHaveValue("Basic");
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  it.each([BIOLOGY, null])("text only in the second field stays (deck: %s)", async (deck) => {
    renderAdd();
    await type("Back", "the house");
    await openAgain(deck);
    expect(typeBox()).toHaveValue("Basic");
    expect(await field("Back")).toHaveTextContent("the house");
  });

  it.each([true, false])("shows a deck made after Add opened (typed: %s)", async (typedFirst) => {
    renderAdd();
    await field("Front");
    if (typedFirst) await type("Front", "la casa");
    const added = await commands.decksAdd("Chemistry");
    if (added.status !== "ok") throw new Error("deck not added");
    const made = store.decks.find((d) => d.name === "Chemistry");
    await openAgain(made?.id ?? null);
    expect(deckBox()).toHaveValue("Chemistry");
    expect((await field("Front")).textContent).toBe(typedFirst ? "la casa" : "");
  });

  it.each(["deleted", "filtered"])("a %s deck changes nothing typed", async (which) => {
    store.currentDeckId = SPANISH;
    renderAdd();
    await type("Front", "la casa");
    await openAgain(which === "deleted" ? 987_654 : filteredDeck());
    expect(deckBox()).toHaveValue("Spanish");
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  it.each(["deleted", "filtered"])(
    "with no deck, something typed on a deck that is %s now: the default deck, shown",
    async (which) => {
      renderAdd();
      await type("Front", "la casa");
      await pick(deckBox(), "Japanese");
      store.decks = store.decks.flatMap((d) =>
        d.id !== 1001
          ? [d]
          : which === "deleted"
            ? []
            : [{ ...d, kind: { filtered: {} as never } }],
      );
      await openAgain(null);
      expect(deckBox()).toHaveValue("Default");
      expect(await field("Front")).toHaveTextContent("la casa");
    },
  );

  it("nothing typed: the tags stay, also with another note type", async () => {
    renderAdd();
    await field("Front");
    await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "viaje ");
    await openAgain(null);
    expect(screen.getByRole("button", { name: /\bviaje$/ })).toBeInTheDocument();
    await openAgain(BIOLOGY);
    await field("Text");
    expect(screen.getByRole("button", { name: /\bviaje$/ })).toBeInTheDocument();
  });

  it("Ctrl+Enter in a field's own dialog is the dialog's: no note is added", async () => {
    const notesAdd = vi.spyOn(commands, "notesAdd");
    renderAdd();
    const front = await field("Front");
    const editor = (front as { editor?: Editor }).editor;
    act(() => {
      editor?.chain().focus().insertContent("area ").run();
    });
    await userEvent.click(await screen.findByRole("button", { name: "MathJax Inline" }));
    let dialog = await screen.findByRole("dialog", { name: "MathJax" });
    await userEvent.type(within(dialog).getByRole("textbox"), "x^2");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(front).toHaveTextContent("area \\(x^2\\)");
    await userEvent.click(screen.getByRole("button", { name: "Record audio into Front" }));
    dialog = await screen.findByRole("dialog", { name: "Record Audio" });
    dialog.focus();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(dialog).toBeInTheDocument();
    expect(notesAdd).not.toHaveBeenCalled();
    notesAdd.mockRestore();
  });

  it.each([
    ["MathJax Inline", "MathJax"],
    ["Record audio into Front", "Record Audio"],
  ])("an open dialog counts as something typed: %s", async (button, title) => {
    renderAdd();
    // The format bar shows on the field the user is in.
    const front = await field("Front");
    act(() => {
      front.focus();
    });
    await userEvent.click(await screen.findByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog", { name: title });
    await openAgain(BIOLOGY);
    expect(dialog).toBeInTheDocument();
    const [cancel] = within(dialog).getAllByRole("button", { name: /^(Cancel|Close)$/ });
    if (!cancel) throw new Error("no way out of the dialog");
    await userEvent.click(cancel);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(typeBox()).toHaveValue("Basic");
    expect(deckBox()).toHaveValue("Biology");
    // Closed with nothing put in: blank again.
    await openAgain(BIOLOGY);
    await field("Text");
    expect(typeBox()).toHaveValue("Cloze");
  });

  it("Add Cards on a deck's page, a note added, then plain Adds from anywhere: still that deck", async () => {
    store.currentDeckId = SPANISH;
    const added = await commands.decksAdd("Chemistry");
    const id = store.decks.find((d) => d.name === "Chemistry")?.id;
    if (added.status !== "ok" || id === undefined) throw new Error("deck not added");
    const open = vi.spyOn(commands, "windowsOpen").mockImplementation((_kind, deck, hint) => {
      target = deck;
      suggested = hint;
      return Promise.resolve({ status: "ok", data: null });
    });
    // The main window, on the deck's page, with its usual handlers.
    const bus = createCommandBus();
    const off = registerDefaultHandlers(bus);
    const page = renderThemed(
      <CommandBusContext.Provider value={bus}>
        <DeckOverview deckId={id} />
      </CommandBusContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add Cards" }));
    await waitFor(() => {
      expect(open).toHaveBeenLastCalledWith("add", id, false);
    });
    renderAdd();
    await type("Front", "el agua");
    await clickAdd();
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Front" }).textContent).toBe("");
    });
    /** Add in the main window, as Ctrl+N; then the Add window hears of it. */
    const plainAdd = async (calls: number, deck: DeckId | null) => {
      bus.dispatch("openAdd", "keyboard");
      await waitFor(() => {
        expect(open).toHaveBeenCalledTimes(calls);
      });
      expect(open).toHaveBeenLastCalledWith("add", deck, deck !== null);
      await openAgain(target, suggested);
      expect(deckBox()).toHaveValue("Chemistry");
    };
    await plainAdd(2, id);
    page.unmount();
    await plainAdd(3, null);
    off();
    open.mockRestore();
  });

  // A plain Add on a deck's page: the deck is only suggested (OPTIONS-WINDOW f, review 2).
  describe("with a deck only suggested", () => {
    beforeEach(() => {
      store.currentDeckId = SPANISH;
      store.config.set(`_nt_${BASIC}_lastDeck`, 1001);
    });

    it("a first note goes to that deck, with its usual note type", async () => {
      [target, suggested] = [BIOLOGY, true];
      renderAdd();
      await field("Text");
      expect([typeBox(), deckBox()].map((b) => (b as HTMLInputElement).value)).toEqual([
        "Cloze",
        "Biology",
      ]);
    });

    it("nothing typed: that deck", async () => {
      renderAdd();
      await field("Front");
      await openAgain(BIOLOGY, true);
      await field("Text");
      expect(deckBox()).toHaveValue("Biology");
    });

    it("something typed: nothing changes", async () => {
      renderAdd();
      await type("Front", "la casa");
      await pick(deckBox(), "Japanese");
      await openAgain(BIOLOGY, true);
      expect(deckBox()).toHaveValue("Japanese");
      expect(typeBox()).toHaveValue("Basic");
      expect(await field("Front")).toHaveTextContent("la casa");
    });

    it("“Add cards to the current deck” off: the note type's last deck", async () => {
      addToCurrentDeck = false;
      [target, suggested] = [BIOLOGY, true];
      renderAdd();
      await field("Front");
      expect(typeBox()).toHaveValue("Basic");
      expect(deckBox()).toHaveValue("Japanese");
    });

    it("a filtered deck suggests nothing", async () => {
      [target, suggested] = [filteredDeck(), true];
      renderAdd();
      await field("Front");
      expect(deckBox()).toHaveValue("Spanish");
    });

    it("Add pressed in the Add window itself keeps the note on that deck", async () => {
      const bus = createCommandBus();
      const plain = vi.fn();
      bus.register("openAdd", plain);
      [target, suggested] = [BIOLOGY, true];
      renderThemed(
        <CommandBusContext.Provider value={bus}>
          <AddWindow api={apiFor()} />
        </CommandBusContext.Provider>,
      );
      await field("Text");
      act(() => {
        bus.dispatch("openAdd", "keyboard");
      });
      await settle();
      expect(plain).not.toHaveBeenCalled();
      expect(deckBox()).toHaveValue("Biology");
    });
  });

  it("Add in the native menu, on a deck's page, opens Add with that deck suggested", async () => {
    store.currentDeckId = SPANISH;
    const open = vi.spyOn(commands, "windowsOpen");
    const bus = createCommandBus();
    const off = registerDefaultHandlers(bus);
    const disconnect = await connectMenuEvents(bus);
    const page = renderThemed(
      <CommandBusContext.Provider value={bus}>
        <DeckOverview deckId={BIOLOGY} />
      </CommandBusContext.Provider>,
    );
    await screen.findByRole("heading", { level: 1, name: /Biology/ });
    // What the shell sends the focused window (shell/menu.rs).
    act(() => {
      win.emit("menu_action", { action: "openAdd" });
    });
    await waitFor(() => {
      expect(open.mock.calls).toEqual([["add", BIOLOGY, true]]);
    });
    // The page is gone: another screen is on show.
    page.unmount();
    win.emit("menu_action", { action: "openAdd" });
    await waitFor(() => {
      expect(open).toHaveBeenLastCalledWith("add", null, false);
    });
    disconnect();
    off();
    open.mockRestore();
  });

  it("while a note is being added: that note keeps its deck, the next one gets the new one", async () => {
    const gate = hold();
    const notesAdd = vi.fn<AddApi["notesAdd"]>(async (...args) => {
      await gate.until;
      return commands.notesAdd(...args);
    });
    store.currentDeckId = SPANISH;
    renderAdd({ notesAdd });
    await type("Front", "la casa");
    await clickAdd();
    await openAgain(BIOLOGY);
    expect(deckBox()).toHaveValue("Spanish");
    expect(await field("Front")).toHaveTextContent("la casa");
    gate.release();
    await field("Text");
    expect(notesAdd.mock.calls.map(([note, deck]) => [note.fields[0], deck])).toEqual([
      ["la casa", SPANISH],
    ]);
    expect(deckBox()).toHaveValue("Biology");
    expect(typeBox()).toHaveValue("Cloze");
    expect((await field("Text")).textContent).toBe("");
  });

  it("while a note is being added that core then refuses: the text stays, on the new deck", async () => {
    const gate = hold();
    renderAdd({
      notesAdd: async () => {
        await gate.until;
        return { status: "error", error: { kind: "Db", message: "x" } };
      },
    });
    await type("Front", "la casa");
    await clickAdd();
    await openAgain(BIOLOGY);
    gate.release();
    await settle();
    expect(deckBox()).toHaveValue("Biology");
    expect(typeBox()).toHaveValue("Basic");
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  it("text typed while the deck's note type loads stays, on the new deck", async () => {
    const gate = hold();
    renderAdd({
      notetypesGet: async (id) => {
        if (id === CLOZE) await gate.until;
        return commands.notetypesGet(id);
      },
    });
    await field("Front");
    await openAgain(BIOLOGY);
    await type("Front", "la casa");
    gate.release();
    await settle();
    expect(deckBox()).toHaveValue("Biology");
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  it("a note type picked just before keeps the text and doesn't bring back its own deck", async () => {
    const gate = hold();
    addToCurrentDeck = false;
    store.config.set(`_nt_${REVERSED}_lastDeck`, SPANISH);
    renderAdd({
      notetypesGet: async (id) => {
        if (id === REVERSED) await gate.until;
        return commands.notetypesGet(id);
      },
    });
    await type("Front", "la casa");
    await pick(typeBox(), "Basic (and reversed card)");
    await openAgain(BIOLOGY);
    gate.release();
    await settle();
    expect(typeBox()).toHaveValue("Basic (and reversed card)");
    expect(deckBox()).toHaveValue("Biology");
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  it("says so when the decks can't be read again, and keeps the note", async () => {
    let fail = false;
    renderAdd({
      decksGetAll: () =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.decksGetAll(),
    });
    await type("Front", "la casa");
    fail = true;
    await openAgain(BIOLOGY);
    expect((await screen.findAllByText(/couldn’t load/)).length).toBeGreaterThan(0);
    expect(await field("Front")).toHaveTextContent("la casa");
  });

  /** `windows_open` for Biology, whose note type can't be read until `ok`. */
  function clozeFails() {
    const gate = hold();
    const state = { ok: false };
    renderAdd({
      notetypesGet: async (id) => {
        if (id !== CLOZE) return commands.notetypesGet(id);
        await gate.until;
        return state.ok
          ? commands.notetypesGet(id)
          : { status: "error", error: { kind: "Db", message: "x" } };
      },
    });
    return { gate, state };
  }

  it("the deck's note type can't be read: says so, and Try Again shows that deck", async () => {
    const { gate, state } = clozeFails();
    gate.release();
    await field("Front");
    await openAgain(BIOLOGY);
    const again = await screen.findByRole("button", { name: "Try Again" });
    expect(wouldLose()).toBe(false);
    state.ok = true;
    await userEvent.click(again);
    await field("Text");
    expect(typeBox()).toHaveValue("Cloze");
    expect(deckBox()).toHaveValue("Biology");
  });

  it("the deck's note type can't be read: text typed meanwhile stays on screen, unsaved", async () => {
    const { gate } = clozeFails();
    await field("Front");
    await openAgain(BIOLOGY);
    await type("Front", "la casa");
    gate.release();
    await settle();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    expect(await field("Front")).toHaveTextContent("la casa");
    expect(deckBox()).toHaveValue("Biology");
    expect(wouldLose()).toBe(true);
  });

  it("another collection opened: the page starts again and reads its deck anew", async () => {
    function Page() {
      return <AddWindow key={useCollectionEpoch()} api={apiFor()} />;
    }
    target = BIOLOGY;
    renderThemed(<Page />);
    await field("Text");
    expect(deckBox()).toHaveValue("Biology");
    // The shell forgets every target with the collection.
    target = null;
    act(nextCollection);
    await field("Front");
    expect(deckBox()).toHaveValue("Default");
    expect(win.targetListeners).toBe(1);
    await openAgain(BIOLOGY);
    await field("Text");
    expect(deckBox()).toHaveValue("Biology");
  });
});

describe("an image occlusion note when Add is opened again", { timeout: 30_000 }, () => {
  const OCCLUSION = 9;
  /** Add with Image Occlusion as the usual note type; Biology's is still Cloze. */
  async function renderOcclusion() {
    const cloze = await commands.notetypesGet(CLOZE);
    const blank = await commands.notesNew(CLOZE);
    if (cloze.status !== "ok" || !cloze.data || blank.status !== "ok") throw new Error("no cloze");
    const nt: Notetype = {
      ...cloze.data,
      id: OCCLUSION,
      name: "Image Occlusion",
      config: { ...cloze.data.config, originalStockKind: "imageOcclusion" },
    };
    store.config.set("curModel", OCCLUSION);
    renderAdd({
      notetypesNames: async () => {
        const r = await commands.notetypesNames();
        const own = { id: OCCLUSION, name: nt.name, useCount: 0 };
        return r.status === "ok" ? { status: "ok", data: [own, ...r.data] } : r;
      },
      notetypesGet: (id) =>
        id === OCCLUSION ? Promise.resolve({ status: "ok", data: nt }) : commands.notetypesGet(id),
      notesNew: (id) =>
        id === OCCLUSION
          ? Promise.resolve({ status: "ok", data: { ...blank.data, notetypeId: OCCLUSION } })
          : commands.notesNew(id),
      mediaAddFile: () => Promise.resolve({ status: "ok", data: "cat.png" }),
    });
    await screen.findByText("Add an image to start", {}, { timeout: 10_000 });
  }
  const chooseImage = async () => {
    await userEvent.upload(
      screen.getByLabelText("Choose Image…", { selector: "input" }),
      new File([new Uint8Array([1])], "cat.png", { type: "image/png" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });
  };

  it("nothing edited: the deck with its usual note type", async () => {
    await renderOcclusion();
    await openAgain(BIOLOGY);
    await field("Text");
    expect(typeBox()).toHaveValue("Cloze");
    expect(deckBox()).toHaveValue("Biology");
  });

  it("an edited one stays and is saved to the new deck", async () => {
    const save = vi.spyOn(commands, "notesAddImageOcclusion");
    await renderOcclusion();
    await chooseImage();
    await openAgain(BIOLOGY);
    expect(typeBox()).toHaveValue("Image Occlusion");
    expect(deckBox()).toHaveValue("Biology");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ image: "cat.png" }), BIOLOGY);
    });
    save.mockRestore();
  });

  it.each([true, false])(
    "a deck named during the save is for the next note (saved: %s)",
    async (ok) => {
      const gate = hold();
      const real = commands.notesAddImageOcclusion;
      const save = vi
        .spyOn(commands, "notesAddImageOcclusion")
        .mockImplementation(async (...args) => {
          await gate.until;
          return ok ? real(...args) : { status: "error", error: { kind: "Db", message: "x" } };
        });
      await renderOcclusion();
      await chooseImage();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await openAgain(BIOLOGY);
      expect(deckBox()).toHaveValue("Default");
      gate.release();
      await settle();
      expect(save.mock.calls.map(([, deck]) => deck)).toEqual([1]);
      expect(deckBox()).toHaveValue("Biology");
      // A refused one is still being edited: only its deck changes.
      expect(typeBox()).toHaveValue(ok ? "Cloze" : "Image Occlusion");
      save.mockRestore();
    },
  );

  it("an edited one stays as it is with no deck named", async () => {
    await renderOcclusion();
    await chooseImage();
    store.currentDeckId = BIOLOGY;
    await openAgain(null);
    expect(typeBox()).toHaveValue("Image Occlusion");
    expect(deckBox()).toHaveValue("Default");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
