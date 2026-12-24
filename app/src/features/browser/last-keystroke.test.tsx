/**
 * LAST-KEYSTROKE (finding 74): what was typed in Browse's note editor within the autosave delay is
 * saved before the window closes (its own window, or main; Quit closes a window the same way).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { leaving } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { saveOpenEditors } from "../editor/useAutosave";
import { Browser } from "./Browser";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

beforeAll(async () => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  // Loaded before the clock is faked: the page imports it when it first holds a close.
  await import("@tauri-apps/api/window");
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(() => {
  toast.dismiss();
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearMocks();
});

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick(0);
};
type Update = typeof commands.notesUpdate;

/** Browse with its first row's note in the editor; `notesUpdate` is what core does with a save. */
async function setUp(core: Update = commands.notesUpdate) {
  const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
  const notesUpdate = vi.fn(core);
  renderThemed(
    <>
      <Browser api={{ ...commands, notesUpdate }} storage={null} initialMode="notes" />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
  const grid = await screen.findByRole("grid", { name: "Notes" });
  await within(grid).findAllByRole("row");
  grid.focus();
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  await screen.findByRole("combobox", { name: "Tags" }, { timeout: 10_000 });
  // From here on time is driven by the test.
  vi.useFakeTimers();
  await settle();
  expect(win.listeners).toBe(1);
  return { notesUpdate, cancelQuit };
}
const box = () => {
  const el = document.querySelector<HTMLElement & { editor?: Editor }>(
    '[data-field-index="0"] .ProseMirror',
  );
  if (!el?.editor) throw new Error("no editor");
  return { el, editor: el.editor };
};
/** Types in the first field; the caret stays there. */
async function type(text: string) {
  act(() => {
    box().editor.chain().focus().selectAll().insertContent(text).run();
  });
  await settle();
}
const tagField = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Tags" });
async function typeTag(text: string) {
  act(() => {
    tagField().focus();
  });
  fireEvent.change(tagField(), { target: { value: text } });
  await settle();
}
const close = async () => {
  act(() => {
    win.requestClose();
  });
  await settle();
};
const question = () => screen.queryByRole("alertdialog", { name: "Discard your changes?" });
const answer = async (name: string) => {
  const dialog = question();
  if (!dialog) throw new Error("no question");
  fireEvent.click(within(dialog).getByRole("button", { name }));
  await tick(500);
};
const failed: Update = () =>
  Promise.resolve({ status: "error", error: { kind: "Db", message: "disk full" } });

describe("closing the window on a Browse edit", { timeout: 30_000 }, () => {
  it("saves the last words first, then closes, and asks nothing", async () => {
    let land: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      land = resolve;
    });
    const { notesUpdate, cancelQuit } = await setUp(async (...args) => {
      await gate;
      return commands.notesUpdate(...args);
    });
    await type("last words");
    await tick(100);
    await close();
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(notesUpdate.mock.calls[0]?.[0].fields[0]).toBe("last words");
    expect(win.closed, "core hasn't answered yet").toBe(false);
    expect(question()).toBeNull();
    land();
    await settle();
    expect(win.closed).toBe(true);
    expect(question()).toBeNull();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("waits for a save that is already on its way", async () => {
    let land: () => void = () => undefined;
    const { notesUpdate } = await setUp(async (...args) => {
      await new Promise<void>((resolve) => {
        land = resolve;
      });
      return commands.notesUpdate(...args);
    });
    await type("sent");
    await tick(600);
    expect(notesUpdate).toHaveBeenCalledOnce();
    await close();
    expect(win.closed).toBe(false);
    land();
    await settle();
    expect(win.closed).toBe(true);
    expect(notesUpdate).toHaveBeenCalledOnce();
  });

  it("everything saved: closes at once", async () => {
    const { notesUpdate } = await setUp();
    await type("saved by itself");
    await tick(600);
    await settle();
    expect(notesUpdate).toHaveBeenCalledOnce();
    await close();
    expect(win.closed).toBe(true);
    expect(notesUpdate).toHaveBeenCalledOnce();
  });

  it("a save that fails keeps the window and the text, and asks; Discard closes without it", async () => {
    const { notesUpdate, cancelQuit } = await setUp(failed);
    await type("last words");
    await close();
    expect(win.closed).toBe(false);
    expect(question()).not.toBeNull();
    await answer("Keep Editing");
    expect(question()).toBeNull();
    expect(win.closed).toBe(false);
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(box().el).toHaveTextContent("last words");
    expect(screen.getByText(/couldn’t be saved/)).toBeInTheDocument();
    await close();
    expect(notesUpdate).toHaveBeenCalledTimes(2);
    await answer("Discard Changes");
    expect(win.closed).toBe(true);
    expect(notesUpdate).toHaveBeenCalledTimes(2);
  });

  it("a save that never ends can't hold the window: it asks after 5 seconds", async () => {
    await setUp(() => new Promise(() => undefined));
    await type("last words");
    await close();
    await tick(4_900);
    expect(question()).toBeNull();
    await tick(200);
    expect(question()).not.toBeNull();
    await answer("Discard Changes");
    expect(win.closed).toBe(true);
  });

  it("a slow save that lands while it asks closes the window", async () => {
    let land: () => void = () => undefined;
    await setUp(async (...args) => {
      await new Promise<void>((resolve) => {
        land = resolve;
      });
      return commands.notesUpdate(...args);
    });
    await type("last words");
    await close();
    await tick(5_100);
    expect(question()).not.toBeNull();
    land();
    await settle();
    expect(win.closed).toBe(true);
  });

  it("an edit that can never land is told, not closed over", async () => {
    const { cancelQuit } = await setUp(() =>
      Promise.resolve({ status: "error", error: { kind: "Conflict", message: "layout" } }),
    );
    await type("last words");
    await close();
    expect(win.closed).toBe(false);
    expect(question()).toBeNull();
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(toast.getVisible().map((t) => t.kind)).toContain("error");
    // Nothing is left to lose: the next close goes through.
    await close();
    expect(win.closed).toBe(true);
  });

  it.each(["zzverbs", "bio"])("saves a tag still being typed (%s)", async (tag) => {
    const { notesUpdate } = await setUp();
    await typeTag(tag);
    expect(tagField()).toHaveValue(tag);
    await close();
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(notesUpdate.mock.calls[0]?.[0].tags).toContain(tag);
    expect(win.closed).toBe(true);
  });
});

// The last save lands about when people close or quit, so nothing may be dropped then: a request
// that comes while the shell drops the listener is held and reaches nobody (test-window.ts).
describe("Browse in its own window", { timeout: 30_000 }, () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "?window=browse");
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("reveals bug: a close just as the autosave lands is not swallowed", async () => {
    const { notesUpdate, cancelQuit } = await setUp();
    let dropped: () => void = () => undefined;
    win.dropping = new Promise((resolve) => {
      dropped = resolve;
    });
    await type("last words");
    await tick(600);
    await settle();
    expect(notesUpdate).toHaveBeenCalledOnce();
    await close();
    dropped();
    await settle();
    expect(win.closed).toBe(true);
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("holds the close once, not once per burst of typing, and still saves the last words", async () => {
    const { notesUpdate } = await setUp();
    for (const text of ["one", "two", "three"]) {
      await type(text);
      await tick(600);
      await settle();
    }
    expect(win.registered).toBe(1);
    await type("last words");
    await close();
    expect(notesUpdate.mock.lastCall?.[0].fields[0]).toBe("last words");
    expect(win.closed).toBe(true);
  });

  it("only looked at: closes at once", async () => {
    const { cancelQuit } = await setUp();
    expect(win.registered).toBe(1);
    await close();
    expect(win.closed).toBe(true);
    expect(question()).toBeNull();
    expect(cancelQuit).not.toHaveBeenCalled();
  });
});

describe("closing while the note is read again after an op", { timeout: 30_000 }, () => {
  it("saves the tag being typed on the fresh form, then closes", async () => {
    let reads: (() => void)[] | null = null;
    const get = commands.notesGet;
    vi.spyOn(commands, "notesGet").mockImplementation(async (...args) => {
      const held = reads;
      if (held) await new Promise<void>((resolve) => held.push(resolve));
      return get(...args);
    });
    let land: () => void = () => undefined;
    const mark = commands.browserToggleMark;
    vi.spyOn(commands, "browserToggleMark").mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => {
        land = resolve;
      });
      return mark(...args);
    });
    const { notesUpdate, cancelQuit } = await setUp();
    fireEvent.keyDown(screen.getByRole("grid", { name: "Notes" }), {
      key: "K",
      ctrlKey: true,
      shiftKey: true,
    });
    await settle();
    await typeTag("zzver");
    reads = [];
    land();
    await settle();
    expect(reads.length).toBeGreaterThan(0);
    await close();
    expect(win.closed).toBe(false);
    expect(question()).toBeNull();
    for (let i = 0; i < 10; i++) {
      reads.shift()?.();
      await settle();
    }
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(notesUpdate.mock.calls[0]?.[0].tags).toContain("zzver");
    expect(question()).toBeNull();
    expect(win.closed).toBe(true);
    expect(cancelQuit).not.toHaveBeenCalled();
  });
});

