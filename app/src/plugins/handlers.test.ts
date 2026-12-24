import { describe, expect, it, vi } from "vitest";
import type { Note, Notetype } from "../ipc/bindings";
import { METHOD_PERMISSIONS, type Permission } from "./capabilities";
import { type ContributionSink, createHandlers, type HandlerApi, LIMITS } from "./handlers";
import { PluginSession } from "./session";
import type { HostToPlugin } from "./protocol";

const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });
const op = <T>(output: T) => ok({ output, op: "addTags" as const, changes: {} as never });

const NOTE: Note = {
  id: 7,
  guid: "g",
  notetypeId: 3,
  mtime: 1,
  usn: 0,
  tags: ["a"],
  fields: ["front", "back"],
  sortField: null,
  checksum: null,
};
/** Only the field names are read (the layout the setField edit is made against). */
const NOTETYPE = { id: 3, fields: [{ name: "Front" }, { name: "Back" }] } as unknown as Notetype;

function fakes() {
  const api = {
    searchNotes: vi.fn(() => ok([1, 2, 3])),
    searchCards: vi.fn(() => ok([4, 5])),
    statsCard: vi.fn(() =>
      ok({
        cardId: 9,
        noteId: 7,
        deck: "Default",
        notetype: "Basic",
        template: "Card 1",
        intervalDays: 5,
        ease: 2500,
        reviews: 3,
        lapses: 1,
        revlog: [{ secret: true }],
        memoryState: { stability: 1 },
      }),
    ),
    notesGet: vi.fn(() => ok<Note | null>(NOTE)),
    notetypesGet: vi.fn(() => ok<Notetype | null>(NOTETYPE)),
    notesUpdate: vi.fn(() => op(null)),
    browserAddTags: vi.fn(() => op(2)),
    browserRemoveTags: vi.fn(() => op(1)),
  };
  const sink: ContributionSink = {
    setToolbarButtons: vi.fn(),
    setDeckMenuItems: vi.fn(),
    setCardCss: vi.fn(),
    setCardJs: vi.fn(),
  };
  const h = createHandlers(api as unknown as HandlerApi, sink);
  const run = (name: keyof typeof h, params: unknown) => {
    const fn = h[name];
    if (!fn) throw new Error("missing handler");
    return Promise.resolve().then(() => fn(params));
  };
  return { api, sink, run };
}

