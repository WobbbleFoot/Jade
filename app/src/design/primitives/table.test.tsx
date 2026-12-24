/**
 * Table (P10.05): grid semantics, virtualisation with 200k rows, Finder-style multi-selection
 * with mouse and keyboard, sorting, column reorder/resize (keyboard and pointer), lazy rows,
 * context menus and the empty state.
 */
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import {
  EmptyState,
  MenuItem,
  type RowKey,
  Table,
  type TableColumn,
  type TableProps,
  type TableSort,
} from ".";
import { renderThemed } from "../testing";

interface Note {
  id: number;
  front: string;
  due: number;
}

const COLUMNS: TableColumn<Note>[] = [
  { id: "front", header: "Sort Field", cell: (n) => n.front, width: 200, sortable: true },
  { id: "due", header: "Due", cell: (n) => n.due, width: 80, align: "end", sortable: true },
  { id: "id", header: "ID", cell: (n) => n.id, width: 60 },
];

const note = (index: number): Note => ({
  id: index + 1,
  front: `Card ${String(index)}`,
  due: index,
});

function Example(props: Partial<TableProps<Note>> & { count?: number }) {
  const { count = 50, ...rest } = props;
  const [selection, setSelection] = useState<ReadonlySet<RowKey>>(new Set());
  return (
    <Table<Note>
      label="Cards"
      columns={COLUMNS}
      rowCount={count}
      getRow={note}
      getRowKey={(i) => i + 1}
      selection={selection}
      onSelectionChange={setSelection}
      {...rest}
    />
  );
}

/** A Table whose cursor the owner holds; `moveCursor` is the owner moving it (an outside change). */
let moveCursor: (index: number) => void = () => undefined;
function Controlled(props: Partial<TableProps<Note>> & { count?: number; initial?: number }) {
  const { initial = -1, onActiveIndexChange, ...rest } = props;
  const [active, setActive] = useState(initial);
  useEffect(() => {
    moveCursor = setActive;
  }, []);
  return (
    <Example
      activeIndex={active}
      onActiveIndexChange={(index) => {
        onActiveIndexChange?.(index);
        setActive(index);
      }}
      {...rest}
    />
  );
}

// `hidden`: an open (modal) context menu hides the grid from the a11y tree.
const grid = () => screen.getByRole("grid", { name: "Cards", hidden: true });
const row = (index: number) => {
  const element = grid().querySelector(`[data-row-index="${String(index)}"]`);
  if (!element) throw new Error(`row ${String(index)} not rendered`);
  return element as HTMLElement;
};
const selectedIndices = () =>
  [...grid().querySelectorAll('[role="row"][aria-selected="true"]')].map((r) =>
    Number(r.getAttribute("data-row-index")),
  );

