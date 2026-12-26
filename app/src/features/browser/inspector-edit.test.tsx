/**
 * BROWSE-EDIT v2: the Browser inspector edits the active row's note with the shared NoteEditor,
 * on the reference editor's simple model: one editor, one `saveNow()`, and every mutation waits
 * for it (rules R1-R7, named in the tests).
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import {
  type BrowserColumn,
  type BrowserMode,
  type BrowserPage,
  commands,
  type Note,
  type NoteContent,
  type Notetype,
  type OpChanges,
  type OpOutput,
} from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { putEditsOnStored } from "../../ipc/mock/note-base";
import {
  applyChanges,
  applyProfileSwitch,
  createQueryClient,
  IpcQueryProvider,
} from "../../ipc/queries";
import { askedMailLink, dismissMailLink, setMailLinksAllowed } from "../../card-frame/mail-link";
import { connectKeyPort, forgeWindowLink, recordOpenedLinks } from "../../card-frame/test-key-port";
import { commandBus } from "../../platform";
import { fakeRendered } from "../study/test-fixtures";
import { STRINGS } from "../editor/strings";
import { saveOpenEditors } from "../editor/useAutosave";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { BROWSER_VIEW_KEY } from "./view-prefs";

/** Another window edits note 1's second field (one that didn't change is left alone). */
const editElsewhere = (w: World) => {
  const note = w.notes.get(1);
  if (note) w.notes.set(1, { ...note, fields: [note.fields[0] ?? "", "theirs"] });
};
const NOTE_CHANGES: OpChanges = {
  cards: false,
  notes: true,
  decks: false,
  tags: false,
  notetypes: false,
  config: false,
  deckConfig: false,
  studyQueues: false,
  browserTable: true,
  noteText: true,
  mtime: true,
};

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const FAILED = { status: "error", error: { kind: "Internal", message: "x" } } as const;
const LOST = "Your changes to the previous note couldn’t be saved.";
const SAVE_FAILED = "The note couldn’t be saved. Your changes are still here.";

let notetype: Notetype;

beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});
beforeEach(async () => {
  installMockIpc("?dataset=typical");
  const names = await commands.notetypesNames();
  if (names.status !== "ok") throw new Error("no note types");
  for (const n of names.data) {
    const nt = await commands.notetypesGet(n.id);
    if (nt.status === "ok" && nt.data && nt.data.fields.length >= 2) {
      notetype = nt.data;
      break;
    }
  }
});
afterEach(() => {
  toast.dismiss();
  vi.useRealTimers();
  clearMocks();
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

const front = () => notetype.fields[0]?.name ?? "";

/**
 * Rows `1..n`; each row is its own note (card id = note id), first field "front N". The rows'
 * sort-field cell is read from the notes when `browser_rows` is called, so a save shows up in
 * the table. `order` logs the note reads, writes and ops in the order core saw them.
 */
function world(n = 3, noteOf: (card: number) => number = (card) => card) {
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  const notes = new Map<number, Note>(
    ids.map((id) => [
      id,
      {
        id,
        guid: `g${String(id)}`,
        notetypeId: notetype.id,
        mtime: 1,
        usn: 0,
        tags: [],
        fields: notetype.fields.map((f, i) =>
          i === 0 ? `front ${String(id)}` : `${f.name} ${String(id)}`,
        ),
        sortField: null,
        checksum: null,
      },
    ]),
  );
  const order: string[] = [];
  const browserSearchPage = vi.fn(
    (_s: string, _m: BrowserMode, _c: BrowserColumn, _r: boolean, offset: number, limit: number) =>
      ok<BrowserPage>({ ids: ids.slice(offset, offset + limit), total: ids.length }),
  );
  const cells = (want: number[], cols: BrowserColumn[]) =>
    want.map((id) => ({
      id,
      cells: cols.map((c) => ({
        value: {
          kind: "text" as const,
          value:
            c === "sortField" ? (notes.get(noteOf(id))?.fields[0] ?? "") : `${c} ${String(id)}`,
        },
        isRtl: false,
      })),
      state: "default" as const,
    }));
  const browserRows = vi.fn((want: number[], _m: BrowserMode, cols: BrowserColumn[]) =>
    ok(cells(want, cols)),
  );
  const searchNotes = vi.fn((text: string) => {
    const m = /^cid:([\d,]+)$/.exec(text);
    return ok(m?.[1] ? [...new Set(m[1].split(",").map((c) => noteOf(Number(c))))] : []);
  });
  const notesGet = vi.fn((id: number) => {
    order.push(`get ${String(id)}`);
    const note = notes.get(id);
    return ok(note ? structuredClone(note) : null);
  });
  // `(note, fieldNames)`: the layout the save was made against is in `mock.calls[i][1]`.
  const notesUpdate = vi.fn<
    (
      note: Note,
      fieldNames: string[],
      base: NoteContent | null,
    ) => Promise<{ status: "ok"; data: OpOutput<null> }>
  >(async (note, _names, base) => {
    order.push(`update ${String(note.id)} ${note.fields[0] ?? ""}`);
    const stored = notes.get(note.id);
    notes.set(note.id, structuredClone(stored ? putEditsOnStored(stored, note, base) : note));
    return ok({ output: null, changes: NOTE_CHANGES, op: "updateNote" as const, undoStep: 1 });
  });
  const opDone = (name: string) => {
    order.push(name);
    return ok({ output: 1, changes: NOTE_CHANGES, op: "updateNote" as const, undoStep: 1 });
  };
  const browserToggleMark = vi.fn(() => opDone("mark"));
  const collectionUndo = vi.fn(() => {
    order.push("undo");
    return ok({ output: null, changes: NOTE_CHANGES, op: "updateNote" as const, undoStep: 1 });
  });
  const api: BrowserApi = {
    ...commands,
    browserSearchPage,
    // The unpaged order (a refresh carries the selection and the cursor by id through it).
    browserSearch: () => ok(ids),
    browserRows,
    searchNotes,
    notesGet,
    notesUpdate,
    notetypesGet: () => ok(notetype),
    browserToggleMark,
    collectionUndo,
  };
  return {
    api,
    notes,
    order,
    cells,
    browserSearchPage,
    browserRows,
    searchNotes,
    notesGet,
    notesUpdate,
    browserToggleMark,
    collectionUndo,
  };
}
type World = ReturnType<typeof world>;

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = async () => {
  for (let i = 0; i < 8; i++) await tick(0);
};

/** The editable element of a field, and its engine. */
function field(name: string) {
  const box = screen.getByRole("textbox", { name });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("no editor");
  return { box, editor };
}
/** Replaces a field's text as a keystroke would, without moving focus. */
function typeInto(name: string, text: string) {
  const { editor } = field(name);
  act(() => {
    editor.chain().selectAll().insertContent(text).run();
  });
}
/** A save that waits for `release()`; the real fake core then stores it. */
function holdNextSave(w: World) {
  let release: () => void = () => undefined;
  const real = w.notesUpdate.getMockImplementation();
  w.notesUpdate.mockImplementationOnce(async (...args) => {
    await new Promise<void>((r) => {
      release = r;
    });
    if (!real) throw new Error("no fake");
    return real(...args);
  });
  return () => {
    release();
  };
}

async function mount(
  w: World,
  opts: {
    mode?: BrowserMode;
    client?: boolean;
    /** The provider with its op_changes bridge. */ bridge?: boolean;
  } = {},
) {
  const client = createQueryClient();
  const browser = (
    <>
      <Browser api={w.api} storage={null} initialMode={opts.mode ?? "cards"} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>
  );
  renderThemed(
    opts.bridge ? (
      <IpcQueryProvider client={client}>{browser}</IpcQueryProvider>
    ) : opts.client ? (
      <QueryClientProvider client={client}>{browser}</QueryClientProvider>
    ) : (
      browser
    ),
  );
  const grid = await screen.findByRole("grid", { name: opts.mode === "notes" ? "Notes" : "Cards" });
  await within(grid).findAllByText("front 1");
  grid.focus();
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  const inspector = await screen.findByRole("complementary", { name: "Inspector" });
  const box = await within(inspector).findByRole("textbox", { name: front() }, { timeout: 10_000 });
  expect(box).toHaveTextContent("front 1");
  // From here on time is driven by the test.
  vi.useFakeTimers();
  await settle();
  w.order.length = 0;
  return { grid, inspector, client };
}

const rowAt = (grid: HTMLElement, index: number) => {
  const el = within(grid)
    .getAllByRole("row")
    .find((r) => r.getAttribute("aria-rowindex") === String(index + 2));
  if (!el) throw new Error(`row ${String(index)} not rendered`);
  return el;
};
const editorStatus = (inspector: HTMLElement) => within(inspector).getByRole("status");
const lostToasts = () => toast.getVisible().filter((t) => t.title === LOST).length;
/** Presses the newest toast's action (its Undo). */
const pressUndo = () => {
  const action = toast.getVisible().at(-1)?.action;
  if (!action) throw new Error("no toast action");
  act(() => {
    action.onAction();
  });
};

describe("R1: one editor, 600 ms debounce, blur and saveNow", { timeout: 30_000 }, () => {
  it("saves 600 ms after the last keystroke, once for quick keystrokes", async () => {
    const w = world();
    await mount(w);
    typeInto(front(), "a");
    await tick(300);
    typeInto(front(), "ab");
    await tick(300);
    typeInto(front(), "abc");
    await tick(599);
    expect(w.notesUpdate).not.toHaveBeenCalled();
    await tick(1);
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate.mock.calls[0]?.[0]).toMatchObject({
      id: 1,
      fields: ["abc", expect.any(String)],
    });
    await tick(2000);
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
  });

  // The shell refuses a save that waited while another collection opened.
  it("keeps the text of a save refused for another collection, and says that it is gone with it", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    const error = { kind: "Conflict", message: "x", details: { reason: "anotherCollection" } };
    w.notesUpdate.mockResolvedValueOnce({ status: "error", error } as never);
    typeInto(front(), "typed");
    await tick(600);
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(field(front()).box).toHaveTextContent("typed");
    expect(screen.getByText(SAVE_FAILED)).toBeInTheDocument();
    expect(w.order.filter((o) => o.startsWith("get"))).toEqual([]);
    expect(lostToasts()).toBe(0);
    act(() => {
      applyProfileSwitch(client);
    });
    expect(toast.getVisible().map((t) => t.title)).toEqual([
      "Your last changes in this window weren’t saved",
    ]);
  });

  it("says so for text that was not sent yet", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    typeInto(front(), "typed");
    await settle();
    act(() => {
      applyProfileSwitch(client);
    });
    expect(toast.getVisible().map((t) => t.title)).toEqual([
      "Your last changes in this window weren’t saved",
    ]);
    await tick(2000);
    expect(w.notesUpdate).not.toHaveBeenCalled();
  });

  it("blur saves at once", async () => {
    const w = world();
    const { grid } = await mount(w);
    const { box, editor } = field(front());
    act(() => {
      box.focus();
    });
    act(() => {
      editor.chain().selectAll().insertContent("typed").run();
    });
    act(() => {
      grid.focus();
    });
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate.mock.calls[0]?.[0].fields[0]).toBe("typed");
  });

  it("a second saveNow waits for the save in flight, then writes what is newer (never two at once)", async () => {
    const w = world();
    await mount(w);
    let running = 0;
    let most = 0;
    const real = w.notesUpdate.getMockImplementation();
    let release: () => void = () => undefined;
    w.notesUpdate.mockImplementation(async (note, names, base) => {
      running++;
      most = Math.max(most, running);
      if (note.fields[0] === "one")
        await new Promise<void>((r) => {
          release = r;
        });
      running--;
      if (!real) throw new Error("no fake");
      return real(note, names, base);
    });
    typeInto(front(), "one");
    await tick(600);
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    typeInto(front(), "two");
    let result: string | null = null;
    void saveOpenEditors().then((r) => {
      result = r;
    });
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
    release();
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(2);
    expect(w.notesUpdate.mock.calls[1]?.[0].fields[0]).toBe("two");
    expect(most).toBe(1);
    expect(result).toBe("saved");
    expect(w.notes.get(1)?.fields[0]).toBe("two");
  });

  it("saveOpenEditors (for UNDO-MENU-GLOBAL) answers none, saved or failed", async () => {
    const w = world();
    await mount(w);
    let r = await act(() => saveOpenEditors());
    expect(r).toBe("none");
    typeInto(front(), "menu");
    r = await act(() => saveOpenEditors());
    expect(r).toBe("saved");
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    w.notesUpdate.mockResolvedValueOnce(FAILED as never);
    typeInto(front(), "menu 2");
    r = await act(() => saveOpenEditors());
    expect(r).toBe("failed");
  });

  it("an unchanged note is not written", async () => {
    const w = world();
    const { grid } = await mount(w);
    typeInto(front(), "changed");
    typeInto(front(), "front 1");
    await tick(600);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(w.notesUpdate).not.toHaveBeenCalled();
    expect(field(front()).box).toHaveTextContent("front 2");
  });

  it("in notes mode the row id is the note id (no card-to-note search)", async () => {
    const w = world();
    await mount(w, { mode: "notes" });
    expect(w.searchNotes).not.toHaveBeenCalled();
    expect(w.notesGet).toHaveBeenCalledWith(1);
  });

  it("a typed tag is committed on blur and saved", async () => {
    const w = world();
    const { grid, inspector } = await mount(w);
    const tags = within(inspector).getByRole("combobox", { name: "Tags" });
    act(() => {
      tags.focus();
    });
    fireEvent.change(tags, { target: { value: "half" } });
    act(() => {
      grid.focus();
    });
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate.mock.calls[0]?.[0].tags).toEqual(["half"]);
  });
});

