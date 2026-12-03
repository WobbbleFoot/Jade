/**
 * The Browser's result table. It owns the row-cell cache (`useRowCache`), so rows arriving while
 * scrolling re-render only this component, not the sidebar, search bar or inspector. Rows are
 * addressed by index (`getRowKey` is the index): ids come from the generation's `ResultPages`, so
 * an index only ever means the row the user saw in this result set. Row heights are the Table's
 * (`--table-row-*` tokens); nothing here knows pixels or rows per screen.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type RowKey,
  Table,
  type TableColumn,
  type TableDensity,
  type TableSort,
} from "../../design/primitives/Table";
import type { BrowserColumn, BrowserMode, BrowserRow } from "../../ipc/bindings";
import { type BrowserApi, useRowCache } from "./api";
import type { ResultPages } from "./pages";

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
  /** The active row and its cells once loaded (inspector, Toggle Suspend). */
  onActiveChange: (id: number | null, row: BrowserRow | null) => void;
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
  onActiveChange,
  ...table
}: ResultsTableProps) {
  const { rows, loadRange } = useRowCache(api, pages, columns, mode);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const activeId = activeIndex === null ? null : (pages?.idAt(activeIndex) ?? null);
  const activeRow = activeId === null ? null : (rows.get(activeId) ?? null);

  // Report the active row whenever its cells change: when it becomes active, when its page
  // arrives after that, and when a refresh replaces it. The inspector never shows stale blanks.
  const report = useRef(onActiveChange);
  useEffect(() => {
    report.current = onActiveChange;
  });
  useEffect(() => {
    report.current(activeId, activeRow);
  }, [activeId, activeRow]);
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
      onActiveIndexChange={setActiveIndex}
      onVisibleRangeChange={loadRange}
      screenScroller
      className="min-h-0 flex-1"
      {...table}
    />
  );
}
