/**
 * The Undo menu after another collection was opened: read again once this window is on the new one,
 * not at the shell's event, whose listeners run in any order (RECOVERY-SEAMS-r3).
 */
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { commands } from "../ipc/bindings";
import { nextCollection } from "../ipc/collection-epoch";
import { installMockIpc } from "../ipc/mock/install";
import { UndoMenuLabels } from "./UndoMenuLabels";

afterEach(async () => {
  cleanup();
  // Its listeners go through the mock, too.
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.restoreAllMocks();
  clearMocks();
});

it("reads the status again", async () => {
  mockWindows("main");
  installMockIpc("?dataset=typical");
  const read = vi.spyOn(commands, "collectionUndoStatus");
  render(<UndoMenuLabels />);
  // Its listeners register on demand.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  const before = read.mock.calls.length;
  act(nextCollection);
  await waitFor(() => {
    expect(read).toHaveBeenCalledTimes(before + 1);
  });
});