describe(
  "R2: every Browser op waits for saveNow, then the editor reloads",
  { timeout: 30_000 },
  () => {
    it("a bulk op runs only after the waiting edit is saved, and the editor shows the op's result", async () => {
      const w = world();
      const { inspector } = await mount(w);
      const release = holdNextSave(w);
      w.browserToggleMark.mockImplementation(() => {
        w.order.push("mark");
        const note = w.notes.get(1);
        if (note) w.notes.set(1, { ...note, tags: ["marked"] });
        return ok({ output: 1, changes: NOTE_CHANGES, op: "updateNote" as const, undoStep: 1 });
      });
      typeInto(front(), "before op");
      fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
      await settle();
      expect(w.browserToggleMark).not.toHaveBeenCalled();
      release();
      await settle();
      expect(w.order.slice(0, 2)).toEqual(["update 1 before op", "mark"]);
      // After the op the editor reads the note again: the tag the op added is shown.
      expect(w.order.slice(2)).toContain("get 1");
      expect(within(inspector).getByText("marked")).toBeInTheDocument();
      expect(field(front()).box).toHaveTextContent("before op");
    });

    it("an op does not run while the edit could not be saved (the edit stays)", async () => {
      const w = world();
      const { inspector } = await mount(w);
      w.notesUpdate.mockResolvedValueOnce(FAILED as never);
      typeInto(front(), "unsaved");
      fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
      await settle();
      expect(w.browserToggleMark).not.toHaveBeenCalled();
      expect(within(inspector).getByRole("alert")).toHaveTextContent(SAVE_FAILED);
      expect(field(front()).box).toHaveTextContent("unsaved");
    });
  },
);

