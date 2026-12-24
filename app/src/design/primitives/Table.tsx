/**
 * Table (DESIGN_SYSTEM §3, §5.5): a virtualised data grid for very large lists (Browse: 200k
 * rows at 60 fps). Rows are fetched lazily through `getRow(index)` (undefined = still loading,
 * shown as a placeholder), so core can page results over IPC; `onVisibleRangeChange` drives
 * prefetching. Sorting is the caller's (core sorts); the table shows and requests it.
 *
 *   <Table
 *     label={t("browse.table")}
 *     columns={[{ id: "sort", header: t("col.sortField"), cell: (r) => r.sortField, width: 240, sortable: true }]}
 *     rowCount={ids.length}
 *     getRowKey={(i) => ids[i]}
 *     getRow={(i) => cache.get(ids[i])}
 *     selection={selected} onSelectionChange={setSelected}
 *     sort={sort} onSortChange={setSort}
 *     contextMenu={(selection) => <BrowseMenu selection={selection} />}
 *     headerContextMenu={<ColumnChooser />}
 *   />
 *
 * Keyboard (one tab stop for the rows, one for the header):
 *   rows    ↑/↓ PageUp/PageDown Home/End move (Shift extends from the anchor), Mod+A selects all,
 *           Space or Mod+Space toggles the current row, Enter activates (opens) it.
 *   header  ←/→ move between columns, Enter/Space sort, Alt+←/→ move the column,
 *           Shift+←/→ resize it.
 * Mouse: click, Mod+click, Shift+click (Finder rules, `selection.ts`), double-click activates,
 * right-click selects the row first, drag headers to reorder, drag their edges to resize.
 */
import { observeResize } from "./resize";
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { detectPlatform } from "../theme/system";
import { useOptionalAppearance } from "../theme";
import { cx } from "./cx";
import { MENU_POPUP } from "./Menu";
import { type RowKey, moveItem, rangeKeys, selectAt, stepIndex } from "./selection";
import { SKELETON_BASE } from "./Skeleton";
import { useControllableState } from "./useControllableState";
import { type VirtualRange, useVirtualRows } from "./virtual";

export type { RowKey } from "./selection";
export type { VirtualRange } from "./virtual";

export type SortDirection = "ascending" | "descending";
export type TableDensity = "regular" | "compact";

export interface TableSort {
  columnId: string;
  direction: SortDirection;
}

export interface TableColumn<Row> {
  id: string;
  /** Header text (already translated). */
  header: string;
  /** Cell content. Use `currentColor`-based styling: selected rows are accent-filled. */
  cell: (row: Row, index: number) => ReactNode;
  /** Initial width in CSS px. Default 160. */
  width?: number | undefined;
  /** Default 48. */
  minWidth?: number | undefined;
  /** Default 800. */
  maxWidth?: number | undefined;
  /** `end` for numbers. Default `start`. */
  align?: "start" | "end" | undefined;
  sortable?: boolean | undefined;
  /** Direction of the first click. Default `ascending`. */
  defaultSortDirection?: SortDirection | undefined;
}

