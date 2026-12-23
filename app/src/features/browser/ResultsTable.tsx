/**
 * The Browser's result table. It owns the row-cell cache (`useRowCache`), so rows arriving while
 * scrolling re-render only this component, not the sidebar, search bar or inspector. Rows are
 * addressed by index (`getRowKey` is the index): ids come from the generation's `ResultPages`, so
 * an index only ever means the row the user saw in this result set. Row heights are the Table's
 * (`--table-row-*` tokens); nothing here knows pixels or rows per screen. The keyboard cursor is
 * the Browser's (it follows its card through a sort and resets on a new search); this component
 * shows it, fetches its row when it lands off screen, and reports its cells.
 */
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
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
  return (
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
  );
}