describe("R3: leaving a note waits for saveNow", { timeout: 30_000 }, () => {
  it("moving to the next row saves the old note before the new one loads", async () => {
    const w = world();
    const { grid, inspector } = await mount(w);
    const release = holdNextSave(w);
    typeInto(front(), "edited one");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    // Still saving: the note stays on screen and the next one is not read yet.
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(w.order).not.toContain("get 2");
    expect(field(front()).box).toHaveTextContent("edited one");
    release();
    await settle();
    expect(w.order.indexOf("update 1 edited one")).toBeLessThan(w.order.indexOf("get 2"));
    expect(within(inspector).getByRole("textbox", { name: front() })).toHaveTextContent("front 2");
    await tick(2000);
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
  });

  it("selecting several rows saves what was waiting, then shows the empty state", async () => {
    const w = world();
    const { grid, inspector } = await mount(w);
    const release = holdNextSave(w);
    typeInto(front(), "before multi");
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    await settle();
    expect(field(front()).box).toHaveTextContent("before multi");
    release();
    await settle();
    expect(within(inspector).queryByRole("textbox", { name: front() })).toBeNull();
    expect(within(inspector).getByText("2 selected")).toBeInTheDocument();
    expect(w.notesUpdate.mock.calls[0]?.[0]).toMatchObject({
      id: 1,
      fields: ["before multi", expect.any(String)],
    });
  });

  it("a failed save keeps the user on the note; leaving again discards it with one toast", async () => {
    const w = world();
    const { grid, inspector } = await mount(w);
    w.notesUpdate.mockResolvedValue(FAILED as never);
    typeInto(front(), "kept");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(field(front()).box).toHaveTextContent("kept");
    expect(within(inspector).getByRole("alert")).toHaveTextContent(SAVE_FAILED);
    expect(w.order).not.toContain("get 2");
    expect(lostToasts()).toBe(0);
    // Nothing is retried in the background.
    await tick(5000);
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(lostToasts()).toBe(1);
    expect(field(front()).box).toHaveTextContent("front 3");
    expect(within(inspector).queryByRole("alert")).toBeNull();
    const calls = w.notesUpdate.mock.calls.length;
    await tick(5000);
    expect(w.notesUpdate.mock.calls.length).toBe(calls);
    expect(w.notes.get(1)?.fields[0]).toBe("front 1");
  });

  it("going back to the note whose save failed keeps the edit (no discard)", async () => {
    const w = world();
    const { grid } = await mount(w);
    w.notesUpdate.mockResolvedValueOnce(FAILED as never);
    typeInto(front(), "kept");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    await settle();
    expect(lostToasts()).toBe(0);
    expect(field(front()).box).toHaveTextContent("kept");
    // Leaving now saves it (the save works again).
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(w.notes.get(1)?.fields[0]).toBe("kept");
    expect(field(front()).box).toHaveTextContent("front 2");
  });

  it("opening Preview saves first", async () => {
    const w = world();
    const { inspector } = await mount(w);
    const renderCard = vi.spyOn(w.api, "renderCard");
    typeInto(front(), "for preview");
    fireEvent.click(within(inspector).getByRole("tab", { name: "Preview" }));
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(within(inspector).getByRole("tab", { name: "Preview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(renderCard).toHaveBeenCalled();
  });

  // G2: a card's script stays alive as long as its frame, so no other card is shown in it.
  it("the preview gives each card a new frame, and shows no old card when one fails", async () => {
    const w = world();
    const card = {
      questionHtml: "q",
      answerHtml: "a",
      css: "",
      questionAvTags: [],
      answerAvTags: [],
      notetypeKind: "normal" as const,
      ord: 0,
      templateName: "Card 1",
      latexMissing: false,
    };
    const renderCard = vi.fn<BrowserApi["renderCard"]>((id) =>
      id === 3 ? Promise.resolve(FAILED) : ok({ ...card, answerHtml: `a${String(id)}` }),
    );
    w.api.renderCard = renderCard;
    const { grid, inspector } = await mount(w);
    fireEvent.click(within(inspector).getByRole("tab", { name: "Preview" }));
    await settle();
    const frame = inspector.querySelector("iframe");
    expect(frame).not.toBeNull();
    grid.focus();
    let read: () => void = () => undefined;
    renderCard.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          read = () => {
            void ok({ ...card, answerHtml: "a2" }).then(resolve);
          };
        }),
    );
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(renderCard.mock.lastCall?.[0]).toBe(2);
    // The new card is never drawn in the old frame, and nothing blinks while it is read.
    expect(inspector.querySelector("iframe")).toBe(frame);
    read();
    await settle();
    expect(inspector.querySelector("iframe")).not.toBeNull();
    expect(inspector.querySelector("iframe")).not.toBe(frame);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(renderCard.mock.lastCall?.[0]).toBe(3);
    expect(inspector.querySelector("iframe")).toBeNull();
  });

  it("hiding the window saves what is waiting", async () => {
    const w = world();
    await mount(w);
    typeInto(front(), "hidden");
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    state.mockRestore();
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate.mock.calls[0]?.[0].fields[0]).toBe("hidden");
  });
});

describe("R4: the undo toast and a newer edit", { timeout: 30_000 }, () => {
  it("Undo saves a waiting edit first; when it landed, the op is not undone", async () => {
    const w = world();
    const { inspector } = await mount(w);
    fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(w.browserToggleMark).toHaveBeenCalledTimes(1);
    typeInto(front(), "after op");
    pressUndo();
    await settle();
    expect(w.order).toContain("update 1 after op");
    expect(w.collectionUndo).not.toHaveBeenCalled();
  });

  it("Undo after an edit already saved since the op does not undo the edit as the op", async () => {
    const w = world();
    const { inspector } = await mount(w);
    fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    typeInto(front(), "saved by the timer");
    await tick(600);
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    pressUndo();
    await settle();
    expect(w.collectionUndo).not.toHaveBeenCalled();
  });

  it("with no newer edit, Undo undoes the op", async () => {
    const w = world();
    const { inspector } = await mount(w);
    fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    pressUndo();
    await settle();
    expect(w.collectionUndo).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate).not.toHaveBeenCalled();
  });
});

