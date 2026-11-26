/**
 * The Browser's result table. It owns the paged row cache (`useRowCache`), so rows arriving
 * while scrolling re-render only this component, not the sidebar, search bar or inspector.
 */
import type { ReactNode } from "react";
import {
  type RowKey,
  Table,
  type TableColumn,
  type TableDensity,
  type TableSort,
} from "../../design/primitives";
import type { BrowserColumn, BrowserMode, BrowserRow } from "../../ipc/bindings";
import { type BrowserApi, useRowCache } from "./api";

export interface ResultsTableProps {
  api: Pick<BrowserApi, "browserRows">;
  label: string;
  ids: readonly number[];
  mode: BrowserMode;
  columns: readonly BrowserColumn[];
  tableColumns: readonly TableColumn<BrowserRow>[];
  /** Changes whenever the result set must be refetched (new search, columns, after an op). */
  generation: number;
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

export function ResultsTable({
  api,
  label,
  ids,
  mode,
  columns,
  tableColumns,
  generation,
  onActiveChange,
  ...table
}: ResultsTableProps) {
  const key = `${String(generation)}|${mode}|${columns.join(",")}`;
  const { rows, loadRange } = useRowCache(api, ids, columns, mode, key);
  return (
    <Table<BrowserRow>
      label={label}
      columns={tableColumns}
      rowCount={ids.length}
      getRow={(i) => {
        const id = ids[i];
        return id === undefined ? undefined : rows.get(id);
      }}
      getRowKey={(i) => ids[i] ?? -i - 1}
      onActiveIndexChange={(i) => {
        const id = ids[i] ?? null;
        onActiveChange(id, id === null ? null : (rows.get(id) ?? null));
      }}
      onVisibleRangeChange={loadRange}
      className="min-h-0 flex-1"
      {...table}
    />
  );
}
