/**
 * FRESH-SCREENS c: Browse follows changes it didn't make: another window's, and this window's own
 * from outside the Browser (Edit > Undo, an import, maintenance). The search runs again behind the
 * table, so nothing blanks and the selection, the cursor and the inspector keep their card.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import {
  type BrowserColumn,
  type BrowserMode,
  commands,
  type Note,
  type Notetype,
  type Op,
  type OpChanges,
  type OpChangesEvent,
  type OpOutput,
} from "../../ipc/bindings";
import { changes, NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient, IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import fixture from "../../ipc/op-changes.fixture.json";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { OwnOps } from "./own-ops";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });

/** What the real core reports for a change (`app/src-tauri/src/profile/op_changes_fixture.rs`). */
const real = (name: string): { op: Op; changes: OpChanges } => {
  const entry = fixture.find((e) => e.name === name);
  if (!entry) throw new Error(`${name} is not in the fixture`);
  return { op: entry.op as Op, changes: entry.changes };
};
const tell = async (change: { op: Op; changes: OpChanges }, originWindow: string) => {
  await emit("op_changes", { ...change, originWindow } satisfies OpChangesEvent);
};

let listening = false;
function Listening() {
  useOpApplied(() => {
    listening = true;
  });
  return null;
}

/** Cards `ids`, each its own note "front N"; the test edits the list as another window would. */
async function world(ids: number[]) {
  const names = await commands.notetypesNames();
  const first = names.status === "ok" ? names.data[0]?.id : undefined;
  const got = first === undefined ? null : await commands.notetypesGet(first);
  if (got?.status !== "ok" || !got.data) throw new Error("no note type in the mock");
  const notetype: Notetype = got.data;
  const w = { ids, text: (id: number) => `front ${String(id)}`, gate: Promise.resolve() };
  const edits = new Map<number, Pick<Note, "fields" | "tags">>();
  const note = (id: number): Note => ({
    id,
    guid: `g${String(id)}`,
    notetypeId: notetype.id,
    mtime: 1,
    usn: 0,
    tags: [],
    fields: notetype.fields.map((_, i) => (i === 0 ? w.text(id) : "")),
    sortField: null,
    checksum: null,
    ...edits.get(id),
  });
  const search = vi.fn(
    async (
      _s: string,
      _m: BrowserMode,
      _c: BrowserColumn,
      _r: boolean,
      offset: number,
      limit: number,
    ) => {
      const now = [...w.ids];
      await w.gate;
      return {
        status: "ok" as const,
        data: { ids: now.slice(offset, offset + limit), total: now.length },
      };
    },
  );
  const rows = vi.fn((want: number[], _m: BrowserMode, cols: BrowserColumn[]) =>
    ok(
      want
        .filter((id) => w.ids.includes(id))
        .map((id) => ({
          id,
          cells: cols.map((c) => ({
            value: { kind: "text" as const, value: c === "sortField" ? w.text(id) : "x" },
            isRtl: false,
          })),
          state: "default" as const,
        })),
    ),
  );
  const flag = vi.fn(async (cards: number[]) => {
    const change = real("flag");
    await tell(change, "main");
    return { status: "ok" as const, data: { ...change, output: cards.length, undoStep: 5 } };
  });
  const api: BrowserApi = {
    ...commands,
    browserSearchPage: search,
    browserSearch: () => ok([...w.ids]),
    browserIndexOf: (_s, _m, _c, _r, want) =>
      ok({
        positions: want.map((id) => (w.ids.includes(id) ? w.ids.indexOf(id) : null)),
        total: w.ids.length,
      }),
    browserRows: rows,
    searchNotes: (text) => ok(/^cid:([\d,]+)$/.exec(text)?.[1]?.split(",").map(Number) ?? []),
    notesGet: (id) => ok(w.ids.includes(id) ? note(id) : null),
    notetypesGet: () => ok(notetype),
    schedulerSetFlag: flag,
    notesUpdate: ({ id, fields, tags }) => {
      edits.set(id, { fields, tags });
      return ok({ ...real("editNote"), output: null, undoStep: 9 });
    },
  };
  return Object.assign(w, { api, search, rows });
}
type World = Awaited<ReturnType<typeof world>>;

/** The row of card `id`, which must be there. */
const shown = (id: number) => {
  const found = row(id);
  if (!found) throw new Error(`row ${String(id)} is not shown`);
  return found;
};
const row = (id: number) =>
  within(screen.getByRole("grid", { name: "Cards" })).queryByRole("row", {
    name: new RegExp(`front ${String(id)}\\b`),
  });