describe(
  "R5: reloads come from ops and other windows, never from its own saves",
  { timeout: 30_000 },
  () => {
    it("undo from the menu (another window's op_changes) restores the old field text", async () => {
      const w = world();
      const { client } = await mount(w, { client: true });
      typeInto(front(), "new text");
      await tick(600);
      await settle();
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
      const note = w.notes.get(1);
      if (note) w.notes.set(1, { ...note, fields: ["front 1", "Back 1"] });
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      expect(field(front()).box).toHaveTextContent("front 1");
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    });

    /** Another window (an import) rewrote note 1: every field and the tags. */
    const theirs = (w: World) => {
      const note = w.notes.get(1);
      if (!note) throw new Error("no note");
      const fields = note.fields.map((_, i) => `their field ${String(i + 1)}`);
      w.notes.set(1, { ...note, fields, tags: ["theirs"] });
      return fields;
    };
    const typeTag = async (inspector: HTMLElement, value: string) => {
      const tags = within(inspector).getByRole<HTMLInputElement>("combobox", { name: "Tags" });
      act(() => {
        tags.focus();
      });
      fireEvent.change(tags, { target: { value } });
      await settle();
      return tags;
    };
    const tagInput = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Tags" });

    it("a tag that is too long stays in its field; the rest of the note is saved", async () => {
      const w = world();
      const { inspector, grid } = await mount(w);
      const long = "x".repeat(1_001);
      const tags = await typeTag(inspector, long);
      typeInto(front(), "mine");
      await tick(600);
      fireEvent.keyDown(grid, { key: "ArrowDown" });
      await settle();
      expect(w.notes.get(1)).toMatchObject({ tags: [] });
      expect(w.notes.get(1)?.fields[0]).toBe("mine");
      expect(tags).toHaveValue(long);
      expect(within(inspector).getByText(/at most 1,000 characters/)).toBeInTheDocument();
      expect(lostToasts()).toBe(0);
    });

    it("a tag core refuses: the note keeps every edit, and is saved without that tag", async () => {
      const w = world();
      const { inspector } = await mount(w);
      w.notesUpdate.mockResolvedValueOnce({
        status: "error",
        error: { kind: "InvalidInput", message: "x", details: { reason: "nameTooLong" } },
      } as never);
      await typeTag(inspector, "verb ");
      await tick(600);
      await settle();
      expect(lostToasts()).toBe(0);
      expect(within(inspector).getByText(SAVE_FAILED)).toBeInTheDocument();
      expect(within(inspector).getByText("verb")).toBeInTheDocument();
    });

    it("reveals bug: a tag still being typed never saves the note as it was before another window's change", async () => {
      const w = world();
      const { client, inspector } = await mount(w, { client: true });
      await typeTag(inspector, "zzver");
      const fields = theirs(w);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      await tick(2000);
      expect(w.notesUpdate).not.toHaveBeenCalled();
      expect(w.notes.get(1)).toMatchObject({ fields, tags: ["theirs"] });
      expect(field(front()).box).toHaveTextContent("their field 1");
      // Still being typed, and saved with the note as it is now once the field is left.
      expect(tagInput()).toHaveValue("zzver");
      act(() => {
        tagInput().focus();
        tagInput().blur();
      });
      await settle();
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
      expect(w.notes.get(1)).toMatchObject({ fields, tags: ["theirs", "zzver"] });
    });

    it("the lock taking the focus away neither saves the tag being typed nor drops it", async () => {
      const w = world();
      const { client, inspector } = await mount(w, { client: true });
      const input = await typeTag(inspector, "zzver");
      theirs(w);
      const reads = holdReads(w);
      await act(async () => {
        void applyChanges(client, NOTE_CHANGES);
        await Promise.resolve();
      });
      await settle();
      await reads.next();
      expect(input.closest("[inert]")).not.toBeNull();
      // What a browser does as the focused field turns inert.
      fireEvent.blur(input);
      await settle();
      while (reads.waiting() > 0) await reads.next();
      await settle();
      expect(tagInput()).toHaveValue("zzver");
      expect(w.notesUpdate).not.toHaveBeenCalled();
      expect(reloadToasts()).toBe(0);
    });

    it("reveals bug: text not saved yet goes on top of another window's change, which stays", async () => {
      const w = world();
      const { client } = await mount(w, { client: true });
      typeInto(front(), "mine");
      const fields = theirs(w);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
      expect(w.notes.get(1)?.fields).toEqual(["mine", ...fields.slice(1)]);
      expect(w.notes.get(1)?.tags).toEqual(["theirs"]);
      expect(field(front()).box).toHaveTextContent("mine");
    });

    it("a tag added here and not saved yet joins the other window's tags", async () => {
      const w = world();
      const { client, inspector } = await mount(w, { client: true });
      await typeTag(inspector, "own ");
      const fields = theirs(w);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
      expect(w.notes.get(1)).toMatchObject({ fields, tags: ["theirs", "own"] });
    });

    it("text typed while an op of this window runs goes on top of what the op wrote", async () => {
      const w = world();
      const { inspector } = await mount(w);
      let finish: () => void = () => undefined;
      const real = w.browserToggleMark.getMockImplementation();
      w.browserToggleMark.mockImplementationOnce(async () => {
        await new Promise<void>((r) => {
          finish = r;
        });
        const note = w.notes.get(1);
        if (note) w.notes.set(1, { ...note, tags: ["marked"] });
        if (!real) throw new Error("no fake");
        return real();
      });
      fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
      await settle();
      expect(w.browserToggleMark).toHaveBeenCalledOnce();
      typeInto(front(), "mine");
      finish();
      await settle();
      expect(w.notes.get(1)?.fields[0]).toBe("mine");
      expect(w.notes.get(1)?.tags).toEqual(["marked"]);
    });

    it("a reload that can't read the note: the tag typed on is saved with the note as it is by then", async () => {
      const w = world();
      const { client, inspector } = await mount(w, { client: true });
      await typeTag(inspector, "zzver");
      const fields = theirs(w);
      // The watch's read lands, the reload's own fails: the form stays, with the old text.
      const get = w.notesGet.getMockImplementation();
      if (!get) throw new Error("no fake");
      w.notesGet.mockImplementationOnce(get).mockResolvedValueOnce(FAILED as never);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      expect(tagInput()).toHaveValue("zzver");
      expect(w.notesUpdate).not.toHaveBeenCalled();
      act(() => {
        tagInput().focus();
        tagInput().blur();
      });
      await settle();
      expect(w.notes.get(1)).toMatchObject({ fields, tags: ["theirs", "zzver"] });
      // The save landed, so the note is read again: the form shows it as it is.
      await settle();
      expect(field(front()).box).toHaveTextContent("their field 1");
    });

    it("another window's change whose first read fails shows with the next one", async () => {
      const w = world();
      const { client } = await mount(w, { client: true });
      theirs(w);
      w.notesGet.mockResolvedValueOnce(FAILED as never);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES).catch(() => undefined);
      });
      await settle();
      expect(field(front()).box).toHaveTextContent("their field 1");
      expect(w.notesUpdate).not.toHaveBeenCalled();
    });

    it("a save that waits behind a running import keeps what the import wrote", async () => {
      const w = world();
      await mount(w);
      // Core runs one op at a time: the save was sent before the import landed, and runs after it.
      const release = holdNextSave(w);
      typeInto(front(), "mine");
      await tick(600);
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
      const fields = theirs(w);
      release();
      await settle();
      expect(w.notes.get(1)?.fields).toEqual(["mine", ...fields.slice(1)]);
      expect(w.notes.get(1)?.tags).toEqual(["theirs"]);
      // The next save goes on from what was sent, and still knows nothing of the import.
      typeInto(front(), "mine too");
      await tick(600);
      await settle();
      expect(w.notes.get(1)?.fields).toEqual(["mine too", ...fields.slice(1)]);
      expect(w.notes.get(1)?.tags).toEqual(["theirs"]);
    });

    it("another window's change that can't be read is kept by the next save", async () => {
      const w = world();
      const { client } = await mount(w, { client: true });
      const fields = theirs(w);
      w.notesGet.mockResolvedValue(FAILED as never);
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES).catch(() => undefined);
      });
      await settle();
      typeInto(front(), "mine");
      await tick(600);
      await settle();
      expect(w.notes.get(1)?.fields).toEqual(["mine", ...fields.slice(1)]);
      expect(w.notes.get(1)?.tags).toEqual(["theirs"]);
    });

    it("another row picked while the note is read again: the tag typed is saved, then that row shows", async () => {
      const w = world();
      const { client, inspector, grid } = await mount(w, { client: true });
      await typeTag(inspector, "zzver");
      const fields = theirs(w);
      const reads = holdReads(w);
      await act(async () => {
        void applyChanges(client, NOTE_CHANGES);
        await Promise.resolve();
      });
      await settle();
      await reads.next();
      expect(tagInput().closest("[inert]")).not.toBeNull();
      fireEvent.keyDown(grid, { key: "ArrowDown" });
      await settle();
      expect(field(front()).box, "the note is held").toHaveTextContent("front 1");
      for (let i = 0; i < 10; i++) await reads.next();
      expect(w.notes.get(1)).toMatchObject({ fields, tags: ["theirs", "zzver"] });
      expect(field(front()).box).toHaveTextContent("front 2");
      expect(tagInput()).toHaveValue("");
    });

    it("Try Again after an error starts with the tag typed last, not with an older one", async () => {
      const w = world();
      const { client, inspector } = await mount(w, { client: true });
      await typeTag(inspector, "zzver");
      const change = async () => {
        await act(async () => {
          await applyChanges(client, NOTE_CHANGES);
        });
        await settle();
      };
      await change();
      expect(tagInput()).toHaveValue("zzver");
      await typeTag(inspector, "");
      const note = w.notes.get(1);
      if (!note) throw new Error("no note");
      w.notes.delete(1);
      await change();
      w.notes.set(1, note);
      fireEvent.click(within(inspector).getByRole("button", { name: "Try Again" }));
      await settle();
      expect(field(front()).box).toHaveTextContent("front 1");
      expect(tagInput()).toHaveValue("");
      expect(w.notesUpdate).not.toHaveBeenCalled();
    });

    it("the editor's own saves never reload it, so typing is not clobbered", async () => {
      const w = world();
      await mount(w, { client: true });
      typeInto(front(), "saved once");
      await tick(600);
      await settle();
      typeInto(front(), "saved once and more");
      await tick(600);
      await settle();
      expect(w.notesUpdate).toHaveBeenCalledTimes(2);
      expect(w.order.filter((e) => e.startsWith("get"))).toEqual([]);
      expect(field(front()).box).toHaveTextContent("saved once and more");
    });

    it("typing goes on through its own saves' op_changes (FRESH-SCREENS a)", async () => {
      // As in the app: core tells every window of each save, the one that made it included.
      mockWindows("main");
      const w = world();
      const save = w.notesUpdate.getMockImplementation();
      if (!save) throw new Error("notesUpdate has no implementation");
      let told = 0;
      w.notesUpdate.mockImplementation(async (...args) => {
        const out = await save(...args);
        told += 1;
        await emit("op_changes", { changes: NOTE_CHANGES, op: "updateNote", originWindow: "main" });
        return out;
      });
      const { client } = await mount(w, { client: true, bridge: true });
      const refreshed = vi.spyOn(client, "invalidateQueries");
      const box = field(front()).box;
      box.focus();
      typeInto(front(), "saved once");
      await tick(600);
      await settle();
      typeInto(front(), "saved once and more");
      await tick(600);
      await settle();
      typeInto(front(), "saved once and more, unsaved");
      await tick(200);
      expect(told).toBe(2);
      // The window did hear of its saves; the editor alone is left out.
      expect(refreshed).toHaveBeenCalled();
      expect(w.order.filter((e) => e.startsWith("get"))).toEqual([]);
      expect(field(front()).box).toBe(box);
      expect(box).toHaveTextContent("saved once and more, unsaved");
      expect(box).toHaveFocus();
      // The bridge unsubscribes while the mocked events are still there.
      cleanup();
      await settle();
    });

    it("a change from elsewhere saves the waiting edit first, then reloads", async () => {
      const w = world();
      const { client } = await mount(w, { client: true });
      typeInto(front(), "mine");
      const note = w.notes.get(1);
      if (note) w.notes.set(1, { ...note, tags: ["theirs"] });
      w.order.length = 0;
      await act(async () => {
        await applyChanges(client, NOTE_CHANGES);
      });
      await settle();
      const update = w.order.indexOf("update 1 mine");
      expect(update).toBeGreaterThanOrEqual(0);
      expect(w.order.lastIndexOf("get 1")).toBeGreaterThan(update);
      // The save wrote only what was edited here; the other window's tags stay.
      expect(field(front()).box).toHaveTextContent("mine");
      expect(w.notes.get(1)?.tags).toEqual(["theirs"]);
      await tick(2000);
      expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    });
  },
);

