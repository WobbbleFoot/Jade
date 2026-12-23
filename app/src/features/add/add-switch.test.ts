/**
 * What the Add window keeps when the note type is opened again or changed: pins are remembered by
 * field name (A-Q25, ADD-STICKY-BY-NAME).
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
let config: Record<string, Value>;
let store: MockStore;

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  layouts = { [BASIC]: ["Front", "Back"], [CLOZE]: ["Text", "Back Extra"] };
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
    configSetJson: (key, value) => {
      if (value !== null) config[key] = value;
      return commands.configSetJson(key, value);
    },
    notetypesGet: async (id) => {
      const r = await commands.notetypesGet(id);
      if (r.status !== "ok" || !r.data) throw new Error("no such mock note type");
      const [like] = r.data.fields;
      if (!like) throw new Error("mock note type has no field");
      const fields: Notetype["fields"] = names(id).map((name, ord) => ({ ...like, name, ord }));
      return { status: "ok", data: { ...r.data, fields } };
    },
    notesNew: async (id) => {
      const r = await commands.notesNew(id);
      return r.status === "ok"
        ? { status: "ok", data: { ...r.data, fields: names(id).map(() => "") } }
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

  it("ignores pins saved without field names: they could belong to another field", async () => {
    config[STICKY_KEY] = { [String(BASIC)]: { sticky: [false, true], values: ["", "the house"] } };
    const w = await openWindow(BASIC);
    expect(w.fields()).toEqual([
      ["Front", "", false],
      ["Back", "", false],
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
