/**
 * UNDO-MENU-LABEL: the main window keeps Edit › Undo / Redo naming the change. It re-reads the
 * undo status after every op (its own window's too), hands the texts to the native menu bar only
 * when they change, and the Windows ••• menu draws them from the same store.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UndoStatus } from "../ipc/bindings";
import { renderThemed } from "../design/testing";
import { createCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { UndoMenuLabels } from "./UndoMenuLabels";
import { CommandBusContext } from "./useActionHandlers";
import { type UndoLabelsApi, setUndoMenuLabels } from "./undo-menu-store";

function fakeApi(first: UndoStatus | null) {
  let status = first;
  let stale: () => void = () => undefined;
  const setNativeLabels = vi.fn<(undo: string, redo: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const undoStatus = vi.fn(() => Promise.resolve(status));
  const api: UndoLabelsApi = {
    undoStatus,
    setNativeLabels,
    listen: (fn) => {
      stale = fn;
      return Promise.resolve(() => {
        stale = () => undefined;
      });
    },
  };
  return {
    api,
    setNativeLabels,
    undoStatus,
    /** An op landed (any window): the status is now `next`. */
    op(next: UndoStatus | null) {
      status = next;
      act(() => {
        stale();
      });
    },
  };
}

afterEach(() => {
  setUndoMenuLabels({ undo: null, redo: null });
});

describe("UndoMenuLabels (UNDO-MENU-LABEL)", () => {
  it("names the last change in the native menu on mount and after each op", async () => {
    const fake = fakeApi({ undo: "answerCard", redo: null });
    render(<UndoMenuLabels api={fake.api} />);
    await waitFor(() => {
      expect(fake.setNativeLabels).toHaveBeenLastCalledWith("Undo Answer Card", "Redo");
    });
    fake.op({ undo: "bury", redo: "answerCard" });
    await waitFor(() => {
      expect(fake.setNativeLabels).toHaveBeenLastCalledWith("Undo Bury", "Redo Answer Card");
    });
    fake.op({ undo: null, redo: null });
    await waitFor(() => {
      expect(fake.setNativeLabels).toHaveBeenLastCalledWith("Undo", "Redo");
    });
  });

  it("sends the menu only what changed: the same status is not sent again", async () => {
    const fake = fakeApi({ undo: "bury", redo: null });
    render(<UndoMenuLabels api={fake.api} />);
    await waitFor(() => {
      expect(fake.setNativeLabels).toHaveBeenCalledTimes(1);
    });
    fake.op({ undo: "bury", redo: null });
    await waitFor(() => {
      expect(fake.undoStatus).toHaveBeenCalledTimes(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fake.setNativeLabels).toHaveBeenCalledTimes(1);
  });

  it("shows the plain titles when the status can't be read", async () => {
    const fake = fakeApi(null);
    fake.undoStatus.mockImplementation(() => Promise.reject(new Error("no collection")));
    render(<UndoMenuLabels api={fake.api} />);
    await waitFor(() => {
      expect(fake.setNativeLabels).toHaveBeenLastCalledWith("Undo", "Redo");
    });
  });

  it("names the change in the Windows ••• menu", async () => {
    const fake = fakeApi({ undo: "bury", redo: null });
    const user = userEvent.setup();
    renderThemed(
      <CommandBusContext value={createCommandBus()}>
        <AppFrame
          platform="win"
          tauri={false}
          screens={{}}
          storage={null}
          mounts={{ undoLabels: { api: { ...fake.api, setNativeLabels: undefined } } }}
        />
      </CommandBusContext>,
      { platform: "win" },
    );
    await waitFor(() => {
      expect(fake.undoStatus).toHaveBeenCalled();
    });
    await user.click(screen.getByRole("button", { name: "Menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(await screen.findByRole("menuitem", { name: /Undo Bury/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Redo/ })).toHaveTextContent(/^Redo(?! Bury)/);
  });
});