describe("R6: a failed save while the user stays", { timeout: 30_000 }, () => {
  it("shows Saving… then Saved; a failed save keeps the text, Try Again saves and clears the alert", async () => {
    const w = world();
    const { inspector } = await mount(w);
    expect(editorStatus(inspector)).toHaveTextContent("");
    const release = holdNextSave(w);
    typeInto(front(), "first");
    await tick(600);
    expect(editorStatus(inspector)).toHaveTextContent("Saving…");
    release();
    await settle();
    expect(editorStatus(inspector)).toHaveTextContent("Saved");
    typeInto(front(), "second");
    expect(editorStatus(inspector)).not.toHaveTextContent("Saved");

    w.notesUpdate.mockResolvedValueOnce(FAILED as never);
    await tick(600);
    await settle();
    const alert = within(inspector).getByRole("alert");
    expect(alert).toHaveTextContent(SAVE_FAILED);
    expect(field(front()).box).toHaveTextContent("second");
    fireEvent.click(within(alert).getByRole("button", { name: "Try Again" }));
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(3);
    expect(w.notesUpdate.mock.calls[2]?.[0].fields[0]).toBe("second");
    expect(within(inspector).queryByRole("alert")).toBeNull();
    expect(editorStatus(inspector)).toHaveTextContent("Saved");
  });

  it("a later successful autosave clears the alert", async () => {
    const w = world();
    const { inspector } = await mount(w);
    w.notesUpdate.mockResolvedValueOnce(FAILED as never);
    typeInto(front(), "x");
    await tick(600);
    await settle();
    expect(within(inspector).getByRole("alert")).toBeInTheDocument();
    typeInto(front(), "xy");
    // Typing again does not hide the failure until a save lands.
    expect(within(inspector).getByRole("alert")).toBeInTheDocument();
    await tick(600);
    await settle();
    expect(within(inspector).queryByRole("alert")).toBeNull();
    expect(w.notes.get(1)?.fields[0]).toBe("xy");
  });
});

describe("Escape in the inspector (P15.04f)", { timeout: 30_000 }, () => {
  it("goes back to the results, on the same row", async () => {
    const { grid } = await mount(world());
    const { box } = field(front());
    act(() => {
      box.focus();
    });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 27 });
    expect(grid).toHaveFocus();
    expect(rowAt(grid, 0)).toHaveAttribute("aria-selected", "true");
  });

  it("stays in the field when the key ends an input-method composition", async () => {
    await mount(world());
    const { box } = field(front());
    act(() => {
      box.focus();
    });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 27, isComposing: true });
    expect(box).toHaveFocus();
    // WebKit on macOS sends it after compositionend: isComposing is false, the key code is 229.
    fireEvent.keyDown(box, { key: "Escape", keyCode: 229 });
    expect(box).toHaveFocus();
  });
});

describe("bulk keys from the inspector's editor (KEYS-GUARD)", { timeout: 30_000 }, () => {
  // jsdom has no `isContentEditable`. This is the browser's rule (an editing host and everything
  // in it; checked in Chrome on a focused `contenteditable="true"` element), so these tests prove
  // that the guard asks the real field, not that a webview answers.
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "isContentEditable");
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
      configurable: true,
      get(this: HTMLElement) {
        return this.closest('[contenteditable="true"]') !== null;
      },
    });
  });
  afterEach(() => {
    if (own) Object.defineProperty(HTMLElement.prototype, "isContentEditable", own);
    else Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable");
  });
  const DELETE = { key: "Backspace", code: "Backspace", ctrlKey: true };
  const MARK = { key: "K", code: "KeyK", ctrlKey: true, shiftKey: true };

  it("Ctrl+Backspace and Ctrl+Shift+K in the rich field open and mark nothing", async () => {
    const w = world();
    const { grid } = await mount(w);
    const { box } = field(front());
    act(() => {
      box.focus();
    });
    fireEvent.keyDown(box, DELETE);
    fireEvent.keyDown(box, MARK);
    await settle();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(w.browserToggleMark).not.toHaveBeenCalled();
    // The same keys on the list.
    fireEvent.keyDown(grid, MARK);
    await settle();
    expect(w.browserToggleMark).toHaveBeenCalledOnce();
    fireEvent.keyDown(grid, DELETE);
    await settle();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("nor from the format bar's colour popover, which is not a sheet", async () => {
    const w = world();
    await mount(w);
    const { box } = field(front());
    act(() => {
      box.focus();
    });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: STRINGS.format.color }));
    await settle();
    const popover = screen.getByRole("dialog", { name: STRINGS.format.color });
    const swatch = within(popover).getByRole("button", { name: STRINGS.format.none });
    fireEvent.keyDown(swatch, DELETE);
    fireEvent.keyDown(swatch, MARK);
    await settle();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(w.browserToggleMark).not.toHaveBeenCalled();
  });
});

describe("keys from the inspector's card preview (KEYS-FOLLOWUP)", { timeout: 30_000 }, () => {
  it("Ctrl+F goes to the search box, Ctrl+B to the app, and nothing else does anything", async () => {
    const dispatch = vi.spyOn(commandBus, "dispatch");
    const w = world();
    w.api.renderCard = () => ok(fakeRendered(1));
    const { inspector } = await mount(w);
    fireEvent.click(within(inspector).getByRole("tab", { name: "Preview" }));
    await settle();
    const send = connectKeyPort(inspector.querySelector("iframe"));
    const search = screen.getByRole("combobox", { name: "Search cards" });
    for (const [key, code] of [
      ["1", "Digit1"],
      ["Backspace", "Backspace"],
      ["z", "KeyZ"],
      ["j", "KeyJ"],
    ] as const)
      send(key, { ctrlKey: true, code });
    for (const key of ["-", "f", " ", "1"]) send(key);
    expect(dispatch).not.toHaveBeenCalled();
    // Not behind a dialog.
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    document.body.append(sheet);
    send("f", { ctrlKey: true, code: "KeyF" });
    sheet.remove();
    expect(search).not.toHaveFocus();
    send("f", { ctrlKey: true, code: "KeyF" });
    expect(search).toHaveFocus();
    expect(dispatch).not.toHaveBeenCalled();
    send("b", { ctrlKey: true, code: "KeyB" });
    expect(dispatch.mock.calls).toEqual([["openBrowse", "keyboard"]]);
    dispatch.mockRestore();
  });
});

