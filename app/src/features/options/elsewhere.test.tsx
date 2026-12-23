/**
 * OPTIONS-WINDOW c, review 1: what changes in another window while Deck Options is open. Nothing
 * unsaved: it is read again. Something unsaved: a Save writes that and leaves the rest as stored.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import {
  commands,
  type DeckConfigInner,
  type Op,
  type OpChanges,
  type OpChangesEvent,
} from "../../ipc/bindings";
import { type MockStore, NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient, IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import { type OptionsApi, UNKNOWN_TODAY, useDeckOptions } from "./api";
import { DeckOptions } from "./DeckOptions";

const JAPANESE = 1001;
const VOCAB = 1002;

let store: MockStore;
let heard: number;
beforeEach(() => {
  mockWindows("deck-options");
  store = installMockIpc("?dataset=typical");
  heard = 0;
});
afterEach(async () => {
  // The bridge unsubscribes while the mocked events are still there.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

function Heard() {
  useOpApplied(() => {
    heard += 1;
  });
  return null;
}

const tell = async (
  over: Partial<OpChanges>,
  originWindow = "main",
  op: Op = "updateDeckConfig",
) => {
  await act(() =>
    emit("op_changes", {
      changes: { ...NO_CHANGES, ...over },
      op,
      originWindow,
    } satisfies OpChangesEvent),
  );
};

/** Deck Options on Japanese, listening to changes from other windows. */
async function open() {
  renderThemed(
    <IpcQueryProvider client={createQueryClient()}>
      <Heard />
      <DeckOptions deckId={JAPANESE} today={() => Promise.resolve(400)} />
    </IpcQueryProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: "Options for Japanese" });
  await waitFor(async () => {
    await tell({});
    expect(heard).toBeGreaterThan(0);
  });
}

const preset = () => store.deckConfigs[0]?.inner;
/** Another window (or a sync) changes the preset. */
const elsewhere = (patch: Partial<DeckConfigInner>) => {
  store.deckConfigs = store.deckConfigs.map((p) => ({ ...p, inner: { ...p.inner, ...patch } }));
};
const newCards = () => screen.getByRole("textbox", { name: "New cards/day" });
const steps = () => screen.getByRole("textbox", { name: "Steps for new cards" });
const timer = () => screen.getByRole("switch", { name: /Show answer timer/ });
const save = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });
};