/** Browse with card `id` selected and in the inspector, hearing events. */
async function mount(w: World, id: number) {
  renderThemed(
    <IpcQueryProvider client={createQueryClient()}>
      <Listening />
      <Browser api={w.api} storage={null} initialMode="cards" />
    </IpcQueryProvider>,
  );
  await waitFor(() => {
    expect(row(id)).not.toBeNull();
  });
  await userEvent.click(shown(id));
  await waitFor(() => {
    expect(row(id)).toHaveAttribute("aria-selected", "true");
  });
  const box = await editor(id);
  listening = false;
  await waitFor(async () => {
    await act(() => tell({ op: "updateDeck", changes: NO_CHANGES }, "add"));
    expect(listening).toBe(true);
  });
  w.search.mockClear();
  w.rows.mockClear();
  return box;
}
/** The inspector's first field, showing card `id`'s note. */
async function editor(id: number) {
  const inspector = screen.getByRole("complementary", { name: "Inspector" });
  return waitFor(
    () => {
      const box = within(inspector).getAllByRole("textbox")[0];
      if (!box) throw new Error("the inspector shows no field");
      expect(box).toHaveTextContent(`front ${String(id)}`);
      return box;
    },
    { timeout: 10_000 },
  );
}
const heard = (change: { op: Op; changes: OpChanges }, origin: string) =>
  act(async () => {
    await tell(change, origin);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});
beforeEach(() => {
  mockWindows("main");
  installMockIpc("?dataset=typical");
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Browse after a change made elsewhere", { timeout: 30_000 }, () => {
  it("a row deleted in another window goes, behind the table; the rest stays put", async () => {
    const w = await world([1, 2, 3, 4]);
    await mount(w, 3);
    let open: () => void = () => undefined;
    w.gate = new Promise((resolve) => {
      open = resolve;
    });
    w.ids = [1, 3, 4];
    await heard(real("deleteNote"), "add");
    // The search is under way: the old rows, the selection and the inspector are all still there.
    expect(w.search).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(row(2)).not.toBeNull();
    expect(row(3)).toHaveAttribute("aria-selected", "true");
    await act(async () => {
      open();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(row(2)).toBeNull();
    });
    expect(row(3)).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("row", { selected: true })).toHaveLength(1);
    expect(row(4)).toHaveAttribute("aria-selected", "false");
    await editor(3);
  });

  it("Edit > Undo of a delete in this window brings the row back", async () => {
    const w = await world([1, 3, 4]);
    await mount(w, 3);
    w.ids = [1, 2, 3, 4];
    await heard(real("undoDeleteNote"), "main");
    await waitFor(() => {
      expect(row(2)).not.toBeNull();
    });
    expect(row(3)).toHaveAttribute("aria-selected", "true");
    expect(row(2)).toHaveAttribute("aria-selected", "false");
    expect(w.search).toHaveBeenCalledTimes(1);
  });

  it("a row found gone, then brought back, shows its cells again", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 3);
    // An edit elsewhere re-reads the rows in place; card 2 was deleted a moment before.
    w.ids = [1, 3];
    await heard(real("editNote"), "add");
    await waitFor(() => {
      expect(row(2)).toBeNull();
    });
    w.ids = [1, 2, 3];
    await heard(real("undoDeleteNote"), "add");
    await waitFor(() => {
      expect(row(2)).not.toBeNull();
    });
  });

  it("the deleted card was the open one: the cursor and the inspector let go", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 2);
    w.ids = [1, 3];
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(row(2)).toBeNull();
    });
    expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    await waitFor(() => {
      expect(within(inspector).queryByRole("textbox")).toBeNull();
    });
  });

  it("an answer in another window reads only the rows on screen, and never locks the editor", async () => {
    const w = await world([1, 2, 3]);
    const box = await mount(w, 2);
    await heard(real("answer"), "add");
    expect(w.search).not.toHaveBeenCalled();
    expect(w.rows).toHaveBeenCalledTimes(1);
    expect(box).toBeInTheDocument();
    expect(box.closest("[inert]")).toBeNull();
  });

  it.each(["add", "main"])(
    "typing, unsaved, isn't touched by changes elsewhere to other notes (from %s)",
    async (origin) => {
      const w = await world([1, 2, 3]);
      const box = (await mount(w, 2)) as HTMLElement & { editor?: Editor };
      act(() => {
        box.editor?.chain().focus().selectAll().insertContent("front 2 half-typed").run();
      });
      expect(box).toHaveFocus();
      // A note added, another deleted, one edited: the search and the rows are read again.
      w.ids = [2, 3, 4];
      for (const name of ["addNote", "deleteNote", "editNote"]) await heard(real(name), origin);
      await waitFor(() => {
        expect(row(1)).toBeNull();
      });
      await editor(2);
      expect(box).toBeInTheDocument();
      expect(box).toHaveFocus();
      expect(box).toHaveTextContent("front 2 half-typed");
      expect(box.closest("[inert]")).toBeNull();
    },
  );

  it("a half-typed tag survives them too, and joins the note when it did change", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 2);
    const save = vi.fn<BrowserApi["notesUpdate"]>(() =>
      ok({ ...real("editNote"), output: null, undoStep: 9 }),
    );
    w.api.notesUpdate = save;
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const tags = within(inspector).getByRole("combobox", { name: "Tags" });
    await userEvent.type(tags, "verb");
    await heard(real("addNote"), "add");
    expect(tags).toBeInTheDocument();
    expect(tags).toHaveValue("verb");
    expect(save).not.toHaveBeenCalled();
    // Now this very note is edited elsewhere: what is typed is saved, then the form reads it anew.
    w.text = (id) => `front ${String(id)}${id === 2 ? " theirs" : ""}`;
    await heard(real("editNote"), "add");
    await waitFor(() => {
      expect(save).toHaveBeenCalledOnce();
    });
    expect(save.mock.calls[0]?.[0].tags).toEqual(["verb"]);
    await waitFor(() => {
      expect(within(inspector).getAllByRole("textbox")[0]).toHaveTextContent("front 2 theirs");
    });
  });

  it("the Browser's own bulk action searches once, its event included", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 2);
    screen.getByRole("grid", { name: "Cards" }).focus();
    await userEvent.keyboard("{Control>}1{/Control}");
    await waitFor(() => {
      expect(w.api.schedulerSetFlag).toHaveBeenCalledTimes(1);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(w.search).toHaveBeenCalledTimes(1);
  });

  it("the sidebar shows a deck added elsewhere, and keeps its other rows", async () => {
    const w = await world([1, 2]);
    await mount(w, 1);
    const sidebar = screen.getByRole("tree", { name: "Browser sidebar" });
    const spanish = within(sidebar).getByRole("treeitem", { name: "Spanish" });
    expect(within(sidebar).queryByRole("treeitem", { name: "Physics" })).toBeNull();
    await act(() => commands.decksAdd("Physics"));
    expect(await within(sidebar).findByRole("treeitem", { name: "Physics" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("treeitem", { name: "Spanish" })).toBe(spanish);
  });
});

