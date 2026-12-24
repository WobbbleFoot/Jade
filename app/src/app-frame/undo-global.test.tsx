/**
 * UNDO-MENU-GLOBAL: Edit › Undo / Redo work on every screen, not only Study. The frame (and every
 * secondary window, Browse included) registers a fallback under the screens' handlers: it saves
 * pending editor work first, undoes the last collection change, refreshes this window's queries
 * and names what it undid. A focused text field keeps its own undo; Study keeps its own handler.
 */
import { act, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ReactNode } from "react";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus } from "../platform";
import { registerBeforeUndo } from "../platform/before-undo";
import { AppFrame } from "./AppFrame";
import type { Route } from "./navigation";
import type { ScreenRegistry } from "./screens";
import { SecondaryWindow } from "./SecondaryWindow";
import { CommandBusContext, useActionHandlers } from "./useActionHandlers";

const OUT = { output: null, op: "bury", changes: { card: true, mtime: true } };

let calls: string[];
let bus: CommandBus;
let editUndo: ReturnType<typeof vi.fn<(action: "undo" | "redo") => boolean>>;

/** The backend: `status` is what `collection_undo_status` answers. */
function backend(status: unknown = { undo: "bury", redo: "bury" }) {
  mockIPC((cmd) => {
    calls.push(cmd);
    if (cmd === "collection_undo_status") return status;
    if (cmd === "collection_undo" || cmd === "collection_redo") return OUT;
    return null;
  });
}

// The undo's code loads on first use. On a busy machine that alone can take longer than `waitFor` waits.
beforeAll(() => import("./collection-undo"));

beforeEach(() => {
  calls = [];
  // jsdom has no execCommand: a field's own undo "does nothing", the worst case for (b).
  editUndo = vi.fn(() => false);
  bus = createCommandBus({ editUndo });
  backend();
  vi.spyOn(toast, "show");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
/** Toasts shown since the test began (the quiet cases expect none). */
const toasts = () => vi.mocked(toast.show).mock.calls.map(([options]) => options.title);

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
  vi.restoreAllMocks();
});

function withProviders(ui: ReactNode, client: QueryClient) {
  return renderThemed(
    <QueryClientProvider client={client}>
      <CommandBusContext value={bus}>{ui}</CommandBusContext>
    </QueryClientProvider>,
  );
}

function frame(client: QueryClient, initialRoute?: Route, screens: ScreenRegistry = {}) {
  return withProviders(
    <AppFrame platform="linux" tauri={false} screens={screens} initialRoute={initialRoute} />,
    client,
  );
}

function spyClient() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  return { client, invalidate };
}

const invalidatedUndoStatus = (invalidate: ReturnType<typeof spyClient>["invalidate"]) =>
  invalidate.mock.calls.some(
    ([filters]) =>
      JSON.stringify(filters?.queryKey) === JSON.stringify(["collection", "undoStatus"]),
  );

