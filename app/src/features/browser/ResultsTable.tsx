/**
 * The Browser's result table. It owns the row-cell cache (`useRowCache`), so rows arriving while
 * scrolling re-render only this component, not the sidebar, search bar or inspector. Rows are
 * addressed by index (`getRowKey` is the index): ids come from the generation's `ResultPages`, so
 * an index only ever means the row the user saw in this result set. Row heights are the Table's
 * (`--table-row-*` tokens); nothing here knows pixels or rows per screen. The keyboard cursor is
 * the Browser's (it follows its card through a sort and resets on a new search); this component
 * shows it, fetches its row when it lands off screen, and reports its cells.
 */
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import {
  type RowKey,
  Table,
  type TableColumn,
  type TableDensity,
  type TableSort,
} from "../../design/primitives/Table";
import type { BrowserColumn, BrowserMode, BrowserRow } from "../../ipc/bindings";
import { type BrowserApi, useRowCache } from "./api";
import type { ResultPages, RowRange } from "./pages";

export interface TableView {
  /** The index of the row at the top of the view, with the part of it already scrolled away. */
  topRow: () => number;
}

export interface ResultsTableProps {
  api: Pick<BrowserApi, "browserRows">;
  label: string;
  /** The current result set (null while loading); its total sizes the grid. */
  pages: ResultPages | null;
  mode: BrowserMode;
  columns: readonly BrowserColumn[];
  tableColumns: readonly TableColumn<BrowserRow>[];
  /** Selected row indices of `pages`' generation. */
  selection: ReadonlySet<RowKey>;
  onSelectionChange: (selection: ReadonlySet<RowKey>) => void;
  /** The keyboard cursor's row index in `pages`' generation (-1 = none). */
  activeIndex: number;
  /** The cursor's id when the Browser knows it (carried over), else read from `pages`. */
  activeId: number | null;
  /** Where a Shift range starts (null: nowhere yet). The Browser carries it with its card. */
  anchorIndex: number | null;
  onAnchorChange: (index: number | null) => void;
  /** The user moved the cursor; `id` is null while that row's page has not loaded. */
  onActiveIndexChange: (index: number, id: number | null) => void;
  /**
   * The active row and its cells once loaded (inspector, Toggle Suspend). Reported only while
   * there is a cursor, so the inspector stays put while a sort looks up where its card went.
   * `failed`: the row's cells could not be loaded (`row` is null), as opposed to still loading.
   */
  onActiveChange: (id: number | null, row: BrowserRow | null, failed: boolean) => void;
  /** The active card is gone (the row reply left it out): the Browser resets the cursor. */
  onActiveGone: () => void;
  /** Bumped to fetch a failed active row again (the inspector's Try Again). */
  retry: number;
  /** Bumped after the inspector saved a note: the rows on screen are fetched again in place. */
  refetch?: number | undefined;
  /** Kept at the rows on screen (a quiet refresh loads them before it shows). */
  rowsShownRef: RefObject<RowRange>;
  /** Where the table is scrolled to, for a refresh that keeps it there. */
  viewRef: RefObject<TableView | null>;
  sort: TableSort;
  onSortChange: (sort: TableSort) => void;
  headerContextMenu: ReactNode;
  contextMenu: (selection: ReadonlySet<RowKey>) => ReactNode;
  contextMenuLabel: string;
  density: TableDensity;
  emptyState: ReactNode;
}

const identity = (index: number) => index;