describe("Table", () => {
  it("renders a labelled multiselect grid with a header row and only a window of rows", () => {
    renderThemed(<Example count={200_000} />);
    const table = grid();
    expect(table).toHaveAttribute("aria-multiselectable", "true");
    expect(table).toHaveAttribute("aria-rowcount", "200001");
    expect(table).toHaveAttribute("aria-colcount", "3");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["Sort Field", "Due", "ID"]);
    expect(headers[0]).toHaveAttribute("aria-sort", "none");
    expect(headers[2]).not.toHaveAttribute("aria-sort");
    // Header row + a fallback window (20 rows) + overscan, not 200k.
    const rows = within(table).getAllByRole("row");
    expect(rows.length).toBeLessThan(40);
    expect(row(0)).toHaveAttribute("aria-rowindex", "2");
    expect(
      within(row(3))
        .getAllByRole("gridcell")
        .map((c) => c.textContent),
    ).toEqual(["Card 3", "3", "4"]);
  });

  it("selects with click, Mod+click and Shift+click (Finder rules)", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />);
    await user.click(row(2));
    expect(selectedIndices()).toEqual([2]);
    await user.keyboard("{Shift>}");
    await user.click(row(5));
    await user.keyboard("{/Shift}");
    expect(selectedIndices()).toEqual([2, 3, 4, 5]);
    // Linux/Windows: Ctrl toggles.
    await user.keyboard("{Control>}");
    await user.click(row(3));
    await user.click(row(8));
    await user.keyboard("{/Control}");
    expect(selectedIndices()).toEqual([2, 4, 5, 8]);
    await user.click(row(0));
    expect(selectedIndices()).toEqual([0]);
  });

  it("uses ⌘ (not Ctrl) to toggle on macOS", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />, { platform: "mac" });
    await user.click(row(1));
    await user.keyboard("{Meta>}");
    await user.click(row(4));
    await user.keyboard("{/Meta}");
    expect(selectedIndices()).toEqual([1, 4]);
  });

  it("moves and extends the selection with the keyboard; Mod+A, Space, Enter", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    const onActiveIndexChange = vi.fn();
    renderThemed(
      <Example count={20} onActivate={onActivate} onActiveIndexChange={onActiveIndexChange} />,
    );
    await user.tab(); // the grid comes before its header buttons
    expect(grid()).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(selectedIndices()).toEqual([1]);
    expect(grid()).toHaveAttribute("aria-activedescendant", row(1).id);
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    expect(selectedIndices()).toEqual([1, 2, 3]);
    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(selectedIndices()).toEqual([1, 2]);
    await user.keyboard("{Home}");
    expect(selectedIndices()).toEqual([0]);
    await user.keyboard("{End}");
    expect(grid().getAttribute("aria-activedescendant")).toBe(row(19).id);
    expect(selectedIndices()).toEqual([19]);
    await user.keyboard("{Control>}a{/Control}");
    expect(grid()).toHaveAttribute("aria-rowcount", "21");
    expect(selectedIndices().length).toBe(
      grid().querySelectorAll('[role="row"][data-row-index]').length,
    );
    await user.keyboard("{Home} ");
    expect(selectedIndices()).toEqual([]);
    await user.keyboard(" ");
    expect(selectedIndices()).toEqual([0]);
    await user.keyboard("{Enter}");
    expect(onActivate).toHaveBeenCalledWith(0);
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(0);
    await user.dblClick(row(4));
    expect(onActivate).toHaveBeenLastCalledWith(4);
  });

  it("selects all 200k keys with Mod+A", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    renderThemed(<Example count={200_000} onSelectionChange={onSelectionChange} />);
    act(() => {
      grid().focus();
    });
    await user.keyboard("{Control>}a{/Control}");
    const selection = onSelectionChange.mock.lastCall?.[0] as ReadonlySet<RowKey>;
    expect(selection.size).toBe(200_000);
  });

  // The owner's shortcuts (the Browser's Add Tags and Remove Tags) use A with more modifiers.
  it.each([
    ["Mod+Shift+A", { key: "A", shiftKey: true }],
    ["Mod+Alt+A", { key: "a", altKey: true }],
    ["Mod+Alt+Shift+A", { key: "A", altKey: true, shiftKey: true }],
  ])("leaves %s to the owner: selection unchanged, default not prevented", async (_name, init) => {
    const user = userEvent.setup();
    renderThemed(<Example count={10} />);
    await user.click(row(2));
    const notPrevented = fireEvent.keyDown(grid(), { code: "KeyA", ctrlKey: true, ...init });
    expect(selectedIndices()).toEqual([2]);
    expect(notPrevented).toBe(true);
  });

  // Browse, after a click into the inspector: which cards will the next action change?
  it("a selected row without focus has its own tint and a bar, never a stripe's grey fill", async () => {
    const user = userEvent.setup();
    renderThemed(<Example count={10} />);
    await user.click(row(2));
    expect(row(2)).toHaveAttribute("aria-selected", "true");
    expect(row(2)).toHaveClass(
      "aria-selected:bg-accent-text/18",
      "aria-selected:before:bg-accent-text",
      "aria-selected:before:w-0.75",
    );
    expect(row(2).className).not.toMatch(/(^| )aria-selected:bg-fill-/);
  });

  it("sorts from the header and cycles the direction", async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    function Sorted() {
      const [sort, setSort] = useState<TableSort | null>(null);
      return (
        <Example
          sort={sort}
          onSortChange={(next) => {
            onSortChange(next);
            setSort(next);
          }}
        />
      );
    }
    renderThemed(<Sorted />);
    await user.click(screen.getByRole("button", { name: "Due" }));
    expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "due", direction: "ascending" });
    expect(screen.getAllByRole("columnheader")[1]).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: "Due" }));
    expect(screen.getAllByRole("columnheader")[1]).toHaveAttribute("aria-sort", "descending");
    // Not sortable: no change.
    await user.click(screen.getByRole("button", { name: "ID" }));
    expect(onSortChange).toHaveBeenCalledTimes(2);
  });

  it("moves between headers with arrows, reorders with Alt and resizes with Shift", async () => {
    const user = userEvent.setup();
    const onColumnOrderChange = vi.fn();
    const onColumnWidthsChange = vi.fn();
    renderThemed(
      <Example
        onColumnOrderChange={onColumnOrderChange}
        onColumnWidthsChange={onColumnWidthsChange}
      />,
    );
    const front = screen.getByRole("button", { name: "Sort Field" });
    expect(front).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "Due" })).toHaveAttribute("tabindex", "-1");
    act(() => {
      front.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Due" })).toHaveFocus();
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(["due", "front", "id"]);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Due",
      "Sort Field",
      "ID",
    ]);
    expect(screen.getByRole("button", { name: "Due" })).toHaveFocus();
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ due: 96 });
    expect(screen.getAllByRole("columnheader")[0]).toHaveStyle({ width: "96px" });
    expect(within(row(0)).getAllByRole("gridcell")[0]).toHaveStyle({ width: "96px" });
  });

  it("reorders by dragging a header and resizes by dragging its edge", () => {
    const onColumnOrderChange = vi.fn();
    renderThemed(<Example onColumnOrderChange={onColumnOrderChange} />);
    const headers = screen.getAllByRole("columnheader");
    // jsdom has no layout: give the header cells their widths (200, 80, 60).
    const lefts = [0, 200, 280];
    headers.forEach((header, i) => {
      header.getBoundingClientRect = () =>
        ({ left: lefts[i], width: [200, 80, 60][i] ?? 0 }) as DOMRect;
    });
    const id = screen.getByRole("button", { name: "ID" });
    fireEvent.pointerDown(id, { button: 0, clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 50 });
    expect(headers[0]).toHaveAttribute("data-drop", "before");
    expect(headers[2]).toHaveAttribute("data-dragging");
    fireEvent.pointerUp(window);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(["id", "front", "due"]);
    // The drop's click doesn't sort.
    fireEvent.click(id);
    expect(screen.getAllByRole("columnheader")[0]).not.toHaveAttribute("aria-sort");

    const handle = screen.getAllByRole("columnheader")[1]?.querySelector("[data-resize-handle]");
    if (!(handle instanceof HTMLElement)) throw new Error("no resize handle");
    handle.setPointerCapture = () => undefined;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 3, clientX: 200 });
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 260 });
    fireEvent.pointerUp(handle, { pointerId: 3 });
    expect(screen.getAllByRole("columnheader")[1]).toHaveStyle({ width: "260px" });
    // Clamped to the minimum width.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 4, clientX: 200 });
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: -500 });
    expect(screen.getAllByRole("columnheader")[1]).toHaveStyle({ width: "48px" });
  });

  it.each(["click", "Enter", "Space"])(
    "the first %s on a header after a column drag sorts (LIST-CLICKS, finding 64)",
    async (how) => {
      const user = userEvent.setup();
      renderThemed(<Example />);
      const front = screen.getByRole("button", { name: "Sort Field" });
      fireEvent.pointerDown(front, { button: 0, clientX: 0 });
      fireEvent.pointerMove(window, { clientX: 50 });
      // Released over another header: the browser sends no click to either one.
      fireEvent.pointerUp(window);
      const sort = () => front.closest('[role="columnheader"]')?.getAttribute("aria-sort");
      const before = sort();
      if (how === "click") await user.click(front);
      else {
        act(() => {
          front.focus();
        });
        await user.keyboard(how === "Enter" ? "{Enter}" : " ");
      }
      expect(sort()).not.toBe(before);
    },
  );

  it("shows placeholders for rows that are still loading and reports the visible range", () => {
    const onVisibleRangeChange = vi.fn();
    renderThemed(
      <Example
        count={1000}
        getRow={(i) => (i < 3 ? note(i) : undefined)}
        onVisibleRangeChange={onVisibleRangeChange}
      />,
    );
    expect(row(2)).not.toHaveAttribute("aria-busy");
    expect(row(3)).toHaveAttribute("aria-busy", "true");
    expect(onVisibleRangeChange).toHaveBeenCalledWith({ start: 0, end: 28 });
  });

  it("selects the right-clicked row before opening the row menu; the header has its own", async () => {
    const user = userEvent.setup();
    const seen: number[] = [];
    renderThemed(
      <Example
        contextMenu={(selection) => {
          seen.push(selection.size);
          return <MenuItem>{`Suspend ${String(selection.size)}`}</MenuItem>;
        }}
        headerContextMenu={<MenuItem>Columns…</MenuItem>}
      />,
    );
    await user.click(row(1));
    await user.pointer({ keys: "[MouseRight]", target: row(6) });
    expect(selectedIndices()).toEqual([6]);
    expect(await screen.findByRole("menuitem", { name: "Suspend 1" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.pointer({
      keys: "[MouseRight]",
      target: screen.getAllByRole("columnheader")[0] as Element,
    });
    expect(await screen.findByRole("menuitem", { name: "Columns…" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Suspend/ })).toBeNull();
  });

  it("shows the empty state when there are no rows", () => {
    renderThemed(
      <Example count={0} emptyState={<EmptyState title="No cards match" size="inline" />} />,
    );
    expect(screen.getByRole("heading", { name: "No cards match" })).toBeInTheDocument();
    expect(grid()).toHaveAttribute("aria-rowcount", "1");
    // A grid may only own rows (axe aria-required-children): the empty state sits in a full-width
    // cell of its own rowgroup.
    const cell = screen.getByRole("gridcell");
    expect(cell).toContainElement(screen.getByRole("heading", { name: "No cards match" }));
    expect(cell).toHaveAttribute("aria-colspan", "3");
  });

  it("T1: a controlled cursor shows the owner's row and only reports the user's moves", async () => {
    const user = userEvent.setup();
    const onActiveIndexChange = vi.fn();
    renderThemed(<Example count={20} activeIndex={5} onActiveIndexChange={onActiveIndexChange} />);
    expect(row(5)).toHaveAttribute("data-active");
    expect(grid()).toHaveAttribute("aria-activedescendant", row(5).id);
    act(() => {
      grid().focus();
    });
    await user.keyboard("{ArrowDown}");
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(6);
    // The owner did not move it: the cursor stays where the owner holds it.
    expect(row(5)).toHaveAttribute("data-active");
    expect(row(6)).not.toHaveAttribute("data-active");
    await user.click(row(9));
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(9);
    expect(grid()).toHaveAttribute("aria-activedescendant", row(5).id);
  });

  it("T2: an outside cursor change resets the Shift anchor (none for -1)", async () => {
    const user = userEvent.setup();
    renderThemed(<Controlled count={20} />);
    await user.click(row(2));
    act(() => {
      moveCursor(7);
    });
    expect(row(7)).toHaveAttribute("data-active");
    await user.keyboard("{Shift>}");
    await user.click(row(9));
    await user.keyboard("{/Shift}");
    expect(selectedIndices()).toEqual([7, 8, 9]);
    act(() => {
      moveCursor(-1);
    });
    expect(grid().querySelector("[data-active]")).toBeNull();
    expect(grid()).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{Shift>}");
    await user.click(row(4));
    await user.keyboard("{/Shift}");
    expect(selectedIndices()).toEqual([4]);
    // The user's own moves are not outside changes: the anchor stays on row 2 throughout.
    await user.click(row(2));
    await user.keyboard("{Shift>}");
    await user.click(row(5));
    await user.keyboard("{ArrowDown}{/Shift}");
    expect(selectedIndices()).toEqual([2, 3, 4, 5, 6]);
  });

  it("without a cursor an arrow key starts at the first row in view", () => {
    const onActiveIndexChange = vi.fn();
    renderThemed(<Controlled count={1000} onActiveIndexChange={onActiveIndexChange} />);
    const table = screen.getByRole("grid");
    table.scrollTop = 300 * 44;
    fireEvent.keyDown(table, { key: "ArrowDown" });
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(300);
    act(() => {
      moveCursor(-1);
    });
    table.scrollTop = 300 * 44 + 10;
    fireEvent.keyDown(table, { key: "ArrowUp" });
    expect(onActiveIndexChange).toHaveBeenLastCalledWith(301);
  });

  it("T3: an outside cursor change scrolls its row into view; the first render does not", () => {
    renderThemed(<Controlled count={1000} initial={300} />);
    const table = grid();
    // jsdom has no layout: a 440 px viewport (10 rows of the 44 px fallback, no header height).
    Object.defineProperty(table, "clientHeight", { configurable: true, value: 440 });
    expect(table.scrollTop).toBe(0);
    act(() => {
      moveCursor(100);
    });
    expect(table.scrollTop).toBe(101 * 44 - 440);
    act(() => {
      moveCursor(2);
    });
    expect(table.scrollTop).toBe(2 * 44);
  });

  it("sets rows in `reading` at regular density and in `ui` at compact; the header is `ui` semibold", () => {
    const regular = renderThemed(<Example />);
    expect(grid()).toHaveClass("text-reading");
    expect(grid()).not.toHaveClass("text-ui");
    expect(row(0)).toHaveClass("h-(--table-row-regular)");
    const header = grid().querySelector("[data-header]");
    expect(header).toHaveClass("text-ui", "font-semibold", "text-label-2");
    regular.unmount();

    renderThemed(<Example density="compact" />);
    expect(grid()).toHaveClass("text-ui");
    expect(grid()).not.toHaveClass("text-reading");
    expect(row(0)).toHaveClass("h-(--table-row-compact)");
  });
});