describe("Edit › Undo / Redo outside Study (UNDO-MENU-GLOBAL)", () => {
  it("(a) on Today the menu's Undo undoes the collection, refreshes and says what it undid", async () => {
    const { client, invalidate } = spyClient();
    frame(client);
    expect(bus.dispatch("undo", "menu")).toBe(true);
    await waitFor(() => {
      expect(calls).toContain("collection_undo");
    });
    await waitFor(() => {
      expect(invalidatedUndoStatus(invalidate)).toBe(true);
    });
    expect(await screen.findAllByText("Undid Bury")).not.toHaveLength(0);
  });

  it("(a) on the main window's Browse screen the menu's Redo redoes the collection", async () => {
    const { client } = spyClient();
    frame(client, { screen: "browse" });
    bus.dispatch("redo", "menu");
    await waitFor(() => {
      expect(calls).toContain("collection_redo");
    });
    expect(await screen.findAllByText("Redid Bury")).not.toHaveLength(0);
  });

  it("(a) in the Browse window the menu's Undo undoes the collection and refreshes", async () => {
    const { client, invalidate } = spyClient();
    withProviders(
      <SecondaryWindow kind="browse">
        <p>browser</p>
      </SecondaryWindow>,
      client,
    );
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(calls).toContain("collection_undo");
    });
    await waitFor(() => {
      expect(invalidatedUndoStatus(invalidate)).toBe(true);
    });
  });

  it("(b) with focus in a text field, Undo stays the field's and never undoes the collection", async () => {
    const { client } = spyClient();
    withProviders(
      <SecondaryWindow kind="browse">
        <input aria-label="field" />
      </SecondaryWindow>,
      client,
    );
    const input = screen.getByRole("textbox", { name: "field" });
    act(() => {
      input.focus();
    });
    bus.dispatch("undo", "menu");
    bus.dispatch("redo", "keyboard");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editUndo).toHaveBeenCalledWith("undo");
    expect(editUndo).toHaveBeenCalledWith("redo");
    expect(calls).not.toContain("collection_undo");
    expect(calls).not.toContain("collection_redo");
  });

  it("(c) Study keeps its own Undo, even though it mounted before the frame's", async () => {
    const studyUndo = vi.fn();
    function Study() {
      useActionHandlers({ undo: studyUndo });
      return <h1>study screen</h1>;
    }
    const { client } = spyClient();
    frame(client, { screen: "study" }, { study: Study });
    await screen.findByText("study screen");
    bus.dispatch("undo", "menu");
    expect(studyUndo).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).not.toContain("collection_undo");
  });

  it("awaits every registered before-undo hook (the editor's save) before it undoes", async () => {
    let release: () => void = () => undefined;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            calls.push("saveNow:done");
            resolve();
          };
        }),
    );
    const off = registerBeforeUndo(save);
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(save).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).not.toContain("collection_undo");
    release();
    await waitFor(() => {
      expect(calls).toContain("collection_undo");
    });
    expect(calls.indexOf("saveNow:done")).toBeLessThan(calls.indexOf("collection_undo"));
    off();
  });

  it("says when there is nothing to undo", async () => {
    backend({ undo: null, redo: null });
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    expect(await screen.findAllByText("Nothing to undo")).not.toHaveLength(0);
    expect(calls).not.toContain("collection_undo");
  });

  it("says so too when the stack emptied between the status read and the undo", async () => {
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === "collection_undo_status") return { undo: "bury", redo: null };
      if (cmd === "collection_undo") {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- typed command error
        throw { kind: "InvalidInput", message: "nothing to undo" };
      }
      return null;
    });
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    expect(await screen.findAllByText("Nothing to undo")).not.toHaveLength(0);
  });

  // ── Review round 1 ──

  it("r1.1 does nothing in a window that can't undo (no cmds-undo): no IPC, no toast", async () => {
    const { client } = spyClient();
    withProviders(
      <SecondaryWindow kind="settings">
        <p>settings</p>
      </SecondaryWindow>,
      client,
    );
    expect(bus.dispatch("undo", "menu")).toBe(false);
    expect(bus.dispatch("redo", "menu")).toBe(false);
    await settle();
    expect(calls).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it("r1.1 a rejection that is no AppError stays quiet (no sentence for an unknown kind)", async () => {
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === "collection_undo_status") return { undo: "bury", redo: null };
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a bare string, not an AppError
      if (cmd === "collection_undo") throw "the backend went away";
      return null;
    });
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(calls).toContain("collection_undo");
    });
    await settle();
    expect(toasts()).toEqual([]);
  });

  /** A backend whose core refuses (Conflict) when `refuseOp` matches the top entry. */
  function refusingBackend(top: string) {
    const seen: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push(cmd);
      if (cmd === "collection_undo_status") return { undo: top, redo: top };
      if (cmd === "collection_undo" || cmd === "collection_redo") {
        seen.push({ cmd, args });
        const refuse = (args as { refuseOp?: string | null } | undefined)?.refuseOp;
        if (refuse === top)
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- the IPC error is a plain AppError object
          throw {
            kind: "Conflict",
            message: "undo refused for this op",
            details: { reason: "refusedOp" },
          };
        return OUT;
      }
      return null;
    });
    return seen;
  }

  it("r2 (a) the Browse window says answers are undone from the main window, and undoes nothing", async () => {
    refusingBackend("answerCard");
    const { client } = spyClient();
    withProviders(
      <SecondaryWindow kind="browse">
        <p>browser</p>
      </SecondaryWindow>,
      client,
    );
    bus.dispatch("undo", "menu");
    bus.dispatch("redo", "menu");
    await waitFor(() => {
      expect(toasts()).toEqual([
        "Answers are undone from the main window.",
        "Answers are undone from the main window.",
      ]);
    });
    expect(toasts().some((title) => title.startsWith("Undid"))).toBe(false);
  });

  it("r2 (b) a Conflict that is not a refusal shows the normal failure toast in a secondary window", async () => {
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === "collection_undo_status") return { undo: "bury", redo: null };
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the IPC error is a plain AppError object
      if (cmd === "collection_undo") throw { kind: "Conflict", message: "stale" };
      return null;
    });
    const { client } = spyClient();
    withProviders(
      <SecondaryWindow kind="browse">
        <p>browser</p>
      </SecondaryWindow>,
      client,
    );
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(toasts()).toHaveLength(1);
    });
    expect(toasts()).not.toContain("Answers are undone from the main window.");
  });

  it("r2 (c) a secondary window always passes refuseOp answerCard, the main window none (atomic guard)", async () => {
    const seen = refusingBackend("bury");
    const { client } = spyClient();
    const secondary = withProviders(
      <SecondaryWindow kind="browse">
        <p>browser</p>
      </SecondaryWindow>,
      client,
    );
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]?.args).toMatchObject({ refuseOp: "answerCard" });
    secondary.unmount();
    frame(client);
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(seen).toHaveLength(2);
    });
    expect((seen[1]?.args as { refuseOp?: unknown }).refuseOp ?? null).toBeNull();
  });

  it("r1.2 the main window still undoes an answer outside Study", async () => {
    backend({ undo: "answerCard", redo: null });
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    await waitFor(() => {
      expect(calls).toContain("collection_undo");
    });
  });

  it("r1.3 does not undo while a dialog is open (Rename Deck)", async () => {
    function Decks() {
      return (
        <div role="dialog" aria-label="Rename Deck">
          <p>rename</p>
        </div>
      );
    }
    const { client } = spyClient();
    frame(client, { screen: "decks" }, { decks: Decks });
    await screen.findByRole("dialog", { name: "Rename Deck" });
    bus.dispatch("undo", "menu");
    bus.dispatch("redo", "keyboard");
    await settle();
    expect(calls).not.toContain("collection_undo");
    expect(calls).not.toContain("collection_redo");
  });

  it("r1.3 does not undo while an alert dialog is open", async () => {
    function Decks() {
      return <div role="alertdialog" aria-label="Delete Deck" />;
    }
    const { client } = spyClient();
    frame(client, { screen: "decks" }, { decks: Decks });
    await screen.findByRole("alertdialog");
    bus.dispatch("undo", "menu");
    await settle();
    expect(calls).not.toContain("collection_undo");
  });

  it("r1.4 a focused frame (a card or preview iframe) keeps the key: no collection undo", async () => {
    const { client } = spyClient();
    withProviders(
      <SecondaryWindow kind="browse">
        <iframe title="preview" />
      </SecondaryWindow>,
      client,
    );
    const frameEl = screen.getByTitle("preview");
    act(() => {
      frameEl.focus();
    });
    expect(document.activeElement).toBe(frameEl);
    bus.dispatch("undo", "menu");
    await settle();
    expect(calls).not.toContain("collection_undo");
  });

  it("r1.5 with no collection open (profile screen) Undo stays quiet", async () => {
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === "collection_undo_status" || cmd === "collection_undo") {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- typed command error
        throw { kind: "NotFound", message: "no collection is open" };
      }
      return null;
    });
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    bus.dispatch("redo", "menu");
    await waitFor(() => {
      expect(calls).toContain("collection_undo_status");
    });
    await settle();
    expect(calls).not.toContain("collection_undo");
    expect(toasts()).toEqual([]);
  });

  it("undoes nothing when the editor's save failed, and says nothing was changed", async () => {
    const off = registerBeforeUndo(() => Promise.reject(new Error("save failed")));
    const { client } = spyClient();
    frame(client);
    bus.dispatch("undo", "menu");
    bus.dispatch("redo", "menu");
    expect(
      await screen.findAllByText("That change couldn’t be made. Nothing was changed."),
    ).not.toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).not.toContain("collection_undo");
    expect(calls).not.toContain("collection_redo");
    off();
  });
});
