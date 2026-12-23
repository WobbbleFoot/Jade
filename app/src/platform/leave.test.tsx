import { act, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { leaving, useLeaveGuard, wouldLose } from "./leave";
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

beforeEach(() => {
  cancelQuit.mockClear();
  win = fakeWindow();
});

function Page({
  unsaved,
  busy = false,
  onDiscard,
}: {
  unsaved: boolean;
  busy?: boolean;
  onDiscard?: () => void;
}) {
  const question = useLeaveGuard(unsaved, { busy, ...(onDiscard && { onDiscard }) });
  return question.open ? (
    <div role="alertdialog">
      <button onClick={question.keep}>Keep</button>
      <button onClick={question.discard}>Discard</button>
    </div>
  ) : (
    <p>page</p>
  );
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
const listening = () =>
  waitFor(() => {
    expect(win.listeners).toBe(1);
  });
const close = async () => {
  act(() => {
    win.requestClose();
  });
  await settle();
};
const press = async (name: string) => {
  act(() => {
    screen.getByRole("button", { name }).click();
  });
  await settle();
};
const question = () => screen.queryAllByRole("alertdialog");

describe("closing the window", () => {
  it("a page with nothing to lose doesn't hold it", async () => {
    render(<Page unsaved={false} />);
    await settle();
    expect(win.listeners).toBe(0);
    await close();
    expect(win.closed).toBe(true);
  });

  it("asks, stays on Keep, asks again, and closes on Discard without destroying", async () => {
    render(<Page unsaved />);
    await listening();
    await close();
    expect(question()).toHaveLength(1);
    await press("Keep");
    expect(question()).toHaveLength(0);
    expect(win.closed).toBe(false);
    await close();
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a second request while the question is open adds nothing and closes nothing", async () => {
    render(<Page unsaved />);
    await listening();
    await close();
    await close();
    await close();
    expect(question()).toHaveLength(1);
    expect(win.closed).toBe(false);
    await press("Keep");
    expect(question()).toHaveLength(0);
    expect(win.closed).toBe(false);
  });

  it("closes freely again once the work is saved", async () => {
    const { rerender } = render(<Page unsaved />);
    await listening();
    rerender(<Page unsaved={false} />);
    await settle();
    expect(win.listeners).toBe(0);
    await close();
    expect(win.closed).toBe(true);
  });

  it("a close during a save waits: it closes if the save worked, asks if it didn't", async () => {
    const { rerender } = render(<Page unsaved busy />);
    await listening();
    await close();
    expect(question()).toHaveLength(0);
    expect(win.closed).toBe(false);
    rerender(<Page unsaved />);
    expect(question()).toHaveLength(1);
    await press("Keep");
    rerender(<Page unsaved busy />);
    await close();
    rerender(<Page unsaved={false} />);
    await settle();
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a close that fails leaves the page guarded", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    win.refuseClose = true;
    render(<Page unsaved />);
    await listening();
    await close();
    await press("Discard");
    await waitFor(() => {
      expect(error).toHaveBeenCalled();
    });
    await listening();
    await close();
    expect(question()).toHaveLength(1);
    expect(win.closed).toBe(false);
    error.mockRestore();
  });
});

describe("Quit (shell/close.rs waits for this window)", () => {
  it("Keep drops the quit, every time", async () => {
    render(<Page unsaved />);
    await listening();
    await close();
    expect(cancelQuit).not.toHaveBeenCalled();
    await press("Keep");
    expect(cancelQuit).toHaveBeenCalledTimes(1);
    await close();
    await press("Keep");
    expect(cancelQuit).toHaveBeenCalledTimes(2);
  });

  it("Discard lets it go on", async () => {
    render(<Page unsaved />);
    await listening();
    await close();
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  // The question is open for a move inside the window when Quit (or the title bar) asks to close.
  it("a close asked for while the question is open is what Discard then does", async () => {
    const move = vi.fn();
    render(<Page unsaved />);
    await listening();
    act(() => {
      leaving(move);
    });
    await close();
    expect(question()).toHaveLength(1);
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(move).not.toHaveBeenCalled();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("Keep then drops both the move and the quit, and the next close is an ordinary one", async () => {
    const move = vi.fn();
    render(<Page unsaved />);
    await listening();
    act(() => {
      leaving(move);
    });
    await close();
    await press("Keep");
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(move).not.toHaveBeenCalled();
    expect(win.closed).toBe(false);
    await close();
    expect(question()).toHaveLength(1);
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
  });

  it("a move asked for after a close doesn't replace the close", async () => {
    const move = vi.fn();
    render(<Page unsaved />);
    await listening();
    await close();
    act(() => {
      leaving(move);
    });
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(move).not.toHaveBeenCalled();
  });

  it("a close that fails after Discard drops the quit: the window is still here", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    win.refuseClose = true;
    render(<Page unsaved />);
    await listening();
    await close();
    await press("Discard");
    await waitFor(() => {
      expect(cancelQuit).toHaveBeenCalledOnce();
    });
    error.mockRestore();
  });

  it("a shell that refuses is reported, and the page stays as it is", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cancelQuit.mockRejectedValueOnce(new Error("no"));
    render(<Page unsaved />);
    await listening();
    await close();
    await press("Keep");
    expect(error).toHaveBeenCalledOnce();
    expect(screen.getByText("page")).toBeInTheDocument();
    error.mockRestore();
  });
});

describe("leaving inside the window", () => {
  it("runs at once, in the same tick, when nothing is unsaved", () => {
    render(<Page unsaved={false} />);
    const go = vi.fn();
    expect(wouldLose()).toBe(false);
    leaving(go);
    expect(go).toHaveBeenCalledOnce();
  });

  it("asks first; Discard drops the work, then goes; only the first request counts", async () => {
    const order: string[] = [];
    render(<Page unsaved onDiscard={() => order.push("discard")} />);
    act(() => {
      leaving(() => order.push("first"));
      leaving(() => order.push("second"));
    });
    expect(order).toEqual([]);
    await press("Keep");
    expect(order).toEqual([]);
    act(() => {
      leaving(() => order.push("third"));
    });
    await press("Discard");
    expect(order).toEqual(["discard", "third"]);
  });

  it("a page that is gone guards nothing", async () => {
    const { unmount } = render(<Page unsaved />);
    await listening();
    unmount();
    await settle();
    expect(wouldLose()).toBe(false);
    expect(win.listeners).toBe(0);
  });
});

/** A page with a field that commits on blur, as the Deck Options steps do. */
function Form({ onAsk }: { onAsk?: () => void }) {
  const [saved, setSaved] = useState("a");
  const [value, setValue] = useState("a");
  const [busy, setBusy] = useState(false);
  const question = useLeaveGuard(value !== saved, {
    busy,
    commitsOnBlur: true,
    onDiscard: () => {
      setValue(saved);
    },
  });
  if (question.open) onAsk?.();
  return (
    <>
      <input
        aria-label="field"
        defaultValue={value}
        onBlur={(e) => {
          setValue(e.target.value);
        }}
      />
      <p>value {value}</p>
      <button
        onClick={() => {
          setBusy(true);
        }}
      >
        Start saving
      </button>
      <button
        onClick={() => {
          setSaved(value);
          setBusy(false);
        }}
      >
        Saved
      </button>
      {question.open && (
        <div role="alertdialog">
          <button onClick={question.keep}>Keep</button>
          <button onClick={question.discard}>Discard</button>
        </div>
      )}
    </>
  );
}

describe("a page whose fields commit on blur (commitsOnBlur)", () => {
  const typeText = (text: string) => {
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "field" });
    act(() => {
      field.focus();
      field.value = text;
    });
    return field;
  };

  it("listens from the start, and closes at once when nothing was typed", async () => {
    const asked = vi.fn();
    render(<Form onAsk={asked} />);
    await listening();
    typeText("a");
    await close();
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(asked).not.toHaveBeenCalled();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("text still in the field counts, and the field has focus again", async () => {
    render(<Form />);
    await listening();
    const field = typeText("b");
    await close();
    expect(question()).toHaveLength(1);
    expect(screen.getByText("value b")).toBeInTheDocument();
    expect(field).toHaveFocus();
    await press("Keep");
    expect(win.closed).toBe(false);
    expect(win.listeners).toBe(1);
    await close();
    await press("Discard");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a move: runs when nothing was typed, asks when something was, and guards the next one", async () => {
    render(<Form />);
    await listening();
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    expect(go).toHaveBeenCalledOnce();
    typeText("b");
    act(() => {
      leaving(go);
    });
    expect(question()).toHaveLength(1);
    expect(go).toHaveBeenCalledOnce();
    await press("Discard");
    expect(go).toHaveBeenCalledTimes(2);
    // The page is still here, still guarded.
    typeText("c");
    act(() => {
      leaving(go);
    });
    expect(question()).toHaveLength(1);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("a close during a save waits for it", async () => {
    render(<Form />);
    await listening();
    typeText("b");
    act(() => {
      screen.getByRole("textbox", { name: "field" }).blur();
    });
    await press("Start saving");
    await close();
    expect(question()).toHaveLength(0);
    expect(win.closed).toBe(false);
    await press("Saved");
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
  });

  it("a close that fails leaves the page guarded", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    win.refuseClose = true;
    render(<Form />);
    await listening();
    await close();
    await waitFor(() => {
      expect(cancelQuit).toHaveBeenCalledOnce();
    });
    await listening();
    typeText("b");
    await close();
    expect(question()).toHaveLength(1);
    error.mockRestore();
  });
});