describe("R7: rows refresh in place after a save", { timeout: 30_000 }, () => {
  it("the edited row updates without a new search; selection and cursor stay", async () => {
    const w = world();
    const { grid } = await mount(w);
    const searches = w.browserSearchPage.mock.calls.length;
    expect(rowAt(grid, 0)).toHaveAttribute("aria-selected", "true");
    typeInto(front(), "renamed");
    await tick(600);
    await settle();
    expect(within(rowAt(grid, 0)).getByText("renamed")).toBeInTheDocument();
    expect(w.browserSearchPage.mock.calls.length).toBe(searches);
    expect(rowAt(grid, 0)).toHaveAttribute("aria-selected", "true");
    expect(rowAt(grid, 0)).toHaveAttribute("data-active");
    expect(field(front()).box).toHaveTextContent("renamed");
  });

  it("a row reply sent before a later refetch never overwrites it", async () => {
    const w = world();
    const { grid } = await mount(w);
    const gates: (() => void)[] = [];
    w.browserRows.mockImplementation(async (want, _m, cols) => {
      // The cells as core has them when asked; the reply waits for the test.
      const data = w.cells(want, cols);
      await new Promise<void>((r) => gates.push(r));
      return { status: "ok" as const, data };
    });
    typeInto(front(), "one");
    await tick(600);
    await settle();
    typeInto(front(), "two");
    await tick(600);
    await settle();
    expect(gates.length).toBe(2);
    gates[1]?.();
    await settle();
    expect(within(rowAt(grid, 0)).getByText("two")).toBeInTheDocument();
    gates[0]?.();
    await settle();
    expect(within(rowAt(grid, 0)).getByText("two")).toBeInTheDocument();
    expect(within(grid).queryByText("one")).toBeNull();
  });

  it("rows off screen are evicted and fetched again when next needed", async () => {
    const w = world(150);
    const { grid } = await mount(w);
    typeInto(front(), "edited");
    await tick(600);
    await settle();
    const after = w.browserRows.mock.calls.length;
    // The refetch asked only for rows on screen, not the prefetched page.
    expect(w.browserRows.mock.calls.at(-1)?.[0]).not.toContain(150);
    fireEvent.keyDown(grid, { key: "End" });
    await settle();
    const later = w.browserRows.mock.calls.slice(after).flatMap((c) => c[0]);
    expect(later).toContain(150);
  });
});

const notFound = (kind: "NotFound" | "InvalidInput" | "Conflict") =>
  ({ status: "error", error: { kind, message: "x" } }) as never;

describe("BROWSE-EDIT review round 1 (v2)", { timeout: 30_000 }, () => {
  it("1: a discarded edit is gone: the form reloads from core, and the inspector moves on", async () => {
    // Cards 1-3 belong to note 1; card 4 is note 4. Note 4 is never shown in cards 1-3's cells.
    const w = world(4, (card) => (card <= 3 ? 1 : 4));
    const real = w.notesUpdate.getMockImplementation();
    const { grid } = await mount(w);
    w.notesUpdate.mockResolvedValue(FAILED as never);
    typeInto(front(), "lost");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(lostToasts()).toBe(1);
    // The same note again (card 3): what core has, not the discarded text, and no alert.
    expect(field(front()).box).toHaveTextContent("front 1");
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(within(inspector).queryByRole("alert")).toBeNull();
    if (real) w.notesUpdate.mockImplementation(real);
    const before = w.notesUpdate.mock.calls.length;
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(field(front()).box).toHaveTextContent("front 4");
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    await settle();
    typeInto(front(), "fresh");
    await tick(600);
    await settle();
    const written = w.notesUpdate.mock.calls.slice(before).map((c) => c[0].fields[0]);
    expect(written).toEqual(["fresh"]);
    expect(w.notes.get(1)?.fields[0]).toBe("fresh");
  });

  // v3 (R9) supersedes the v2 behaviour "the text typed during the reload is saved": the form is
  // read-only from the reload's start, so those keystrokes are ignored and core's note wins.
  it("2: keystrokes while a reload is on its way are ignored; the fresh form shows core's note", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    const gates: (() => void)[] = [];
    const real = w.notesGet.getMockImplementation();
    w.notesGet.mockImplementation(async (id) => {
      await new Promise<void>((r) => gates.push(r));
      if (!real) throw new Error("no fake");
      return real(id);
    });
    const note = w.notes.get(1);
    if (note) w.notes.set(1, { ...note, fields: ["theirs", "Back 1"] });
    await act(async () => {
      void applyChanges(client, NOTE_CHANGES);
      await Promise.resolve();
    });
    await settle();
    // The watch's read lands; the editor saves (nothing waiting) and reads again.
    gates.shift()?.();
    await settle();
    expect(gates.length).toBe(1);
    expect(field(front()).box.closest("[inert]")).not.toBeNull();
    typeInto(front(), "abc");
    gates.shift()?.();
    await settle();
    // The load reads the note again after its note type (NOTE-UPDATE-LAYOUT-GUARD).
    gates.shift()?.();
    await settle();
    expect(field(front()).box).toHaveTextContent("theirs");
    // Nothing is saved, and no later reload brings the ignored text back.
    for (let i = 0; i < 5 && gates.length > 0; i++) {
      gates.shift()?.();
      await settle();
    }
    await tick(600);
    await settle();
    while (gates.length > 0) {
      gates.shift()?.();
      await settle();
    }
    expect(w.notesUpdate).not.toHaveBeenCalled();
    expect(w.notes.get(1)?.fields[0]).toBe("theirs");
    expect(field(front()).box).toHaveTextContent("theirs");
  });

  it("3a: a save of a deleted note drops the edit with one toast, and ops work again", async () => {
    const w = world();
    const { inspector } = await mount(w);
    w.notesUpdate.mockResolvedValue(notFound("NotFound"));
    w.notes.delete(1);
    typeInto(front(), "into the void");
    await tick(600);
    await settle();
    expect(lostToasts()).toBe(1);
    expect(within(inspector).queryByRole("alert")).toBeNull();
    expect(within(inspector).getByText("This item couldn’t be loaded.")).toBeInTheDocument();
    fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(w.browserToggleMark).toHaveBeenCalledTimes(1);
  });

  it("3b: a save core refuses as invalid (note type changed) drops the edit and reloads", async () => {
    const w = world();
    const { inspector } = await mount(w);
    w.notesUpdate.mockResolvedValueOnce(notFound("InvalidInput"));
    typeInto(front(), "wrong shape");
    await tick(600);
    await settle();
    expect(lostToasts()).toBe(1);
    expect(within(inspector).queryByRole("alert")).toBeNull();
    expect(field(front()).box).toHaveTextContent("front 1");
    fireEvent.keyDown(inspector, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(w.browserToggleMark).toHaveBeenCalledTimes(1);
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
  });

  it("3c: a save core refuses as a stale field layout (Conflict) drops the edit and reloads", async () => {
    const w = world();
    const { inspector } = await mount(w);
    w.notesUpdate.mockResolvedValueOnce(notFound("Conflict"));
    typeInto(front(), "stale layout");
    await tick(600);
    await settle();
    // The save carried the layout the form rendered (NOTE-UPDATE-LAYOUT-GUARD).
    expect(w.notesUpdate.mock.calls[0]?.[1]).toEqual(notetype.fields.map((f) => f.name));
    expect(lostToasts()).toBe(1);
    expect(within(inspector).queryByRole("alert")).toBeNull();
    expect(field(front()).box).toHaveTextContent("front 1");
    await tick(2000);
    await settle();
    // Given up, not retried: a stale layout can never land.
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
  });

  it("3d: a note rewritten between the note and note type reads is read again before it shows", async () => {
    const w = world();
    const stored = w.notes.get(1);
    if (!stored) throw new Error("no note");
    const real = w.notesGet.getMockImplementation();
    if (!real) throw new Error("no fake");
    let first = true;
    w.notesGet.mockImplementation((id) => {
      if (id === 1 && first) {
        first = false;
        // The read before a field reorder landed: the old order.
        return ok({ ...structuredClone(stored), fields: [...stored.fields].reverse() });
      }
      return real(id);
    });
    await mount(w);
    expect(field(front()).box).toHaveTextContent("front 1");
  });

  it("4: while the next card's note is looked up, the old note cannot be edited", async () => {
    const w = world();
    const { grid, inspector } = await mount(w);
    let release: () => void = () => undefined;
    const real = w.searchNotes.getMockImplementation();
    w.searchNotes.mockImplementationOnce(async (text) => {
      await new Promise<void>((r) => {
        release = r;
      });
      if (!real) throw new Error("no fake");
      return real(text);
    });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    expect(within(inspector).queryByRole("textbox", { name: front() })).toBeNull();
    release();
    await settle();
    expect(field(front()).box).toHaveTextContent("front 2");
  });
});

/** Makes every later `notes_get` wait for the test: `next()` lets the oldest one through. */
function holdReads(w: World) {
  const gates: (() => void)[] = [];
  const real = w.notesGet.getMockImplementation();
  w.notesGet.mockImplementation(async (id) => {
    await new Promise<void>((r) => gates.push(r));
    if (!real) throw new Error("no fake");
    return real(id);
  });
  return {
    waiting: () => gates.length,
    next: async () => {
      gates.shift()?.();
      await settle();
    },
  };
}

