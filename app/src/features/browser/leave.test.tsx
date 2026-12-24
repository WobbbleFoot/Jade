/** ASK-FOLLOWUP: the Browse inspector saves by itself; leaving or quitting waits for that save. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { type AppErrorKind, commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { leaving, wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import type { BrowserApi } from "./api";
import { InspectorEditor } from "./InspectorEditor";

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

/** Saves wait for `finish(worked)`; one that didn't is refused with `kind`. */
function world(kind: AppErrorKind = "Db") {
  const waiting: ((worked: boolean) => void)[] = [];
  const notesUpdate = vi.fn<BrowserApi["notesUpdate"]>(async (...args) => {
    const worked = await new Promise<boolean>((resolve) => waiting.push(resolve));
    return worked
      ? commands.notesUpdate(...args)
      : { status: "error", error: { kind, message: "x" } };
  });
  renderThemed(
    <InspectorEditor
      mode="notes"
      id={1_790_000_000_000}
      api={{ ...commands, notesUpdate }}
      revision={0}
      onSaved={() => undefined}
      onDirty={() => undefined}
      controlRef={{ current: null }}
    />,
  );
  const finish = (worked: boolean) =>
    act(async () => {
      waiting.shift()?.(worked);
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
    });
  return { notesUpdate, finish };
}
async function type(text: string) {
  const box = await screen.findByRole<HTMLElement & { editor?: Editor }>(
    "textbox",
    { name: "Front" },
    { timeout: 10_000 },
  );
  act(() => {
    box.editor?.chain().focus().selectAll().insertContent(text).run();
  });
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

describe("the Browse inspector", { timeout: 30_000 }, () => {
  it("a close right after the last key saves at once, then closes without asking", async () => {
    const w = world();
    await type("mine");
    await held();
    expect(w.notesUpdate).not.toHaveBeenCalled();
    await closeWindow();
    // Not after the autosave's 600 ms.
    expect(w.notesUpdate).toHaveBeenCalledOnce();
    expect(w.notesUpdate.mock.calls[0]?.[0].fields[0]).toContain("mine");
    expect(win.closed).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await w.finish(true);
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a save that failed asks: Keep Editing ends the quit, Discard closes", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const w = world();
    await type("mine");
    await held();
    await closeWindow();
    await w.finish(false);
    // The question stays: moving the focus to it is not a reason to try again.
    await question();
    expect(w.notesUpdate).toHaveBeenCalledOnce();
    await answer("Keep Editing");
    expect(win.closed).toBe(false);
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox", { name: "Front" })).toHaveTextContent("mine");
    // Leaving again tries once more to save; it still can't.
    await closeWindow();
    await w.finish(false);
    await answer("Discard Changes");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("the retry of a failed save counts as a save: no question before it answered, none if it worked", async () => {
    const w = world();
    await type("mine");
    await held();
    // The autosave, 600 ms later, fails.
    await waitFor(() => {
      expect(w.notesUpdate).toHaveBeenCalledOnce();
    });
    await w.finish(false);
    await screen.findByText(/couldn’t be saved/);
    await closeWindow();
    expect(w.notesUpdate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(win.closed).toBe(false);
    await w.finish(true);
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a half-typed tag is saved before the window closes", async () => {
    const w = world();
    await userEvent.type(
      await screen.findByRole("combobox", { name: "Tags" }, { timeout: 10_000 }),
      "verb",
    );
    await held();
    await closeWindow();
    expect(w.notesUpdate).toHaveBeenCalledOnce();
    expect(w.notesUpdate.mock.calls[0]?.[0].tags).toContain("verb");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await w.finish(true);
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("an edit core can't take keeps the window open, so its message is seen, and ends the quit", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const show = vi.spyOn(toast, "show");
    const w = world("Conflict");
    await type("mine");
    await held();
    await closeWindow();
    await w.finish(false);
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ id: "browser-inspector-save-lost" }),
    );
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(win.closed).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // Nothing is unsaved any more: the next close goes through.
    await waitFor(() => {
      expect(wouldLose()).toBe(false);
    });
    await closeWindow();
    expect(win.closed).toBe(true);
  });

  it("another screen waits for the save too", async () => {
    const w = world();
    await type("mine");
    await waitFor(() => {
      expect(wouldLose()).toBe(true);
    });
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    expect(go).not.toHaveBeenCalled();
    await w.finish(true);
    await waitFor(() => {
      expect(go).toHaveBeenCalledOnce();
    });
  });

  it("with nothing typed the window just closes", async () => {
    world();
    await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    expect(wouldLose()).toBe(false);
    await closeWindow();
    expect(win.closed).toBe(true);
  });
});