export interface TableProps<Row> {
  /** Accessible name of the grid (already translated). */
  label: string;
  columns: readonly TableColumn<Row>[];
  rowCount: number;
  /** The row at `index`, or undefined while it loads. */
  getRow: (index: number) => Row | undefined;
  /** Stable key of the row at `index` (the selection is a set of keys). */
  getRowKey: (index: number) => RowKey;
  selection?: ReadonlySet<RowKey> | undefined;
  defaultSelection?: ReadonlySet<RowKey> | undefined;
  onSelectionChange?: ((selection: ReadonlySet<RowKey>) => void) | undefined;
  /**
   * The keyboard cursor (controlled; -1 = none). Leave it undefined for an uncontrolled cursor.
   * When the owner moves it (not the user), the Shift anchor resets to it and its row scrolls
   * into view: a sort that keeps the same card active, a new result set that drops it.
   */
  activeIndex?: number | undefined;
  /** The keyboard cursor moved (the inspector shows this row). */
  onActiveIndexChange?: ((index: number) => void) | undefined;
  /**
   * Where a Shift range starts (controlled; null = nowhere). The owner then also resets it when it
   * moves the cursor. Leave it undefined for the Table's own.
   */
  anchorIndex?: number | null | undefined;
  onAnchorChange?: ((index: number | null) => void) | undefined;
  /** Enter or double-click on a row. */
  onActivate?: ((index: number) => void) | undefined;
  sort?: TableSort | null | undefined;
  onSortChange?: ((sort: TableSort) => void) | undefined;
  /** Column ids in display order (controlled; persist it). Unknown ids are ignored. */
  columnOrder?: readonly string[] | undefined;
  onColumnOrderChange?: ((order: string[]) => void) | undefined;
  /** Column widths in CSS px by id (controlled; persist it). */
  columnWidths?: Readonly<Record<string, number>> | undefined;
  onColumnWidthsChange?: ((widths: Record<string, number>) => void) | undefined;
  /** The rendered window changed (prefetch these rows). */
  onVisibleRangeChange?: ((range: VirtualRange) => void) | undefined;
  /** Row context menu items for the (just updated) selection. */
  contextMenu?: ((selection: ReadonlySet<RowKey>) => ReactNode) | undefined;
  /** Header context menu items (the column chooser). */
  headerContextMenu?: ReactNode | undefined;
  contextMenuLabel?: string | undefined;
  /**
   * Default `regular` (44 px rows in `reading`; `compact` is 32 px rows in `ui`). Both scale
   * with text size.
   */
  density?: TableDensity | undefined;
  /** Alternate row backgrounds. Default true. */
  striped?: boolean | undefined;
  /** Shown under the header when `rowCount` is 0 (e.g. an `EmptyState`). */
  emptyState?: ReactNode | undefined;
  /** Marks the grid as its screen's scroller (the frame keeps its position per visit, AW-MOTION). */
  screenScroller?: boolean | undefined;
  className?: string | undefined;
}

export const DEFAULT_COLUMN_WIDTH = 160;
export const DEFAULT_MIN_COLUMN_WIDTH = 48;
export const DEFAULT_MAX_COLUMN_WIDTH = 800;
/** Keyboard resize step (CSS px). */
export const COLUMN_RESIZE_STEP = 16;
/**
 * Row height used until the CSS token has been measured (first paint, jsdom). It mirrors
 * `--table-row-regular` and `--table-row-compact` at text scale 1, so the first frame's guess
 * is the measured height and nothing jumps.
 */
export const ROW_HEIGHT_FALLBACK: Readonly<Record<TableDensity, number>> = {
  regular: 44,
  compact: 32,
};
const DRAG_THRESHOLD = 4;
const PAGE_FALLBACK_ROWS = 10;

export const TABLE =
  // eslint-disable-next-line jade/no-bare-outline-none -- draws its own focus ring on the active row
  "group/table relative min-h-0 overflow-auto bg-content text-label outline-none select-none";

/** The rows' text follows the density (§3, §5.5). It sits on the grid, so rows inherit it. */
export const TABLE_TEXT: Readonly<Record<TableDensity, string>> = {
  regular: "text-reading",
  compact: "text-ui",
};

export const TABLE_HEADER =
  "sticky top-0 z-10 flex w-max min-w-full border-b border-separator bg-content text-ui font-semibold text-label-2";

export const TABLE_HEADER_CELL =
  "relative flex shrink-0 items-stretch data-dragging:opacity-50 before:pointer-events-none before:absolute before:inset-y-1 before:hidden before:w-0.5 before:rounded-full before:bg-accent data-[drop=before]:before:block data-[drop=before]:before:-start-px data-[drop=after]:before:block data-[drop=after]:before:-end-px";

export const TABLE_HEADER_BUTTON =
  "flex min-h-(--row-chrome) min-w-0 flex-1 cursor-default items-center gap-1 px-2 text-start -outline-offset-2 data-[align=end]:flex-row-reverse data-[align=end]:text-end [&_svg]:size-4 [&_svg]:shrink-0";

/** 8 px grab area on the trailing edge, a hairline in the middle. */
export const TABLE_RESIZE_HANDLE =
  "absolute inset-y-0 -end-1 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-1.5 after:start-1 after:w-(--hairline) after:bg-separator";

