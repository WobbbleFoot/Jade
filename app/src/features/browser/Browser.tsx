/**
 * The Browser (P11.09, DESIGN_SYSTEM §5.5): sidebar | search + virtual table | inspector, with a
 * status bar. Search, sort order, columns and cell text come from core; the table only asks for
 * the rows in view (a page at a time), so 200k results scroll without loading every row.
 */
import { formatCell } from "./cells";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import {
  Menu,
  MenuCheckboxItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "../../design/primitives/Menu";
import { SearchField } from "../../design/primitives/SearchField";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Sidebar } from "../../design/primitives/Sidebar";
import { SplitView } from "../../design/primitives/SplitView";
import type { TableColumn, TableDensity, TableSort } from "../../design/primitives/Table";
import type { BrowserColumn, BrowserMode, BrowserRow, RowState } from "../../ipc/bindings";
import { type Result, useAsync } from "../maintenance/api";
import { selectionIds } from "./bulk";
import type { Stale } from "./pages";
import { type BrowserApi, buildSearch, defaultApi, loadSidebar, useBrowserTable } from "./api";
import { ACTIONS } from "./actions-strings";
import { useBulkActions } from "./BulkActions";
import { Inspector } from "./Inspector";
import { ResultsTable } from "./ResultsTable";
import {
  columnsForMode,
  combineFor,
  completions,
  deckNames,
  sidebarNodes,
  tagNames,
  termOf,
  toggleColumn,
} from "./model";
import { columnLabel, FLAG_NAMES, STRINGS } from "./strings";
import {
  defaultViewStorage,
  loadBrowserView,
  saveBrowserView,
  type ViewStorage,
} from "./view-prefs";
import { AppWindow, SlidersHorizontal } from "lucide-react";
import { commandBus, currentWindowKind } from "../../platform";

/** Flag colour classes (static strings so the CSS build sees them). */
const FLAG_DOT: Readonly<Record<string, string>> = {
  red: "bg-flag-1",
  orange: "bg-flag-2",
  green: "bg-flag-3",
  blue: "bg-flag-4",
  pink: "bg-flag-5",
  turquoise: "bg-flag-6",
  purple: "bg-flag-7",
};

function stateLabel(state: RowState): string | null {
  if (state === "default") return null;
  if (typeof state === "object") {
    return state.flagged === "none" ? null : STRINGS.table.flag(FLAG_NAMES[state.flagged]);
  }
  return STRINGS.table[state];
}

/** Flag / suspended / marked indicator; colour is never the only signal (it has a name). */
function StateDot({ state }: { state: RowState }) {
  const label = stateLabel(state);
  if (!label) return <span className="inline-block size-2 shrink-0" aria-hidden />;
  const flag = typeof state === "object" ? state.flagged : null;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-flag={flag ?? undefined}
      className={`inline-block size-2 shrink-0 rounded-full ${flag ? FLAG_DOT[flag] : "bg-label-3"}`}
    />
  );
}

const NO_SELECTION: ReadonlySet<number | string> = new Set();

/** The selection: row indices of one search generation, or (briefly, after an op) held ids. */
interface Picked {
  generation: number;
  keys: ReadonlySet<number | string>;
  held: readonly number[] | null;
}
const NO_PICKED: Picked = { generation: -1, keys: NO_SELECTION, held: null };
const NO_ACTIVE = { id: null, row: null } as const;

