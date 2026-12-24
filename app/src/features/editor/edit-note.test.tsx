// In-context note editing (P11.08).
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { type AppError, commands } from "../../ipc/bindings";
import { NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { createCommandBus } from "../../platform";
import { Reviewer } from "../study/Reviewer";
import { StudySession } from "../study/session";
import { fakeApi } from "../study/test-fixtures";
import { type EditNoteApi, EditNoteSheet, useEditNoteSheet } from "./EditNoteSheet";
import { untrustedFields } from "./engine/__fixtures__/display-corpus";

const NOTE_ID = 1_790_000_000_000;

beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const withApi = (over: Partial<EditNoteApi>): EditNoteApi => ({ ...commands, ...over });

function renderSheet(props: Partial<Parameters<typeof EditNoteSheet>[0]> = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  // Like a real host: closing unmounts the sheet (which also makes the toasts reachable).
  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <>
        {open && (
          <EditNoteSheet
            noteId={NOTE_ID}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
            onSaved={onSaved}
            {...props}
          />
        )}
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>
    );
  }
  renderThemed(<Host />);
  return { onClose, onSaved };
}

async function typeInto(name: string, text: string) {
  const box = await screen.findByRole("textbox", { name }, { timeout: 10_000 });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("no editor");
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}

describe("EditNoteSheet", { timeout: 30_000 }, () => {
  it("loads the note, saves through notes_update, refreshes and offers Undo", async () => {
    const notesUpdate = vi.fn(commands.notesUpdate);
    const { onClose, onSaved } = renderSheet({ api: withApi({ notesUpdate }) });
    await typeInto("Front", "edited");
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(notesUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          id: NOTE_ID,
          fields: expect.arrayContaining(["edited"]) as unknown,
        }),
        ["Front", "Back"],
        // The note as it was read (NOTE-BASE).
        { fields: ["犬 (いぬ)", "dog"], tags: ["lang::ja", "jlpt::n5"] },
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(2);
    });
  });

  it("Ctrl+Enter in a field's own dialog is the dialog's: the sheet stays", async () => {
    const notesUpdate = vi.fn(commands.notesUpdate);
    const { onClose } = renderSheet({ api: withApi({ notesUpdate }) });
    const front = await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    act(() => {
      (front as HTMLElement & { editor?: Editor }).editor?.commands.focus("end");
    });
    await userEvent.click(await screen.findByRole("button", { name: "MathJax Inline" }));
    const dialog = await screen.findByRole("dialog", { name: "MathJax" });
    await userEvent.type(within(dialog).getByRole("textbox"), "x^2");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "MathJax" })).toBeNull();
    });
    expect(front).toHaveTextContent("\\(x^2\\)");
    expect(onClose).not.toHaveBeenCalled();
    expect(notesUpdate).not.toHaveBeenCalled();
  });

  it("saves text typed into a field the stored note doesn't have yet", async () => {
    const notesUpdate = vi.fn(commands.notesUpdate);
    const notesGet = async (id: number) => {
      const r = await commands.notesGet(id);
      return r.status === "ok" && r.data
        ? { ...r, data: { ...r.data, fields: r.data.fields.slice(0, 1) } }
        : r;
    };
    renderSheet({ api: withApi({ notesUpdate, notesGet }) });
    await typeInto("Back", "typed");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(notesUpdate).toHaveBeenCalledTimes(1);
    });
    expect(notesUpdate.mock.calls[0]?.[0].fields).toEqual(["犬 (いぬ)", "typed"]);
  });

  it("offers no Undo when the save changed nothing in the collection (UNDO-RIGHT)", async () => {
    const notesUpdate = vi.fn(() =>
      Promise.resolve({
        status: "ok" as const,
        data: {
          output: null,
          op: "updateNote" as const,
          changes: { ...NO_CHANGES },
          undoStep: null,
        },
      }),
    );
    renderSheet({ api: withApi({ notesUpdate }) });
    await typeInto("Front", "edited");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findAllByText("Note saved")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("asks before discarding changes and not when nothing changed", async () => {
    const { onClose } = renderSheet();
    await typeInto("Front", "x");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Discard Changes" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("Esc on a dirty form asks before discarding, and closes straight away when clean", async () => {
    const { onClose } = renderSheet();
    await typeInto("Front", "x");
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Keep Editing" }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(await screen.findByRole("button", { name: "Discard Changes" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes straight away when unchanged", async () => {
    const { onClose } = renderSheet();
    await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the edits and offers Reload when the note changed elsewhere (Conflict)", async () => {
    const notesUpdate = vi.fn(() =>
      Promise.resolve({
        status: "error" as const,
        error: { kind: "Conflict" as const, message: "stale mtime" },
      }),
    );
    const { onSaved } = renderSheet({ api: withApi({ notesUpdate }) });
    await typeInto("Front", "mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const tile = (await screen.findByText(/This note couldn’t be saved/)).closest("[role=alert]");
    expect(tile).toHaveTextContent("The fields of its note type changed while you were editing.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reload Note" })).toBeInTheDocument();
  });

  it("doesn't blame the note type when another collection was opened", async () => {
    const error: AppError = {
      kind: "Conflict",
      message: "x",
      details: { reason: "anotherCollection" },
    };
    const notesUpdate = vi.fn(() => Promise.resolve({ status: "error" as const, error }));
    renderSheet({ api: withApi({ notesUpdate }) });
    await typeInto("Front", "mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("The note couldn’t be saved. Your changes are still here."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/This note couldn’t be saved/)).toBeNull();
  });

  it("keeps what another window saved while the sheet was open (NOTE-BASE)", async () => {
    const { onClose } = renderSheet({ api: withApi({}) });
    await typeInto("Front", "edited");
    const read = await commands.notesGet(NOTE_ID);
    const note = read.status === "ok" ? read.data : null;
    if (!note) throw new Error("no note");
    const theirs = { ...note, fields: [note.fields[0] ?? "", "their back"], tags: ["theirs"] };
    await commands.notesUpdate(theirs, ["Front", "Back"], null);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    const now = await commands.notesGet(NOTE_ID);
    expect(now.status === "ok" && now.data).toMatchObject({
      fields: ["edited", "their back"],
      tags: ["theirs"],
    });
  });

  it("a save against a stale field layout is refused: the Conflict tile offers Reload", async () => {
    // The sheet rendered a layout the note type no longer has (reordered elsewhere): core (and
    // the mock, like core) refuses the save as a Conflict (NOTE-UPDATE-LAYOUT-GUARD).
    const notetypesGet = vi.fn<typeof commands.notetypesGet>(async (id) => {
      const r = await commands.notetypesGet(id);
      if (r.status !== "ok" || r.data === null) return r;
      return { ...r, data: { ...r.data, fields: [...r.data.fields].reverse() } };
    });
    const notesUpdate = vi.fn(commands.notesUpdate);
    const { onSaved } = renderSheet({ api: withApi({ notetypesGet, notesUpdate }) });
    await typeInto("Front", "mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/This note couldn’t be saved/)).toBeInTheDocument();
    expect(notesUpdate).toHaveBeenCalledWith(
      expect.anything(),
      ["Back", "Front"],
      expect.anything(),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Reload Note" })).toBeInTheDocument();
  });

  it("reads the note again when it changed while its note type was read", async () => {
    let first = true;
    const notesGet = vi.fn<typeof commands.notesGet>(async (id) => {
      const r = await commands.notesGet(id);
      if (!first || r.status !== "ok" || r.data === null) return r;
      first = false;
      // The read before a field reorder landed: the old order.
      return { ...r, data: { ...r.data, fields: [...r.data.fields].reverse() } };
    });
    renderSheet({ api: withApi({ notesGet }) });
    const front = await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    const stored = await commands.notesGet(NOTE_ID);
    const want = stored.status === "ok" ? (stored.data?.fields[0] ?? "") : "";
    await waitFor(() => {
      expect(front.textContent).toBe(want);
    });
    expect(notesGet).toHaveBeenCalledTimes(4);
  });

  it("shows a stored field's links and names inert, and saves it exactly as stored (SEC-S03)", async () => {
    const [link, , named] = untrustedFields(["createElement"]);
    const stored = `${link?.html ?? ""}${named?.html ?? ""}`;
    const notesGet = vi.fn<typeof commands.notesGet>(async (id) => {
      const r = await commands.notesGet(id);
      if (r.status !== "ok" || r.data === null) return r;
      const fields = r.data.fields.map((f, i) => (i === 1 ? stored : f));
      return { ...r, data: { ...r.data, fields } };
    });
    const notesUpdate = vi.fn(commands.notesUpdate);
    renderSheet({ api: withApi({ notesGet, notesUpdate }) });
    const back = await screen.findByRole("textbox", { name: "Back" }, { timeout: 10_000 });
    await waitFor(() => {
      expect(back.textContent).toContain("Open");
    });
    expect(back.querySelectorAll("[href], [target], [name], [id], [tabindex]")).toHaveLength(0);
    expect(typeof Reflect.get(document, "createElement")).toBe("function");
    await typeInto("Front", "edited");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(notesUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ fields: expect.arrayContaining(["edited", stored]) as unknown }),
        ["Front", "Back"],
        expect.objectContaining({ fields: expect.arrayContaining([stored]) as unknown }),
      );
    });
  });

  it("shows a stored picture through the media protocol, not the app document (MEDIA-URL-WIRE)", async () => {
    const notesGet = vi.fn<typeof commands.notesGet>(async (id) => {
      const r = await commands.notesGet(id);
      if (r.status !== "ok" || r.data === null) return r;
      const fields = r.data.fields.map((f, i) => (i === 1 ? '<img src="x.png">' : f));
      return { ...r, data: { ...r.data, fields } };
    });
    renderSheet({ api: withApi({ notesGet }) });
    const back = await screen.findByRole("textbox", { name: "Back" }, { timeout: 10_000 });
    // The mock IPC defines __TAURI_INTERNALS__ and jsdom's user agent is not Windows: the WebKit form.
    await waitFor(() => {
      expect(back.querySelector("img:not(.ProseMirror-separator)")).toHaveAttribute(
        "src",
        "jade-media://localhost/x.png",
      );
    });
  });

  it("shows a retryable error when the note can't be loaded", async () => {
    const notesGet = vi.fn(() =>
      Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "x" } }),
    );
    renderSheet({ api: withApi({ notesGet }) });
    expect(await screen.findByText("This note couldn’t be loaded.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(notesGet).toHaveBeenCalledTimes(2);
    });
  });
});

