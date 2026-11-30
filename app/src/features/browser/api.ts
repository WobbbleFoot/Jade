/**
 * Browser IPC surface and state. Search, sorting and cell text all come from core
 * (`browser_search_page` → 100 ids and the total, `browser_rows` → cells for those ids); the grid
 * is sized from the total and only the pages near the window are fetched and cached, so a
 * 200k-row result never loads all rows.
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
import { defaultColumns, PAGE_SIZE, savedSearches, type SidebarData } from "./model";
import { type PageQuery, ResultPages } from "./pages";

export type BrowserApi = Pick<
  typeof commands,
  | "browserColumns"
  | "browserSearch"
  | "browserSearchPage"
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

export type Query = PageQuery;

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
  | { state: "ok"; total: number; pages: ResultPages }
  | { state: "error"; error: AppError; invalid: boolean };

/** Search (page 0 of the paged command) plus the column set for the table. */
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
  /**
   * The search generation: bumped by every new search, sort, mode and refresh (not by a column
   * change, which only re-runs rows). A selection belongs to one generation; the ref is the
   * current one, for code that runs after an await and must notice it moved.
   */
  const generationRef = useRef(0);
  const [generation, setGeneration] = useState(0);
  const [search, setSearch] = useState<SearchState>({ state: "loading" });

  const start = (q: Query): ResultPages => {
    const gen = ++generationRef.current;
    setGeneration(gen);
    setSearch({ state: "loading" });
    const pages = new ResultPages(api, q, gen);
    void pages.loadPage(0).then((r) => {
      if (generationRef.current !== gen) return;
      setSearch(
        r.status === "ok"
          ? { state: "ok", total: pages.total ?? 0, pages }
          : { state: "error", error: r.error, invalid: r.error.kind === "InvalidInput" },
      );
    });
    return pages;
  };
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });
  useEffect(() => {
    startRef.current(queryRef.current);
  }, []);

  const apply = (next: Query) => {
    queryRef.current = next;
    setQuery(next);
    start(next);
  };

  const setColumns = (next: BrowserColumn[]) => {
    setUserColumns((u) => ({ ...u, [query.mode]: next }));
  };

  const rerun = (): ResultPages => start(queryRef.current);

  return {
    query,
    info,
    columns,
    /** The user's own column choice per mode (remembered by the Browser). */
    userColumns,
    search,
    generation,
    generationRef,
    apply,
    /** Re-runs the current search (after a bulk op or undo); cached rows are refetched. */
    refresh: rerun,
    retry: rerun,
    setColumns,
  };
}

const EMPTY_ROWS: ReadonlyMap<number, BrowserRow> = new Map();

/**
 * Row cells for one search generation, a page at a time. `key` identifies what the cells depend
 * on (generation, mode, columns); rows from an older key are ignored, so no effect is needed to
 * clear the cache. Ids come from `pages`; cells from `browser_rows`.
 */
export function useRowCache(
  api: Pick<BrowserApi, "browserRows">,
  pages: ResultPages | null,
  columns: readonly BrowserColumn[],
  mode: BrowserMode,
) {
  const key = `${String(pages?.generation ?? -1)}|${mode}|${columns.join(",")}`;
  const [cache, setCache] = useState<{ key: string; rows: ReadonlyMap<number, BrowserRow> }>({
    key,
    rows: EMPTY_ROWS,
  });
  const rows = cache.key === key ? cache.rows : EMPTY_ROWS;
  const latest = useRef({ key, rows });
  const inflight = useRef<{ key: string; ids: Set<number> }>({ key, ids: new Set() });
  /** Last window the table showed; before the first report, assume the first screen. */
  const lastRange = useRef({ start: 0, end: 40 });

  const fetchRows = (ids: readonly number[]) => {
    if (inflight.current.key !== key) inflight.current = { key, ids: new Set() };
    const pending = inflight.current.ids;
    const want = ids.filter((id) => !latest.current.rows.has(id) && !pending.has(id));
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

  const loadRange = (range: { start: number; end: number }) => {
    lastRange.current = range;
    if (!pages || range.end <= range.start) return;
    // Prefetch one page either side so scrolling rarely waits for a fetch.
    const first = Math.max(0, Math.floor(range.start / PAGE_SIZE) - 1);
    const last = Math.min(pages.pageCount() - 1, Math.floor((range.end - 1) / PAGE_SIZE) + 1);
    for (let p = first; p <= last; p++) {
      const have = pages.loaded(p);
      if (have) fetchRows(have);
      else
        void pages.loadPage(p).then((r) => {
          if (r.status === "ok") fetchRows(r.data);
        });
    }
  };

  // A new result set or column set fills the window the table is showing.
  const loadRef = useRef(loadRange);
  useEffect(() => {
    latest.current = { key, rows };
    loadRef.current = loadRange;
  });
  useEffect(() => {
    loadRef.current(lastRange.current);
  }, [key, pages]);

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
