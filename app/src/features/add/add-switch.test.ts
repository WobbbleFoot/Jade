/**
 * What the Add window keeps when the note type is opened again or changed: pins are remembered by
 * field name (A-Q25, ADD-STICKY-BY-NAME), and typed text moves to the next note type's fields
 * (ADD-SWITCH-KEEPS-TEXT; reference: ts/routes/editor/NoteEditor.svelte loadNote, copyFromNote).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import { commands, type Notetype, type Value } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { type AddApi, STICKY_KEY, useAddNote } from "./api";

const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });

const BASIC = 1_700_000_000_001;
const CLOZE = 1_700_000_000_003;

/** The collection as the test sets it up: each note type's field names, and the config. */
let layouts: Record<number, string[]>;
/** Stable field ids; a field without one has none, as in old note types. */
let fieldIds: Record<number, string[]>;
/** Fields the note type itself pins: the text they get from its last note. */
let prefilled: Record<number, (string | undefined)[]>;
let config: Record<string, Value>;
let store: MockStore;

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  layouts = { [BASIC]: ["Front", "Back"], [CLOZE]: ["Text", "Back Extra"] };
  fieldIds = {};
  prefilled = {};
  config = {};
});
afterEach(() => {
  clearMocks();
});

function makeApi(): AddApi {
  const names = (id: number) => layouts[id] ?? [];
  return {
    ...commands,
    configGetJson: (key) => ok(config[key] ?? null),
    configSetJson: (key, value, undoable) => {
      if (value !== null) config[key] = value;
      return commands.configSetJson(key, value, undoable);
    },
    notetypesGet: async (id) => {
      const r = await commands.notetypesGet(id);
      if (r.status !== "ok" || !r.data) throw new Error("no such mock note type");
      const [like] = r.data.fields;
      if (!like) throw new Error("mock note type has no field");
      const fields: Notetype["fields"] = names(id).map((name, ord) => ({
        ...like,
        name,
        ord,
        config: {
          ...like.config,
          id: fieldIds[id]?.[ord] ?? null,
          sticky: prefilled[id]?.[ord] !== undefined,
        },
      }));
      return { status: "ok", data: { ...r.data, fields } };
    },
    notesNew: async (id) => {
      const r = await commands.notesNew(id);
      return r.status === "ok"
        ? {
            status: "ok",
            data: { ...r.data, fields: names(id).map((_, i) => prefilled[id]?.[i] ?? "") },
          }
        : r;
    },
    // Answered at once: the debounced check must not reach IPC after the mock is cleared.
    notesFieldsCheck: () => ok("normal" as const),
  };
}

/** A new Add window on `id`. */
async function openWindow(id: number) {
  const api = makeApi();
  const { result } = renderHook(() => useAddNote(api));
  await waitFor(() => {
    expect(result.current.base.state).toBe("ok");
  });
  await act(() => result.current.start(id));
  const draft = () => {
    const d = result.current.draft;
    if (!d) throw new Error("no draft");
    return d;
  };
  return {
    draft,
    /** Every field on screen, in order: name, text, pinned. */
    fields: () =>
      draft().notetype.fields.map((f, i) => [f.name, draft().note.fields[i], draft().sticky[i]]),
    type: (...fields: string[]) => {
      act(() => {
        result.current.setFields(fields);
      });
    },
    pin: (i: number, on = true) => {
      act(() => {
        result.current.setSticky(i, on);
      });
    },
    switchTo: (next: number) => act(() => result.current.start(next, draft())),
    result,
  };
}

/** A window on Basic where `values` were typed and the fields at `pins` pinned; then closed. */
async function pinnedBefore(values: string[], pins: number[]) {
  const w = await openWindow(BASIC);
  w.type(...values);
  for (const i of pins) w.pin(i);
}

