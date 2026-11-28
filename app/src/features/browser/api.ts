/**
 * Browser IPC surface and state. Search, sorting and cell text all come from core
 * (`browser_search` → ids, `browser_rows` → cells for the visible window); rows are fetched a
 * page at a time and cached, so a 200k-row result never loads all rows.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AppError,
  type BrowserColumn,
  type BrowserColumnInfo,
  type BrowserMode,
  type BrowserRow,
  commands,
  type SearchTerm,
} from "../../ipc/bindings";
import { type Result, useAsync } from "../maintenance/api";
import type { BulkApi } from "./bulk";
import { defaultColumns, idsToFetch, PAGE_SIZE, savedSearches, type SidebarData } from "./model";

export type BrowserApi = Pick<
  typeof commands,
  | "browserColumns"
  | "browserSearch"
  | "browserRows"
  | "searchBuild"
  | "decksTree"
  | "tagsTree"
  | "notetypesNames"
  | "configGetJson"
  | "renderCard"
> &
  BulkApi;

export const defaultApi: BrowserApi = commands;

/** Config key of saved searches (name → search text), as in the reference collection format. */
export const SAVED_SEARCHES_KEY = "savedFilters";

export interface Query {
  text: string;
  mode: BrowserMode;
  column: BrowserColumn;
  reverse: boolean;
}

export async function loadSidebar(api: BrowserApi): Promise<Result<SidebarData>> {
  const [decks, tags, notetypes, saved] = await Promise.all([
    api.decksTree(),
    api.tagsTree(),
    api.notetypesNames(),
    api.configGetJson(SAVED_SEARCHES_KEY),
  ]);
  if (decks.status === "error") return decks;
  if (tags.status === "error") return tags;
  if (notetypes.status === "error") return notetypes;
  return {
    status: "ok",
    data: {
      decks: decks.data,
      tags: tags.data,
      notetypes: notetypes.data.map((n) => n.name),
      saved: savedSearches(saved.status === "ok" ? saved.data : null),
    },
  };
}

const NO_COLUMNS: BrowserColumnInfo[] = [];

export type SearchState =
  | { state: "loading" }
  | { state: "ok"; ids: number[] }
  | { state: "error"; error: AppError; invalid: boolean };

/** Search + paged row cache for the table. */
export function useBrowserTable(
  api: BrowserApi,
  initial: Query,
  /** Columns the user chose in an earlier session, per mode. */
  initialColumns: Partial<Record<BrowserMode, BrowserColumn[]>> = {},
) {
  const [columnsInfo] = useAsync(() => api.browserColumns(), true);
  const info: BrowserColumnInfo[] = columnsInfo.state === "ok" ? columnsInfo.data : NO_COLUMNS;
  const [query, setQuery] = useState<Query>(initial);
  const [userColumns, setUserColumns] =
    useState<Partial<Record<BrowserMode, BrowserColumn[]>>>(initialColumns);
  // Stable identity: a new array every render would re-render every table row.
  const columns = useMemo(
    () => userColumns[query.mode] ?? defaultColumns(info, query.mode),
    [userColumns, query.mode, info],
  );

  const queryRef = useRef(query);
  const [searchState, runSearch] = useAsync(() => {
    const q = queryRef.current;
    return api.browserSearch(q.text, q.mode, q.column, q.reverse);
  }, true);
  const search: SearchState =
    searchState.state === "ok"
      ? { state: "ok", ids: searchState.data }
      : searchState.state === "error"
        ? {
            state: "error",
            error: searchState.error,
            invalid: searchState.error.kind === "InvalidInput",
          }
        : { state: "loading" };

  /**
   * Bumped by every new search, mode or column set: `ResultsTable` drops its row cache when it
   * changes. The cache itself lives in `ResultsTable`, so incoming rows re-render only the table,
   * not the sidebar, search bar or inspector.
   */
  const [generation, setGeneration] = useState(0);

  const apply = (next: Query) => {
    queryRef.current = next;
    setQuery(next);
    setGeneration((g) => g + 1);
    void runSearch();
  };

  const setColumns = (next: BrowserColumn[]) => {
    setUserColumns((u) => ({ ...u, [query.mode]: next }));
    setGeneration((g) => g + 1);
  };

  return {
    query,
    info,
    columns,
    /** The user's own column choice per mode (remembered by the Browser). */
    userColumns,
    search,
    generation,
    apply,
    /** Re-runs the current search (after a bulk op or undo); cached rows are refetched. */
    refresh: () => {
      setGeneration((g) => g + 1);
      void runSearch();
    },
    retry: () => {
      setGeneration((g) => g + 1);
      void runSearch();
    },
    setColumns,
  };
}

const EMPTY_ROWS: ReadonlyMap<number, BrowserRow> = new Map();

/**
 * Paged row cache for one result set. `key` identifies the result set (search generation, mode,
 * columns); rows from an older key are ignored, so no effect is needed to clear the cache.
 */
export function useRowCache(
  api: Pick<BrowserApi, "browserRows">,
  ids: readonly number[],
  columns: readonly BrowserColumn[],
  mode: BrowserMode,
  key: string,
) {
  const [cache, setCache] = useState<{ key: string; rows: ReadonlyMap<number, BrowserRow> }>({
    key,
    rows: EMPTY_ROWS,
  });
  const rows = cache.key === key ? cache.rows : EMPTY_ROWS;
  const inflight = useRef<{ key: string; ids: Set<number> }>({ key, ids: new Set() });
  /** Last window the table showed; before the first report, assume the first page. */
  const lastRange = useRef({ start: 0, end: 40 });

  const loadRange = (range: { start: number; end: number }) => {
    lastRange.current = range;
    if (inflight.current.key !== key) inflight.current = { key, ids: new Set() };
    const pending = inflight.current.ids;
    // Prefetch one page either side so scrolling rarely waits for a fetch.
    const padded = { start: Math.max(0, range.start - PAGE_SIZE), end: range.end + PAGE_SIZE };
    const want = idsToFetch(ids, padded, (id) => rows.has(id) || pending.has(id));
    if (want.length === 0) return;
    for (const id of want) pending.add(id);
    void api.browserRows(want, mode, [...columns]).then((r) => {
      for (const id of want) pending.delete(id);
      if (r.status === "error") return;
      setCache((c) => {
        const base = c.key === key ? c.rows : EMPTY_ROWS;
        const n = new Map(base);
        for (const row of r.data) n.set(row.id, row);
        return { key, rows: n };
      });
    });
  };

  // A new result set fills the window the table is showing.
  const loadRef = useRef(loadRange);
  useEffect(() => {
    loadRef.current = loadRange;
  });
  useEffect(() => {
    if (ids.length > 0) loadRef.current(lastRange.current);
  }, [key, ids]);

  return { rows, loadRange };
}

export type BrowserTableController = ReturnType<typeof useBrowserTable>;

/** Search text for a sidebar click (core builds and normalises it). */
export async function buildSearch(
  api: BrowserApi,
  terms: SearchTerm[],
  joiner: "and" | "or",
): Promise<Result<string>> {
  return api.searchBuild(terms, joiner);
}
