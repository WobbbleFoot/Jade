import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  type BrowserColumn,
  type BrowserColumnInfo,
  commands,
  type DeckTreeNode,
  type TagTreeNode,
} from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { BrowserApi } from "./api";
import { findDeckId } from "./BulkActions";
import { Browser } from "./Browser";
import { BROWSER_VIEW_KEY } from "./view-prefs";
import {
  combineFor,
  completions,
  deckNames,
  defaultColumns,
  idsToFetch,
  sidebarNodes,
  tagNames,
  termId,
  termOf,
  termsFor,
  toggleColumn,
} from "./model";
import { columnLabel } from "./strings";
import { commandBus } from "../../platform";

const ERR = (kind: AppError["kind"]): AppError => ({ kind, message: "boom" });
const withApi = (over: Partial<BrowserApi>): BrowserApi => ({ ...commands, ...over });
const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  // The Browser remembers its view on the device (view-prefs.ts); each test starts fresh.
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

describe("model", () => {
  it("round-trips sidebar term ids", () => {
    expect(termOf(termId({ deck: "A::B" }))).toEqual({ deck: "A::B" });
    expect(termOf("section:decks")).toBeNull();
    expect(termOf("term:{bad")).toBeNull();
  });

  it("combines sidebar clicks with modifiers", () => {
    expect(combineFor({ altKey: true, metaKey: false, ctrlKey: false })).toBe("and");
    expect(combineFor({ altKey: false, metaKey: true, ctrlKey: false })).toBe("or");
    expect(combineFor({ altKey: false, metaKey: false, ctrlKey: false })).toBe("replace");
    expect(termsFor("and", "dog", { tag: "x" })).toEqual([{ text: "dog" }, { tag: "x" }]);
    expect(termsFor("and", " ", { tag: "x" })).toEqual([{ tag: "x" }]);
    expect(termsFor("replace", "dog", { tag: "x" })).toEqual([{ tag: "x" }]);
  });

  it("builds sidebar sections with full deck names", () => {
    const decks: DeckTreeNode = {
      deckId: 0,
      name: "",
      level: 0,
      collapsed: false,
      filtered: false,
      children: [
        {
          deckId: 2,
          name: "Lang",
          level: 1,
          collapsed: false,
          filtered: false,
          children: [
            { deckId: 3, name: "ES", level: 2, collapsed: false, filtered: false, children: [] },
          ],
        },
      ],
    };
    const nodes = sidebarNodes({
      saved: { Leeches: "tag:leech" },
      decks,
      notetypes: ["Basic"],
      tags: [],
    });
    expect(nodes.map((n) => n.label)).toEqual([
      "Saved Searches",
      "Today",
      "Flags",
      "Card State",
      "Decks",
      "Note Types",
      "Tags",
    ]);
    const deckSection = nodes.find((n) => n.id === "section:decks");
    expect(termOf(deckSection?.children?.[0]?.children?.[0]?.id ?? "")).toEqual({
      deck: "Lang::ES",
    });
  });

  /**
   * IMPORT-LIMITS: 99 levels is the deepest tree the core sends (`MAX_NESTING`). What is stored
   * deeper is on the last level, named with every level left, so the full names are the real ones.
   */
  it("walks the deepest deck and tag trees the core sends", () => {
    const flags = { collapsed: false, filtered: false };
    const nameOf = (levels: number) => Array.from({ length: levels }, () => "a").join("::");
    const deepest = nameOf(100);
    // The tag has no node of its own for level 99; the deck has one, and is shown next to it.
    let decks: DeckTreeNode[] = [
      { deckId: 100, name: "a::a", level: 98, ...flags, children: [] },
      { deckId: 99, name: "a", level: 98, ...flags, children: [] },
    ];
    let tags: TagTreeNode[] = [{ name: "a::a", fullName: deepest, collapsed: false, children: [] }];
    for (let level = 98; level >= 1; level--) {
      decks = [{ deckId: level, name: "a", level: level - 1, ...flags, children: decks }];
      tags = [{ name: "a", fullName: nameOf(level), collapsed: false, children: tags }];
    }
    const root = { deckId: 0, name: "", level: 0, ...flags };
    expect(deckNames({ ...root, children: decks }).slice(-2)).toEqual([deepest, nameOf(99)]);
    expect(findDeckId({ ...root, children: decks }, deepest)).toBe(100);
    expect(tagNames(tags).at(-1)).toBe(deepest);
    const nodes = sidebarNodes({
      saved: {},
      decks: { ...root, children: decks },
      notetypes: [],
      tags,
    });
    const leafId = (section: string) => {
      let node = nodes.find((n) => n.id === `section:${section}`);
      while (node?.children?.[0]) node = node.children[0];
      return node?.id ?? "";
    };
    expect(termOf(leafId("decks"))).toEqual({ deck: deepest });
    expect(termOf(leafId("tags"))).toEqual({ tag: deepest });
  });

  it("pages rows: whole pages, skipping cached ids, never the whole result", () => {
    const ids = Array.from({ length: 200_000 }, (_, i) => i + 1);
    const got = idsToFetch(ids, { start: 150_010, end: 150_050 }, () => false);
    expect(got).toHaveLength(100);
    expect(got[0]).toBe(150_001);
    expect(idsToFetch(ids, { start: 0, end: 10 }, (id) => id <= 50)).toHaveLength(50);
    expect(idsToFetch(ids, { start: 5, end: 5 }, () => false)).toEqual([]);
  });

  it("columns: defaults per mode and the last column stays", () => {
    const info: BrowserColumnInfo[] = (
      ["sortField", "deck", "due", "cardCount"] as BrowserColumn[]
    ).map((column) => ({
      column,
      labelKey: `browser.column.${column}`,
      sortable: true,
      cardsMode: column !== "cardCount",
      notesMode: column !== "due",
    }));
    expect(defaultColumns(info, "cards")).toEqual(["sortField", "deck", "due"]);
    expect(defaultColumns(info, "notes")).toEqual(["sortField", "cardCount", "deck"]);
    expect(toggleColumn(["deck"], "deck")).toEqual(["deck"]);
    expect(toggleColumn(["deck"], "due")).toEqual(["deck", "due"]);
    expect(columnLabel("browser.column.reps")).toBe("Reviews");
    expect(columnLabel("browser.column.newThing")).toBe("newThing");
  });

  it("autocompletes deck, tag, note, is and flag tokens", () => {
    const src = { decks: ["Spanish", "Spanish::Verbs"], tags: ["leech"], notetypes: ["Basic"] };
    expect(completions("dog deck:spa", src).map((c) => c.value)).toEqual([
      "dog deck:Spanish ",
      'dog deck:"Spanish::Verbs" ',
    ]);
    expect(completions("-tag:le", src)[0]?.value).toBe("-tag:leech ");
    expect(completions("is:su", src)[0]?.label).toBe("is:suspended");
    expect(completions("plain", src)).toEqual([]);
  });
});

