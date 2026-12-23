/** LAST-KEYSTROKE: a page that saves by itself (`saveNow`), also in its own window. */
import { act, render, screen, waitFor } from "@testing-library/react";
import { leaving, SAVE_LIMIT_MS, useLeaveGuard } from "./leave";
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

const saveNow = vi.fn();
beforeEach(() => {
  cancelQuit.mockClear();
  saveNow.mockClear();
  win = fakeWindow();
});
afterEach(() => {
  vi.useRealTimers();
});

/** `busy`: its save is on its way. */
function Page({ busy }: { busy: boolean }) {
  const question = useLeaveGuard(false, { busy, saveNow });
  return question.open ? (
    <div role="alertdialog">
      <button onClick={question.keep}>Keep</button>
      <button onClick={question.discard}>Discard</button>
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
const question = () => screen.queryByRole("alertdialog");
const press = (name: string) => {
  act(() => {
    screen.getByRole("button", { name }).click();
  });
};
async function open() {
  const page = render(<Page busy />);
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
  vi.useFakeTimers();
  return page;
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("a page that saves by itself", () => {
  it("a save that never ends asks after the limit, and Discard closes", async () => {
    await open();
    await close();
    expect(saveNow).toHaveBeenCalledOnce();
    await pass(SAVE_LIMIT_MS - 100);
    expect(question()).toBeNull();
    await pass(200);
    expect(question()).not.toBeNull();
    press("Discard");
    await settle();
    expect(win.closed).toBe(true);
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("Keep stays, and the next close waits as long again before it asks", async () => {
    await open();
    await close();
    await pass(SAVE_LIMIT_MS + 100);
    press("Keep");
    expect(question()).toBeNull();
    expect(cancelQuit).toHaveBeenCalledOnce();
    await close();
    expect(question()).toBeNull();
    await pass(SAVE_LIMIT_MS + 100);
    expect(question()).not.toBeNull();
    expect(win.closed).toBe(false);
  });

  it("a save that lands while it asks lets the close go on", async () => {
    const { rerender } = await open();
    await close();
    await pass(SAVE_LIMIT_MS + 100);
    rerender(<Page busy={false} />);
    await settle();
    expect(question()).toBeNull();
    expect(win.closed).toBe(true);
  });

  it("a close during a move's save takes its place, and only the close happens", async () => {
    const { rerender } = await open();
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    await close();
    rerender(<Page busy={false} />);
    await settle();
    expect(win.closed).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });
});

describe("a page that saves by itself, in its own window", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "?window=browse");
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("holds the close once, from the start; with everything saved it goes through at once", async () => {
    const { rerender } = render(<Page busy={false} />);
    await settle();
    expect(win.registered).toBe(1);
    for (const busy of [true, false, true, false]) {
      rerender(<Page busy={busy} />);
      await settle();
      expect(win.listeners).toBe(1);
    }
    expect(win.registered).toBe(1);
    await close();
    expect(win.closed).toBe(true);
    expect(saveNow).not.toHaveBeenCalled();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("another screen asked for: runs at once when all is saved, and the hold is not taken anew", async () => {
    const { rerender } = render(<Page busy />);
    await settle();
    const [first, second] = [vi.fn(), vi.fn()];
    act(() => {
      leaving(first);
    });
    expect(first).not.toHaveBeenCalled();
    rerender(<Page busy={false} />);
    await settle();
    expect(first).toHaveBeenCalledOnce();
    leaving(second);
    expect(second).toHaveBeenCalledOnce();
    await settle();
    expect(win.registered).toBe(1);
  });

  it("a close that fails with nothing unsaved drops the quit, and the next close works", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rerender } = render(<Page busy />);
    await settle();
    rerender(<Page busy={false} />);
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
    const { unmount } = render(<Page busy />);
    await settle();
    unmount();
    await settle();
    expect(win.listeners).toBe(0);
  });
});