describe("other ways out of the note", { timeout: 30_000 }, () => {
  it("another screen: goes once the edit is saved", async () => {
    const { notesUpdate } = await setUp();
    await type("last words");
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    await settle();
    expect(notesUpdate.mock.calls[0]?.[0].fields[0]).toBe("last words");
    expect(go).toHaveBeenCalledOnce();
    // The page is still here: what is typed next is guarded again.
    await type("more words");
    await close();
    expect(notesUpdate).toHaveBeenCalledTimes(2);
    expect(win.closed).toBe(true);
  });

  it("another screen: asks when the save fails", async () => {
    await setUp(failed);
    await type("last words");
    const go = vi.fn();
    act(() => {
      leaving(go);
    });
    await settle();
    expect(go).not.toHaveBeenCalled();
    await answer("Discard Changes");
    expect(go).toHaveBeenCalledOnce();
  });

  it("an operation saves the tag being typed before it runs; the autosave timer doesn't", async () => {
    const { notesUpdate } = await setUp();
    await typeTag("one ");
    await typeTag("zzver");
    await tick(2_000);
    await settle();
    expect(notesUpdate).toHaveBeenCalledOnce();
    expect(notesUpdate.mock.lastCall?.[0].tags).toContain("one");
    expect(notesUpdate.mock.lastCall?.[0].tags).not.toContain("zzver");
    expect(tagField()).toHaveValue("zzver");
    await act(async () => {
      const saved = saveOpenEditors();
      await vi.advanceTimersByTimeAsync(0);
      expect(await saved).toBe("saved");
    });
    expect(notesUpdate.mock.lastCall?.[0].tags).toContain("zzver");
    expect(tagField()).toHaveValue("");
  });
});
