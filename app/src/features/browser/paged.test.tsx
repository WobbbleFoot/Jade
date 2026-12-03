/**
 * The Browser on the paged search command (WIRE-P15.01b): `browser_search_page` returns 100 ids
 * and the total; the grid is sized from the total and only the pages in view are ever fetched.
 * The SAFETY tests at the end pin that an index never acts on a different card than the one the
 * user saw selected (apple-designer's binding condition).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  type BrowserColumn,
  type BrowserMode,
  type BrowserPage,
  type BrowserRow,
  commands,
  type OpOutput,
} from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { ResultPages } from "./pages";
import { BROWSER_VIEW_KEY } from "./view-prefs";

const withApi = (over: Partial<BrowserApi>): BrowserApi => ({ ...commands, ...over });
const ERR = (kind: AppError["kind"]): AppError => ({ kind, message: "boom" });
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const op = <T,>(output: T) =>
  Promise.resolve({
    status: "ok" as const,
    data: { output, changes: {}, op: "updateCard" } as unknown as OpOutput<T>,
  });

/** Ids `1..total` (id = index + 1), served a page at a time like core does. */
function pager(total: number) {
  const search = vi.fn(
    (_s: string, _m: BrowserMode, _c: BrowserColumn, _r: boolean, offset: number, limit: number) =>
      ok<BrowserPage>({
        ids: Array.from(
          { length: Math.max(0, Math.min(limit, total - offset)) },
          (_, i) => offset + i + 1,
        ),
        total,
      }),
  );
  return search;
}

const rowOf = (id: number, cols: readonly BrowserColumn[]): BrowserRow => ({
  id,
  cells: cols.map((c) => ({
    value: { kind: "text" as const, value: `${c} ${String(id)}` },
    isRtl: false,
  })),
  state: "default",
});
const rowsApi = (gate?: Promise<void>) =>
  vi.fn(async (want: number[], _m: BrowserMode, cols: BrowserColumn[]) => {
    await gate;
    return { status: "ok" as const, data: want.map((id) => rowOf(id, cols)) };
  });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

