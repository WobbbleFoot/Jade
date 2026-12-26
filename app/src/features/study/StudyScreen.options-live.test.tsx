// STUDY-OPTIONS-LIVE: deck options saved in their own window reach the running session through the
// `op_changes` event, and so does the end screen's raised limit. This window's own changes and
// changes that don't touch the queue start nothing.
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/core";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { mockCommands, type Op, type OpChanges, type OpChangesEvent } from "../../ipc/bindings";
import { NO_CHANGES } from "../../ipc/mock/base";
import { buildMockHandlers } from "../../ipc/mock/install";
import { IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import { createCommandBus, installCommandBus } from "../../platform";
import { StudySession } from "./session";
import { StudyScreen } from "./StudyScreen";
import { fakeApi, fakeCard, withDeckOptions } from "./test-fixtures";

const REAL_CARD = 1_790_000_001_001;
const OPTIONS = { deckConfig: true, studyQueues: true, mtime: true };

let off: () => void = () => undefined;

const settled = () =>
  act(async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  });

const tell = async (
  over: Partial<OpChanges>,
  originWindow = "deck-options",
  op: Op = "updateDeckConfig",
) => {
  await act(() =>
    emit("op_changes", {
      changes: { ...NO_CHANGES, ...over },
      op,
      originWindow,
    } satisfies OpChangesEvent),
  );
  await settled();
};

async function mount(count = 3) {
  mockWindows("main");
  const { handlers } = buildMockHandlers("typical");
  mockCommands({
    ...handlers,
    // The fake queue's cards and notes are not in the mock collection: show a real one's.
    statsCard: () => handlers.statsCard({ cardId: REAL_CARD }),
    notesGet: async () =>
      handlers.notesGet({ id: (await handlers.statsCard({ cardId: REAL_CARD })).noteId }),
  });
  const f = withDeckOptions(fakeApi(count));
  const reads = vi.spyOn(f.api, "queuedCards");
  let heard = 0;
  function Heard() {
    useOpApplied(() => {
      heard += 1;
    });
    return null;
  }
  const bus = createCommandBus();
  off = installCommandBus(bus, { platform: "linux", tauri: false });
  renderThemed(
    <IpcQueryProvider>
      <Heard />
      <CommandBusContext.Provider value={bus}>
        <StudyScreen deckName="Spanish" api={f.api} />
      </CommandBusContext.Provider>
    </IpcQueryProvider>,
  );
  await settled();
  // The window's event listeners load on demand.
  await waitFor(async () => {
    await tell({});
    expect(heard).toBeGreaterThan(0);
  });
  reads.mockClear();
  return { ...f, reads, user: userEvent.setup() };
}

/** A sheet the frame opened over Study (Import, Empty Cards); gone after the test in any case. */
const openSheet = () => {
  const sheet = document.createElement("div");
  sheet.setAttribute("role", "dialog");
  document.body.append(sheet);
  onTestFinished(() => {
    sheet.remove();
  });
  return sheet;
};

const good = (days: number) =>
  screen.findByRole("button", { name: `Good, in ${String(days)} days` });