describe("pins are remembered by field name (ADD-STICKY-BY-NAME, A-Q25)", () => {
  it("after the fields were reordered, a pin and its text come back under their own label", async () => {
    await pinnedBefore(["la casa", "the house"], [1]);
    layouts[BASIC] = ["Back", "Front"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Back", "the house", true],
      ["Front", "", false],
    ]);
  });

  it("after a field was added, the other pins are kept", async () => {
    await pinnedBefore(["la casa", "the house"], [1]);
    layouts[BASIC] = ["Front", "Hint", "Back"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Hint", "", false],
      ["Back", "the house", true],
    ]);
  });

  it("after a field was removed, the other pins are kept and its own pin is gone", async () => {
    await pinnedBefore(["la casa", "the house"], [0, 1]);
    layouts[BASIC] = ["Back"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([["Back", "the house", true]]);
  });

  it("a renamed field keeps its pin, by its id; a new field with the old name does not get it", async () => {
    fieldIds[BASIC] = ["1", "2"];
    await pinnedBefore(["la casa", "the house"], [1]);
    layouts[BASIC] = ["Back", "Front", "Answer"];
    fieldIds[BASIC] = ["3", "1", "2"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Back", "", false],
      ["Front", "", false],
      ["Answer", "the house", true],
    ]);
  });

  it("pins saved without field names are restored by position, once, and saved with the names", async () => {
    config[STICKY_KEY] = { [String(BASIC)]: { sticky: [false, true], values: ["", "the house"] } };
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "the house", true],
    ]);
    layouts[BASIC] = ["Back", "Front"];
    const later = await openWindow(BASIC);
    expect(later.fields()).toEqual([
      ["Back", "the house", true],
      ["Front", "", false],
    ]);
  });

  it("pins saved without field names are not restored onto another number of fields", async () => {
    config[STICKY_KEY] = { [String(BASIC)]: { sticky: [false, true], values: ["", "the house"] } };
    layouts[BASIC] = ["Front", "Hint", "Back"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Hint", "", false],
      ["Back", "", false],
    ]);
  });

  it("saving one note type's pins keeps another's pins that were saved without names", async () => {
    const old = { sticky: [false, true], values: ["", "source"] };
    config[STICKY_KEY] = { [String(CLOZE)]: old };
    await pinnedBefore(["la casa", "the house"], [1]);
    expect(config[STICKY_KEY]).toMatchObject({
      [String(CLOZE)]: old,
      [String(BASIC)]: { names: ["Front", "Back"] },
    });
    const w = await openWindow(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "", false],
      ["Back Extra", "source", true],
    ]);
  });

  it("Add keeps the pinned text and clears the rest", async () => {
    const w = await openWindow(BASIC);
    w.type("la casa", "the house");
    w.pin(1);
    await act(() => w.result.current.add());
    expect(store.notes.at(-1)?.fields).toEqual(["la casa", "the house"]);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "the house", true],
    ]);
  });
});

