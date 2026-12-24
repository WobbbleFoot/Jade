/**
 * One search generation's ids, a page at a time (WIRE-P15.01b). Core answers `browser_search_page`
 * with `PAGE_SIZE` ids plus the total, so the grid is sized from page 0 and only the pages near the
 * window are ever fetched. A `ResultPages` is immutable in meaning: a new search, sort, mode or
 * refresh makes a new one (new `generation`), and everything tied to the old one (selection,
 * cached rows) is dropped with it. Rows are addressed by index; this is where an index becomes
 * a card or note id, so a selection can only ever resolve to the ids the user saw.
 */
import type { BrowserColumn, BrowserMode, commands } from "../../ipc/bindings";
import type { Result } from "../maintenance/api";
import { PAGE_SIZE } from "./model";

export type PagesApi = Pick<typeof commands, "browserSearchPage" | "browserSearch">;

export interface PageQuery {
  text: string;
  mode: BrowserMode;
  column: BrowserColumn;
  reverse: boolean;
}

/** Rows `start` up to, not including, `end`. */
export interface RowRange {
  start: number;
  end: number;
}

/** The selection no longer matches the results it was made in. */
export interface Stale {
  status: "stale";
}

export class ResultPages {
  /** Total matches, known once page 0 has arrived. */
  total: number | null = null;
  private readonly pages = new Map<number, readonly number[]>();
  private readonly inflight = new Map<number, Promise<Result<readonly number[]>>>();

  constructor(
    private readonly api: PagesApi,
    readonly query: PageQuery,
    readonly generation: number,
    /**
     * Results that quietly replace `shown` (the same search, run again behind it) keep its cells on
     * screen until their own are in. Any other search starts empty.
     */
    shown: ResultPages | null = null,
  ) {
    this.cells = shown?.cells ?? generation;
  }

  /** Which cell cache these results use: their own, or the one of the results they replace. */
  readonly cells: number;

  /** These quietly replaced other results (see the constructor). */
  get quiet(): boolean {
    return this.cells !== this.generation;
  }

  /** How many rows further down the row at the top of the view is than in the results before. */
  movedBy = 0;
  /** Where the view goes when these quietly replace other results: the row at its top. */
  top = 0;

  /** The pages of rows `start..end`, so replacing the results leaves no gap in the ones on show. */
  async loadRows({ start, end }: RowRange): Promise<void> {
    const last = Math.min(this.pageCount() - 1, Math.floor((end - 1) / PAGE_SIZE));
    const wanted: Promise<unknown>[] = [];
    for (let p = Math.floor(start / PAGE_SIZE); p <= last; p++) wanted.push(this.loadPage(p));
    await Promise.all(wanted);
  }

  /** The id at `index`, or undefined while its page has not loaded. */
  idAt(index: number): number | undefined {
    return this.pages.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE];
  }

  /** Where a loaded page shows `id`, or null. */
  indexOf(id: number): number | null {
    for (const [page, ids] of this.pages) {
      const at = ids.indexOf(id);
      if (at >= 0) return page * PAGE_SIZE + at;
    }
    return null;
  }

  loaded(page: number): readonly number[] | undefined {
    return this.pages.get(page);
  }

  /** Page numbers that exist for the known total. */
  pageCount(): number {
    return Math.ceil((this.total ?? 0) / PAGE_SIZE);
  }

  /** One page of ids; concurrent callers share one request, loaded pages are not refetched. */
  loadPage(page: number): Promise<Result<readonly number[]>> {
    const have = this.pages.get(page);
    if (have) return Promise.resolve({ status: "ok", data: have });
    const pending = this.inflight.get(page);
    if (pending) return pending;
    const q = this.query;
    const run = this.api
      .browserSearchPage(q.text, q.mode, q.column, q.reverse, page * PAGE_SIZE, PAGE_SIZE)
      .then((r): Result<readonly number[]> => {
        this.inflight.delete(page);
        if (r.status === "error") return r;
        // `adopt` came first: an index never changes its card within one generation.
        const known = this.pages.get(page);
        if (known) return { status: "ok", data: known };
        this.total = r.data.total;
        this.pages.set(page, r.data.ids);
        return { status: "ok", data: r.data.ids };
      });
    this.inflight.set(page, run);
    return run;
  }

  /** The ids of `indices` (ascending) when every one is on a loaded page, else null. */
  knownIds(indices: ReadonlySet<number>): number[] | null {
    const out: number[] = [];
    for (const i of [...indices].sort((a, b) => a - b)) {
      const id = this.idAt(i);
      if (id === undefined) return null;
      out.push(id);
    }
    return out;
  }

  /**
   * Whether `id` at `index` (null: not in the results) fits the pages loaded here. An index asked
   * for in another command can be from another moment, with the rows in another order.
   */
  fits(id: number, index: number | null): boolean {
    if (index === null) return ![...this.pages.values()].some((ids) => ids.includes(id));
    const there = this.idAt(index);
    return there === undefined ? index < (this.total ?? 0) : there === id;
  }

  /**
   * Takes `order` (every id, unpaged) for all pages, if it is the order the loaded ones have.
   * No page can then load later with another card at an index that was looked up in it.
   */
  adopt(order: readonly number[]): boolean {
    const same =
      order.length === this.total &&
      [...this.pages].every(([page, ids]) =>
        ids.every((id, i) => order[page * PAGE_SIZE + i] === id),
      );
    if (same)
      for (let page = 0; page < this.pageCount(); page++)
        if (!this.pages.has(page))
          this.pages.set(page, order.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));
    return same;
  }

  /**
   * The ids of the selected indices (ascending). Rows on screen resolve from the loaded pages; a
   * selection that reaches past them (select all, a long Shift range) asks core once for this
   * generation's whole unpaged result, and refuses if it no longer has the size the pages
   * reported, because then an index could point at another card.
   */
  async resolve(indices: ReadonlySet<number>): Promise<Result<number[]> | Stale> {
    const sorted = [...indices].sort((a, b) => a - b);
    const known = this.knownIds(indices);
    if (known) return { status: "ok", data: known };
    const q = this.query;
    const all = await this.api.browserSearch(q.text, q.mode, q.column, q.reverse);
    if (all.status === "error") return all;
    if (all.data.length !== this.total) return { status: "stale" };
    const out: number[] = [];
    for (const i of sorted) {
      const id = all.data[i];
      // A loaded page that disagrees with the unpaged order means the results moved.
      if (id === undefined || (this.idAt(i) ?? id) !== id) return { status: "stale" };
      out.push(id);
    }
    return { status: "ok", data: out };
  }
}