describe("paged search", { timeout: 20_000 }, () => {
  it("1: asks for page 0 only and sizes the grid from its total", async () => {
    const page = pager(200_000);
    const unpaged = vi.fn(commands.browserSearch);
    renderThemed(
      <Browser
        api={withApi({ browserSearchPage: page, browserSearch: unpaged, browserRows: rowsApi() })}
      />,
    );
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(grid).toHaveAttribute("aria-rowcount", "200001");
    });
    expect(page.mock.calls[0]).toEqual(["", "cards", "sortField", false, 0, 100]);
    expect(screen.getByRole("status")).toHaveTextContent("200,000 cards shown");
    expect(unpaged).not.toHaveBeenCalled();
  });

  it("2: fetches only the pages near the window, never past the total", async () => {
    const page = pager(150);
    renderThemed(<Browser api={withApi({ browserSearchPage: page, browserRows: rowsApi() })} />);
    await screen.findByText("sortField 1");
    await waitFor(() => {
      expect(page.mock.calls.map((c) => c[4]).sort()).toEqual([0, 100]);
    });
  });

  it("3: dedupes an in-flight page and serves a loaded one from the cache", async () => {
    const page = pager(1000);
    const pages = new ResultPages(
      { browserSearchPage: page, browserSearch: commands.browserSearch },
      { text: "", mode: "cards", column: "sortField", reverse: false },
      1,
    );
    const [a, b] = await Promise.all([pages.loadPage(1), pages.loadPage(1)]);
    await pages.loadPage(1);
    expect(page).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(pages.idAt(150)).toBe(151);
    expect(pages.idAt(5)).toBeUndefined();
  });

  it("4: a sort refetches page 0 with the new order", async () => {
    const page = pager(300);
    renderThemed(<Browser api={withApi({ browserSearchPage: page, browserRows: rowsApi() })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Deck" }));
    await waitFor(() => {
      expect(page).toHaveBeenCalledWith("", "cards", "deck", false, 0, 100);
    });
  });

  it("5: switching mode refetches page 0 for that mode", async () => {
    const page = pager(300);
    renderThemed(<Browser api={withApi({ browserSearchPage: page, browserRows: rowsApi() })} />);
    await screen.findByRole("grid", { name: "Cards" });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search cards" }), {
      key: "t",
      code: "KeyT",
      ctrlKey: true,
      altKey: true,
    });
    await screen.findByRole("grid", { name: "Notes" });
    await waitFor(() => {
      expect(page).toHaveBeenCalledWith("", "notes", "sortField", false, 0, 100);
    });
  });

  it("6: a column change re-fetches rows only, not the search", async () => {
    const page = pager(300);
    const rows = rowsApi();
    renderThemed(<Browser api={withApi({ browserSearchPage: page, browserRows: rows })} />);
    await screen.findByText("sortField 1");
    const pageCalls = page.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "View" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Reviews" }));
    await waitFor(() => {
      expect(rows.mock.calls.some((c) => c[2].includes("reps"))).toBe(true);
    });
    expect(page.mock.calls.length).toBe(pageCalls);
  });

  it("7: the keyboard moves over rows that have not loaded yet", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const page = pager(5000);
    const api = withApi({ browserSearchPage: page, browserRows: rowsApi(gate) });
    renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2);
    });
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const second = within(grid)
      .getAllByRole("row")
      .find((r) => r.getAttribute("aria-rowindex") === "3");
    expect(second).toHaveAttribute("aria-busy", "true");
    expect(second).toHaveAttribute("aria-selected", "true");
    // (Scrolling to the end needs real layout; the window-follows-the-cursor part is in e2e.)
    release();
    expect(await within(grid).findByText("sortField 2")).toBeInTheDocument();
    expect(second).not.toHaveAttribute("aria-busy");
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(page.mock.calls.every((c) => c[4] <= 200)).toBe(true);
  });

  it("8: unloaded rows keep their aria-rowindex and are marked busy", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const api = withApi({ browserSearchPage: pager(1000), browserRows: rowsApi(gate) });
    renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(3);
    });
    expect(grid).toHaveAttribute("aria-rowcount", "1001");
    const body = within(grid)
      .getAllByRole("row")
      .filter((r) => r.getAttribute("aria-rowindex") !== "1");
    expect(body.map((r) => r.getAttribute("aria-rowindex")).slice(0, 3)).toEqual(["2", "3", "4"]);
    for (const r of body) expect(r).toHaveAttribute("aria-busy", "true");
    release();
    await screen.findByText("sortField 1");
    expect(within(grid).getAllByRole("row")[1]).not.toHaveAttribute("aria-busy");
  });

  it("9: a failing first page shows the error and Retry asks again", async () => {
    const page = vi.fn(() => Promise.resolve({ status: "error" as const, error: ERR("Internal") }));
    renderThemed(<Browser api={withApi({ browserSearchPage: page })} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(page.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("10: a slow answer to an old search never overwrites the new one", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const api = withApi({
      browserRows: rowsApi(),
      browserSearchPage: async (s, m, c, r, offset, limit) => {
        if (s === "slow") {
          await gate;
          return { status: "ok" as const, data: { ids: [1, 2, 3], total: 3 } };
        }
        return pager(7)(s, m, c, r, offset, limit);
      },
    });
    renderThemed(<Browser api={api} initialSearch="slow" />);
    const box = await screen.findByRole("combobox", { name: "Search cards" });
    await userEvent.clear(box);
    await userEvent.type(box, "fast{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("7 cards shown");
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(screen.getByRole("status")).toHaveTextContent("7 cards shown");
  });

  it("11: the paged mock answers cid: and nid: searches", async () => {
    const cards = await commands.browserSearch("", "cards", "sortField", false);
    const first = cards.status === "ok" ? cards.data[0] : undefined;
    expect(first).toBeDefined();
    if (first === undefined) return;
    const byCid = await commands.browserSearchPage(
      `cid:${String(first)}`,
      "cards",
      "sortField",
      false,
      0,
      100,
    );
    expect(byCid).toEqual({ status: "ok", data: { ids: [first], total: 1 } });
    const asNotes = await commands.browserSearchPage(
      `cid:${String(first)}`,
      "notes",
      "sortField",
      false,
      0,
      100,
    );
    expect(asNotes.status === "ok" && asNotes.data.total).toBe(1);
    const noteId = asNotes.status === "ok" ? asNotes.data.ids[0] : undefined;
    const byNid = await commands.browserSearchPage(
      `nid:${String(noteId)}`,
      "cards",
      "sortField",
      false,
      0,
      100,
    );
    expect(byNid.status === "ok" && byNid.data.ids).toContain(first);
  });

  it("12: row heights come from the tokens only", () => {
    const files = import.meta.glob<string>(["./api.ts", "./pages.ts", "./ResultsTable.tsx"], {
      eager: true,
      query: "?raw",
      import: "default",
    });
    expect(Object.keys(files).length).toBe(3);
    for (const [name, src] of Object.entries(files)) {
      const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, name).not.toMatch(/\b\d+(\.\d+)?px\b|rowHeight|ROW_HEIGHT|clientHeight/);
    }
  });

  it("13: a refresh refetches page 0 (after an op or an undo)", async () => {
    const page = pager(300);
    const { s, api } = (() => {
      const s = {
        schedulerBuryOrSuspend: vi.fn(() => op(1)),
        collectionUndo: vi.fn(() => op(null)),
      };
      return { s, api: withApi({ browserSearchPage: page, browserRows: rowsApi(), ...s }) };
    })();
    renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await screen.findByText("sortField 1");
    const before = page.mock.calls.filter((c) => c[4] === 0).length;
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "j", ctrlKey: true });
    await waitFor(() => {
      expect(s.schedulerBuryOrSuspend).toHaveBeenCalledWith([1], "suspend");
    });
    await waitFor(() => {
      expect(page.mock.calls.filter((c) => c[4] === 0).length).toBe(before + 1);
    });
  });
});