beforeAll(async () => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  await import("../editor/EditNoteSheet");
  await import("../card-info/CardInfoSheet");
});
afterEach(async () => {
  off();
  // The bridge unsubscribes while the mocked events are still there.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Deck options saved while studying", { timeout: 30_000 }, () => {
  it("after Show Answer: the answer stays, Good shows the new interval and is taken", async () => {
    const t = await mount();
    await t.user.keyboard(" ");
    const button = await good(8);
    t.save(20);
    await tell(OPTIONS);
    expect(await good(20)).toBe(button);
    await t.user.keyboard("3");
    await settled();
    expect(t.sent).toHaveLength(1);
    expect(t.answers.map((a) => [a.cardId, a.newState])).toEqual([[1, t.goodIn(20)]]);
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeEnabled();
  });

  it("this window's own changes and changes without a queue flag read nothing", async () => {
    const t = await mount();
    await t.user.keyboard(" ");
    await good(8);
    t.save(20);
    await tell(OPTIONS, "main");
    const all = Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, true]));
    await tell({ ...all, deckConfig: false, studyQueues: false });
    expect(t.reads).not.toHaveBeenCalled();
    expect(await good(8)).toBeInTheDocument();
  });

  it("a note edited in another window is drawn anew on the side it is on; one here is not", async () => {
    const t = await mount();
    await t.user.keyboard(" ");
    const button = await good(8);
    const renders = t.calls.render;
    const edit = { notes: true, noteText: true, browserTable: true, mtime: true };
    // Study's own Edit sheet draws the card again itself.
    await tell(edit, "main");
    expect(t.calls.render).toBe(renders);
    // Typing there saves at every pause, with this window behind: nothing is drawn meanwhile.
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await tell(edit, "browse");
    await tell(edit, "browse");
    expect(t.calls.render).toBe(renders);
    // Back here: once, for all of it (the card and the next one).
    const refresh = vi.spyOn(StudySession.prototype, "refreshCurrent");
    focus.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await settled();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(t.calls.render).toBeGreaterThan(renders);
    focus.mockReturnValue(false);
    await tell(edit, "browse");
    focus.mockReturnValue(true);
    // Focus that lands in the card's frame gives this window no event.
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole("button", { name: "Good, in 8 days" })).toBe(button);
    expect(t.reads).not.toHaveBeenCalled();
  });

  it("on the end screen: a raised limit brings the new cards, anything else leaves it", async () => {
    const t = await mount(1);
    await t.user.keyboard(" ");
    await t.user.keyboard("3");
    const today = await screen.findByRole("button", { name: "Back to Today" });
    await tell(OPTIONS);
    expect(screen.getByRole("button", { name: "Back to Today" })).toBe(today);
    t.queue.push(fakeCard(9, "new"));
    await tell(OPTIONS);
    expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Back to Today" })).not.toBeInTheDocument();
  });

  // GAP-STUDY G3: File > Import is a sheet over Study, so its change is this window's own.
  it("on the end screen: cards this window imported show once the import sheet is closed", async () => {
    const t = await mount(1);
    await t.user.keyboard(" ");
    await t.user.keyboard("3");
    await screen.findByRole("button", { name: "Back to Today" });
    t.reads.mockClear();
    const sheet = openSheet();
    t.queue.push(fakeCard(9, "new"));
    await tell({ cards: true, notes: true, studyQueues: true }, "main", "import");
    // No card, sound or answer time starts behind the sheet.
    expect(t.reads).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Show Answer/ })).not.toBeInTheDocument();
    sheet.remove();
    expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeEnabled();
    expect(t.reads).toHaveBeenCalledTimes(1);
  });

  it("on the end screen: an import that brings no card due here reads the numbers again", async () => {
    const t = await mount(1);
    await t.user.keyboard(" ");
    await t.user.keyboard("3");
    const before = await screen.findByRole("button", { name: "Back to Today" });
    await tell({ cards: true, studyQueues: true }, "main", "import");
    const after = await screen.findByRole("button", { name: "Back to Today" });
    expect(after).not.toBe(before);
    // The last answer's own event isn't an import: the screen, and its undo chip, stay.
    await tell({ cards: true, studyQueues: false }, "main", "answerCard");
    expect(screen.getByRole("button", { name: "Back to Today" })).toBe(after);
  });

  // STUDY-SEAMS J5: the blank card's own hint sends the user to Empty Cards, a sheet over Study.
  it.each(["emptyCards", "removeNotes", "checkDatabase"] as const)(
    "a card deleted in a sheet over Study (%s) leaves once the sheet is closed, unanswered",
    async (op) => {
      const t = await mount();
      await t.user.keyboard(" ");
      await good(8);
      const sheet = openSheet();
      t.queue.shift();
      await tell({ cards: true, notes: true, studyQueues: true }, "main", op);
      expect(t.reads).not.toHaveBeenCalled();
      sheet.remove();
      expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeEnabled();
      await t.user.keyboard(" ");
      await t.user.keyboard("3");
      await settled();
      expect(t.sent.map((a) => a.cardId)).toEqual([2]);
    },
  );

  // STUDY-UNDO: the check may end after its sheet was closed.
  it.each([
    ["Check Database here, its sheet closed", "main", "checkDatabase"],
    ["Check Database in another window", "browse", "checkDatabase"],
    ["another window", "browse", "removeNotes"],
  ] as const)("a card removed by %s leaves unanswered", async (_who, from, op) => {
    const t = await mount();
    await t.user.keyboard(" ");
    await good(8);
    t.queue.shift();
    await tell({ cards: true, notes: true, studyQueues: true }, from, op);
    expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeEnabled();
    await t.user.keyboard(" ");
    await t.user.keyboard("3");
    await settled();
    expect(t.sent.map((a) => a.cardId)).toEqual([2]);
  });

  it("Study's own Delete Note restarts the session itself: its event reads nothing more", async () => {
    const t = await mount();
    await tell({ cards: true, notes: true, studyQueues: true }, "main", "removeNotes");
    expect(t.reads).not.toHaveBeenCalled();
  });

  // STUDY-SEAMS J6: no card's sound or answer time starts while the user is elsewhere.
  it("on the end screen: a card added in another window waits for this one, and for its sheet", async () => {
    const t = await mount(1);
    await t.user.keyboard(" ");
    await t.user.keyboard("3");
    await screen.findByRole("button", { name: "Back to Today" });
    t.reads.mockClear();
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const sheet = openSheet();
    const back = async () => {
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await settled();
    };
    t.queue.push(fakeCard(9, "new"));
    await tell({ cards: true, notes: true, studyQueues: true }, "add", "addNote");
    await tell({ cards: true, notes: true, studyQueues: true }, "add", "addNote");
    expect(t.reads).not.toHaveBeenCalled();
    focus.mockReturnValue(true);
    await back();
    expect(t.reads).not.toHaveBeenCalled();
    sheet.remove();
    await back();
    expect(await screen.findByRole("button", { name: /Show Answer/ })).toBeEnabled();
    expect(t.reads).toHaveBeenCalledTimes(1);
  });

  it("with Card Info open: the sheet stays, the card behind has the new interval", async () => {
    const t = await mount();
    await t.user.keyboard(" ");
    await t.user.keyboard("i");
    const info = await screen.findByRole("dialog", { name: "Card Info" });
    t.save(20);
    await tell(OPTIONS);
    expect(screen.getByRole("dialog", { name: "Card Info" })).toBe(info);
    await t.user.keyboard("{Escape}");
    expect(await good(20)).toBeInTheDocument();
    expect(t.sent).toHaveLength(0);
  });

  it("with the question about unsaved edits open: the question and the text stay", async () => {
    const t = await mount();
    await t.user.keyboard("e");
    const sheet = await screen.findByRole("dialog", { name: "Edit Note" });
    const box = await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    const editor = (box as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("no editor");
    await act(async () => {
      editor.chain().focus().selectAll().insertContent("half-written").run();
      await Promise.resolve();
    });
    await t.user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    const question = await screen.findByRole("alertdialog");
    // Even when the card leaves the queue behind it.
    t.queue.shift();
    await tell(OPTIONS);
    expect(screen.getByRole("alertdialog")).toBe(question);
    expect(box).toHaveTextContent("half-written");
  });
});