describe("BROWSE-EDIT review round 2 (v2)", { timeout: 30_000 }, () => {
  it("1: a save core refuses during a reload after another window's change does not loop", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    w.notesUpdate.mockResolvedValue(notFound("InvalidInput"));
    typeInto(front(), "refused");
    editElsewhere(w);
    const gets = w.notesGet.mock.calls.length;
    await act(async () => {
      await applyChanges(client, NOTE_CHANGES);
    });
    await settle();
    // One toast (checked before it times out on its own).
    expect(lostToasts()).toBe(1);
    for (let i = 0; i < 10; i++) await tick(1000);
    // The watch's read plus one reload, which reads the note twice (before and after its note
    // type, NOTE-UPDATE-LAYOUT-GUARD): a loop would read on and on.
    expect(w.notesGet.mock.calls.length - gets).toBeLessThanOrEqual(3);
    expect(field(front()).box).toHaveTextContent("front 1");
  });

  it("2: when the reload after a dropped edit fails, the error state shows, not the dropped text", async () => {
    const w = world();
    const { inspector } = await mount(w);
    w.notesUpdate.mockResolvedValueOnce(notFound("InvalidInput"));
    w.notesGet.mockResolvedValue(FAILED as never);
    typeInto(front(), "dropped");
    await tick(600);
    await settle();
    expect(within(inspector).queryByRole("textbox", { name: front() })).toBeNull();
    expect(within(inspector).getByText("This item couldn’t be loaded.")).toBeInTheDocument();
    expect(within(inspector).getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  // v3 (R8, R9) supersedes the v2 behaviour "the edit is dropped with one toast": there is no
  // layout comparison any more; the form is read-only during the reload, so keystrokes there are
  // ignored, nothing is saved in the old order, and the fresh form shows the new order.
  it("3: fields reordered elsewhere during a reload: nothing is saved in the old order, the new order shows", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    const reordered: Notetype = { ...notetype, fields: [...notetype.fields].reverse() };
    const note = w.notes.get(1);
    if (!note) throw new Error("no note");
    const theirs = [...note.fields].reverse();
    w.notes.set(1, { ...note, fields: theirs });
    w.api.notetypesGet = () => ok(reordered);
    const reads = holdReads(w);
    await act(async () => {
      void applyChanges(client, NOTE_CHANGES);
      await Promise.resolve();
    });
    await settle();
    // The watch's read lands; the editor (nothing waiting) reads the note again.
    await reads.next();
    expect(reads.waiting()).toBe(1);
    expect(field(front()).box.closest("[inert]")).not.toBeNull();
    typeInto(front(), "abc");
    // The reload lands: one commit brings the new order, under the right labels (its second
    // read of the note, after the note type, is the last one: NOTE-UPDATE-LAYOUT-GUARD).
    await reads.next();
    await reads.next();
    expect(reads.waiting()).toBe(0);
    expect(field(front()).box).toHaveTextContent(theirs[notetype.fields.length - 1] ?? "");
    for (let i = 0; i < 5 && reads.waiting() > 0; i++) await reads.next();
    await tick(2000);
    await settle();
    while (reads.waiting() > 0) await reads.next();
    expect(w.notesUpdate).not.toHaveBeenCalled();
    expect(w.notes.get(1)?.fields).toEqual(theirs);
    // The keystroke typed while locked was ignored, and the user is told once (v3 reviews r1, r2).
    expect(reloadToasts()).toBe(1);
    expect(lostToasts()).toBe(0);
  });
});

/** The form is read-only: its subtree is inert (no focus, no input reaches the fields). */
const locked = () => field(front()).box.closest("[inert]") !== null;

describe("BROWSE-EDIT v3 (reloads on the reference model)", { timeout: 30_000 }, () => {
  it("1: the form is read-only while a reload is on its way; another window's change is never overwritten", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    const note = w.notes.get(1);
    if (!note) throw new Error("no note");
    w.notes.set(1, { ...note, fields: ["theirs", note.fields[1] ?? ""] });
    const reads = holdReads(w);
    await act(async () => {
      void applyChanges(client, NOTE_CHANGES);
      await Promise.resolve();
    });
    await settle();
    // The watch's read lands; the reload starts (nothing to save) and reads again.
    await reads.next();
    expect(reads.waiting()).toBe(1);
    expect(locked()).toBe(true);
    typeInto(front(), "late");
    while (reads.waiting() > 0) await reads.next();
    await tick(2000);
    await settle();
    expect(w.notesUpdate).not.toHaveBeenCalled();
    expect(w.notes.get(1)?.fields[0]).toBe("theirs");
    expect(field(front()).box).toHaveTextContent("theirs");
    expect(locked()).toBe(false);
  });

  it("2: a forced reload whose read throws shows the error state, and Try Again brings the editor back", async () => {
    const w = world();
    const { inspector } = await mount(w);
    const real = w.notesGet.getMockImplementation();
    w.notesUpdate.mockResolvedValueOnce(notFound("InvalidInput"));
    w.notesGet.mockRejectedValue(new Error("ipc gone"));
    typeInto(front(), "dropped");
    await tick(600);
    await settle();
    expect(within(inspector).queryByRole("textbox", { name: front() })).toBeNull();
    const retry = within(inspector).getByRole("button", { name: "Try Again" });
    if (real) w.notesGet.mockImplementation(real);
    fireEvent.click(retry);
    await settle();
    expect(field(front()).box).toHaveTextContent("front 1");
    typeInto(front(), "again");
    await tick(600);
    await settle();
    expect(w.notes.get(1)?.fields[0]).toBe("again");
  });

  it("4: a given-up form is read-only and silent until the fresh form arrives", async () => {
    const w = world();
    await mount(w);
    w.notesUpdate.mockResolvedValue(notFound("InvalidInput"));
    const reads = holdReads(w);
    typeInto(front(), "refused");
    await tick(600);
    await settle();
    expect(reads.waiting()).toBe(1);
    expect(locked()).toBe(true);
    typeInto(front(), "typed while given up");
    await tick(600);
    await settle();
    while (reads.waiting() > 0) await reads.next();
    await settle();
    expect(w.notesUpdate).toHaveBeenCalledTimes(1);
    expect(field(front()).box).toHaveTextContent("front 1");
    expect(locked()).toBe(false);
  });

  it("5: a field renamed elsewhere keeps the user's text", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    typeInto(front(), "mine");
    const renamed: Notetype = {
      ...notetype,
      fields: notetype.fields.map((f, i) => (i === 1 ? { ...f, name: `${f.name} (renamed)` } : f)),
    };
    w.api.notetypesGet = () => ok(renamed);
    await act(async () => {
      await applyChanges(client, NOTE_CHANGES);
    });
    await settle();
    await tick(2000);
    await settle();
    expect(w.notes.get(1)?.fields[0]).toBe("mine");
    expect(field(front()).box).toHaveTextContent("mine");
    expect(lostToasts()).toBe(0);
    expect(
      screen.getByRole("textbox", { name: renamed.fields[1]?.name ?? "" }),
    ).toBeInTheDocument();
  });
});

describe("BROWSE-EDIT v3 review round 1", { timeout: 30_000 }, () => {
  it("a: after a failed save unlocks the form, the field shows what is pending, not text typed while locked", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    typeInto(front(), "pending");
    let release: () => void = () => undefined;
    w.notesUpdate.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        release = r;
      });
      return FAILED as never;
    });
    editElsewhere(w);
    await act(async () => {
      await applyChanges(client, NOTE_CHANGES);
    });
    await settle();
    // The reload's save is on its way: the form is locked, and the engine still takes text.
    expect(locked()).toBe(true);
    typeInto(front(), "ghost");
    release();
    await settle();
    expect(locked()).toBe(false);
    expect(field(front()).box).toHaveTextContent("pending");
    expect(field(front()).box).not.toHaveTextContent("ghost");
  });

  it("b: a change that arrives while the form is locked is not dropped silently: one toast", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    editElsewhere(w);
    const reads = holdReads(w);
    await act(async () => {
      void applyChanges(client, NOTE_CHANGES);
      await Promise.resolve();
    });
    await settle();
    await reads.next();
    expect(locked()).toBe(true);
    expect(lostToasts()).toBe(0);
    typeInto(front(), "media landed late");
    typeInto(front(), "and more");
    expect(reloadToasts()).toBe(1);
    while (reads.waiting() > 0) await reads.next();
  });
});

