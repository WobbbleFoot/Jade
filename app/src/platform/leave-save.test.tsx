/** LAST-KEYSTROKE: a page that saves by itself saves before anyone is asked (`save`). */
import { act, render, screen, waitFor } from "@testing-library/react";
import { type LeaveSave, leaving, useLeaveGuard } from "./leave";
import { type FakeWindow, fakeWindow } from "./test-window";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
const cancelQuit = vi.hoisted(() => vi.fn(() => Promise.resolve({ status: "ok", data: null })));
vi.mock("../ipc/bindings", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc/bindings")>();
  return { ...real, commands: { ...real.commands, windowsCancelQuit: cancelQuit } };
});
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

/** The saves the page started, for the test to end. */
let saves: ((result: LeaveSave | Error) => void)[] = [];
beforeEach(() => {
  cancelQuit.mockClear();
  saves = [];
  win = fakeWindow();
});

function Page({ unsaved, stay = false }: { unsaved: boolean; stay?: boolean }) {
  const question = useLeaveGuard(unsaved, {
    stay,
    save: () =>
      new Promise((resolve, reject) => {
        saves.push((r) => {
          if (r instanceof Error) reject(r);
          else resolve(r);
        });
      }),
  });
  return question.open ? (
    <div role="alertdialog">
      <button onClick={question.keep}>Keep</button>
    </div>
  ) : null;
}
const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
const close = async () => {
  act(() => {
    win.requestClose();
  });
  await settle();
};
const end = async (at: number, result: LeaveSave | Error) => {
  saves[at]?.(result);
  await settle();
};
const question = () => screen.queryByRole("alertdialog");
async function open() {
  const page = render(<Page unsaved />);
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
  return page;
}

describe("a page that saves by itself", () => {
  it("a close during a move's save takes its place, and only the close happens", async () => {
    await open();
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    await close();
    expect(saves).toHaveLength(2);
    await end(0, "saved");
    expect(go).not.toHaveBeenCalled();
    expect(win.closed).toBe(false);
    await end(1, "saved");
    expect(win.closed).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });

  it("closing again and again during the save starts no second one", async () => {
    await open();
    await close();
    await close();
    expect(saves).toHaveLength(1);
    expect(question()).toBeNull();
    await end(0, "saved");
    expect(win.closed).toBe(true);
  });

  it("a save that throws asks; Keep stays, and the next close saves again", async () => {
    await open();
    await close();
    await end(0, new Error("x"));
    expect(question()).not.toBeNull();
    act(() => {
      screen.getByRole("button", { name: "Keep" }).click();
    });
    expect(question()).toBeNull();
    expect(cancelQuit).toHaveBeenCalledOnce();
    await close();
    expect(saves).toHaveLength(2);
    expect(win.closed).toBe(false);
  });

  // The page's `unsaved` can turn false before its save has reported.
  it("an edit that was lost keeps the window, whichever is known first", async () => {
    const { rerender } = await open();
    await close();
    rerender(<Page unsaved={false} />);
    await settle();
    expect(win.closed).toBe(false);
    await end(0, "lost");
    expect(win.closed).toBe(false);
    expect(question()).toBeNull();
    expect(cancelQuit).toHaveBeenCalledOnce();
  });
});

describe("a page that keeps holding its window's close (`stay`)", () => {
  it("holds it from the first edit on; with everything saved a close goes through at once", async () => {
    const { rerender } = render(<Page unsaved={false} stay />);
    await settle();
    expect(win.registered).toBe(0);
    for (const unsaved of [true, false, true, false]) {
      rerender(<Page unsaved={unsaved} stay />);
      await settle();
      expect(win.listeners).toBe(1);
    }
    expect(win.registered).toBe(1);
    await close();
    expect(win.closed).toBe(true);
    expect(saves).toHaveLength(0);
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("another screen asked for: runs at once when all is saved, and the hold is not taken anew", async () => {
    const { rerender } = render(<Page unsaved stay />);
    await settle();
    const [first, second] = [vi.fn(), vi.fn()];
    act(() => {
      leaving(first);
    });
    await end(0, "saved");
    expect(first).toHaveBeenCalledOnce();
    rerender(<Page unsaved={false} stay />);
    leaving(second);
    expect(second).toHaveBeenCalledOnce();
    await settle();
    expect(win.registered).toBe(1);
  });

  it("a close that fails with nothing unsaved drops the quit, and the next close works", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rerender } = render(<Page unsaved stay />);
    await settle();
    rerender(<Page unsaved={false} stay />);
    win.refuseClose = true;
    await close();
    expect(win.closed).toBe(false);
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(win.listeners).toBe(1);
    win.refuseClose = false;
    await close();
    expect(win.closed).toBe(true);
    error.mockRestore();
  });

  it("the page goes: the window is free again", async () => {
    const { unmount } = render(<Page unsaved stay />);
    await settle();
    unmount();
    await settle();
    expect(win.listeners).toBe(0);
  });
});