/**
 * A selected row without keyboard focus must not pass for a stripe (§3 Table): it takes the accent
 * tint and a 3 px bar at its leading edge, which says it without colour too. 18 % is about the most
 * the faintest labels can take in every theme (tokens.test.ts); on a grey accent the bar alone tells.
 * The row is the bar's containing block (`contain-content`). Forced colours fill the row instead.
 */
export const TABLE_ROW =
  "flex w-max min-w-full cursor-default data-alt:not-aria-selected:bg-fill-3 aria-selected:bg-accent-text/18 aria-selected:before:absolute aria-selected:before:inset-y-0 aria-selected:before:start-0 aria-selected:before:w-0.75 aria-selected:before:bg-accent-text group-focus-within/table:aria-selected:before:hidden forced-colors:aria-selected:before:hidden group-focus-within/table:aria-selected:bg-accent group-focus-within/table:aria-selected:text-accent-fg group-focus-visible/table:data-active:outline-2 group-focus-visible/table:data-active:-outline-offset-2 group-focus-visible/table:data-active:outline-focus-ring group-focus-visible/table:data-active:aria-selected:outline-accent-fg contain-content";

export const TABLE_ROW_DENSITY: Readonly<Record<TableDensity, string>> = {
  regular: "h-(--table-row-regular)",
  compact: "h-(--table-row-compact)",
};

export const TABLE_CELL =
  "flex shrink-0 items-center overflow-hidden px-2 whitespace-nowrap data-[align=end]:justify-end data-[align=end]:tabular-nums [&>*]:truncate";

export const TABLE_PLACEHOLDER = cx(SKELETON_BASE, "h-[0.75lh] w-2/3 rounded-xs");

interface ColumnDrag {
  id: string;
  x: number;
  active: boolean;
  /** Insertion index among the visible columns (0…n). */
  index: number | null;
}

function clampWidth<Row>(column: TableColumn<Row>, width: number) {
  return Math.round(
    Math.min(
      column.maxWidth ?? DEFAULT_MAX_COLUMN_WIDTH,
      Math.max(column.minWidth ?? DEFAULT_MIN_COLUMN_WIDTH, width),
    ),
  );
}

function rowIndexOf(target: EventTarget): number | null {
  const row = (target as Element).closest<HTMLElement>("[data-row-index]");
  const value = row?.dataset["rowIndex"];
  return value === undefined ? null : Number(value);
}

function useMeasuredHeight(fallback: number) {
  const [height, setHeight] = useState<number | null>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const stop = observeResize([element], () => {
      const measured = element.getBoundingClientRect().height;
      setHeight(measured > 0 ? measured : null);
    });
    return () => {
      stop?.();
    };
  }, [element]);
  return [height ?? fallback, setElement] as const;
}