const RELOAD_IGNORED = "This change wasn’t applied because the note was reloading.";
const reloadToasts = () => toast.getVisible().filter((t) => t.title === RELOAD_IGNORED).length;
/** The inspector's form is locked (its subtree is inert). */
const formLocked = () => document.querySelector('[aria-label="Inspector"] [inert]') !== null;
/** The next `notes_get` calls wait for `release()`, then fail. */
function failReadsLater(w: World) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  w.notesGet.mockImplementation(async () => {
    await gate;
    return FAILED as never;
  });
  return () => {
    release();
  };
}

describe("BROWSE-EDIT v3 review round 2", { timeout: 30_000 }, () => {
  it("a: an open Math dialog keeps its draft through an unlock (failed reload read)", async () => {
    const w = world();
    const { grid } = await mount(w);
    // The op starts before the dialog opens and lands under it: with the dialog open no key
    // reaches the list any more (KEYS-GUARD).
    const mark = w.browserToggleMark.getMockImplementation();
    let land: () => void = () => undefined;
    w.browserToggleMark.mockImplementationOnce(async () => {
      await new Promise<void>((r) => {
        land = r;
      });
      if (!mark) throw new Error("no fake");
      return mark();
    });
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(w.browserToggleMark).toHaveBeenCalledTimes(1);
    act(() => {
      field(front()).box.focus();
    });
    fireEvent.click(screen.getByRole("button", { name: /MathJax Inline/ }));
    await settle();
    const dialog = screen.getByRole("dialog", { name: "MathJax" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "LaTeX" }), {
      target: { value: "x^2" },
    });
    const release = failReadsLater(w);
    land();
    await settle();
    expect(formLocked()).toBe(true);
    release();
    await settle();
    expect(formLocked()).toBe(false);
    const still = screen.getByRole("dialog", { name: "MathJax" });
    expect(within(still).getByRole("textbox", { name: "LaTeX" })).toHaveValue("x^2");
  });

  it("b: a media insert that resolves after the unlock lands in the live field and is saved", async () => {
    const w = world();
    const { grid } = await mount(w);
    let releaseMedia: () => void = () => undefined;
    w.api.mediaAddFile = vi.fn(async (name: string) => {
      await new Promise<void>((r) => {
        releaseMedia = r;
      });
      return { status: "ok" as const, data: `stored-${name}` };
    });
    const file = new File([new Uint8Array([1, 2, 3])], "cat.png", { type: "image/png" });
    const host = field(front()).box.parentElement;
    if (!host) throw new Error("no host");
    fireEvent.drop(host, { dataTransfer: { files: [file], types: ["Files"] } });
    await settle();
    expect(w.api.mediaAddFile).toHaveBeenCalled();
    w.notesGet.mockResolvedValue(FAILED as never);
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(formLocked()).toBe(false);
    releaseMedia();
    await settle();
    expect(field(front()).box.querySelector('img[src*="cat.png"]')).not.toBeNull();
    await tick(600);
    await settle();
    expect(w.notes.get(1)?.fields[0]).toContain("stored-cat.png");
  });

  it("c: a change ignored while the note reloads says so in its own words, once", async () => {
    const w = world();
    const { client } = await mount(w, { client: true });
    editElsewhere(w);
    const reads = holdReads(w);
    await act(async () => {
      void applyChanges(client, NOTE_CHANGES);
      await Promise.resolve();
    });
    await settle();
    await reads.next();
    expect(formLocked()).toBe(true);
    typeInto(front(), "late insert");
    typeInto(front(), "and another");
    expect(reloadToasts()).toBe(1);
    expect(lostToasts()).toBe(0);
    while (reads.waiting() > 0) await reads.next();
  });

  it("d: text typed while locked is never saved, also by an update right after the unlock", async () => {
    const w = world();
    const { grid } = await mount(w);
    const engine = field(front()).editor;
    const release = failReadsLater(w);
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(formLocked()).toBe(true);
    typeInto(front(), "ghost");
    release();
    // Only microtasks: the unlock has run, React may not have committed yet. An update from the
    // engine in that gap must not carry the locked-period text.
    for (let i = 0; i < 20; i++) await Promise.resolve();
    engine.chain().insertContent("!").run();
    await settle();
    expect(formLocked()).toBe(false);
    await tick(600);
    await settle();
    const written = w.notesUpdate.mock.calls.map((c) => c[0].fields[0] ?? "");
    expect(written.some((f) => f.includes("ghost"))).toBe(false);
    expect(field(front()).box).not.toHaveTextContent("ghost");
  });
});

describe("BROWSE-EDIT v3 merge fix", { timeout: 30_000 }, () => {
  const back = () => notetype.fields[1]?.name ?? "";

  it("a: with field A in HTML view, an ignored insert into B is reset on unlock", async () => {
    const w = world();
    const { grid } = await mount(w);
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: `Edit HTML of ${front()}` }));
    await screen.findByRole("textbox", { name: `${front()} HTML` }, { timeout: 10_000 });
    vi.useFakeTimers();
    const release = failReadsLater(w);
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    expect(formLocked()).toBe(true);
    typeInto(back(), "ghost");
    release();
    await settle();
    expect(formLocked()).toBe(false);
    expect(field(back()).box).toHaveTextContent(`${back()} 1`);
    expect(field(back()).box).not.toHaveTextContent("ghost");
  });

  it("b: an undo after the unlock does not bring the ignored text back, and nothing is saved", async () => {
    const w = world();
    const { grid } = await mount(w);
    const engine = field(front()).editor;
    const release = failReadsLater(w);
    fireEvent.keyDown(grid, { key: "K", ctrlKey: true, shiftKey: true });
    await settle();
    typeInto(front(), "ghost");
    // Far enough apart that the history keeps the typing and the reset as separate steps.
    await tick(1000);
    release();
    await settle();
    expect(formLocked()).toBe(false);
    act(() => {
      undo(engine.state, engine.view.dispatch);
    });
    await tick(600);
    await settle();
    expect(field(front()).box).not.toHaveTextContent("ghost");
    const written = w.notesUpdate.mock.calls.map((c) => c[0].fields[0] ?? "");
    expect(written.some((f) => f.includes("ghost"))).toBe(false);
  });
});

describe("links on the card in the preview (G16)", { timeout: 30_000 }, () => {
  afterEach(() => {
    act(dismissMailLink);
    window.history.replaceState(null, "", "/");
  });

  /** The preview, drawn, and the links opened from then on. */
  const preview = async () => {
    const w = world();
    w.api.renderCard = () => ok(fakeRendered(1));
    const { grid, inspector } = await mount(w);
    fireEvent.click(within(inspector).getByRole("tab", { name: "Preview" }));
    await settle();
    const frame = inspector.querySelector("iframe");
    return { grid, inspector, frame, send: connectKeyPort(frame), opened: recordOpenedLinks() };
  };

  it("a web link the user opens goes to the browser; one a script posts doesn't", async () => {
    const { frame, send, opened } = await preview();
    forgeWindowLink(frame, "https://example.org/forged");
    send.link("https://example.org/x");
    await vi.waitFor(() => {
      expect(opened).toEqual(["https://example.org/x"]);
    });
  });

  it("a mail link asks first and opens nothing", async () => {
    const { send, opened } = await preview();
    send.link("mailto:ana@example.org");
    expect(askedMailLink()).toBe("mailto:ana@example.org");
    expect(opened).toEqual([]);
  });

  it("in a window of its own web links open, and nothing else does", async () => {
    window.history.replaceState(null, "", "/?window=browse");
    const { frame, send, opened } = await preview();
    setMailLinksAllowed(true); // given in Study: it must not count here
    forgeWindowLink(frame, "https://example.org/forged");
    for (const url of [
      "mailto:ana@example.org",
      "jade://deck/1",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ])
      send.link(url);
    setMailLinksAllowed(false);
    send.link("mailto:ana@example.org");
    expect(askedMailLink()).toBeNull();
    send.link("http://example.org/a");
    await vi.waitFor(() => {
      expect(opened).toHaveLength(1);
    });
    send.link("https://example.org/b");
    await vi.waitFor(() => {
      expect(opened).toEqual(["http://example.org/a", "https://example.org/b"]);
    });
  });

  it("a frame that has left the screen opens nothing", async () => {
    const { grid, inspector, frame, send, opened } = await preview();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    await settle();
    const next = inspector.querySelector("iframe");
    expect(next).not.toBe(frame);
    const sendNext = connectKeyPort(next);
    send.link("https://example.org/old");
    sendNext.link("https://example.org/new");
    await vi.waitFor(() => {
      expect(opened).toEqual(["https://example.org/new"]);
    });
  });
});
