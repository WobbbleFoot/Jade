/**
 * Browser IPC surface and state. Search, sorting and cell text all come from core
 * (`browser_search_page` → 100 ids and the total, `browser_rows` → cells for those ids); the grid
 * is sized from the total and only the pages near the window are fetched and cached, so a
 * 200k-row result never loads all rows.
 */
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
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
import { type PageQuery, ResultPages, type RowRange } from "./pages";

export type BrowserApi = Pick<
  typeof commands,
  | "browserColumns"
  | "browserSearch"
  | "browserSearchPage"
  | "browserIndexOf"
  | "browserRows"
  | "searchBuild"
  | "decksTree"
  | "tagsTree"
  | "notetypesNames"
  | "configGetJson"
  | "renderCard"
  | "tagsAll"
  | "notesUpdate"
  | "notesGetImageOcclusion"
  | "notesAddImageOcclusion"
  | "notesUpdateImageOcclusion"
  | "mediaAddFile"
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

/** The search text is the problem, not the collection: clearing it helps, trying again doesn't. */
export const isInvalidSearch = (error: AppError) =>
  error.kind === "SearchError" || error.kind === "InvalidInput";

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
          : { state: "error", error: r.error, invalid: isInvalidSearch(r.error) },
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

  /** Runs `next` as a new generation and returns its result set (a sort carries ids over). */
  const apply = (next: Query): ResultPages => {
    queryRef.current = next;
    setQuery(next);
    return start(next);
  };

  const setColumns = (next: BrowserColumn[]) => {
    setUserColumns((u) => ({ ...u, [query.mode]: next }));
  };

  const rerun = (): ResultPages => start(queryRef.current);

  const shownPages = useRef<ResultPages | null>(null);
  useEffect(() => {
    shownPages.current = search.state === "ok" ? search.pages : null;
  });
  /**
   * The current search run again behind the results on show (a change made elsewhere): the first
   * page and the rows `onShow` are loaded, nothing changes yet. Null when it failed (the results
   * on show stay) or when a new search, begun after this and so after the change, came first. One
   * at a time: two at once would drop the later one's result (`refreshQuietly` sees to it).
   */
  const prepare = async (onShow: RowRange): Promise<ResultPages | null> => {
    const from = generationRef.current;
    const next = new ResultPages(api, queryRef.current, from + 1, shownPages.current);
    const first = await next.loadPage(0);
    if (first.status === "ok") await next.loadRows(onShow);
    return first.status === "ok" && generationRef.current === from ? next : null;
  };
  /** Shows prepared results as the next generation; false when another search came first. */
  const commit = (next: ResultPages): boolean => {
    if (generationRef.current !== next.generation - 1) return false;
    generationRef.current = next.generation;
    setGeneration(next.generation);
    setSearch({ state: "ok", total: next.total ?? 0, pages: next });
    return true;
  };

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
    prepare,
    commit,
    retry: rerun,
    setColumns,
  };
}

const EMPTY_ROWS: ReadonlyMap<number, BrowserRow> = new Map();
const NO_IDS: ReadonlySet<number> = new Set();

/**
 * Row cells for one search generation, a page at a time. `key` identifies what the cells depend
 * on (generation, mode, columns); rows from an older key are ignored, so no effect is needed to
 * clear the cache. Ids come from `pages`; cells from `browser_rows`. `failed` holds the ids whose
 * last fetch failed (until a later fetch for them starts), so a caller can tell "still loading"
 * from "could not be loaded". `gone` holds the ids an ok reply left out (the card or note was
 * deleted since the search ran); they are not asked for again under this key.
 */
