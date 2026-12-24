/**
 * FRESH-SCREENS c: Browse follows changes it didn't make: another window's, and this window's own
 * from outside the Browser (Edit > Undo, an import, maintenance). The search runs again behind the
 * table, so nothing blanks and the selection, the cursor and the inspector keep their card.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import { putEditsOnStored } from "../../ipc/mock/note-base";
import { createQueryClient, IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import fixture from "../../ipc/op-changes.fixture.json";
import { toast } from "../../design/primitives/toast-store";
import { ACTIONS } from "./actions-strings";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { OwnOps } from "./own-ops";

// The waits are for a slow machine; what they wait for is quick.
configure({ asyncUtilTimeout: 5000 });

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

/** Tags as core stores them (`canonify_tags`): sorted without case, `biology` in the known spelling. */
const asCore = (tags: readonly string[]) =>
  tags
    .map((t) => (t.toLowerCase() === "biology" ? "biology" : t))
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

/** Cards `ids`, each its own note "front N"; the test edits the list as another window would. */
async function world(ids: number[]) {
  const names = await commands.notetypesNames();
  const first = names.status === "ok" ? names.data[0]?.id : undefined;
  const got = first === undefined ? null : await commands.notetypesGet(first);
  if (got?.status !== "ok" || !got.data) throw new Error("no note type in the mock");
  const notetype: Notetype = got.data;
  const w = {
    ids,
    /** Cards that exist but aren't found by the search. */
    unlisted: [] as number[],
    text: (id: number) => `front ${String(id)}`,
    gate: Promise.resolve(),
    /** Holds `browserIndexOf`, which then answers for the ids as they are by then. */
    indexGate: Promise.resolve(),
  };
  const exists = (id: number) => w.ids.includes(id) || w.unlisted.includes(id);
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
        .filter((id) => exists(id))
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
    browserIndexOf: async (_s, _m, _c, _r, want) => {
      await w.indexGate;
      return ok({
        positions: want.map((id) => (w.ids.includes(id) ? w.ids.indexOf(id) : null)),
        total: w.ids.length,
      });
    },
    browserRows: rows,
    searchNotes: (text) => ok(/^cid:([\d,]+)$/.exec(text)?.[1]?.split(",").map(Number) ?? []),
    notesGet: (id) => ok(exists(id) ? note(id) : null),
    notetypesGet: () => ok(notetype),
    schedulerSetFlag: flag,
    notesUpdate: (sent, _names, base) => {
      const { fields, tags } = putEditsOnStored(note(sent.id), sent, base);
      edits.set(sent.id, { fields, tags: asCore(tags) });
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
/** Ctrl+1 in the table: the red flag for the selected cards. */
const flagSelected = async () => {
  screen.getByRole("grid", { name: "Cards" }).focus();
  await userEvent.keyboard("{Control>}1{/Control}");
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
};
const shiftClick = async (id: number) => {
  const user = userEvent.setup();
  await user.keyboard("{Shift>}");
  await user.click(shown(id));
  await user.keyboard("{/Shift}");
};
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
    const decksTree = vi.spyOn(commands, "decksTree");
    w.api.decksTree = decksTree;
    await heard(real("answer"), "add");
    expect(w.search).not.toHaveBeenCalled();
    expect(w.rows).toHaveBeenCalledTimes(1);
    // Its deck's counters changed; the sidebar shows none.
    expect(real("answer").changes.decks).toBe(true);
    expect(decksTree).not.toHaveBeenCalled();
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
      await waitFor(() => {
        expect(box).toHaveFocus();
      });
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

  it.each(["add", "main"])(
    "tags saved here, which core sorts and respells, aren't taken for another window's (from %s)",
    async (origin) => {
      const w = await world([1, 2, 3]);
      const box = await mount(w, 2);
      const save = vi.fn(w.api.notesUpdate);
      w.api.notesUpdate = save;
      const inspector = screen.getByRole("complementary", { name: "Inspector" });
      const tags = within(inspector).getByRole("combobox", { name: "Tags" });
      await userEvent.type(tags, "verb{Enter}animal{Enter}Biology{Enter}");
      act(() => {
        box.focus();
      });
      await waitFor(async () => {
        const now = await w.api.notesGet(2);
        expect(now.status === "ok" && now.data?.tags).toEqual(["animal", "biology", "verb"]);
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      w.ids = [1, 2, 3, 4];
      await heard(real("addNote"), origin);
      await waitFor(() => {
        expect(row(4)).not.toBeNull();
      });
      await heard(real("editNote"), origin);
      expect(box).toBeInTheDocument();
      expect(box).toHaveFocus();
      expect(box.closest("[inert]")).toBeNull();
    },
  );

  it("the open note no longer matches the search: it stays open, twice over, until it is gone", async () => {
    const w = await world([1, 2, 3]);
    const box = await mount(w, 2);
    act(() => {
      box.focus();
    });
    w.unlisted = [2];
    w.ids = [1, 3, 4];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(row(4)).not.toBeNull();
    });
    // No row is selected: an action can't reach it.
    expect(row(2)).toBeNull();
    expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
    expect(box).toBeInTheDocument();
    expect(box).toHaveFocus();
    w.ids = [1, 3, 4, 5];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(row(5)).not.toBeNull();
    });
    expect(box).toBeInTheDocument();
    w.unlisted = [];
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(box).not.toBeInTheDocument();
    });
    expect(screen.getByText("No selection")).toBeInTheDocument();
    // Another row opens as ever.
    await userEvent.click(shown(3));
    await editor(3);
  });

  describe("the open card left the results by an edit (review of J2)", () => {
    /** Card 2 is open, exists, and isn't listed any more. */
    async function detached() {
      const w = await world([1, 2, 3]);
      const box = await mount(w, 2);
      w.unlisted = [2];
      w.ids = [1, 3, 4];
      await heard(real("addNote"), "add");
      await waitFor(() => {
        expect(row(4)).not.toBeNull();
      });
      expect(box).toBeInTheDocument();
      grid().focus();
      await userEvent.keyboard("{Control>}a{/Control}");
      expect(screen.getAllByText("3 selected")).not.toEqual([]);
      return w;
    }
    const nothingOpen = () => screen.findByText("No selection");

    it("it doesn't decide whether the selected cards are suspended or unsuspended", async () => {
      const w = await detached();
      // The open card is suspended, the selected ones aren't.
      w.api.searchCards = (text) =>
        ok(text.startsWith("cid:2 ") && !text.includes("-is:suspended") ? [2] : []);
      const done = () => ok({ ...real("flag"), output: 3, undoStep: 5 });
      const suspend = vi.fn<BrowserApi["schedulerBuryOrSuspend"]>(done);
      const unsuspend = vi.fn<BrowserApi["schedulerUnsuspend"]>(done);
      w.api.schedulerBuryOrSuspend = suspend;
      w.api.schedulerUnsuspend = unsuspend;
      await userEvent.keyboard("{Control>}j{/Control}");
      await waitFor(() => {
        expect(suspend).toHaveBeenCalledExactlyOnceWith([1, 3, 4], "suspend");
      });
      expect(unsuspend).not.toHaveBeenCalled();
    });

    it("deleted along with the selected cards of its note, it closes", async () => {
      const w = await detached();
      w.api.notesRemove = async () => {
        w.ids = [];
        w.unlisted = [];
        await tell(real("deleteNote"), "main");
        return { status: "ok", data: { ...real("deleteNote"), output: 3, undoStep: 5 } };
      };
      await userEvent.keyboard("{Control>}{Backspace}{/Control}");
      await userEvent.click(await screen.findByRole("button", { name: "Delete Notes" }));
      expect(await nothingOpen()).toBeInTheDocument();
    });

    it("its cells could not be read: it closes, as Try Again has no row to read", async () => {
      const w = await world([1, 2, 3]);
      await mount(w, 2);
      const read = w.rows.getMockImplementation();
      w.rows.mockResolvedValue({ status: "error", error: { kind: "Db", message: "x" } } as never);
      await flagSelected();
      await screen.findByText("This item couldn’t be loaded.");
      if (read) w.rows.mockImplementation(read);
      w.unlisted = [2];
      w.ids = [1, 3, 4];
      await heard(real("addNote"), "add");
      expect(await nothingOpen()).toBeInTheDocument();
    });

    it.each([
      ["stays open", [2]],
      ["closes if it is gone", []],
    ])("a sort finds it isn't listed any more: it %s", async (_, unlisted) => {
      const w = await world([1, 2, 3]);
      const box = await mount(w, 2);
      w.unlisted = unlisted;
      w.ids = [1, 3];
      await userEvent.click(screen.getByRole("button", { name: "Sort Field" }));
      await waitFor(() => {
        expect(row(3)).not.toBeNull();
        expect(row(2)).toBeNull();
      });
      if (unlisted.length === 0) expect(await nothingOpen()).toBeInTheDocument();
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
      if (unlisted.length > 0) expect(box).toBeInTheDocument();
    });
  });

  it("the preview is drawn again after another window changed notes, once if it was hidden", async () => {
    const w = await world([1, 2, 3]);
    const render = vi.fn<BrowserApi["renderCard"]>(() =>
      ok({
        questionHtml: "q",
        answerHtml: w.text(2),
        css: "",
        questionAvTags: [],
        answerAvTags: [],
        notetypeKind: "normal" as const,
        ord: 0,
        templateName: "Card 1",
        latexMissing: false,
      }),
    );
    w.api.renderCard = render;
    await mount(w, 2);
    await userEvent.click(screen.getByRole("tab", { name: "Preview" }));
    const frame = await screen.findByTitle("Card preview");
    expect(render).toHaveBeenCalledTimes(1);
    const { contentWindow } = frame as HTMLIFrameElement;
    if (!contentWindow) throw new Error("the preview has no window");
    const sent = vi.spyOn(contentWindow, "postMessage");
    const say = (data: object) => {
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { data, source: contentWindow }));
      });
    };
    say({ v: 1, type: "ready" });
    const { payload } = sent.mock.lastCall?.[0] as { payload: { seq: number } };
    say({ v: 1, type: "drawn", seq: payload.seq, height: 100, answerTop: null });
    expect(frame.style.opacity).toBe("");
    w.text = (id) => `front ${String(id)} edited`;
    await heard(real("editNote"), "add");
    expect(render).toHaveBeenCalledTimes(2);
    // The new text isn't drawn yet: the old one stays, nothing blinks.
    expect(frame).toHaveAttribute("data-ready", "false");
    expect(frame.style.opacity).toBe("");
    expect(render).toHaveBeenLastCalledWith(2, expect.anything());
    expect(frame).toBeInTheDocument();
    await heard(real("answer"), "add");
    expect(render).toHaveBeenCalledTimes(2);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await heard(real("editNote"), "add");
    await heard(real("editNote"), "add");
    expect(render).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => {
      expect(render).toHaveBeenCalledTimes(3);
    });
    visibility.mockRestore();
  });

  it("a half-typed tag survives them too, and the text typed goes on top when it did change", async () => {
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
    // Now this very note is edited elsewhere: the form shows it, the tag is still being typed.
    w.text = (id) => `front ${String(id)}${id === 2 ? " theirs" : ""}`;
    await heard(real("editNote"), "add");
    await waitFor(() => {
      expect(within(inspector).getAllByRole("textbox")[0]).toHaveTextContent("front 2 theirs");
    });
    expect(within(inspector).getByRole("combobox", { name: "Tags" })).toHaveValue("verb");
    expect(save).not.toHaveBeenCalled();
  });

  it.each(["add", "main"])(
    "text waiting here and another window's edit of the note are both kept (from %s)",
    async (origin) => {
      const w = await world([1, 2, 3]);
      await mount(w, 2);
      const save = vi.fn(w.api.notesUpdate);
      w.api.notesUpdate = save;
      const inspector = screen.getByRole("complementary", { name: "Inspector" });
      const back = within(inspector).getAllByRole("textbox")[1] as HTMLElement & {
        editor?: Editor;
      };
      act(() => {
        back.editor?.commands.insertContent("mine");
      });
      w.text = (id) => `front ${String(id)}${id === 2 ? " theirs" : ""}`;
      await heard(real("editNote"), origin);
      await waitFor(() => {
        expect(save).toHaveBeenCalled();
      });
      const kept = await w.api.notesGet(2);
      expect(kept.status === "ok" && kept.data?.fields.slice(0, 2)).toEqual([
        "front 2 theirs",
        "mine",
      ]);
      // The form shows both too.
      await waitFor(() => {
        expect(within(inspector).getAllByRole("textbox")[0]).toHaveTextContent("front 2 theirs");
      });
      expect(within(inspector).getAllByRole("textbox")[1]).toHaveTextContent("mine");
    },
  );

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

  it("an answer that made the first leech shows its new tag in the sidebar", async () => {
    const w = await world([1, 2]);
    const tags = vi.fn(commands.tagsTree);
    w.api.tagsTree = tags;
    await mount(w, 1);
    tags.mockClear();
    await heard(real("answer"), "add");
    expect(tags).not.toHaveBeenCalled();
    await heard(real("answerLeech"), "add");
    expect(tags).toHaveBeenCalledTimes(1);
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

/** A wait the test ends. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    opened,
    release: () => {
      open();
    },
    open: () =>
      act(async () => {
        open();
        await new Promise((resolve) => setTimeout(resolve, 20));
      }),
  };
}

describe("changes that come close together (review of c)", { timeout: 30_000 }, () => {
  it("a second delete during the first one's refresh isn't lost", async () => {
    const w = await world([1, 2, 3, 4, 5]);
    await mount(w, 5);
    const slow = gate();
    w.indexGate = slow.opened;
    w.ids = [2, 3, 4, 5];
    await heard(real("deleteNote"), "add");
    w.ids = [3, 4, 5];
    await heard(real("deleteNote"), "add");
    await slow.open();
    await waitFor(() => {
      expect(row(2)).toBeNull();
    });
    expect(row(1)).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(1 + 3);
    expect(row(5)).toHaveAttribute("aria-selected", "true");
  });

  it("many changes during a refresh are read by one more", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 3);
    const slow = gate();
    w.gate = slow.opened;
    for (let i = 4; i < 10; i += 1) {
      w.ids = [...w.ids, i];
      await heard(real("addNote"), "add");
    }
    expect(w.search).toHaveBeenCalledTimes(1);
    await slow.open();
    await waitFor(() => {
      expect(row(9)).not.toBeNull();
    });
    expect(w.search).toHaveBeenCalledTimes(2);
  });

  it("rows reordered between the pages and their positions: actions still reach the selected card", async () => {
    const w = await world([1, 2, 3, 4]);
    await mount(w, 3);
    const slow = gate();
    w.indexGate = slow.opened;
    w.ids = [1, 2, 3, 4, 5];
    await heard(real("addNote"), "add");
    // The pages are read; an answer moves card 1 to the end before the positions are asked for.
    w.ids = [2, 3, 4, 5, 1];
    await slow.open();
    await waitFor(() => {
      expect(row(5)).not.toBeNull();
    });
    expect(screen.getAllByRole("row", { selected: true })).toEqual([shown(3)]);
    screen.getByRole("grid", { name: "Cards" }).focus();
    await userEvent.keyboard("{Control>}1{/Control}");
    await waitFor(() => {
      expect(w.api.schedulerSetFlag).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(w.api.schedulerSetFlag).mock.calls[0]?.[0]).toEqual([3]);
  });

  it("an order that never settles: the selection goes, and no action reaches a guessed card", async () => {
    const w = await world([1, 2, 3, 4]);
    await mount(w, 3);
    // Every answer about positions is one reorder ahead of the pages.
    w.api.browserIndexOf = (_s, _m, _c, _r, want) => {
      const found = want.map((id) => (w.ids.indexOf(id) + 1) % w.ids.length);
      return ok({ positions: found, total: w.ids.length });
    };
    w.ids = [1, 2, 3, 4, 5];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(row(5)).not.toBeNull();
    });
    expect(screen.queryAllByText(/ selected$/)).toEqual([]);
    expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
    await flagSelected();
    expect(w.api.schedulerSetFlag).not.toHaveBeenCalled();
    // A click takes the card on show.
    await userEvent.click(shown(4));
    await flagSelected();
    expect(vi.mocked(w.api.schedulerSetFlag).mock.calls.map(([ids]) => ids)).toEqual([[4]]);
  });

  it("while the window is hidden nothing is read; it catches up once when it shows", async () => {
    const w = await world([1, 2, 3]);
    await mount(w, 3);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    for (const id of [4, 5, 6]) {
      w.ids = [...w.ids, id];
      await heard(real("addNote"), "add");
    }
    await heard(real("answer"), "add");
    expect(w.search).not.toHaveBeenCalled();
    expect(w.rows).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => {
      expect(row(6)).not.toBeNull();
    });
    expect(w.search).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });

  it("an edit elsewhere that made a card lists it (updateNote with new cards)", async () => {
    const w = await world([1, 2]);
    await mount(w, 1);
    w.ids = [1, 2, 3];
    const edit = real("editNote");
    await heard({ ...edit, changes: { ...edit.changes, cards: true } }, "add");
    await waitFor(() => {
      expect(row(3)).not.toBeNull();
    });
  });
});

const ROW = 44;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const many = Array.from({ length: 90 }, (_, i) => i + 1);
const grid = () => screen.getByRole("grid", { name: "Cards" });
/** jsdom has no layout: a view 10 rows high, scrolled so that row `top` (from 0) is the first. */
const scrollTo = async (top: number) => {
  Object.defineProperty(grid(), "clientHeight", { configurable: true, value: 10 * ROW });
  await act(async () => {
    grid().scrollTop = top * ROW;
    grid().dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

describe("the scroll position", { timeout: 30_000 }, () => {
  it("stays on the same rows when one is added above, the cursor's far away included", async () => {
    const w = await world(many);
    await mount(w, 3);
    await scrollTo(50);
    expect(row(51)).not.toBeNull();
    // Before the cursor's card and before the rows in view.
    w.ids = [999, ...many];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 91));
    });
    expect(grid().scrollTop).toBe(51 * ROW);
    // Undone: back to where it was, and the cursor's card is still the selected one.
    w.ids = many;
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 90));
    });
    expect(grid().scrollTop).toBe(50 * ROW);
    await scrollTo(0);
    expect(row(3)).toHaveAttribute("aria-selected", "true");
  });

  it("the row at the top went: the next one that is left takes its place", async () => {
    const w = await world(many);
    await mount(w, 3);
    await scrollTo(50);
    w.ids = many.filter((id) => id !== 1 && id !== 51 && id !== 52);
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 87));
    });
    // Card 53 was row 52, two under the top; it is row 49 now.
    expect(grid().scrollTop).toBe(47 * ROW);
  });

  it("the row at the top was sorted elsewhere: the view doesn't go with it", async () => {
    const w = await world(many);
    await mount(w, 3);
    await scrollTo(50);
    // Card 51 is the last one now, and a card was added above.
    w.ids = [999, ...many.filter((id) => id !== 51), 51];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 91));
    });
    // Card 52 was row 51, one under the top, and is row 51 still.
    expect(grid().scrollTop).toBe(50 * ROW);
  });

  it("at the very top it stays at the top, where a new first row shows", async () => {
    const w = await world(many);
    await mount(w, 3);
    await scrollTo(0);
    w.ids = [999, ...many];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(row(999)).not.toBeNull();
    });
    expect(grid().scrollTop).toBe(0);
  });

  it("everything selected, the cursor far above: the selection goes, the view stays", async () => {
    const all = range(1, 900);
    const w = await world(all);
    await mount(w, 5);
    grid().focus();
    await userEvent.keyboard("{Control>}a{/Control}");
    expect(screen.getAllByText("900 selected")).not.toEqual([]);
    await scrollTo(300);
    w.ids = [999, ...all];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 901));
    });
    expect(grid().scrollTop).toBe(301 * ROW);
    expect(screen.queryAllByText(/ selected$/)).toEqual([]);
  });

  it("at the end of the list it moves once, though the browser moves it too", async () => {
    const w = await world(many);
    await mount(w, 3);
    await scrollTo(80);
    // As a browser does: never past the last screen of rows, on reading as on writing.
    let top = 80 * ROW;
    const last = () => {
      const area = grid()
        .querySelector("[data-row-index]")
        ?.closest<HTMLElement>("[role=rowgroup]");
      return Number.parseFloat(area?.style.height ?? "0") - 10 * ROW;
    };
    Object.defineProperty(grid(), "scrollTop", {
      configurable: true,
      get: () => (top = Math.min(top, last())),
      set: (to: number) => {
        top = Math.max(0, Math.min(to, last()));
      },
    });
    w.ids = many.filter((id) => ![10, 20, 30].includes(id));
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 87));
    });
    expect(grid().scrollTop).toBe(77 * ROW);
  });
});

