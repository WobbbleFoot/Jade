/**
 * Unsaved work in the real Add and Note Types windows (ASK-BEFORE-LOSING) against what starts a
 * screen again or refreshes it (FRESH-SCREENS): another collection drops the draft, and with it a
 * quit that waited for its question; a change to the collection leaves the draft alone.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/core";
import { toast } from "../design/primitives/toast-store";
import { renderThemed } from "../design/testing";
import { AddWindow } from "../features/add/AddWindow";
import { NotetypesManager } from "../features/notetypes/NotetypesManager";
import { commands, type OpChanges, type OpChangesEvent, type WindowKind } from "../ipc/bindings";
import { NO_CHANGES } from "../ipc/mock/base";
import { installMockIpc } from "../ipc/mock/install";
import {
  applyProfileSwitch,
  createQueryClient,
  IpcQueryProvider,
  OWN_OPS_MS,
  useOpApplied,
} from "../ipc/queries";
import { wouldLose } from "../platform/leave";
import { type FakeWindow, fakeWindow } from "../platform/test-window";
import { SecondaryWindow } from "./SecondaryWindow";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/window")>()),
  getCurrentWindow: () => win.api,
}));

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  win = fakeWindow();
});
afterEach(async () => {
  toast.dismiss();
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  vi.restoreAllMocks();
});

let heard = 0;
function Heard() {
  useOpApplied(() => {
    heard += 1;
  });
  return null;
}
const addField = () =>
  screen.findByRole<HTMLElement & { editor?: Editor }>(
    "textbox",
    { name: "Back" },
    { timeout: 10_000 },
  );
const typeField = () =>
  screen.findByRole("textbox", { name: /^Field name: Front/ }, { timeout: 10_000 });

const WINDOWS = [
  {
    kind: "add",
    label: "add",
    page: <AddWindow />,
    field: addField,
    type: async () => {
      const { editor } = await addField();
      await act(async () => {
        editor?.chain().focus().selectAll().insertContent("the house").run();
        await Promise.resolve();
      });
    },
    draft: async () => {
      expect(await addField()).toHaveTextContent("the house");
    },
    fresh: async () => {
      expect(await addField()).toHaveTextContent("");
      expect(await addField()).not.toHaveTextContent("the house");
    },
  },
  {
    kind: "noteTypes",
    label: "note-types",
    page: <NotetypesManager />,
    field: typeField,
    type: async () => {
      await userEvent.type(await typeField(), "2");
    },
    draft: async () => {
      expect(await typeField()).toHaveValue("Front2");
    },
    fresh: async () => {
      expect(await typeField()).toHaveValue("Front");
    },
  },
] satisfies { kind: WindowKind; [key: string]: unknown }[];

describe.each(WINDOWS)("the $kind window with a draft", { timeout: 30_000 }, (w) => {
  const open = async () => {
    mockWindows(w.label);
    installMockIpc("?dataset=typical");
    const client = createQueryClient();
    renderThemed(
      <IpcQueryProvider client={client}>
        <Heard />
        <SecondaryWindow kind={w.kind}>{w.page}</SecondaryWindow>
      </IpcQueryProvider>,
    );
    await w.type();
    await waitFor(() => {
      expect(win.listeners).toBe(1);
    });
    return client;
  };

  it("another collection while its question is open drops the quit, once", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const client = await open();
    await act(async () => {
      win.requestClose();
      await Promise.resolve();
    });
    await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    act(() => {
      applyProfileSwitch(client);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
    await w.fresh();
    expect(wouldLose()).toBe(false);
    act(() => {
      win.requestClose();
    });
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
  });

  it("says that the draft went with the closed collection, and nothing where there was none", async () => {
    const client = await open();
    const told = "Your last changes in this window weren’t saved.";
    expect(screen.queryByText(told)).toBeNull();
    act(() => {
      applyProfileSwitch(client);
    });
    await w.fresh();
    expect(screen.getByText(told)).toBeInTheDocument();
    expect(toast.getVisible().map((t) => t.duration)).toEqual([Infinity]);
    act(() => {
      toast.dismiss();
    });
    act(() => {
      applyProfileSwitch(client);
    });
    await w.fresh();
    expect(toast.getVisible()).toEqual([]);
  });

  it.each(["this window", "another window"])("a change made by %s leaves the draft", async (by) => {
    await open();
    const field = await w.field();
    const everything = Object.fromEntries(
      Object.keys(NO_CHANGES).map((key) => [key, true]),
    ) as unknown as OpChanges;
    heard = 0;
    // The listeners load on demand.
    await waitFor(async () => {
      await act(() =>
        emit("op_changes", {
          changes: everything,
          op: "updateNotetype",
          originWindow: by === "this window" ? w.label : "main",
        } satisfies OpChangesEvent),
      );
      expect(heard).toBeGreaterThan(0);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, OWN_OPS_MS * 3));
    });
    await w.draft();
    // The same element: the caret and the undo history of the field are still there.
    expect(await w.field()).toBe(field);
  });
});