describe("plugin method handlers (P14.01b)", () => {
  it("implements every method in the capability table", () => {
    const h = createHandlers({} as HandlerApi, {} as ContributionSink);
    expect(Object.keys(h).sort()).toEqual(Object.keys(METHOD_PERMISSIONS).sort());
  });

  it("has no method that can grade, bury or suspend a card (A-P11.04)", () => {
    const forbidden =
      /answer|grade|rate|bury|suspend|forget|reschedule|due|flag|delete|remove(?!Tags)/i;
    for (const m of Object.keys(METHOD_PERMISSIONS)) expect(m).not.toMatch(forbidden);
  });

  it("searches with the plain query, caps results, and never lets the plugin pick the order", async () => {
    const { api, run } = fakes();
    expect(await run("search.notes", { query: "deck:x" })).toEqual([1, 2, 3]);
    expect(api.searchNotes).toHaveBeenCalledWith("deck:x", "none");
    api.searchCards.mockReturnValueOnce(ok(Array.from({ length: 20_000 }, (_, i) => i + 1)));
    expect(((await run("search.cards", { query: "" })) as number[]).length).toBe(LIMITS.maxResults);
    await expect(
      run("search.notes", { query: "x".repeat(LIMITS.maxQueryChars + 1) }),
    ).rejects.toThrow(/invalid parameter/);
    await expect(run("search.notes", { query: 5 })).rejects.toThrow();
    await expect(run("search.notes", null)).rejects.toThrow();
  });

  it("card.get returns a safe subset (no revlog / memory state)", async () => {
    const { run } = fakes();
    const card = (await run("card.get", { cardId: 9 })) as Record<string, unknown>;
    expect(card["deck"]).toBe("Default");
    expect(card).not.toHaveProperty("revlog");
    expect(card).not.toHaveProperty("memoryState");
  });

  it("rejects ids outside the safe range (A-Q6) and non-integers", async () => {
    const { api, run } = fakes();
    for (const bad of [0, -1, 1.5, 2 ** 53, Number.MAX_SAFE_INTEGER + 2, "7", NaN, null]) {
      await expect(run("card.get", { cardId: bad })).rejects.toThrow(/invalid parameter/);
      await expect(run("note.get", { noteId: bad })).rejects.toThrow(/invalid parameter/);
    }
    expect(api.statsCard).not.toHaveBeenCalled();
    expect(api.notesGet).not.toHaveBeenCalled();
    // The largest safe id reaches the API unchanged (no 32-bit truncation) (TEST-AUDIT-1).
    await expect(run("note.get", { noteId: Number.MAX_SAFE_INTEGER })).resolves.toEqual({
      id: 7,
      notetypeId: 3,
      tags: ["a"],
      fields: ["front", "back"],
    });
    expect(api.notesGet).toHaveBeenCalledExactlyOnceWith(Number.MAX_SAFE_INTEGER);
  });

  it("note.get returns fields and tags but not internals", async () => {
    const { run } = fakes();
    const n = (await run("note.get", { noteId: 7 })) as Record<string, unknown>;
    expect(n).toEqual({ id: 7, notetypeId: 3, tags: ["a"], fields: ["front", "back"] });
  });

  it("add/remove tags go through the undoable browser ops with a validated tag list", async () => {
    const { api, run } = fakes();
    expect(await run("note.addTags", { noteIds: [1, 2], tags: ["x", "y"] })).toEqual({
      changed: 2,
    });
    expect(api.browserAddTags).toHaveBeenCalledWith([1, 2], "x y");
    expect(await run("note.removeTags", { noteIds: [1], tags: ["x"] })).toEqual({ changed: 1 });
    expect(api.browserRemoveTags).toHaveBeenCalledWith([1], "x");
    for (const params of [
      { noteIds: [], tags: ["x"] },
      { noteIds: [1], tags: [] },
      { noteIds: [1], tags: ["has space"] },
      { noteIds: [1], tags: ["a\nb"] },
      { noteIds: [1], tags: [""] },
      { noteIds: [0], tags: ["x"] },
      { noteIds: Array.from({ length: LIMITS.maxNoteIds + 1 }, (_, i) => i + 1), tags: ["x"] },
      { noteIds: [1], tags: Array.from({ length: LIMITS.maxTags + 1 }, () => "t") },
    ]) {
      await expect(run("note.addTags", params)).rejects.toThrow(/invalid parameter/);
    }
  });

  it("setField updates exactly one field through notesUpdate", async () => {
    const { api, run } = fakes();
    await run("note.setField", { noteId: 7, field: 1, value: "new" });
    expect(api.notetypesGet).toHaveBeenCalledWith(3);
    expect(api.notesUpdate).toHaveBeenCalledWith(
      { ...NOTE, fields: ["front", "new"] },
      ["Front", "Back"],
      { fields: NOTE.fields, tags: NOTE.tags },
    );
    await expect(run("note.setField", { noteId: 7, field: 2, value: "x" })).rejects.toThrow();
    await expect(run("note.setField", { noteId: 7, field: -1, value: "x" })).rejects.toThrow();
    await expect(run("note.setField", { noteId: 7, field: 0, value: 5 })).rejects.toThrow();
    await expect(
      run("note.setField", { noteId: 7, field: 0, value: "x".repeat(LIMITS.maxFieldChars + 1) }),
    ).rejects.toThrow();
    api.notesGet.mockReturnValueOnce(ok<Note | null>(null));
    await expect(run("note.setField", { noteId: 7, field: 0, value: "x" })).rejects.toThrow(
      /not found/,
    );
    api.notetypesGet.mockReturnValueOnce(ok<Notetype | null>(null));
    await expect(run("note.setField", { noteId: 7, field: 0, value: "x" })).rejects.toThrow(
      /note type not found/,
    );
    expect(api.notesUpdate).toHaveBeenCalledTimes(1);
  });

  // A field reorder lands between two of setField's reads; the fake saves like core: a
  // stale layout is a Conflict and nothing is written (NOTE-UPDATE-LAYOUT-GUARD r1).
  function racing(reorderAfter: "note" | "notetype") {
    const { api, run } = fakes();
    const store = { names: ["Front", "Back"], fields: ["front", "back"] };
    let reordered = false;
    const reorder = () => {
      if (reordered) return;
      reordered = true;
      store.names = [...store.names].reverse();
      store.fields = [...store.fields].reverse();
    };
    api.notesGet.mockImplementation(() => {
      const r = ok<Note | null>({ ...NOTE, fields: [...store.fields] });
      if (reorderAfter === "note") reorder();
      return r;
    });
    api.notetypesGet.mockImplementation(() => {
      const fields = store.names.map((name) => ({ name }));
      const r = ok<Notetype | null>({ ...NOTETYPE, fields } as Notetype);
      if (reorderAfter === "notetype") reorder();
      return r;
    });
    const notesUpdate = vi.fn((note: Note, names: string[]) => {
      if (JSON.stringify(names) !== JSON.stringify(store.names))
        return Promise.resolve({
          status: "error" as const,
          error: { kind: "Conflict" as const, message: "layout changed" },
        });
      store.fields = [...note.fields];
      return op(null);
    });
    api.notesUpdate = notesUpdate as never;
    return { run, store, notesUpdate };
  }

  it("setField after a reorder that lands between its first note read and the note type read writes no field into the wrong place", async () => {
    const { run, store } = racing("note");
    await run("note.setField", { noteId: 7, field: 0, value: "new" });
    // Field 0 is "Back" now: only it changes, "front" stays in "Front".
    expect(store.fields).toEqual(["new", "front"]);
  });

  it("setField after a reorder that lands after the note type read is refused (Conflict)", async () => {
    const { run, store, notesUpdate } = racing("notetype");
    await expect(run("note.setField", { noteId: 7, field: 0, value: "new" })).rejects.toThrow(
      /layout changed/,
    );
    expect(notesUpdate).toHaveBeenCalledTimes(1);
    expect(store.fields).toEqual(["back", "front"]);
  });

  it("surfaces core errors as plain failures", async () => {
    const { api, run } = fakes();
    api.searchNotes.mockReturnValueOnce(
      Promise.resolve({ status: "error" as const, error: { message: "bad search" } }) as never,
    );
    await expect(run("search.notes", { query: "(" })).rejects.toThrow("bad search");
  });

  it("ui contributions are validated data only", async () => {
    const { sink, run } = fakes();
    await run("ui.setToolbarButtons", { buttons: [{ id: "go", label: "Go", extra: "<img>" }] });
    expect(sink.setToolbarButtons).toHaveBeenCalledWith([{ id: "go", label: "Go" }]);
    for (const buttons of [
      [{ id: "Bad Id", label: "x" }],
      [{ id: "ok", label: "" }],
      [{ id: "ok", label: "a\u0000b" }],
      [{ id: "ok", label: "x".repeat(LIMITS.maxLabelChars + 1) }],
      Array.from({ length: LIMITS.maxUiItems + 1 }, (_, i) => ({ id: `b${i}`, label: "x" })),
      "nope",
    ]) {
      await expect(run("ui.setToolbarButtons", { buttons })).rejects.toThrow();
    }
    await run("ui.setDeckMenuItems", { items: [{ id: "x", label: "Export" }] });
    expect(sink.setDeckMenuItems).toHaveBeenCalledWith([{ id: "x", label: "Export" }]);
  });

  it("card frame injections are size capped strings", async () => {
    const { sink, run } = fakes();
    await run("cardFrame.injectCss", { css: "body{color:red}" });
    await run("cardFrame.injectJs", { js: "1+1" });
    expect(sink.setCardCss).toHaveBeenCalledWith("body{color:red}");
    expect(sink.setCardJs).toHaveBeenCalledWith("1+1");
    await expect(
      run("cardFrame.injectJs", { js: "x".repeat(LIMITS.maxInjectedChars + 1) }),
    ).rejects.toThrow();
    await expect(run("cardFrame.injectCss", { css: 3 })).rejects.toThrow();
  });
});

describe("handlers behind the session permission gate", () => {
  it("a plugin without tags:write never reaches the op, even with valid params", async () => {
    const { api } = fakes();
    const sink: ContributionSink = {
      setToolbarButtons: vi.fn(),
      setDeckMenuItems: vi.fn(),
      setCardCss: vi.fn(),
      setCardJs: vi.fn(),
    };
    const sent: HostToPlugin[] = [];
    const session = new PluginSession({
      pluginId: "demo.plugin",
      permissions: new Set<Permission>(["search:read"]),
      handlers: createHandlers(api as unknown as HandlerApi, sink),
      send: (m) => sent.push(m),
      onDisable: vi.fn(),
    });
    session.receive({
      v: 1,
      type: "call",
      id: 1,
      method: "note.addTags",
      params: { noteIds: [1], tags: ["x"] },
    });
    session.receive({ v: 1, type: "call", id: 2, method: "search.notes", params: { query: "a" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.browserAddTags).not.toHaveBeenCalled();
    expect(sent).toContainEqual({
      v: 1,
      type: "result",
      id: 1,
      ok: false,
      error: "permission denied: tags:write",
    });
    expect(sent).toContainEqual({ v: 1, type: "result", id: 2, ok: true, value: [1, 2, 3] });
  });
});