export function Browser({
  api = defaultApi,
  initialSearch = "",
  initialMode,
  onExport,
  storage,
}: {
  api?: BrowserApi;
  initialSearch?: string;
  /** Default: the mode the browser was last left in. */
  initialMode?: BrowserMode;
  /** Where the view (density, mode, sort, columns) is remembered. Default localStorage. */
  storage?: ViewStorage | null;
  /** Export the selection (P11.16 wires this); the menu item is hidden without it. */
  onExport?: (mode: BrowserMode, ids: readonly number[]) => void;
}) {
  // The view as the user left it, on this device (view-prefs.ts).
  const [store] = useState(() => (storage === undefined ? defaultViewStorage() : storage));
  const [remembered] = useState(() => loadBrowserView(store));
  const t = useBrowserTable(
    api,
    {
      text: initialSearch,
      mode: initialMode ?? remembered.mode,
      column: remembered.column,
      reverse: remembered.reverse,
    },
    remembered.columns,
  );
  const [sidebar] = useAsync(() => loadSidebar(api), true);
  const [text, setText] = useState(initialSearch);
  const [density, setDensity] = useState<TableDensity>(remembered.density);
  const { mode, column, reverse } = t.query;
  const { userColumns } = t;
  useEffect(() => {
    saveBrowserView(store, { density, mode, column, reverse, columns: userColumns });
  }, [store, density, mode, column, reverse, userColumns]);
  // The selection is a set of row indices and belongs to one search generation: when the results
  // are searched, sorted, switched or refreshed it is gone, so an index can never reach a
  // different card than the one the user selected.
  // After an operation or an undo the search re-runs; the selection then rides along as `held`
  // ids (by id, not by index) until the new generation's indices are known, so nothing is lost
  // and nothing can point at another card.
  const [picked, setPicked] = useState<Picked>(NO_PICKED);
  const current = picked.generation === t.generation;
  const selection = current ? picked.keys : NO_SELECTION;
  const setSelection = (keys: ReadonlySet<number | string>) => {
    setPicked({ generation: t.generationRef.current, keys, held: null });
  };
  const [active, setActive] = useState<{ id: number | null; row: BrowserRow | null }>(NO_ACTIVE);
  const [recents, setRecents] = useState<string[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  /** Modifier keys of the last sidebar press (the Sidebar's onSelect has no event). */
  const modifiers = useRef({ altKey: false, metaKey: false, ctrlKey: false });

  const notes = t.query.mode === "notes";
  const pages = t.search.state === "ok" ? t.search.pages : null;
  const total = t.search.state === "ok" ? t.search.total : 0;
  const selectedCount = current ? (picked.held?.length ?? selection.size) : 0;
  // Latest state for code that runs after an await.
  const latest = useRef({ picked, pages });
  useEffect(() => {
    latest.current = { picked, pages };
  });

  /** The selected ids as cards or notes, or `stale` when the results moved since selecting. */
  const resolveSelection = async (
    generation: number,
    want: "cards" | "notes",
  ): Promise<Result<number[]> | Stale> => {
    const fresh = () => generation === t.generationRef.current;
    const { picked: sel, pages: p } = latest.current;
    if (!fresh() || sel.generation !== generation) return { status: "stale" };
    let ids: number[];
    if (sel.held) ids = [...sel.held];
    else {
      if (p?.generation !== generation) return { status: "stale" };
      const indices = new Set([...sel.keys].filter((k): k is number => typeof k === "number"));
      const r = await p.resolve(indices);
      if (r.status !== "ok") return r;
      ids = r.data;
    }
    if (!fresh()) return { status: "stale" };
    const converted = await selectionIds(api, mode, ids, want);
    return fresh() ? converted : { status: "stale" };
  };

  /** After an op or undo: re-run the search and carry the selection over by id. */
  const refreshKeepingSelection = () => {
    const { picked: sel, pages: old } = latest.current;
    const next = t.refresh();
    if (sel.generation !== t.generationRef.current - 1) return;
    const held = sel.held
      ? Promise.resolve<Result<number[]> | Stale>({ status: "ok", data: [...sel.held] })
      : old && old.generation === sel.generation
        ? old.resolve(
            new Set([...sel.keys].filter((k): k is number => typeof k === "number")),
          )
        : Promise.resolve<Result<number[]> | Stale>({ status: "stale" });
    void held.then(async (r) => {
      if (r.status !== "ok" || r.data.length === 0) return;
      const kept = r.data;
      const alive = () => t.generationRef.current === next.generation;
      if (!alive()) return;
      setPicked({ generation: next.generation, keys: NO_SELECTION, held: kept });
      const q = next.query;
      const [all] = await Promise.all([
        api.browserSearch(q.text, q.mode, q.column, q.reverse),
        next.loadPage(0),
      ]);
      if (!alive()) return;
      const want = new Set(kept);
      const keys = new Set<number>();
      // Only trust the order if it is the one page 0 reported (the collection did not move).
      if (all.status === "ok" && all.data.length === next.total) {
        for (const [i, id] of all.data.entries()) if (want.has(id)) keys.add(i);
      }
      setPicked((p) =>
        p.generation === next.generation && p.held === kept
          ? { generation: next.generation, keys, held: null }
          : p,
      );
    });
  };

  const bulk = useBulkActions({
    api,
    mode: t.query.mode,
    selectedCount,
    generation: t.generation,
    resolve: resolveSelection,
    activeState: active.row?.state ?? null,
    onChanged: refreshKeepingSelection,
    onSearch: (next) => {
      runText(next);
    },
    onExport,
  });

  const runText = (next: string) => {
    setText(next);
    setSelection(NO_SELECTION);
    setActive(NO_ACTIVE);
    if (next.trim() !== "") setRecents((r) => [next, ...r.filter((x) => x !== next)].slice(0, 10));
    t.apply({ ...t.query, text: next });
  };

  const onSidebarSelect = async (id: string) => {
    const term = termOf(id);
    if (!term) return;
    const combine = combineFor(modifiers.current);
    const terms = combine === "replace" || text.trim() === "" ? [term] : [{ text }, term];
    const r = await buildSearch(api, terms, combine === "or" ? "or" : "and");
    if (r.status === "ok") runText(r.data);
  };

  const setMode = (mode: BrowserMode) => {
    setSelection(NO_SELECTION);
    setActive(NO_ACTIVE);
    t.apply({ ...t.query, mode });
  };

  const sort: TableSort = {
    columnId: t.query.column,
    direction: t.query.reverse ? "descending" : "ascending",
  };

  const infoFor = (c: BrowserColumn) => t.info.find((i) => i.column === c);
  const tableColumns: TableColumn<BrowserRow>[] = t.columns.map((c, index) => ({
    id: c,
    header: columnLabel(infoFor(c)?.labelKey ?? c),
    sortable: infoFor(c)?.sortable ?? false,
    width: c === "sortField" ? 280 : undefined,
    cell: (row) => {
      const cell = row.cells[index];
      const shown = formatCell(cell?.value);
      const body = (
        <span
          className={`min-w-0 truncate${shown.tone === "dim" ? " text-label-3" : ""}`}
          dir={cell?.isRtl ? "rtl" : undefined}
        >
          {shown.text}
        </span>
      );
      return index === 0 ? (
        <span className="flex min-w-0 items-center gap-2">
          <StateDot state={row.state} />
          {body}
        </span>
      ) : (
        body
      );
    },
  }));

  const sidebarData = sidebar.state === "ok" ? sidebar.data : null;
  const suggestions = sidebarData
    ? completions(text, {
        decks: deckNames(sidebarData.decks),
        tags: tagNames(sidebarData.tags),
        notetypes: sidebarData.notetypes,
      }).map((c, i) => ({ id: String(i), value: c.value, label: c.label }))
    : [];

  const onKeyDown = (e: KeyboardEvent) => {
    if (bulk.onKeyDown(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      searchInput.current?.focus();
    } else if (mod && e.altKey && (e.key.toLowerCase() === "t" || e.code === "KeyT")) {
      e.preventDefault();
      setMode(notes ? "cards" : "notes");
    }
  };

  const columnsMenu = (
    <>
      {columnsForMode(t.info, t.query.mode).map((c) => (
        <MenuCheckboxItem
          key={c.column}
          checked={t.columns.includes(c.column)}
          disabled={t.columns.length === 1 && t.columns.includes(c.column)}
          onCheckedChange={() => {
            t.setColumns(toggleColumn(t.columns, c.column));
          }}
        >
          {columnLabel(c.labelKey)}
        </MenuCheckboxItem>
      ))}
    </>
  );

  let tableBody: ReactNode;
  if (t.search.state === "error") {
    tableBody = (
      <div
        role={t.search.invalid ? undefined : "alert"}
        className="flex flex-1 flex-col justify-center"
      >
        <EmptyState
          size="inline"
          title={t.search.invalid ? STRINGS.search.invalidTitle : STRINGS.search.failed}
          action={
            <Button
              onClick={() => {
                if (t.search.state === "error" && t.search.invalid) runText("");
                else t.retry();
              }}
            >
              {t.search.invalid ? STRINGS.table.clearSearch : STRINGS.search.retry}
            </Button>
          }
        />
      </div>
    );
  } else {
    tableBody = (
      <ResultsTable
        api={api}
        label={notes ? STRINGS.table.notes : STRINGS.table.cards}
        pages={pages}
        mode={t.query.mode}
        columns={t.columns}
        tableColumns={tableColumns}
        selection={selection}
        onSelectionChange={setSelection}
        onActiveChange={(id, row) => {
          setActive({ id, row });
        }}
        sort={sort}
        onSortChange={(next) => {
          t.apply({
            ...t.query,
            column: next.columnId as BrowserColumn,
            reverse: next.direction === "descending",
          });
        }}
        headerContextMenu={columnsMenu}
        contextMenu={() => bulk.items}
        contextMenuLabel={ACTIONS.contextMenu}
        density={density}
        emptyState={
          t.search.state === "loading" ? (
            <EmptyState size="inline" title={STRINGS.table.loading} />
          ) : (
            <EmptyState
              size="inline"
              title={STRINGS.table.emptyTitle}
              description={STRINGS.table.emptyBody}
              action={
                text !== "" ? (
                  <Button
                    onClick={() => {
                      runText("");
                    }}
                  >
                    {STRINGS.table.clearSearch}
                  </Button>
                ) : undefined
              }
            />
          )
        }
      />
    );
  }

  const activeRow = active.row;

  const center = (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-content">
      <div className="flex flex-wrap items-center gap-2 border-b border-separator px-3 py-2">
        <SearchField
          className="min-w-48 flex-1"
          aria-label={notes ? STRINGS.search.labelNotes : STRINGS.search.label}
          placeholder={STRINGS.search.placeholder}
          clearLabel={STRINGS.search.clear}
          value={text}
          onValueChange={setText}
          onSearch={runText}
          suggestions={suggestions}
          suggestionsLabel={STRINGS.search.suggestions}
          onSuggestionSelect={(s) => {
            setText(s.value);
            searchInput.current?.focus();
          }}
          recents={recents}
          recentsLabel={STRINGS.search.recents}
          inputRef={searchInput}
        />
        <SegmentedControl<BrowserMode>
          aria-label={STRINGS.mode.label}
          size="sm"
          options={[
            { value: "cards", label: STRINGS.mode.cards },
            { value: "notes", label: STRINGS.mode.notes },
          ]}
          value={t.query.mode}
          onValueChange={setMode}
        />
        {currentWindowKind() !== "browse" && (
          <IconButton
            label={STRINGS.view.openNewWindow}
            variant="plain"
            onClick={() => commandBus.dispatch("openBrowseWindow", "program")}
          >
            <AppWindow aria-hidden />
          </IconButton>
        )}
        <Menu
          label={ACTIONS.menu}
          align="end"
          trigger={
            <Button variant="secondary" size="sm" loading={bulk.busy}>
              {ACTIONS.menu}
            </Button>
          }
        >
          {bulk.items}
        </Menu>
        <Menu
          label={STRINGS.view.menu}
          align="end"
          trigger={
            <IconButton label={STRINGS.view.menu} variant="plain">
              <SlidersHorizontal aria-hidden />
            </IconButton>
          }
        >
          <MenuRadioGroup
            label={STRINGS.view.density}
            value={density}
            onValueChange={(v) => {
              setDensity(v as TableDensity);
            }}
          >
            <MenuRadioItem value="regular">{STRINGS.view.regular}</MenuRadioItem>
            <MenuRadioItem value="compact">{STRINGS.view.compact}</MenuRadioItem>
          </MenuRadioGroup>
          <MenuSeparator />
          {columnsMenu}
        </Menu>
      </div>
      {t.search.state === "error" && t.search.invalid && (
        <p
          role="alert"
          className="border-b border-separator px-3 py-1.5 text-callout text-danger-text"
        >
          {STRINGS.search.invalid}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">{tableBody}</div>
      <div
        role="status"
        className="flex min-h-7 items-center gap-3 border-t border-separator px-3 text-footnote text-label-2 tabular-nums"
      >
        <span>{STRINGS.status.shown(total, notes)}</span>
        {selectedCount > 0 && <span>{STRINGS.status.selected(selectedCount)}</span>}
      </div>
    </div>
  );

  const side = (
    // Captures modifier keys of sidebar presses for AND/OR combining.

    <div
      className="flex h-full min-h-0 flex-col bg-sidebar"
      onPointerDownCapture={(e) => {
        modifiers.current = { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
      }}
      onKeyDownCapture={(e) => {
        modifiers.current = { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
      }}
    >
      <Sidebar
        label={STRINGS.sidebar.label}
        nodes={sidebarData ? sidebarNodes(sidebarData) : []}
        selectionFollowsFocus={false}
        defaultExpanded={[
          "section:saved",
          "section:today",
          "section:flags",
          "section:states",
          "section:decks",
        ]}
        onSelect={(id) => {
          void onSidebarSelect(id);
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      />
      <p className="px-3 py-2 text-footnote text-label-2">{STRINGS.sidebar.hint}</p>
    </div>
  );

  return (
    // ⌘F and ⌘⌥T are handled for the whole window content.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 bg-window" onKeyDown={onKeyDown}>
      <SplitView
        separatorLabel={STRINGS.window.panes}
        fixed="start"
        defaultSize={220}
        minSize={160}
        maxSize={360}
        collapsible
        start={side}
        end={
          <SplitView
            separatorLabel={STRINGS.window.inspectorSeparator}
            fixed="end"
            defaultSize={320}
            minSize={240}
            maxSize={560}
            collapsible
            start={center}
            end={
              <Inspector
                api={api}
                mode={t.query.mode}
                selectedCount={selectedCount}
                activeId={selectedCount <= 1 ? active.id : null}
                row={activeRow}
                columns={t.columns.map((c) => columnLabel(infoFor(c)?.labelKey ?? c))}
              />
            }
            className="h-full min-h-0 w-full flex-1"
          />
        }
        className="h-full min-h-0 w-full flex-1"
      />
      {bulk.dialogs}
    </div>
  );
}
