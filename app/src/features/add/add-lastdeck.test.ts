/**
 * The Add screen's default deck and note type come from the keys core writes on every add
 * (`_nt_<id>_lastDeck`, `_deck_<did>_lastNotetype`), as the reference does (rslib/src/adding.rs
 * defaults_for_adding / default_deck_for_notetype; ts/routes/editor/NoteEditor.svelte
 * onNotetypeChange). The old `athenaAddDecks` map is only read, never written (ADD-LASTDECK-APP).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import { commands, type Value } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type AddApi, LAST_DECKS_KEY, useAddNote } from "./api";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });

/** Ids from the mock collection: two normal decks and two note types. */
async function fixture() {
  const decks = await commands.decksGetAll();
  const nts = await commands.notetypesNames();
  const prefs = await commands.configGetPreferences();
  if (decks.status !== "ok" || nts.status !== "ok" || prefs.status !== "ok") {
    throw new Error("mock collection did not load");
  }
  const normal = decks.data.filter((d) => "normal" in d.kind).map((d) => d.id);
  const [d1, d2] = normal;
  const [nt1, nt2] = nts.data.map((n) => n.id);
  if (d1 === undefined || d2 === undefined || nt1 === undefined || nt2 === undefined) {
    throw new Error("mock collection needs two decks and two note types");
  }
  return { d1, d2, nt1, nt2, prefs: prefs.data };
}

function apiWith(
  config: Record<string, Value>,
  addToCurrentDeck: boolean,
  prefs: Awaited<ReturnType<typeof fixture>>["prefs"],
  over: Partial<AddApi> = {},
): AddApi {
  return {
    ...commands,
    configGetJson: vi.fn((key: string) => (key in config ? ok(config[key] ?? null) : ok(null))),
    configGetPreferences: () => ok({ ...prefs, addToCurrentDeck }),
    // Answered at once: the debounced check must not reach IPC after the mock is cleared.
    notesFieldsCheck: () => ok("normal" as const),
    ...over,
  };
}

async function mount(api: AddApi) {
  const hook = renderHook(() => useAddNote(api));
  await waitFor(() => {
    expect(hook.result.current.base.state).toBe("ok");
  });
  return hook;
}

describe("Add defaults from core's last-deck keys (ADD-LASTDECK-APP)", () => {
  it("add-to-current off: a note type opens in its _nt_<id>_lastDeck", async () => {
    const { d1, d2, nt1, prefs } = await fixture();
    const api = apiWith({ curDeck: d1, [`_nt_${nt1}_lastDeck`]: d2 }, false, prefs);
    const { result } = await mount(api);
    await act(() => result.current.start(nt1));
    expect(result.current.draft?.deckId).toBe(d2);
  });

  it("add-to-current off: the legacy map is a read-only fallback, and opening writes nothing", async () => {
    const { d1, d2, nt1, prefs } = await fixture();
    const configSetJson = vi.fn(commands.configSetJson);
    const api = apiWith({ curDeck: d1, [LAST_DECKS_KEY]: { [String(nt1)]: d2 } }, false, prefs, {
      configSetJson,
    });
    const { result } = await mount(api);
    await act(() => result.current.start(nt1));
    expect(result.current.draft?.deckId).toBe(d2);
    expect(configSetJson).not.toHaveBeenCalled();
  });

  it("add-to-current on: the note type is the current deck's _deck_<did>_lastNotetype", async () => {
    const { d1, nt1, nt2, prefs } = await fixture();
    const api = apiWith(
      { curDeck: d1, curModel: nt1, [`_deck_${d1}_lastNotetype`]: nt2 },
      true,
      prefs,
    );
    const { result } = await mount(api);
    const base = result.current.base;
    expect(base.state === "ok" ? base.data.curNotetype : null).toBe(nt2);
  });

  it("add-to-current off: changing note type keeps the deck unless the new type remembers one", async () => {
    const { d1, d2, nt1, nt2, prefs } = await fixture();
    const api = apiWith({ curDeck: d1 }, false, prefs);
    const { result } = await mount(api);
    await act(() => result.current.start(nt1));
    act(() => {
      result.current.setDeck(d2);
    });
    const kept = result.current.draft;
    if (!kept) throw new Error("no draft");
    // nt2 remembers no deck: the chosen deck stays.
    await act(() => result.current.start(nt2, kept));
    expect(result.current.draft?.deckId).toBe(d2);

    const withLast = apiWith({ curDeck: d2, [`_nt_${nt2}_lastDeck`]: d1 }, false, prefs);
    const second = await mount(withLast);
    await act(() => second.result.current.start(nt1));
    const d = second.result.current.draft;
    if (!d) throw new Error("no draft");
    await act(() => second.result.current.start(nt2, d));
    expect(second.result.current.draft?.deckId).toBe(d1);
  });

  it("a filtered current deck (after Custom Study): core's default deck, not the first by name", async () => {
    const { nt1, prefs } = await fixture();
    const added = await commands.decksAdd("Arabic");
    if (added.status !== "ok") throw new Error("deck not added");
    const arabic = added.data.output;
    const session = await commands.schedulerCustomStudy(1004, { previewDays: 1 });
    expect(session.status).toBe("ok");
    const api: AddApi = {
      ...commands,
      // Core lists decks by name (storage/deck.rs): "Arabic" comes first.
      decksGetAll: async () => {
        const decks = await commands.decksGetAll();
        return decks.status === "ok"
          ? { ...decks, data: decks.data.toSorted((a, b) => a.name.localeCompare(b.name)) }
          : decks;
      },
      configGetPreferences: () => ok({ ...prefs, addToCurrentDeck: true }),
      notesFieldsCheck: () => ok("normal" as const),
    };
    const { result } = await mount(api);
    const base = result.current.base;
    if (base.state !== "ok") throw new Error("not loaded");
    expect(base.data.decks[0]?.id).toBe(arabic);
    await act(() => result.current.start(nt1));
    // No reviewed card's home deck reaches this window: Default (rslib/src/adding.rs:55-71).
    expect(result.current.draft?.deckId).toBe(1);
  });

  it("adding writes no deck memory of its own (core records the last deck)", async () => {
    const { d1, nt1, prefs } = await fixture();
    const configSetJson = vi.fn(commands.configSetJson);
    const api = apiWith({ curDeck: d1 }, false, prefs, { configSetJson });
    const { result } = await mount(api);
    await act(() => result.current.start(nt1));
    act(() => {
      result.current.setFields(["la casa", "the house"]);
    });
    await act(async () => {
      await result.current.add();
    });
    expect(configSetJson).not.toHaveBeenCalledWith(LAST_DECKS_KEY, expect.anything());
  });
});