describe("changing the note type keeps the text (ADD-SWITCH-KEEPS-TEXT)", () => {
  /** Pins of Cloze's Back Extra, as an earlier window saved them. */
  const clozePin = (value: string) => {
    config[STICKY_KEY] = {
      [String(CLOZE)]: {
        names: ["Text", "Back Extra"],
        sticky: [false, true],
        values: ["", value],
      },
    };
  };

  it("moves text to the next note type's fields, with its tags and deck", async () => {
    const w = await openWindow(BASIC);
    const deck = store.decks.map((d) => d.id).find((id) => id !== w.draft().deckId);
    if (deck === undefined) throw new Error("mock collection needs two decks");
    w.type("la casa", "the house");
    act(() => {
      w.result.current.setTags(["spanish", "home"]);
    });
    act(() => {
      w.result.current.setDeck(deck);
    });
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "the house", false],
    ]);
    expect(w.draft().note.tags).toEqual(["spanish", "home"]);
    expect(w.draft().deckId).toBe(deck);
    expect(w.draft().note.notetypeId).toBe(CLOZE);
  });

  it("matches fields by name first, then fills the rest in order", async () => {
    layouts[BASIC] = ["A", "Back", "C"];
    layouts[CLOZE] = ["Back", "X", "Y"];
    const w = await openWindow(BASIC);
    w.type("a", "b", "c");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Back", "b", false],
      ["X", "a", false],
      ["Y", "c", false],
    ]);
  });

  it("an empty field does not hold the field of the same name back", async () => {
    layouts[BASIC] = ["A", "Back"];
    layouts[CLOZE] = ["Back", "X"];
    const w = await openWindow(BASIC);
    w.type("a", "");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Back", "a", false],
      ["X", "", false],
    ]);
  });

  it("appends what does not fit to the last field, once", async () => {
    layouts[BASIC] = ["A", "B", "C"];
    layouts[CLOZE] = ["Text"];
    const w = await openWindow(BASIC);
    w.type("a", "b", "c");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([["Text", "a<br>b<br>c", false]]);
  });

  it.each([
    {
      name: "to the last unpinned field, by the next note type's remembered pins",
      pins: [false, true],
      expected: [
        ["Text", "a<br>b<br>c", false],
        ["Back Extra", "source", true],
      ],
    },
    {
      name: "to the last field, unpinned, when every field is pinned",
      pins: [true, true],
      expected: [
        ["Text", "topic", true],
        ["Back Extra", "a<br>b<br>c", false],
      ],
    },
  ])("appends what does not fit $name", async ({ pins, expected }) => {
    layouts[BASIC] = ["A", "B", "C"];
    const names = ["Text", "Back Extra"];
    config[STICKY_KEY] = {
      [String(CLOZE)]: { names, sticky: pins, values: [pins[0] ? "topic" : "", "source"] },
    };
    const w = await openWindow(BASIC);
    w.type("a", "b", "c");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual(expected);
  });

  it("typed text never fills a pinned field of another name", async () => {
    clozePin("source");
    const w = await openWindow(BASIC);
    w.type("la casa", "the house");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa<br>the house", false],
      ["Back Extra", "source", true],
    ]);
  });

  it("remembered pinned text fills a field no text moved into", async () => {
    clozePin("source");
    const w = await openWindow(BASIC);
    w.type("la casa", "");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "source", true],
    ]);
  });

  it("with nothing typed, tags and deck stay and the next note type shows its own pins", async () => {
    clozePin("source");
    const w = await openWindow(BASIC);
    const deck = store.decks.map((d) => d.id).find((id) => id !== w.draft().deckId);
    if (deck === undefined) throw new Error("mock collection needs two decks");
    act(() => {
      w.result.current.setTags(["spanish"]);
    });
    act(() => {
      w.result.current.setDeck(deck);
    });
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "", false],
      ["Back Extra", "source", true],
    ]);
    expect(w.draft().note.tags).toEqual(["spanish"]);
    expect(w.draft().deckId).toBe(deck);
  });

  it("going there and back restores the text", async () => {
    const w = await openWindow(BASIC);
    w.type("la casa", "the house");
    await w.switchTo(CLOZE);
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "la casa", false],
      ["Back", "the house", false],
    ]);
  });

  it("pinned text edited since it was saved moves along; its pin stays with the note type", async () => {
    await pinnedBefore(["", "source"], [1]);
    const w = await openWindow(BASIC);
    w.type("la casa", "source, p. 2");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "source, p. 2", false],
    ]);
    // Back is pinned and has no text of its name coming, so it is never filled: nothing is lost.
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "la casa<br>source, p. 2", false],
      ["Back", "source", true],
    ]);
  });

  it("pinned text unchanged since it was saved stays with its note type and returns with it", async () => {
    await pinnedBefore(["", "source"], [1]);
    const w = await openWindow(BASIC);
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "", false],
      ["Back Extra", "", false],
    ]);
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "source", true],
    ]);
  });

  it("untouched pinned text stays behind even when the next note type has a field of its name", async () => {
    await pinnedBefore(["", "source"], [1]);
    layouts[CLOZE] = ["Text", "Back"];
    const w = await openWindow(BASIC);
    w.type("la casa", "source");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back", "", false],
    ]);
  });

  it("typed text goes to the field of its name even when that one is pinned", async () => {
    layouts[CLOZE] = ["Text", "Back"];
    config[STICKY_KEY] = {
      [String(CLOZE)]: { names: ["Text", "Back"], sticky: [false, true], values: ["", "source"] },
    };
    const w = await openWindow(BASIC);
    w.type("la casa", "the house");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back", "the house", true],
    ]);
  });

  it("typed text fills unpinned fields first, so a remembered pin is not covered, there and back", async () => {
    layouts[BASIC] = ["Front", "Source", "Extra"];
    await pinnedBefore(["", "p. 12", ""], [1]);
    const w = await openWindow(BASIC);
    w.type("la casa", "p. 12", "a note");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "a note", false],
    ]);
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "la casa", false],
      ["Source", "p. 12", true],
      ["Extra", "a note", false],
    ]);
  });

  it("text typed and then pinned moves along", async () => {
    layouts[BASIC] = ["Front", "Source", "Extra"];
    const w = await openWindow(BASIC);
    w.type("la casa", "p. 12", "");
    w.pin(1);
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "p. 12", false],
    ]);
  });

  it("an untouched field pre-filled from the last note stays with its note type", async () => {
    prefilled[BASIC] = [undefined, "p. 12"];
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "p. 12", true],
    ]);
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "", false],
      ["Back Extra", "", false],
    ]);
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "p. 12", true],
    ]);
  });

  it("untouched pre-filled text stays behind from an unpinned field too", async () => {
    prefilled[BASIC] = [undefined, "p. 12"];
    config[STICKY_KEY] = {
      [String(BASIC)]: { names: ["Front", "Back"], sticky: [false, false], values: ["", ""] },
    };
    const w = await openWindow(BASIC);
    w.type("la casa", "p. 12");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back Extra", "", false],
    ]);
  });

  it("typed text equal to the pin of the field of its name is still typed on the way back", async () => {
    layouts[CLOZE] = ["Text", "Back"];
    config[STICKY_KEY] = {
      [String(CLOZE)]: { names: ["Text", "Back"], sticky: [false, true], values: ["", "p. 12"] },
    };
    const w = await openWindow(BASIC);
    w.type("la casa", "p. 12");
    await w.switchTo(CLOZE);
    expect(w.fields()).toEqual([
      ["Text", "la casa", false],
      ["Back", "p. 12", true],
    ]);
    await w.switchTo(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "la casa", false],
      ["Back", "p. 12", false],
    ]);
  });
});

it("a field check still waiting when the window closes is never sent", async () => {
  const notesFieldsCheck = vi.fn(() => ok("normal" as const));
  const api = { ...makeApi(), notesFieldsCheck };
  const { result, unmount } = renderHook(() => useAddNote(api));
  await waitFor(() => {
    expect(result.current.base.state).toBe("ok");
  });
  await act(() => result.current.start(BASIC));
  vi.useFakeTimers();
  try {
    act(() => {
      result.current.setFields(["typed", ""]);
    });
    unmount();
    notesFieldsCheck.mockClear();
    vi.advanceTimersByTime(1000);
    expect(notesFieldsCheck).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