describe("a selection that can't be followed for sure (second review)", { timeout: 30_000 }, () => {
  /** Rows 200 to 450 selected by hand, then the view back at the top. */
  async function longRange() {
    const w = await world(range(1, 500));
    await mount(w, 1);
    await scrollTo(199);
    await userEvent.click(shown(200));
    await scrollTo(445);
    await shiftClick(450);
    expect(screen.getAllByText("251 selected")).not.toEqual([]);
    await scrollTo(0);
    return w;
  }
  const flagged = (w: World) => vi.mocked(w.api.schedulerSetFlag).mock.calls.map(([ids]) => ids);

  it("a page that loads later in another order: a click there acts on the card on show", async () => {
    const w = await longRange();
    w.ids = [...w.ids, 501];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 501));
    });
    // Pages in between aren't loaded: nothing says those rows are still the same cards.
    expect(screen.queryAllByText(/ selected$/)).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    // An edit elsewhere sorts card 1 to the end; rows are read again, the search isn't.
    w.ids = [...w.ids.filter((id) => id !== 1), 1];
    await heard(real("editNote"), "add");
    await scrollTo(249);
    await waitFor(() => {
      expect(row(251)).not.toBeNull();
    });
    await userEvent.click(shown(251));
    await flagSelected();
    expect(flagged(w)).toEqual([[251]]);
  });

  it("after the Browser's own action the rows on show stay the cards that were selected", async () => {
    const w = await longRange();
    await flagSelected();
    await waitFor(() => {
      expect(screen.getAllByText("251 selected")).not.toEqual([]);
    });
    w.ids = [...w.ids.filter((id) => id !== 1), 1];
    await heard(real("editNote"), "add");
    await scrollTo(249);
    await waitFor(() => {
      expect(row(250)).toHaveAttribute("aria-selected", "true");
    });
    await flagSelected();
    expect(flagged(w)).toEqual([range(200, 450), range(200, 450)]);
  });

  it.each([
    ["Set Due Date", "{Control>}{Shift>}d{/Shift}{/Control}", "Set Due Date"],
    ["Delete 251 notes?", "{Control>}{Backspace}{/Control}", "Delete Notes"],
  ])(
    "the selection goes behind an open dialog (%s): confirming says so and closes it",
    async (name, keys, confirm) => {
      act(() => {
        toast.dismiss();
      });
      const w = await longRange();
      const due = vi.spyOn(w.api, "schedulerSetDueDate");
      const remove = vi.spyOn(w.api, "notesRemove");
      grid().focus();
      await userEvent.keyboard(keys);
      const dialog = await screen.findByRole(name.startsWith("Delete") ? "alertdialog" : "dialog", {
        name,
      });
      w.ids = [...w.ids, 501];
      await heard(real("addNote"), "add");
      await waitFor(() => {
        expect(screen.queryAllByText(/ selected$/)).toEqual([]);
      });
      expect(dialog).toHaveAccessibleName(name);
      await userEvent.click(within(dialog).getByRole("button", { name: confirm }));
      await waitFor(() => {
        expect(dialog).not.toBeInTheDocument();
      });
      expect(toast.getVisible().map((t) => t.title)).toEqual([ACTIONS.stale]);
      expect(due).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      act(() => {
        toast.dismiss();
      });
    },
  );

  it("the cursor moves during every try: it stays where the user has it, and goes on from there", async () => {
    const w = await world(range(1, 500));
    await mount(w, 1);
    await scrollTo(299);
    await userEvent.click(shown(302));
    const positions = w.api.browserIndexOf.bind(w.api);
    const asked = vi.fn();
    w.api.browserIndexOf = async (...args) => {
      asked();
      const found = await positions(...args);
      fireEvent.keyDown(grid(), { key: "ArrowDown" });
      return found;
    };
    w.ids = [999, ...w.ids];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 501));
    });
    expect(asked).toHaveBeenCalledTimes(3);
    expect(screen.getAllByRole("row", { selected: true })).toEqual([shown(305)]);
    w.api.browserIndexOf = positions;
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    expect(screen.getAllByRole("row", { selected: true })).toEqual([shown(306)]);
  });

  it("the cursor's card went: an arrow key goes on from the rows in view, not from the top", async () => {
    const w = await world(range(1, 500));
    await mount(w, 1);
    await scrollTo(299);
    await userEvent.click(shown(302));
    w.ids = w.ids.filter((id) => id !== 302);
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 499));
    });
    expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    expect(screen.getAllByRole("row", { selected: true })).toEqual([shown(300)]);
    expect(grid().scrollTop).toBe(299 * ROW);
  });

  it("a click between the new results and their drawing doesn't pick the card that comes there", async () => {
    const w = await world(range(1, 20));
    await mount(w, 5);
    const slow = gate();
    w.indexGate = slow.opened;
    w.ids = [999, ...w.ids];
    await heard(real("addNote"), "add");
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const old = shown(9);
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      slow.release();
      // Microtasks only: the new results are in, React draws them in a later task.
      for (let i = 0; i < 100; i += 1) await Promise.resolve();
      expect(grid()).toHaveAttribute("aria-rowcount", String(1 + 20));
      old.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await waitFor(() => {
      expect(row(999)).not.toBeNull();
    });
    expect(screen.getAllByRole("row", { selected: true })).toEqual([shown(5)]);
  });

  it("a Shift range goes on from where it began", async () => {
    const w = await world(range(1, 20));
    await mount(w, 5);
    await shiftClick(10);
    w.ids = [999, ...w.ids];
    await heard(real("addNote"), "add");
    await waitFor(() => {
      expect(row(999)).not.toBeNull();
    });
    expect(screen.getAllByText("6 selected")).not.toEqual([]);
    grid().focus();
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(screen.getAllByRole("row", { selected: true })).toEqual(range(5, 11).map(shown));
  });

  it("the row the range began at is gone: the selection goes too, not a part of it later", async () => {
    const w = await world(range(1, 20));
    await mount(w, 5);
    await shiftClick(10);
    w.ids = w.ids.filter((id) => id !== 5);
    await heard(real("deleteNote"), "add");
    await waitFor(() => {
      expect(row(5)).toBeNull();
    });
    expect(screen.queryAllByRole("row", { selected: true })).toEqual([]);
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