describe("nothing unsaved", { timeout: 30_000 }, () => {
  it("shows an undo made elsewhere, without Loading, and the next Save leaves it", async () => {
    elsewhere({ newPerDay: 50, learnSteps: [5] });
    await open();
    expect(newCards()).toHaveValue("50");
    const field = steps();
    elsewhere({ newPerDay: 20, learnSteps: [1, 10] });
    await tell({ deckConfig: true });
    await waitFor(() => {
      expect(newCards()).toHaveValue("20");
    });
    expect(steps()).toBe(field);
    expect(steps()).toHaveValue("1m 10m");
    await userEvent.click(timer());
    await save();
    expect(preset()).toMatchObject({ newPerDay: 20, learnSteps: [1, 10], showTimer: true });
  });

  it("text being typed stays when the value changes elsewhere", async () => {
    await open();
    await userEvent.type(steps(), " 1d");
    elsewhere({ newPerDay: 33, learnSteps: [5] });
    await tell({ deckConfig: true });
    await waitFor(() => {
      expect(newCards()).toHaveValue("33");
    });
    expect(steps()).toHaveValue("1m 10m 1d");
  });

  /** Sets a number field and leaves it. */
  const setNumber = async (field: HTMLElement, text: string) => {
    await userEvent.clear(field);
    await userEvent.type(field, text);
    await userEvent.tab();
  };

  it("a preset setting put back is no edit: a newer value shows and stays", async () => {
    await open();
    await setNumber(newCards(), "30");
    await setNumber(newCards(), "20");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    elsewhere({ newPerDay: 50 });
    await tell({ deckConfig: true });
    await waitFor(() => {
      expect(newCards()).toHaveValue("50");
    });
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    await userEvent.click(timer());
    await save();
    expect(preset()).toMatchObject({ newPerDay: 50, showTimer: true });
  });

  it("a deck limit put back is no edit either", async () => {
    const limit = (newLimit: number) => {
      store.decks = store.decks.map((d) =>
        d.id === JAPANESE && "normal" in d.kind
          ? { ...d, kind: { normal: { ...d.kind.normal, newLimit } } }
          : d,
      );
    };
    limit(20);
    await open();
    await userEvent.click(screen.getByRole("radio", { name: "This deck" }));
    await setNumber(newCards(), "30");
    await setNumber(newCards(), "20");
    limit(50);
    await tell({ decks: true });
    await waitFor(() => {
      expect(newCards()).toHaveValue("50");
    });
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("an edit made while the options are read again survives, alone", async () => {
    await open();
    await setNumber(newCards(), "30");
    await setNumber(newCards(), "20");
    let answer: () => void = () => undefined;
    const real = commands.decksConfigAll;
    vi.spyOn(commands, "decksConfigAll").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return real();
    });
    elsewhere({ newPerDay: 50 });
    await tell({ deckConfig: true });
    await userEvent.click(timer());
    act(() => {
      answer();
    });
    await waitFor(() => {
      expect(newCards()).toHaveValue("50");
    });
    expect(timer()).toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await save();
    expect(preset()).toMatchObject({ newPerDay: 50, showTimer: true });
  });

  it("the FSRS switch follows a change elsewhere", async () => {
    await open();
    const fsrs = () => screen.getByRole("switch", { name: "Use smart scheduling" });
    expect(fsrs()).toBeChecked();
    store.bools.set("fsrs", false);
    await tell({ config: true });
    await waitFor(() => {
      expect(fsrs()).not.toBeChecked();
    });
    // It writes the other value, not the one that is stored already.
    await userEvent.click(fsrs());
    await waitFor(() => {
      expect(store.bools.get("fsrs")).toBe(true);
    });
    expect(fsrs()).toBeChecked();
  });

  it("a sync that ended is read too", async () => {
    await open();
    elsewhere({ newPerDay: 50 });
    await act(() => emit("sync_state", { status: "syncing" }));
    await act(() => emit("sync_state", { status: "idle" }));
    await waitFor(() => {
      expect(newCards()).toHaveValue("50");
    });
  });

  it("this window's own changes and answered cards read nothing again", async () => {
    await open();
    const read = vi.spyOn(commands, "decksConfigAll");
    await tell({ deckConfig: true, decks: true }, "deck-options");
    await tell({ decks: true, cards: true }, "main", "answerCard");
    await userEvent.click(timer());
    await save();
    await tell({ deckConfig: true }, "deck-options", "updateDeckConfig");
    // Once: the Save's own re-read.
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("something unsaved", { timeout: 30_000 }, () => {
  it("keeps the edit on screen; Save writes it and leaves the undo", async () => {
    elsewhere({ newPerDay: 50 });
    await open();
    await userEvent.click(timer());
    elsewhere({ newPerDay: 20 });
    await tell({ deckConfig: true });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(timer()).toBeChecked();
    await save();
    expect(preset()).toMatchObject({ newPerDay: 20, showTimer: true });
    await waitFor(() => {
      expect(newCards()).toHaveValue("20");
    });
  });

  // The sync state is not sent here, so the screen doesn't know.
  it("Save leaves the FSRS values a sync brought", async () => {
    await open();
    const fsrs = {
      fsrsParams6: Array.from({ length: 21 }, () => 0.25),
      desiredRetention: 0.83,
    };
    elsewhere(fsrs);
    await userEvent.click(timer());
    await save();
    expect(preset()).toMatchObject({ ...fsrs, showTimer: true });
  });

  // An edit made while a save runs leaves a draft; what that save wrote must not stay in it.
  it("after a Save with a later edit, only that edit is still a draft", async () => {
    let write: () => void = () => undefined;
    const update: OptionsApi["decksConfigUpdate"] = async (...args) => {
      await new Promise<void>((resolve) => {
        write = resolve;
      });
      return commands.decksConfigUpdate(...args);
    };
    const api = { ...commands, decksConfigUpdate: update };
    const { result } = renderHook(() => useDeckOptions(api, JAPANESE, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
    });
    const inner = () => result.current.preset?.inner;
    act(() => {
      result.current.editInner({ newPerDay: 30, leechThreshold: 5 });
    });
    let saving: Promise<boolean> = Promise.resolve(false);
    act(() => {
      saving = result.current.save();
    });
    await waitFor(() => {
      expect(result.current.busy).toBe("saving");
    });
    // The second one goes back to the value from before the Save, which is an edit now.
    act(() => {
      result.current.editInner({ showTimer: true, leechThreshold: 8 });
    });
    await act(async () => {
      write();
      await saving;
    });
    expect(inner()).toMatchObject({ newPerDay: 30, leechThreshold: 8, showTimer: true });
    expect(result.current.dirty).toBe(true);
    elsewhere({ newPerDay: 50 });
    await act(async () => {
      await result.current.retryRefresh();
    });
    expect(inner()).toMatchObject({ newPerDay: 50, leechThreshold: 8, showTimer: true });
  });

  /** As core: a write to a preset that is gone, or a deck that names one, is NotFound. */
  const likeCore = () => {
    const has = (id: number) => store.deckConfigs.some((p) => p.id === id);
    const notFound = Promise.resolve({
      status: "error" as const,
      error: { kind: "NotFound" as const, message: "options preset not found" },
    });
    const { decksConfigUpdate, decksUpdate } = commands;
    vi.spyOn(commands, "decksConfigUpdate").mockImplementation((config, base) =>
      has(config.id) ? decksConfigUpdate(config, base) : notFound,
    );
    vi.spyOn(commands, "decksUpdate").mockImplementation((d, base) => {
      const id = "normal" in d.kind ? d.kind.normal.configId : 1;
      const was = "normal" in base.kind ? base.kind.normal.configId : 1;
      return id === was || has(id) ? decksUpdate(d, base) : notFound;
    });
  };
  const presetBox = () => screen.getByRole("combobox", { name: "Preset" });
  const addPreset = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(presetBox()).not.toHaveTextContent("Default");
    });
    return store.deckConfigs.at(-1)?.id ?? 0;
  };
  const limitDeck = async () => {
    await userEvent.click(screen.getByRole("radio", { name: "This deck" }));
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
  };

  it.each([true, false])(
    "a preset removed elsewhere doesn't block the rest (it had edits: %s)",
    async (edited) => {
      likeCore();
      await open();
      // An edit in Default, then a new preset for this deck.
      await userEvent.click(timer());
      const added = await addPreset();
      if (edited) await userEvent.click(timer());
      await limitDeck();
      await commands.decksConfigRemove(added);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText(/A preset was deleted somewhere else/)).toBeInTheDocument();
      await waitFor(() => {
        expect(presetBox()).toHaveTextContent("Default");
      });
      expect(screen.queryByText("Unsaved changes")).toBeNull();
      expect(preset()).toMatchObject({ showTimer: true });
      expect(timer()).toBeChecked();
      expect(deck(JAPANESE)).toMatchObject({ kind: { normal: { configId: 1, newLimit: 20 } } });
      // The next Save is an ordinary one.
      await userEvent.click(timer());
      await save();
      expect(preset()).toMatchObject({ showTimer: false });
      expect(screen.queryByText(/A preset was deleted somewhere else/)).toBeNull();
    },
  );

  it("Save to All Subdecks links the subdecks as they are now", async () => {
    const added = await commands.decksConfigAdd("Exam");
    const exam = added.status === "ok" ? added.data.output : 0;
    const link = (ids: number[], configId: number) => {
      store.decks = store.decks.map((d) =>
        ids.includes(d.id) && "normal" in d.kind
          ? { ...d, kind: { normal: { ...d.kind.normal, configId } } }
          : d,
      );
    };
    link([JAPANESE, VOCAB], exam);
    await open();
    await userEvent.click(timer());
    // Elsewhere: one subdeck's link is undone, another one is new.
    link([VOCAB], 1);
    const kid = await commands.decksAdd("Japanese::New");
    const kidId = kid.status === "ok" ? kid.data.output : 0;
    link([kidId], 1);
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /All Subdecks/ }));
    await waitFor(() => {
      expect(screen.queryByText("Unsaved changes")).toBeNull();
    });
    for (const id of [VOCAB, kidId]) {
      expect(deck(id)).toMatchObject({ kind: { normal: { configId: exam } } });
    }
  });

  /** Both decks are studied and renamed in the main window, which this screen isn't told. */
  const studiedAndRenamed = async () => {
    store.decks = store.decks.map((d) =>
      d.id === JAPANESE || d.id === VOCAB
        ? { ...d, common: { ...d.common, newStudied: 20, lastDayStudied: 400 } }
        : d,
    );
    await commands.decksRename(VOCAB, "Japanese::Words");
  };
  const deck = (id: number) => store.decks.find((d) => d.id === id);

  it("a deck's limits: today's counts and a rename stay", async () => {
    await open();
    await studiedAndRenamed();
    await commands.decksRename(JAPANESE, "Nihongo");
    await userEvent.click(screen.getByRole("radio", { name: "Today only" }));
    await userEvent.click(screen.getByRole("switch", { name: "Override: Today only" }));
    await save();
    expect(deck(JAPANESE)).toMatchObject({
      name: "Nihongo",
      common: { newStudied: 20, lastDayStudied: 400 },
      kind: { normal: { newLimitToday: { today: 400 } } },
    });
  });

  it("Save to All Subdecks: today's counts and a rename stay", async () => {
    const added = await commands.decksConfigAdd("Exam");
    const exam = added.status === "ok" ? added.data.output : 0;
    store.decks = store.decks.map((d) =>
      d.id === JAPANESE && "normal" in d.kind
        ? { ...d, kind: { normal: { ...d.kind.normal, configId: exam } } }
        : d,
    );
    await open();
    await studiedAndRenamed();
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /All Subdecks/ }));
    await waitFor(() => {
      expect(deck(VOCAB)).toMatchObject({ kind: { normal: { configId: exam } } });
    });
    expect(deck(VOCAB)).toMatchObject({
      name: "Japanese::Words",
      common: { newStudied: 20, lastDayStudied: 400 },
    });
  });
});