describe("OwnOps: whose event it is", () => {
  const flag = { op: "setFlag" as const, changes: changes("cards", "browserTable") };
  const answer = (c: typeof flag) =>
    ({ status: "ok", data: { ...c, output: 1, undoStep: 1 } satisfies OpOutput<number> }) as const;

  it("claims a command's event, before or after its answer, and only once", async () => {
    const own = new OwnOps();
    const act = vi.fn();
    await own.run(() => {
      own.heard(flag.changes, flag.op, act);
      return Promise.resolve(answer(flag));
    });
    await own.run(() => Promise.resolve(answer(flag)));
    own.heard(flag.changes, flag.op, act);
    expect(act).not.toHaveBeenCalled();
    own.heard(flag.changes, flag.op, act);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("an Undo right after the Browser's save, or during it, is not taken for the save", async () => {
    const own = new OwnOps();
    const undo = vi.fn();
    const save = { op: "updateNote" as const, changes: changes("notes", "noteText") };
    await own.run(() => {
      own.heard(flag.changes, flag.op, undo);
      expect(undo).not.toHaveBeenCalled();
      own.heard(save.changes, save.op, () => {
        throw new Error("the save is the Browser's own");
      });
      return Promise.resolve(answer(save as never));
    });
    expect(undo).toHaveBeenCalledTimes(1);
    // The same op as the save, after the save's event: the Undo of that very edit.
    own.heard(save.changes, save.op, undo);
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it("a failed command claims nothing", async () => {
    const own = new OwnOps();
    const act = vi.fn();
    await own.run(() => Promise.resolve({ status: "error", error: {} }));
    own.heard(flag.changes, flag.op, act);
    expect(act).toHaveBeenCalledTimes(1);
  });
});