export function ResultsTable({
  api,
  label,
  pages,
  mode,
  columns,
  tableColumns,
  activeIndex,
  activeId: knownId,
  onActiveIndexChange,
  onActiveChange,
  onActiveGone,
  retry,
  refetch: refetchCount = 0,
  rowsShownRef,
  viewRef,
  ...table
}: ResultsTableProps) {
  const {
    rows,
    failed: failedIds,
    gone: goneIds,
    loadRange,
    loadIndex,
    refetch,
  } = useRowCache(api, pages, columns, mode, rowsShownRef);
  const activeId = activeIndex < 0 ? null : (knownId ?? pages?.idAt(activeIndex) ?? null);
  const activeRow = activeId === null ? null : (rows.get(activeId) ?? null);
  const missing = activeIndex >= 0 && activeRow === null;
  const failed = missing && activeId !== null && failedIds.has(activeId);
  const gone = missing && activeId !== null && goneIds.has(activeId);

  // Report the active row whenever its cells change: when it becomes active, when its page
  // arrives after that, and when a refresh replaces it. The inspector never shows stale blanks.
  const report = useRef({ onActiveChange, onActiveGone });
  const load = useRef(loadIndex);
  const again = useRef({ refetch, activeId, seen: refetchCount });
  useEffect(() => {
    report.current = { onActiveChange, onActiveGone };
    load.current = loadIndex;
    again.current = { ...again.current, refetch, activeId };
  });
  useEffect(() => {
    const a = again.current;
    if (refetchCount === a.seen) return;
    a.seen = refetchCount;
    a.refetch(a.activeId === null ? [] : [a.activeId]);
  }, [refetchCount]);
  useEffect(() => {
    if (activeIndex < 0) return;
    if (gone) report.current.onActiveGone();
    else report.current.onActiveChange(activeId, activeRow, failed);
  }, [activeIndex, activeId, activeRow, failed, gone]);
  // A cursor carried far off screen (a reverse sort) needs its own page and cells; Try Again
  // (`retry`) asks for a failed one again.
  useEffect(() => {
    if (missing) load.current(activeIndex);
  }, [missing, activeIndex, pages, retry]);

  const host = useRef<HTMLDivElement>(null);
  const total = pages?.total ?? 0;
  /** The table's scroller and its row height (the rows' area is exactly as high as all of them). */
  const scroller = () => {
    const grid = host.current?.querySelector<HTMLElement>('[role="grid"]');
    const area = grid?.querySelector("[data-row-index]")?.closest<HTMLElement>('[role="rowgroup"]');
    const height = area && total > 0 ? Number.parseFloat(area.style.height) / total : 0;
    return grid && height > 0 ? { grid, height } : null;
  };
  const scrollerRef = useRef(scroller);
  const placed = useRef(pages);
  const keepAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    scrollerRef.current = scroller;
    viewRef.current = {
      topRow: () => {
        const at = scrollerRef.current();
        return at ? at.grid.scrollTop / at.height : 0;
      },
    };
  });
  // Results that quietly replaced others: the view goes with the row at its top, and a cursor that
  // moved with its card doesn't scroll to itself (the Table's effect does that; this one, its
  // parent's, runs after it).
  useLayoutEffect(() => {
    if (pages === placed.current) return;
    placed.current = pages;
    const at = scrollerRef.current();
    if (!at || !pages?.quiet) return;
    // Absolute: the browser has already moved a view that was past the new end, and does so again.
    at.grid.scrollTop = pages.top * at.height;
    keepAt.current = at.grid.scrollTop;
  }, [pages]);
  useEffect(() => {
    if (keepAt.current === null) return;
    const at = scrollerRef.current();
    if (at && at.grid.scrollTop !== keepAt.current) at.grid.scrollTop = keepAt.current;
    keepAt.current = null;
  }, [pages]);

  return (
    <div ref={host} className="contents">
      <Table<BrowserRow>
        label={label}
        columns={tableColumns}
        rowCount={pages?.total ?? 0}
        getRow={(i) => {
          const id = pages?.idAt(i);
          return id === undefined ? undefined : rows.get(id);
        }}
        getRowKey={identity}
        activeIndex={activeIndex}
        onActiveIndexChange={(index) => {
          onActiveIndexChange(index, pages?.idAt(index) ?? null);
        }}
        onVisibleRangeChange={loadRange}
        screenScroller
        className="min-h-0 flex-1"
        {...table}
      />
    </div>
  );
}