// AW-WORK-c1 (DESIGN_SYSTEM §5.4, §3 Tile "On a sheet or dialog"): on the sheet, grouped content
// is a tile in the quiet fill, and no old type token or retired shadow is left.
const OLD_TYPE =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|large-title|title-[123])|shadow-raised)(\s|$)/;
const oldTokenClasses = () =>
  [...document.body.querySelectorAll("[class]")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));

describe("EditNoteSheet look (AW-WORK-c1)", { timeout: 30_000 }, () => {
  it("shows the conflict as a tile on the sheet, with new type tokens only", async () => {
    const notesUpdate = vi.fn(() =>
      Promise.resolve({
        status: "error" as const,
        error: { kind: "Conflict" as const, message: "stale mtime" },
      }),
    );
    renderSheet({ api: withApi({ notesUpdate }) });
    await typeInto("Front", "mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const banner = (await screen.findByText(/This note couldn’t be saved/)).closest("[role=alert]");
    expect(banner).toHaveAttribute("data-tile");
    expect(banner).toHaveClass("bg-fill-3");
    expect(banner?.className).not.toMatch(/(^|\s)ring-separator(\s|$)/);
    expect(oldTokenClasses()).toEqual([]);
  });

  it("uses new type tokens in the load error", async () => {
    const notesGet = vi.fn(() =>
      Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "x" } }),
    );
    renderSheet({ api: withApi({ notesGet }) });
    await screen.findByText("This note couldn’t be loaded.");
    expect(oldTokenClasses()).toEqual([]);
  });
});

describe("in the reviewer", { timeout: 30_000 }, () => {
  it("opens from the Edit action and re-shows the same card after saving", async () => {
    const f = fakeApi(3);
    const session = new StudySession(f.api);
    const start = vi.spyOn(session, "start");
    function Host() {
      const { open, sheet } = useEditNoteSheet({
        api: withApi({ notesGet: () => commands.notesGet(NOTE_ID) }),
        onSaved: () => {
          void session.start();
        },
      });
      return (
        <>
          <Reviewer session={session} deckName="D" onEditNote={open} />
          {sheet}
        </>
      );
    }
    const bus = createCommandBus();
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <Host />
      </CommandBusContext.Provider>,
    );
    await act(() => session.start());
    start.mockClear();
    const before = session.getSnapshot().current?.queued.card.id;
    act(() => {
      bus.dispatch("editNote", "keyboard");
    });
    await typeInto("Front", "changed");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(session.getSnapshot().current?.queued.card.id).toBe(before);
    });
  });
});