export function Table<Row>({
  label,
  columns,
  rowCount,
  getRow,
  getRowKey,
  selection,
  defaultSelection,
  onSelectionChange,
  activeIndex,
  onActiveIndexChange,
  anchorIndex,
  onAnchorChange,
  onActivate,
  sort,
  onSortChange,
  columnOrder,
  onColumnOrderChange,
  columnWidths,
  onColumnWidthsChange,
  onVisibleRangeChange,
  contextMenu,
  headerContextMenu,
  contextMenuLabel,
  density = "regular",
  striped = true,
  emptyState,
  screenScroller = false,
  className,
}: TableProps<Row>) {
  const id = useId();
  const appearance = useOptionalAppearance();
  const isMac = (appearance?.resolved.platform ?? detectPlatform()) === "mac";

  const [selected, setSelected] = useControllableState<ReadonlySet<RowKey>>(
    selection,
    defaultSelection ?? new Set(),
    onSelectionChange,
  );
  const [currentSort, setSort] = useControllableState<TableSort | null>(
    sort,
    null,
    onSortChange as ((next: TableSort | null) => void) | undefined,
  );
  const [order, setOrder] = useControllableState<readonly string[]>(
    columnOrder,
    columns.map((c) => c.id),
    onColumnOrderChange as ((next: readonly string[]) => void) | undefined,
  );
  const [widths, setWidths] = useControllableState<Readonly<Record<string, number>>>(
    columnWidths,
    {},
    onColumnWidthsChange,
  );
  // The change callback is called by `setActive` below (only when the cursor really moves).
  const [activeValue, setActiveValue] = useControllableState(activeIndex, -1);
  const [anchor, setAnchor] = useControllableState<number | null>(
    anchorIndex,
    null,
    onAnchorChange,
  );
  // A controlled cursor the owner moved (not the user): `seenActive` is the value this table last
  // showed or asked for, so the user's own moves never count. Adjusted during render (no extra
  // commit); the scroll itself waits for the DOM (effect below).
  const [seenActive, setSeenActive] = useState(activeIndex);
  const [scrollTarget, setScrollTarget] = useState<{ index: number } | null>(null);
  if (activeIndex !== seenActive) {
    setSeenActive(activeIndex);
    if (activeIndex !== undefined) {
      if (anchorIndex === undefined) setAnchor(activeIndex < 0 ? null : activeIndex);
      if (activeIndex >= 0) setScrollTarget({ index: activeIndex });
    }
  }
  const [headerFocus, setHeaderFocus] = useState(0);
  const [colDrag, setColDrag] = useState<ColumnDrag | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const colDragRef = useRef<ColumnDrag | null>(null);
  const suppressSortClick = useRef(false);
  const headerButtons = useRef(new Map<string, HTMLButtonElement>());
  // A column moved with Alt+←/→ keeps keyboard focus. Reordering moves DOM nodes, and a focused
  // node that is moved loses focus; which node moves is the renderer's choice (React happens to
  // move the neighbour, Preact the header itself). So focus is put back after the commit.
  const refocusHeader = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = refocusHeader.current;
    if (id === null) return;
    refocusHeader.current = null;
    headerButtons.current.get(id)?.focus();
  });
  const resize = useRef<{ id: string; pointer: number; x: number; width: number; sign: number }>(
    null,
  );

  const [rowHeight, measureRow] = useMeasuredHeight(ROW_HEIGHT_FALLBACK[density]);
  const [headerHeight, measureHeader] = useMeasuredHeight(0);
  const virtual = useVirtualRows({ count: rowCount, rowHeight, scrollRef, inset: headerHeight });
  const { start, end } = virtual.range;
  const scrollToIndex = useRef(virtual.scrollToIndex);
  useEffect(() => {
    scrollToIndex.current = virtual.scrollToIndex;
  });
  useEffect(() => {
    if (scrollTarget) scrollToIndex.current(scrollTarget.index);
  }, [scrollTarget]);

  useEffect(() => {
    onVisibleRangeChange?.({ start, end });
  }, [start, end, onVisibleRangeChange]);

  // Display columns: the saved order first (known ids only), then any new columns.
  const byId = new Map(columns.map((c) => [c.id, c]));
  const visible = [
    ...order.flatMap((cid) => byId.get(cid) ?? []),
    ...columns.filter((c) => !order.includes(c.id)),
  ];
  const widthOf = (column: TableColumn<Row>) =>
    clampWidth(column, widths[column.id] ?? column.width ?? DEFAULT_COLUMN_WIDTH);
  const active = Math.min(activeValue, rowCount - 1);
  const rowId = (index: number) => `${id}-row-${String(index)}`;

  const setActive = (index: number) => {
    setActiveValue(index);
    if (index === active) return;
    if (activeIndex !== undefined) setSeenActive(index);
    onActiveIndexChange?.(index);
  };

  // ── Rows: mouse ──
  const isToggle = (event: { metaKey: boolean; ctrlKey: boolean }) =>
    isMac ? event.metaKey : event.ctrlKey;

  const onRowsClick = (event: MouseEvent<HTMLDivElement>) => {
    const index = rowIndexOf(event.target);
    if (index === null) return;
    const result = selectAt(
      selected,
      anchor,
      index,
      { toggle: isToggle(event), range: event.shiftKey },
      getRowKey,
    );
    setSelected(result.selected);
    setAnchor(result.anchor);
    setActive(index);
  };
  const onRowsDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    const index = rowIndexOf(event.target);
    if (index !== null && !event.shiftKey && !isToggle(event)) onActivate?.(index);
  };
  const onRowsContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const index = rowIndexOf(event.target);
    if (index === null) return;
    if (!selected.has(getRowKey(index))) {
      setSelected(new Set([getRowKey(index)]));
      setAnchor(index);
    }
    setActive(index);
  };

  // ── Rows: keyboard ──
  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || rowCount === 0) return;
    const mod = isToggle(event);
    const pageRows = Math.floor((event.currentTarget.clientHeight - headerHeight) / rowHeight) - 1;
    let delta: number | null = null;
    if (event.key === "ArrowDown") delta = 1;
    else if (event.key === "ArrowUp") delta = -1;
    else if (event.key === "PageDown") delta = pageRows > 1 ? pageRows : PAGE_FALLBACK_ROWS;
    else if (event.key === "PageUp") delta = -(pageRows > 1 ? pageRows : PAGE_FALLBACK_ROWS);
    else if (event.key === "Home") delta = Number.NEGATIVE_INFINITY;
    else if (event.key === "End") delta = Number.POSITIVE_INFINITY;

    if (delta !== null) {
      // Without a cursor it starts at the first row in view: from the top, or as an arrow leads there.
      const top = Math.min(Math.ceil(event.currentTarget.scrollTop / rowHeight), rowCount - 1);
      const outside = top > 0 ? top - Math.sign(delta) : delta > 0 ? -1 : rowCount;
      const from = active < 0 ? outside : active;
      const next = stepIndex(from, delta, rowCount);
      const result = selectAt(selected, anchor, next, { range: event.shiftKey }, getRowKey);
      setSelected(result.selected);
      setAnchor(result.anchor);
      setActive(next);
      virtual.scrollToIndex(next);
    } else if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a") {
      setSelected(rangeKeys(0, rowCount - 1, getRowKey));
    } else if (event.key === " " && active >= 0) {
      const result = selectAt(selected, anchor, active, { toggle: true }, getRowKey);
      setSelected(result.selected);
      setAnchor(result.anchor);
    } else if (event.key === "Enter" && active >= 0) {
      onActivate?.(active);
    } else return;
    event.preventDefault();
  };

  // ── Header: sorting, keyboard, reorder, resize ──
  const toggleSort = (column: TableColumn<Row>) => {
    if (!column.sortable) return;
    const direction: SortDirection =
      currentSort?.columnId === column.id
        ? currentSort.direction === "ascending"
          ? "descending"
          : "ascending"
        : (column.defaultSortDirection ?? "ascending");
    setSort({ columnId: column.id, direction });
  };
  const resizeColumn = (column: TableColumn<Row>, width: number) => {
    const next = clampWidth(column, width);
    if (next !== widthOf(column)) setWidths({ ...widths, [column.id]: next });
  };
  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= visible.length) return;
    setOrder(
      moveItem(
        visible.map((c) => c.id),
        from,
        to,
      ),
    );
  };
  const onHeaderKeyDown = (column: TableColumn<Row>, event: KeyboardEvent<HTMLButtonElement>) => {
    // The click these keys make is not a drag's click either.
    if (event.key === "Enter" || event.key === " ") suppressSortClick.current = false;
    const index = visible.indexOf(column);
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key !== forward && event.key !== backward) return;
    const step = event.key === forward ? 1 : -1;
    event.preventDefault();
    if (event.altKey) {
      reorder(index, index + step);
      setHeaderFocus(Math.min(visible.length - 1, Math.max(0, index + step)));
      headerButtons.current.get(column.id)?.focus();
      refocusHeader.current = column.id;
    } else if (event.shiftKey) {
      resizeColumn(column, widthOf(column) + step * COLUMN_RESIZE_STEP);
    } else {
      const target = visible[index + step];
      if (target) {
        setHeaderFocus(index + step);
        headerButtons.current.get(target.id)?.focus();
      }
    }
  };

  const pendingColumn = colDrag !== null;
  const visibleRef = useRef(visible);
  const reorderRef = useRef(reorder);
  useEffect(() => {
    visibleRef.current = visible;
    reorderRef.current = reorder;
  });
  useEffect(() => {
    if (!pendingColumn) return;
    const reset = () => {
      colDragRef.current = null;
      setColDrag(null);
    };
    const onMove = (event: globalThis.PointerEvent) => {
      const state = colDragRef.current;
      if (!state) return;
      if (!state.active && Math.abs(event.clientX - state.x) < DRAG_THRESHOLD) return;
      const header = scrollRef.current?.querySelector('[role="row"][data-header]');
      const cells = [...(header?.querySelectorAll<HTMLElement>("[data-col-id]") ?? [])];
      const rtl = header ? getComputedStyle(header).direction === "rtl" : false;
      let index = cells.findIndex((cell) => {
        const rect = cell.getBoundingClientRect();
        const centre = rect.left + rect.width / 2;
        return rtl ? event.clientX > centre : event.clientX < centre;
      });
      if (index < 0) index = cells.length;
      if (!state.active || index !== state.index) {
        const next = { ...state, active: true, index };
        colDragRef.current = next;
        setColDrag(next);
      }
    };
    const onUp = () => {
      const state = colDragRef.current;
      if (state?.active) {
        suppressSortClick.current = true;
        const from = visibleRef.current.findIndex((c) => c.id === state.id);
        if (state.index !== null && from >= 0) {
          reorderRef.current(from, state.index > from ? state.index - 1 : state.index);
        }
      }
      reset();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && colDragRef.current?.active) {
        suppressSortClick.current = true;
        reset();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", reset);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", reset);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [pendingColumn]);

  const dropMarker = (index: number): "before" | "after" | undefined => {
    if (!colDrag?.active || colDrag.index === null) return undefined;
    if (colDrag.index === index) return "before";
    if (colDrag.index === visible.length && index === visible.length - 1) return "after";
    return undefined;
  };

  const header = (
    <div
      ref={measureHeader}
      role="row"
      aria-rowindex={1}
      data-header=""
      className={TABLE_HEADER}
      onPointerDownCapture={() => {
        // A drop on another header sends no click to swallow: a new press is never that click.
        suppressSortClick.current = false;
      }}
    >
      {visible.map((column, index) => {
        const sorted = currentSort?.columnId === column.id ? currentSort.direction : undefined;
        return (
          <div
            key={column.id}
            role="columnheader"
            aria-colindex={index + 1}
            aria-sort={column.sortable ? (sorted ?? "none") : undefined}
            data-col-id={column.id}
            data-dragging={colDrag?.active && colDrag.id === column.id ? "" : undefined}
            data-drop={dropMarker(index)}
            className={TABLE_HEADER_CELL}
            style={{ width: widthOf(column) }}
          >
            <button
              ref={(element) => {
                if (element) headerButtons.current.set(column.id, element);
                else headerButtons.current.delete(column.id);
              }}
              type="button"
              tabIndex={index === Math.min(headerFocus, visible.length - 1) ? 0 : -1}
              aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Shift+ArrowLeft Shift+ArrowRight"
              data-align={column.align ?? "start"}
              className={TABLE_HEADER_BUTTON}
              onFocus={() => {
                setHeaderFocus(index);
              }}
              onClick={() => {
                if (suppressSortClick.current) {
                  suppressSortClick.current = false;
                  return;
                }
                toggleSort(column);
              }}
              onKeyDown={(event) => {
                onHeaderKeyDown(column, event);
              }}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                const state = { id: column.id, x: event.clientX, active: false, index: null };
                colDragRef.current = state;
                setColDrag(state);
              }}
            >
              <span className="min-w-0 truncate">{column.header}</span>
              {sorted === "ascending" && <ChevronUp aria-hidden />}
              {sorted === "descending" && <ChevronDown aria-hidden />}
            </button>
            <div
              aria-hidden
              data-resize-handle=""
              className={TABLE_RESIZE_HANDLE}
              onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
                resize.current = {
                  id: column.id,
                  pointer: event.pointerId,
                  x: event.clientX,
                  width: widthOf(column),
                  sign: rtl ? -1 : 1,
                };
              }}
              onPointerMove={(event: PointerEvent<HTMLDivElement>) => {
                const state = resize.current;
                if (state?.pointer !== event.pointerId) return;
                resizeColumn(column, state.width + (event.clientX - state.x) * state.sign);
              }}
              onPointerUp={() => {
                resize.current = null;
              }}
              onPointerCancel={() => {
                resize.current = null;
              }}
            />
          </div>
        );
      })}
    </div>
  );

  const rows: ReactNode[] = [];
  for (let index = start; index < end; index += 1) {
    const row = getRow(index);
    const key = getRowKey(index);
    rows.push(
      <div
        key={key}
        id={rowId(index)}
        role="row"
        aria-rowindex={index + 2}
        aria-selected={selected.has(key)}
        aria-busy={row === undefined ? true : undefined}
        data-row-index={index}
        data-active={index === active ? "" : undefined}
        data-alt={striped && index % 2 === 1 ? "" : undefined}
        className={cx(TABLE_ROW, TABLE_ROW_DENSITY[density])}
      >
        {visible.map((column) => (
          <div
            key={column.id}
            role="gridcell"
            data-align={column.align ?? "start"}
            className={TABLE_CELL}
            style={{ width: widthOf(column) }}
          >
            {row === undefined ? (
              <span className={TABLE_PLACEHOLDER} />
            ) : (
              <span>{column.cell(row, index)}</span>
            )}
          </div>
        ))}
      </div>,
    );
  }

  const body = (
    <div role="rowgroup" className="relative" style={{ height: virtual.totalHeight }}>
      <div className="absolute inset-x-0" style={{ top: virtual.offset }}>
        {rows}
      </div>
    </div>
  );
  // The row menu lives on the rows only, so the header keeps its own (column chooser) menu.
  const bodyWithMenu = contextMenu ? (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={body} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50">
          <BaseContextMenu.Popup className={MENU_POPUP} aria-label={contextMenuLabel}>
            {contextMenu(selected)}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  ) : (
    body
  );

  return (
    <div
      ref={scrollRef}
      data-screen-scroller={screenScroller ? "" : undefined}
      role="grid"
      aria-label={label}
      aria-rowcount={rowCount + 1}
      aria-colcount={visible.length}
      aria-multiselectable
      aria-activedescendant={active >= start && active < end ? rowId(active) : undefined}
      tabIndex={0}
      className={cx(
        TABLE,
        TABLE_TEXT[density],
        rowCount > 0 && "focus-visible:outline-none",
        className,
      )}
      onKeyDown={onGridKeyDown}
      onFocus={(event) => {
        if (event.target === event.currentTarget && active < 0 && rowCount > 0) setActive(0);
      }}
      onClick={onRowsClick}
      onDoubleClick={onRowsDoubleClick}
      onContextMenuCapture={onRowsContextMenu}
    >
      {/* Measures the row-height token (virtualisation needs exact px). */}
      <div
        ref={measureRow}
        aria-hidden
        className={cx("pointer-events-none invisible absolute", TABLE_ROW_DENSITY[density])}
      />
      <div role="rowgroup" className="sticky top-0 z-10">
        {headerContextMenu ? (
          <BaseContextMenu.Root>
            <BaseContextMenu.Trigger render={header} />
            <BaseContextMenu.Portal>
              <BaseContextMenu.Positioner className="z-50">
                <BaseContextMenu.Popup className={MENU_POPUP} aria-label={contextMenuLabel}>
                  {headerContextMenu}
                </BaseContextMenu.Popup>
              </BaseContextMenu.Positioner>
            </BaseContextMenu.Portal>
          </BaseContextMenu.Root>
        ) : (
          header
        )}
      </div>
      {rowCount === 0 && emptyState !== undefined ? (
        // A grid owns rows only (ARIA): the empty state is one full-width cell.
        <div role="rowgroup">
          <div role="row">
            <div role="gridcell" aria-colspan={visible.length}>
              {emptyState}
            </div>
          </div>
        </div>
      ) : (
        bodyWithMenu
      )}
    </div>
  );
}