export function useRowCache(
  api: Pick<BrowserApi, "browserRows">,
  pages: ResultPages | null,
  columns: readonly BrowserColumn[],
  mode: BrowserMode,
  /** Kept at the rows on screen, for whoever replaces the results (`prepare`). */
  rowsShownRef?: RefObject<RowRange>,
) {
  const key = `${String(pages?.cells ?? -1)}|${mode}|${columns.join(",")}`;
  const [cache, setCache] = useState<{
    key: string;
    rows: ReadonlyMap<number, BrowserRow>;
    failed: ReadonlySet<number>;
    gone: ReadonlySet<number>;
  }>({ key, rows: EMPTY_ROWS, failed: NO_IDS, gone: NO_IDS });
  const current = cache.key === key;
  const rows = current ? cache.rows : EMPTY_ROWS;
  const failed = current ? cache.failed : NO_IDS;
  const gone = current ? cache.gone : NO_IDS;
  const latest = useRef({ key, rows, failed, gone });
  const inflight = useRef<{ key: string; ids: Set<number> }>({ key, ids: new Set() });
  /** Last window the table showed; before the first report, assume the first screen. */
  const lastRange = useRef({ start: 0, end: 40 });
  /** Bumped by `refetch`: a reply to a request sent before it may predate an edit, so it is dropped. */
  const epoch = useRef(0);

  const fetchRows = (ids: readonly number[]) => {
    if (inflight.current.key !== key) inflight.current = { key, ids: new Set() };
    const pending = inflight.current.ids;
    const known = latest.current;
    const want = ids.filter((id) => !known.rows.has(id) && !known.gone.has(id) && !pending.has(id));
    if (want.length === 0) return;
    for (const id of want) pending.add(id);
    const sentAt = epoch.current;
    // A retry of a failed row is loading again, not failed, until its reply says otherwise.
    if (want.some((id) => known.failed.has(id)))
      setCache((c) => {
        if (c.key !== key) return c;
        const lost = new Set(c.failed);
        for (const id of want) lost.delete(id);
        return { ...c, failed: lost };
      });
    void api.browserRows(want, mode, [...columns]).then((r) => {
      for (const id of want) pending.delete(id);
      // Dropped rows were evicted (or are being refetched): they load again when shown.
      if (sentAt !== epoch.current) return;
      setCache((c) => {
        // A reply for an older generation, mode or column set never replaces the current cache.
        if (key !== latest.current.key) return c;
        const same = c.key === key;
        const lost = new Set(same ? c.failed : NO_IDS);
        const base = same ? c.rows : EMPTY_ROWS;
        const wasGone = same ? c.gone : NO_IDS;
        if (r.status === "error") {
          for (const id of want) lost.add(id);
          return { key, rows: base, failed: lost, gone: wasGone };
        }
        const n = new Map(base);
        for (const row of r.data) n.set(row.id, row);
        const left = want.filter((id) => !n.has(id));
        for (const id of want) lost.delete(id);
        return {
          key,
          rows: n,
          failed: lost,
          gone: left.length ? new Set([...wasGone, ...left]) : wasGone,
        };
      });
    });
  };

  /** One page's ids (fetched first if needed), then their cells. */
  const loadPageRows = (p: ResultPages, page: number) => {
    const have = p.loaded(page);
    if (have) fetchRows(have);
    else
      void p.loadPage(page).then((r) => {
        if (r.status === "ok") fetchRows(r.data);
      });
  };

  const loadRange = (range: { start: number; end: number }) => {
    lastRange.current = range;
    if (rowsShownRef) rowsShownRef.current = range;
    if (!pages || range.end <= range.start) return;
    // Prefetch one page either side so scrolling rarely waits for a fetch.
    const first = Math.max(0, Math.floor(range.start / PAGE_SIZE) - 1);
    const last = Math.min(pages.pageCount() - 1, Math.floor((range.end - 1) / PAGE_SIZE) + 1);
    for (let p = first; p <= last; p++) loadPageRows(pages, p);
  };

  /**
   * The page and cells of row `index` alone (the cursor carried off screen by a sort), without
   * moving the window the next result set fills.
   */
  const loadIndex = (index: number) => {
    if (!pages || index < 0) return;
    loadPageRows(pages, Math.floor(index / PAGE_SIZE));
  };

  /**
   * After an edit (BROWSE-EDIT R7): the rows on screen (plus `extra`, e.g. an off-screen cursor)
   * are fetched again and replaced in place under the same key, so the edited note's row (and, in
   * cards mode, its sibling cards) shows the new text without a new search: selection, cursor and
   * scroll stay, and a row that no longer matches the search stays too. Every other cached row is
   * evicted and loads again when shown, and replies to requests sent before this one are dropped.
   * A failed refetch keeps the cells it had. `anew`: also ask again for rows found gone before.
   */
  const refetch = (extra: readonly number[] = [], anew = false) => {
    if (!pages) return;
    const at = ++epoch.current;
    const { start, end } = lastRange.current;
    const ids = new Set<number>(extra);
    for (let i = Math.max(0, start); i < Math.min(end, pages.total ?? 0); i++) {
      const id = pages.idAt(i);
      if (id !== undefined && (anew || !latest.current.gone.has(id))) ids.add(id);
    }
    inflight.current = { key, ids: new Set(ids) };
    setCache((c) => {
      if (c.key !== key) return c;
      const kept = new Map<number, BrowserRow>();
      for (const id of ids) {
        const row = c.rows.get(id);
        if (row) kept.set(id, row);
      }
      return { ...c, rows: kept, gone: anew ? NO_IDS : c.gone };
    });
    const want = [...ids];
    if (want.length === 0) return;
    void api.browserRows(want, mode, [...columns]).then((r) => {
      if (inflight.current.key === key) for (const id of want) inflight.current.ids.delete(id);
      if (at !== epoch.current) return;
      setCache((prev) => {
        if (key !== latest.current.key) return prev;
        const c = prev.key === key ? prev : { key, rows: EMPTY_ROWS, failed: NO_IDS, gone: NO_IDS };
        const n = new Map(c.rows);
        const lost = new Set(c.failed);
        if (r.status === "error") {
          // Rows that kept their cells show them; the others are failed, never left loading.
          for (const id of want) if (!n.has(id)) lost.add(id);
          return { ...c, failed: lost };
        }
        for (const row of r.data) {
          n.set(row.id, row);
          lost.delete(row.id);
        }
        // Left out of the reply: deleted since the search ran, as `fetchRows` treats them.
        const left = want.filter((id) => !r.data.some((row) => row.id === id));
        for (const id of left) n.delete(id);
        const gone = left.length ? new Set([...c.gone, ...left]) : c.gone;
        return { ...c, rows: n, failed: lost, gone };
      });
    });
  };

  // A new result set or column set fills the window the table is showing. Results that quietly
  // replaced others keep their cells until these are read again; a row that was gone may be back.
  const loadRef = useRef<{ loadRange: typeof loadRange; renew: () => void }>({
    loadRange,
    renew: () => undefined,
  });
  const filled = useRef({ key, pages });
  useEffect(() => {
    latest.current = { key, rows, failed, gone };
    loadRef.current = {
      loadRange,
      renew: () => {
        refetch([], true);
      },
    };
  });
  useEffect(() => {
    const before = filled.current;
    filled.current = { key, pages };
    if (before.key === key && before.pages !== pages) {
      const { start, end } = lastRange.current;
      const by = pages?.movedBy ?? 0;
      lastRange.current = { start: Math.max(0, start + by), end: Math.max(0, end + by) };
      loadRef.current.renew();
    }
    loadRef.current.loadRange(lastRange.current);
  }, [key, pages]);

  return { rows, failed, gone, loadRange, loadIndex, refetch };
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