describe("paged selection is safe (apple-designer, binding)", { timeout: 20_000 }, () => {
  const stale = /results changed/;

  function world(total: number, over: Partial<BrowserApi> = {}) {
    const page = pager(total);
    const s = {
      schedulerBuryOrSuspend: vi.fn(() => op(1)),
      schedulerUnsuspend: vi.fn(() => op(1)),
      browserToggleMark: vi.fn(() => op(1)),
      collectionUndo: vi.fn(() => op(null)),
    };
    const unpaged = vi.fn<typeof commands.browserSearch>(() =>
      ok(Array.from({ length: total }, (_, i) => i + 1)),
    );
    const api = withApi({
      browserSearchPage: page,
      browserSearch: unpaged,
      browserRows: rowsApi(),
      ...s,
      ...over,
    });
    return { page, s, unpaged, api };
  }

  async function open(api: BrowserApi) {
    renderThemed(
      <>
        <Browser api={api} />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await screen.findByText("sortField 1");
    return grid;
  }
  const rowAt = (grid: HTMLElement, index: number) => {
    const el = within(grid)
      .getAllByRole("row")
      .find((r) => r.getAttribute("aria-rowindex") === String(index + 2));
    if (!el) throw new Error(`row ${String(index)} not rendered`);
    return el;
  };

  it("(a) the selection is cleared when the search generation changes", async () => {
    const { api } = world(300);
    const grid = await open(api);
    const user = userEvent.setup();
    await user.click(rowAt(grid, 0));
    await user.keyboard("{Shift>}");
    await user.click(rowAt(grid, 1));
    await user.keyboard("{/Shift}");
    expect((await screen.findAllByText("2 selected")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Deck" }));
    await waitFor(() => {
      expect(screen.queryByText("2 selected")).not.toBeInTheDocument();
    });
    await within(grid).findByText("sortField 1");
    for (const r of within(grid).getAllByRole("row").slice(1))
      expect(r).toHaveAttribute("aria-selected", "false");
  });

  it("(b) a bulk action whose results moved does nothing and says so", async () => {
    let release: (ids: number[]) => void = () => undefined;
    const gate = new Promise<number[]>((r) => {
      release = r;
    });
    const { api, s } = world(300, {
      searchNotes: async () => ({ status: "ok" as const, data: await gate }),
    });
    const grid = await open(api);
    const user = userEvent.setup();
    await user.click(rowAt(grid, 0));
    // Toggle Mark converts the selection to notes (async). The results move while it waits.
    fireEvent.keyDown(grid, { key: "k", code: "KeyK", ctrlKey: true, shiftKey: true });
    await user.click(screen.getByRole("button", { name: "Deck" }));
    await within(grid).findByText("sortField 1");
    await act(async () => {
      release([9]);
      await Promise.resolve();
    });
    expect(await screen.findAllByText(stale)).not.toHaveLength(0);
    expect(s.browserToggleMark).not.toHaveBeenCalled();
  });

  it("(c) select-all then act uses that generation's unpaged ids, once", async () => {
    const { api, s, unpaged } = world(250);
    const atAct = { unpaged: -1 };
    s.schedulerBuryOrSuspend.mockImplementation(() => {
      atAct.unpaged = unpaged.mock.calls.length;
      return op(1);
    });
    const grid = await open(api);
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "a", ctrlKey: true, metaKey: true });
    await waitFor(() => {
      expect(screen.getAllByText("250 selected").length).toBeGreaterThan(0);
    });
    fireEvent.keyDown(grid, { key: "j", code: "KeyJ", ctrlKey: true, metaKey: true });
    await waitFor(() => {
      expect(s.schedulerBuryOrSuspend).toHaveBeenCalledTimes(1);
    });
    // Resolving made exactly one unpaged call (the refresh after the op makes its own, later).
    expect(atAct.unpaged).toBe(1);
    expect(unpaged).toHaveBeenCalledWith("", "cards", "sortField", false);
    const [ids, kind] = s.schedulerBuryOrSuspend.mock.calls[0] as unknown as [number[], string];
    expect(kind).toBe("suspend");
    expect(ids).toHaveLength(250);
    expect(ids[0]).toBe(1);
    expect(ids[249]).toBe(250);
  });

  it("(c2) select-all on a result that changed under it refuses", async () => {
    const { api, s } = world(250, {
      // The collection shrank between the first page and the select-all resolution.
      browserSearch: () => ok(Array.from({ length: 249 }, (_, i) => i + 1)),
    });
    const grid = await open(api);
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "a", ctrlKey: true, metaKey: true });
    await waitFor(() => {
      expect(screen.getAllByText("250 selected").length).toBeGreaterThan(0);
    });
    fireEvent.keyDown(grid, { key: "j", code: "KeyJ", ctrlKey: true, metaKey: true });
    expect(await screen.findAllByText(stale)).not.toHaveLength(0);
    expect(s.schedulerBuryOrSuspend).not.toHaveBeenCalled();
  });

  it("(e) after an op the search re-runs and the same cards stay selected, by id", async () => {
    // The op moves card 3 to the top: new indices, same ids.
    let moved = false;
    const base = pager(300);
    const { api, s } = world(300, {
      browserSearchPage: (s, m, c, r, o, l) =>
        moved
          ? ok<BrowserPage>({
              ids: [
                3,
                ...Array.from({ length: Math.min(99, 299) }, (_, i) => (i < 2 ? i + 1 : i + 2)),
              ],
              total: 300,
            })
          : base(s, m, c, r, o, l),
      browserSearch: () => ok([3, 1, 2, ...Array.from({ length: 297 }, (_, i) => i + 4)]),
    });
    const grid = await open(api);
    const user = userEvent.setup();
    await user.click(rowAt(grid, 2));
    s.schedulerBuryOrSuspend.mockImplementation(() => {
      moved = true;
      return op(1);
    });
    fireEvent.keyDown(grid, { key: "j", code: "KeyJ", ctrlKey: true, metaKey: true });
    await waitFor(() => {
      expect(s.schedulerBuryOrSuspend).toHaveBeenCalledWith([3], "suspend");
    });
    await waitFor(() => {
      expect(rowAt(grid, 0)).toHaveAttribute("aria-selected", "true");
    });
    expect(rowAt(grid, 2)).toHaveAttribute("aria-selected", "false");
    expect(screen.getAllByText("1 selected").length).toBeGreaterThan(0);
  });

  it("(d) a selected index acts on the id that was in that row", async () => {
    const { api, s, unpaged } = world(300);
    const atAct = { unpaged: -1 };
    s.schedulerBuryOrSuspend.mockImplementation(() => {
      atAct.unpaged = unpaged.mock.calls.length;
      return op(1);
    });
    const grid = await open(api);
    const user = userEvent.setup();
    await user.click(rowAt(grid, 2));
    fireEvent.keyDown(grid, { key: "j", code: "KeyJ", ctrlKey: true, metaKey: true });
    await waitFor(() => {
      expect(s.schedulerBuryOrSuspend).toHaveBeenCalledWith([3], "suspend");
    });
    // Everything selected was on screen, so no unpaged call was needed to act.
    expect(atAct.unpaged).toBe(0);
  });

  it("(f) the unpaged call asks for the search the pages came from, not the box", async () => {
    const unpaged = vi.fn<typeof commands.browserSearch>(() =>
      ok(Array.from({ length: 250 }, (_, i) => i + 1)),
    );
    const pages = new ResultPages(
      { browserSearchPage: pager(250), browserSearch: unpaged },
      { text: "dog", mode: "notes", column: "deck", reverse: true },
      4,
    );
    await pages.loadPage(0);
    const r = await pages.resolve(new Set([0, 249]));
    expect(r).toEqual({ status: "ok", data: [1, 250] });
    expect(unpaged).toHaveBeenCalledWith("dog", "notes", "deck", true);
    // A loaded page that disagrees with the unpaged order means the results moved: refuse.
    const moved = new ResultPages(
      {
        browserSearchPage: pager(250),
        browserSearch: () => ok(Array.from({ length: 250 }, (_, i) => 250 - i)),
      },
      { text: "dog", mode: "notes", column: "deck", reverse: true },
      5,
    );
    await moved.loadPage(0);
    expect(await moved.resolve(new Set([0, 249]))).toEqual({ status: "stale" });
  });
});