describe("Browser", { timeout: 20_000 }, () => {
  it("searches, shows rows from core and the status bar", async () => {
    renderThemed(<Browser />);
    const table = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent(/\d+ cards shown/);
    expect(screen.getByRole("tree", { name: "Browser sidebar" })).toBeInTheDocument();
  });

  it("sidebar click builds the search through core; Option-click narrows with AND", async () => {
    const build = vi.fn(commands.searchBuild);
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser api={withApi({ searchBuild: build, browserSearchPage: search })} />);
    const flag = await screen.findByRole("treeitem", { name: "Red" });
    await userEvent.click(flag);
    await waitFor(() => {
      expect(build).toHaveBeenLastCalledWith([{ flag: "red" }], "and");
    });
    const box = screen.getByRole("combobox", { name: "Search cards" });
    await waitFor(() => {
      expect((box as HTMLInputElement).value).not.toBe("");
    });
    const current = (box as HTMLInputElement).value;
    const state = screen.getByRole("treeitem", { name: "Suspended" });
    fireEvent.pointerDown(state, { altKey: true });
    fireEvent.click(state, { altKey: true });
    await waitFor(() => {
      expect(build).toHaveBeenLastCalledWith([{ text: current }, { state: "suspended" }], "and");
    });
    expect(search).toHaveBeenCalled();
  });

  it("a sidebar row works again once the search has changed (LIST-CLICKS, finding 59)", async () => {
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser api={withApi({ browserSearchPage: search })} />);
    const box = await screen.findByRole("combobox", { name: "Search cards" });
    const flag = await screen.findByRole("treeitem", { name: "Red" });
    await userEvent.click(flag);
    await waitFor(() => {
      expect(box).not.toHaveValue("");
    });
    const query = (box as HTMLInputElement).value;
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(box).toHaveValue("");
    await waitFor(() => {
      expect(search).toHaveBeenLastCalledWith("", "cards", "sortField", false, 0, 100);
    });

    await userEvent.click(flag);
    await waitFor(() => {
      expect(box).toHaveValue(query);
    });
    expect(search).toHaveBeenLastCalledWith(query, "cards", "sortField", false, 0, 100);
    expect(flag).toHaveAttribute("aria-selected", "true");
    // The row shows as selected only while its search is the one in the field.
    await userEvent.type(box, " dog");
    expect(flag).toHaveAttribute("aria-selected", "false");
  });

  it.each([
    ["Alt-click (AND)", { altKey: true }],
    ["Ctrl-click (OR)", { ctrlKey: true }],
  ])("a plain click after %s on the same row searches for the row alone", async (_, modifier) => {
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser api={withApi({ browserSearchPage: search })} />);
    const box = await screen.findByRole("combobox", { name: "Search cards" });
    const flag = await screen.findByRole("treeitem", { name: "Red" });
    await userEvent.click(flag);
    await waitFor(() => {
      expect(box).not.toHaveValue("");
    });
    const alone = (box as HTMLInputElement).value;
    await userEvent.clear(box);
    await userEvent.type(box, "dog");

    fireEvent.pointerDown(flag, modifier);
    fireEvent.click(flag, modifier);
    await waitFor(() => {
      expect((box as HTMLInputElement).value).toMatch(/dog.+flag/);
    });
    const combined = (box as HTMLInputElement).value;
    await waitFor(() => {
      expect(search).toHaveBeenLastCalledWith(combined, "cards", "sortField", false, 0, 100);
    });
    // The field holds more than the row's own search, so the row isn't shown as selected.
    expect.soft(flag).toHaveAttribute("aria-selected", "false");

    await userEvent.click(flag);
    await waitFor(() => {
      expect(box).toHaveValue(alone);
    });
    expect(search).toHaveBeenLastCalledWith(alone, "cards", "sortField", false, 0, 100);
    expect(flag).toHaveAttribute("aria-selected", "true");
  });

  it("sorts through core when a header is clicked", async () => {
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser api={withApi({ browserSearchPage: search })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Deck" }));
    await waitFor(() => {
      expect(search).toHaveBeenLastCalledWith("", "cards", "deck", false, 0, 100);
    });
  });

  it("switches to notes mode with ⌘⌥T", async () => {
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser api={withApi({ browserSearchPage: search })} />);
    await screen.findByRole("grid", { name: "Cards" });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search cards" }), {
      key: "t",
      code: "KeyT",
      ctrlKey: true,
      altKey: true,
    });
    expect(await screen.findByRole("grid", { name: "Notes" })).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith("", "notes", "sortField", false, 0, 100);
  });

  it("explains an invalid search inline", async () => {
    const api = withApi({
      browserSearchPage: (text, ...rest) =>
        text.includes("(")
          ? Promise.resolve({ status: "error" as const, error: ERR("InvalidInput") })
          : commands.browserSearchPage(text, ...rest),
    });
    renderThemed(<Browser api={api} />);
    const box = await screen.findByRole("combobox", { name: "Search cards" });
    await userEvent.type(box, "(dog{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be understood");
    await userEvent.click(screen.getByRole("button", { name: "Show All" }));
    // Clearing the search focuses the field, which opens the recent-searches popup.
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByRole("grid", { name: "Cards" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("the focus after Show All (G35)", () => {
    const searched = async (reply: "nothing" | "invalid") => {
      const api = withApi({
        browserSearchPage: (text, ...rest) =>
          text !== "zzz"
            ? commands.browserSearchPage(text, ...rest)
            : reply === "nothing"
              ? Promise.resolve({ status: "ok" as const, data: { ids: [], total: 0 } })
              : Promise.resolve({ status: "error" as const, error: ERR("InvalidInput") }),
      });
      renderThemed(<Browser api={api} initialSearch="zzz" />);
      return screen.findByRole("button", { name: "Show All" });
    };

    it.each(["nothing", "invalid"] as const)(
      "%s found: goes to the search field",
      async (reply) => {
        const button = await searched(reply);
        act(() => {
          button.focus();
        });
        await userEvent.keyboard("{Enter}");
        expect(await screen.findByRole("grid", { name: "Cards" })).toBeInTheDocument();
        const box = screen.getByRole("combobox", { name: "Search cards" });
        expect(box).toHaveFocus();
        expect(box).toHaveValue("");
        expect(box).toHaveAttribute("aria-expanded", "false");
      },
    );

    it("stays on another control that has it", async () => {
      const button = await searched("nothing");
      const other = screen.getByRole("radio", { name: "Cards" });
      act(() => {
        other.focus();
      });
      fireEvent.click(button);
      expect(await screen.findByRole("grid", { name: "Cards" })).toBeInTheDocument();
      expect(other).toHaveFocus();
    });
  });

  it("shows the empty state", async () => {
    const api = withApi({
      browserSearchPage: () =>
        Promise.resolve({ status: "ok" as const, data: { ids: [], total: 0 } }),
    });
    renderThemed(<Browser api={api} initialSearch="zzz" />);
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0 cards shown");
  });

  it("virtualises 200k rows: only visible pages are fetched and rendered", async () => {
    const ids = Array.from({ length: 200_000 }, (_, i) => i + 1);
    const rows = vi.fn((want: number[], _m: unknown, cols: BrowserColumn[]) =>
      Promise.resolve({
        status: "ok" as const,
        data: want.map((id) => ({
          id,
          cells: cols.map((c) => ({
            value: { kind: "text" as const, value: `${c} ${String(id)}` },
            isRtl: false,
          })),
          state: "default" as const,
        })),
      }),
    );
    const api = withApi({
      browserSearchPage: (_s, _m, _c, _r, offset, limit) =>
        Promise.resolve({
          status: "ok" as const,
          data: { ids: ids.slice(offset, offset + limit), total: ids.length },
        }),
      browserRows: rows,
    });
    renderThemed(<Browser api={api} />);
    expect(
      await screen.findByText("sortField 1", undefined, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("200,000 cards shown");
    const grid = screen.getByRole("grid", { name: "Cards" });
    expect(within(grid).getAllByRole("row").length).toBeLessThan(80);
    // The visible window plus one prefetched page either side: a few pages, never the result.
    for (const call of rows.mock.calls) expect(call[0].length).toBeLessThanOrEqual(3 * 100);
    expect(rows.mock.calls.flatMap((c) => c[0]).length).toBeLessThan(1000);
  });

  it("every accessible name contains the visible text of its control", async () => {
    renderThemed(<Browser />);
    await screen.findByRole("treeitem", { name: "Red" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("grid", { name: "Cards" })).getAllByRole("row").length,
      ).toBeGreaterThan(1);
    });
    for (const role of ["button", "radio", "treeitem", "tab"] as const) {
      for (const el of screen.queryAllByRole(role)) {
        const visible = el.textContent.trim();
        if (visible !== "") expect(el).toHaveAccessibleName(containing(visible));
      }
    }
  });

  it("inspector's editor loads the active row's note while the row's cells are still loading", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const names = await commands.notetypesNames();
    const ntId = names.status === "ok" ? names.data[0]?.id : undefined;
    const nt = ntId === undefined ? null : await commands.notetypesGet(ntId);
    if (nt?.status !== "ok" || !nt.data) throw new Error("no note type in the mock");
    const notetype = nt.data;
    const front = notetype.fields[0]?.name ?? "";
    const api = withApi({
      browserSearchPage: () =>
        Promise.resolve({ status: "ok" as const, data: { ids: [11, 12], total: 2 } }),
      browserRows: async (want, _m, cols) => {
        await gate;
        return {
          status: "ok" as const,
          data: want.map((id) => ({
            id,
            cells: cols.map((c) => ({
              value: { kind: "text" as const, value: `${c}-${String(id)}` },
              isRtl: false,
            })),
            state: "default" as const,
          })),
        };
      },
      // Card N belongs to note N, whose first field is "front N".
      searchNotes: (text) =>
        Promise.resolve({ status: "ok" as const, data: [Number(text.replace("cid:", ""))] }),
      notesGet: (id) =>
        Promise.resolve({
          status: "ok" as const,
          data: {
            id,
            guid: `g${String(id)}`,
            notetypeId: notetype.id,
            mtime: 1,
            usn: 0,
            tags: [],
            fields: notetype.fields.map((_, i) => (i === 0 ? `front ${String(id)}` : "")),
            sortField: null,
            checksum: null,
          },
        }),
      notetypesGet: () => Promise.resolve({ status: "ok" as const, data: notetype }),
    });
    renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    // Activate the first row while its page is still loading.
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    await waitFor(() => {
      expect(within(inspector).getByRole("tab", { name: "Editor" })).toBeInTheDocument();
    });
    // The note comes from core on its own: the editor does not wait for the table's cells.
    const box = await within(inspector).findByRole("textbox", { name: front });
    expect(box).toHaveTextContent("front 11");
    expect(screen.queryByText("sortField-11")).not.toBeInTheDocument();
    release();
    expect(await within(grid).findByText("sortField-11")).toBeInTheDocument();
    expect(within(inspector).getByRole("textbox", { name: front })).toHaveTextContent("front 11");
  });
});

describe("Open in New Window button (A-Q24)", () => {
  it("dispatches openBrowseWindow through the command bus", async () => {
    const seen = vi.fn();
    const off = commandBus.register("openBrowseWindow", seen);
    renderThemed(<Browser />);
    await userEvent.click(await screen.findByRole("button", { name: "Open in New Window" }));
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it("is hidden when the Browser is already the detached window", async () => {
    window.history.pushState({}, "", "/?window=browse");
    try {
      renderThemed(<Browser />);
      await screen.findByRole("button", { name: "View" });
      expect(screen.queryByRole("button", { name: "Open in New Window" })).toBeNull();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });
});

describe("Browse look (AW-WORK-b1, DESIGN_SYSTEM §5.5, §2.2)", { timeout: 20_000 }, () => {
  const OLD_TYPE =
    /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
  const oldTokenClasses = (root: ParentNode) =>
    [...root.querySelectorAll("[class]")]
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));
  const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

  it("the rendered Browser tree uses no old type token (rows, inspector, invalid search)", async () => {
    const api = withApi({
      browserSearchPage: (text, ...rest) =>
        text.includes("(")
          ? Promise.resolve({ status: "error" as const, error: ERR("InvalidInput") })
          : commands.browserSearchPage(text, ...rest),
    });
    const { container } = renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    });
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    await within(inspector).findByRole("tab", { name: "Editor" });
    expect(oldTokenClasses(container)).toEqual([]);
    await userEvent.type(screen.getByRole("combobox", { name: "Search cards" }), "(dog{Enter}");
    await screen.findByRole("alert");
    expect(oldTokenClasses(container)).toEqual([]);
  });

  it("toolbar and status bar are single hairline bands, not boxes; footer text is fine", async () => {
    renderThemed(<Browser />);
    const box = await screen.findByRole("combobox", { name: "Search cards" });
    const toolbar = screen.getByRole("radiogroup", { name: "Show" }).parentElement;
    expect(toolbar?.contains(box)).toBe(true);
    const status = screen.getByRole("status");
    for (const band of [toolbar, status]) {
      const c = classes(band);
      expect(c).not.toContain("border");
      expect(c.some((k) => k.startsWith("rounded") || k.startsWith("shadow"))).toBe(false);
      expect(c.filter((k) => /^border-[btlrxy]$/.test(k))).toHaveLength(1);
      expect(c).toContain("border-separator");
    }
    expect(classes(status)).toContain("text-fine");
    expect(classes(screen.getByText(containing("-click to narrow")))).toContain("text-fine");
  });

  it.each([
    ["mac", "Option-click to narrow the search (AND), Command-click to widen it (OR)."],
    ["win", "Alt-click to narrow the search (AND), Ctrl-click to widen it (OR)."],
    ["linux", "Alt-click to narrow the search (AND), Ctrl-click to widen it (OR)."],
  ] as const)("the sidebar hint names the keys of %s (BROWSE-MODIFIER-HINT)", (platform, hint) => {
    renderThemed(<Browser />, { platform });
    expect(screen.getByText(/-click to narrow/)).toHaveTextContent(hint);
  });

  it("sidebar group headers are fine semibold", async () => {
    renderThemed(<Browser />);
    const tree = await screen.findByRole("tree", { name: "Browser sidebar" });
    const header = await within(tree).findByRole("treeitem", { name: "Flags" });
    expect(classes(header)).toEqual(expect.arrayContaining(["text-fine", "font-semibold"]));
  });

  it("inspector: field labels in ui, values in reading, the save status in fine", async () => {
    renderThemed(<Browser />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(1);
    });
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    await within(inspector).findByRole("tab", { name: "Editor" });
    const box = (await within(inspector).findAllByRole("textbox", {}, { timeout: 10_000 }))[0];
    const labelId = box?.getAttribute("aria-labelledby") ?? "";
    expect(classes(document.getElementById(labelId))).toContain("text-ui");
    expect(classes(box?.parentElement ?? null)).toContain("text-reading");
    expect(classes(within(inspector).getByRole("status"))).toContain("text-fine");
  });
});
