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
>;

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
export function useBrowserTable(api: BrowserApi, initial: Query) {
  const [columnsInfo] = useAsync(() => api.browserColumns(), true);
  const info: BrowserColumnInfo[] = columnsInfo.state === "ok" ? columnsInfo.data : NO_COLUMNS;
  const [query, setQuery] = useState<Query>(initial);
  const [userColumns, setUserColumns] = useState<Partial<Record<BrowserMode, BrowserColumn[]>>>({});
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

  /** Row cache, keyed by `${generation}`: a new search or column set starts a new generation. */
  const [rows, setRows] = useState<ReadonlyMap<number, BrowserRow>>(new Map());
  const generation = useRef(0);
  const inflight = useRef(new Set<number>());
  /** Last window the table showed; before the first report, assume the first page. */
  const lastRange = useRef({ start: 0, end: 40 });

  const reset = () => {
    generation.current++;
    inflight.current = new Set();
    setRows(new Map());
  };

  const apply = (next: Query) => {
    queryRef.current = next;
    setQuery(next);
    reset();
    void runSearch();
  };

  const loadRange = (
    range: { start: number; end: number },
    ids: readonly number[] = search.state === "ok" ? search.ids : [],
    cols: readonly BrowserColumn[] = columns,
    mode: BrowserMode = query.mode,
  ) => {
    lastRange.current = range;
    const gen = generation.current;
    // Prefetch one page either side so scrolling rarely waits for a fetch.
    const padded = { start: Math.max(0, range.start - PAGE_SIZE), end: range.end + PAGE_SIZE };
    const want = idsToFetch(ids, padded, (id) => rows.has(id) || inflight.current.has(id));
    if (want.length === 0) return;
    for (const id of want) inflight.current.add(id);
    void api.browserRows(want, mode, [...cols]).then((r) => {
      if (gen !== generation.current) return;
      for (const id of want) inflight.current.delete(id);
      if (r.status === "error") return;
      setRows((m) => {
        const n = new Map(m);
        for (const row of r.data) n.set(row.id, row);
        return n;
      });
    });
  };

  const setColumns = (next: BrowserColumn[]) => {
    setUserColumns((u) => ({ ...u, [query.mode]: next }));
    reset();
  };

  // After a new search result or column set, fill the visible window. The ref always holds the
  // latest `loadRange` (it reads the current cache).
  const loadRef = useRef(loadRange);
  useEffect(() => {
    loadRef.current = loadRange;
  });
  const columnsKey = columns.join(",");
  useEffect(() => {
    if (searchState.state === "ok") loadRef.current(lastRange.current, searchState.data);
  }, [searchState, columnsKey]);

  return {
    query,
    info,
    columns,
    search,
    rows,
    apply,
    retry: () => {
      reset();
      void runSearch();
    },
    loadRange,
    setColumns,
  };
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
