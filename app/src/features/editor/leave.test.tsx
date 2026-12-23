/** ASK-BEFORE-LOSING: the Edit Note sheet (Study, Card Info) asks before its window goes too. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { leaving, wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { type EditNoteApi, EditNoteSheet } from "./EditNoteSheet";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

function renderSheet(over: Partial<EditNoteApi> = {}) {
  const onClose = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    if (!open) return <p>the screen</p>;
    return (
      <EditNoteSheet
        noteId={1_790_000_000_000}
        api={{ ...commands, ...over }}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      />
    );
  }
  renderThemed(<Host />);
  return onClose;
}
async function type(text: string) {
  const box = await screen.findByRole<HTMLElement & { editor?: Editor }>(
    "textbox",
    { name: "Front" },
    { timeout: 10_000 },
  );
  await act(async () => {
    box.editor?.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
  await screen.findByText("Unsaved changes");
}
const held = () =>
  waitFor(() => {
    expect(win.listeners).toBe(1);
  });
const closeWindow = () =>
  act(async () => {
    win.requestClose();
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
const question = () => screen.findByRole("alertdialog", { name: "Discard your changes?" });
const answer = async (name: string) => {
  await userEvent.click(within(await question()).getByRole("button", { name }));
};

describe("the Edit Note sheet", { timeout: 30_000 }, () => {
  it("a close asks with the sheet's own question; Keep Editing stays, Discard closes", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    renderSheet();
    await type("mine");
    await held();
    await closeWindow();
    expect(win.closed).toBe(false);
    await question();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await answer("Keep Editing");
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox", { name: "Front" })).toHaveTextContent("mine");
    await closeWindow();
    await answer("Discard Changes");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
  });

  it("a close while Cancel's question is open is what Discard then does", async () => {
    renderSheet();
    await type("mine");
    await held();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await question();
    await closeWindow();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await answer("Discard Changes");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a move that would throw the sheet away asks; Discard closes the sheet, then moves", async () => {
    const onClose = renderSheet();
    await type("mine");
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    expect(go).not.toHaveBeenCalled();
    await answer("Discard Changes");
    expect(go).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("an unchanged note holds nothing", async () => {
    renderSheet();
    await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    expect(wouldLose()).toBe(false);
    await closeWindow();
    expect(win.closed).toBe(true);
  });

  it.each(["saved", "refused", "thrown"] as const)(
    "a close during the save waits for it (%s)",
    async (how) => {
      let finish: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
      const onClose = renderSheet({
        notesUpdate: async (...args) => {
          await gate;
          if (how === "thrown") throw new Error("x");
          return how === "saved"
            ? commands.notesUpdate(...args)
            : { status: "error", error: { kind: "Db", message: "x" } };
        },
      });
      await type("mine");
      await held();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await closeWindow();
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(win.closed).toBe(false);
      act(finish);
      if (how === "saved") {
        await waitFor(() => {
          expect(win.closed).toBe(true);
        });
        expect(onClose).toHaveBeenCalledOnce();
        expect(cancelQuit).not.toHaveBeenCalled();
      } else {
        await question();
        expect(win.closed).toBe(false);
        expect(screen.getByText(/couldn’t be saved/)).toBeInTheDocument();
      }
    },
  );

  /** Saves are held until `finish`; `sent` lists the first field of each. */
  function gatedSaves() {
    const waiting: (() => void)[] = [];
    const sent: string[] = [];
    const notesUpdate: EditNoteApi["notesUpdate"] = async (...args) => {
      sent.push(args[0].fields[0] ?? "");
      await new Promise<void>((resolve) => waiting.push(resolve));
      return commands.notesUpdate(...args);
    };
    const finish = () =>
      act(async () => {
        waiting.shift()?.();
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
    return { notesUpdate, sent, finish };
  }

  it("text typed during a save stays in the sheet, unsaved, and the next Save saves it", async () => {
    const g = gatedSaves();
    const onClose = renderSheet({ notesUpdate: g.notesUpdate });
    await type("first");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const box = screen.getByRole<HTMLElement & { editor?: Editor }>("textbox", { name: "Front" });
    act(() => {
      box.editor?.chain().focus().selectAll().insertContent("second").run();
    });
    await g.finish();
    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Front" })).toHaveTextContent("second");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await g.finish();
    expect(onClose).toHaveBeenCalledOnce();
    expect(g.sent.map((html) => html.replace(/<[^>]*>/g, ""))).toEqual(["first", "second"]);
  });

  it("a close that waited for the save asks about the text typed during it", async () => {
    const g = gatedSaves();
    renderSheet({ notesUpdate: g.notesUpdate });
    await type("first");
    await held();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const box = screen.getByRole<HTMLElement & { editor?: Editor }>("textbox", { name: "Front" });
    act(() => {
      box.editor?.chain().focus().selectAll().insertContent("second").run();
    });
    await closeWindow();
    await g.finish();
    await question();
    expect(win.closed).toBe(false);
    await answer("Keep Editing");
    expect(screen.getByRole("textbox", { name: "Front" })).toHaveTextContent("second");
  });

  it("Ctrl+Enter in the question doesn't save the note behind it", async () => {
    const notesUpdate = vi.fn(commands.notesUpdate);
    renderSheet({ notesUpdate });
    await type("mine");
    await held();
    await closeWindow();
    await question();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(notesUpdate).not.toHaveBeenCalled();
    expect(win.closed).toBe(false);
  });
});
