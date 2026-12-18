/**
 * REPOSITION-NOTES-ORDER: in notes mode, Reposition gets the selected notes' cards in table
 * order (note by note, each note's cards by id), as Anki's `card_ids_of_notes`
 * (rslib/src/storage/card/mod.rs:516-526). A `nid:` search returned them in database order.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type OpOutput } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { ACTIONS } from "./actions-strings";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";

let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const op = <T,>(output: T) =>
  Promise.resolve({
    status: "ok" as const,
    data: { output, changes: {}, op: "updateCard" } as unknown as OpOutput<T>,
  });

/** Cards of `notes`, note by note in that order, each note's cards by id. */
const cardsInOrder = (notes: number[]) =>
  notes.flatMap((nid) =>
    store.cards
      .filter((c) => c.noteId === nid)
      .map((c) => c.id)
      .sort((a, b) => a - b),
  );

describe("notes-mode Reposition", { timeout: 30_000 }, () => {
  it("passes the selected notes' cards in table order", async () => {
    // The table lists the notes in the reverse of the store's (database) order.
    const tableOrder = [...store.notes.map((n) => n.id)].reverse();
    const schedulerReposition = vi.fn(() => op(2));
    const api: BrowserApi = {
      ...commands,
      browserSearchPage: (_search, mode, _column, _reverse, offset, limit) =>
        mode === "notes"
          ? Promise.resolve({
              status: "ok" as const,
              data: { ids: tableOrder.slice(offset, offset + limit), total: tableOrder.length },
            })
          : commands.browserSearchPage(_search, mode, _column, _reverse, offset, limit),
      schedulerReposition,
    };
    renderThemed(<Browser api={api} />);
    await screen.findByRole("grid", { name: "Cards" });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search cards" }), {
      key: "t",
      code: "KeyT",
      ctrlKey: true,
      altKey: true,
    });
    const grid = await screen.findByRole("grid", { name: "Notes" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2);
    });
    const row = (i: number): HTMLElement => {
      const el = within(grid).getAllByRole("row")[i + 1];
      if (!el) throw new Error(`row ${String(i)} missing`);
      return el;
    };
    const user = userEvent.setup();
    await user.click(row(0));
    await user.keyboard("{Shift>}");
    await user.click(row(1));
    await user.keyboard("{/Shift}");
    await waitFor(() => {
      expect(screen.getAllByText("2 selected").length).toBeGreaterThan(0);
    });

    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: ACTIONS.reposition }));
    const dialog = await screen.findByRole("dialog", { name: ACTIONS.repositionDialog.title });
    await user.click(
      within(dialog).getByRole("button", { name: ACTIONS.repositionDialog.confirm }),
    );

    const expected = cardsInOrder(tableOrder.slice(0, 2));
    expect(expected.length).toBeGreaterThanOrEqual(2);
    await waitFor(() => {
      expect(schedulerReposition).toHaveBeenCalledWith(expected, expect.anything());
    });
  });
});
