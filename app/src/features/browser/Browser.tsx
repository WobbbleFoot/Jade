/**
 * The Browser (P11.09, DESIGN_SYSTEM §5.5): sidebar | search + virtual table | inspector, with a
 * status bar. Search, sort order, columns and cell text come from core; the table only asks for
 * the rows in view (a page at a time), so 200k results scroll without loading every row.
 */
import { formatCell } from "./cells";
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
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
import { useAppearance } from "../../design/theme";
import type { TableColumn, TableDensity, TableSort } from "../../design/primitives/Table";
import type {
  BrowserColumn,
  BrowserMode,
  BrowserRow,
  CardId,
  NoteId,
  RowState,
} from "../../ipc/bindings";
import { useOpApplied } from "../../ipc/queries";
import { type Result, useAsync } from "../maintenance/api";
import { selectionIds } from "./bulk";
import type { ResultPages, Stale } from "./pages";
import { type BrowserApi, buildSearch, defaultApi, loadSidebar, useBrowserTable } from "./api";
import { ACTIONS } from "./actions-strings";
import { useBulkActions } from "./BulkActions";
import { focusIsLost } from "../study/keys";
import { useCloseHold } from "../../platform/leave";
import { Inspector } from "./Inspector";
import { MasksSheet } from "./MasksSheet";
import { ResultsTable, type TableView } from "./ResultsTable";
import { claimOps, movesRows, OwnOps, touchesRows } from "./own-ops";
import { EditedSinceOp, saveFirst } from "./save-first";
import { saveOpenEditors } from "../editor/useAutosave";
import { registerBeforeUndo } from "../../platform/before-undo";
import { leaving } from "../../platform/leave";
import { useSearchConfigRefresh } from "./useSearchConfigRefresh";
import {
  columnsForMode,
  combineFor,
  completions,
  deckNames,
  PAGE_SIZE,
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
import {
  actionShortcut,
  commandBus,
  currentWindowKind,
  matchesShortcut,
  modalOpen,
} from "../../platform";

const CardInfoSheet = lazy(() => import("../card-info/CardInfoSheet"));

/** How many rows from the top of the view a refresh tries to keep in place, until one is still there. */
const ANCHOR_ROWS = 20;
const hidden = () => document.visibilityState === "hidden";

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
const indicesOf = (sel: Picked): ReadonlySet<number> =>
  new Set([...sel.keys].filter((k): k is number => typeof k === "number"));
/** The cursor's card for the inspector and Toggle Suspend; `failed`: its cells could not load. */
interface Active {
  id: number | null;
  row: BrowserRow | null;
  failed: boolean;
}
const NO_ACTIVE: Active = { id: null, row: null, failed: false };

/**
 * The keyboard cursor: a row index of one search generation and, once known, its id. Like the
 * selection it is only valid in its own generation; a sort or a refresh carries it to the new
 * index of the same id (`carryOver`), a new search or a mode switch drops it.
 */
interface Cursor {
  generation: number;
  index: number;
  id: number | null;
}
const NO_CURSOR: Cursor = { generation: -1, index: -1, id: null };
/** Where a Shift range starts: a row index of one search generation. */
interface Anchor {
  generation: number;
  index: number | null;
}
const NO_ANCHOR: Anchor = { generation: -1, index: null };

export function Browser({
  api = defaultApi,
  initialSearch = "",
  initialMode,
  onExport,
  searches,
  storage,
}: {
  api?: BrowserApi;
  initialSearch?: string;
  /** Default: the mode the browser was last left in. */
  initialMode?: BrowserMode;
  /** Where the view (density, mode, sort, columns) is remembered. Default localStorage. */
  storage?: ViewStorage | null;
  /** Export the selected notes; hidden without it (Browse's own window may not write files). */
  onExport?: ((noteIds: NoteId[]) => void) | undefined;
  /** Subscribes to searches asked for from outside; each one runs as if typed. */
  searches?: ((run: (search: string) => void) => () => void) | undefined;
}) {
  const { resolved } = useAppearance();
  // The inspector's editor comes and goes with the row.
  useCloseHold();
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
  const [sidebar, , , refreshSidebar] = useAsync(() => loadSidebar(api), true);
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
  // After a sort, an operation or an undo the search re-runs; the selection then rides along as
  // `held` ids (by id, not by index) until the new generation's indices are known, so nothing is
  // lost and nothing can point at another card. The cursor follows its card the same way. A new
  // search or a mode switch is a different set of results: both are cleared.
  const [picked, setPicked] = useState<Picked>(NO_PICKED);
  const current = picked.generation === t.generation;
  const selection = current ? picked.keys : NO_SELECTION;
  /**
   * The results on screen: rows the user picks are theirs. A click that comes as newer ones are
   * about to be drawn is about rows that are going, so what was carried into the new ones stays.
   */
  const drawn = { generation: t.generation };
  const setSelection = (keys: ReadonlySet<number | string>) => {
    setPicked((p) => (p.generation > t.generation ? p : { ...drawn, keys, held: null }));
  };
  const [active, setActive] = useState<Active>(NO_ACTIVE);
  const [cursor, setCursor] = useState<Cursor>(NO_CURSOR);
  const [anchor, setAnchor] = useState<Anchor>(NO_ANCHOR);
  /** Bumped by the inspector's Try Again: the table fetches the failed active row again. */
  const [rowRetry, setRowRetry] = useState(0);
  /** Bumped by each inspector save: the rows on screen are fetched again in place. */
  const [saves, setSaves] = useState(0);
  /** Bumped after an op or an undo: the inspector's editor reads its note again. */
  const [noteRevision, setNoteRevision] = useState(0);
  /** Bumped after notes changed here outside the Browser: the editor looks whether its note did. */
  const [elsewhere, setElsewhere] = useState(0);
  /** Bumped after notes or note types changed in another window: the card preview is drawn again. */
  const [foreign, setForeign] = useState(0);
  /** An inspector edit landed since the last op: the op's undo toast must not undo it. */
  const [editedSinceOp] = useState(() => new EditedSinceOp());
  /** The bulk actions' commands wait for the inspector's save (BROWSE-EDIT R2, R4). */
  const [ownOps] = useState(() => new OwnOps());
  const claimed = useMemo(() => claimOps(api, ownOps), [api, ownOps]);
  const bulkApi = useMemo(() => saveFirst(claimed, editedSinceOp), [claimed, editedSinceOp]);
  // A menu Undo or Redo (UNDO-MENU-GLOBAL) saves the inspector's edit first; one that could not
  // be saved stops the undo, so it never reverts an older change under an unsaved edit.
  useEffect(
    () =>
      registerBeforeUndo(async () => {
        if ((await saveOpenEditors()) === "failed") throw new Error("the note edit is not saved");
      }),
    [],
  );
  const cursorLive = cursor.generation === t.generation;
  const [recents, setRecents] = useState<string[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  /** Modifier keys of the last sidebar press (the Sidebar's onSelect has no event). */
  const modifiers = useRef({ altKey: false, metaKey: false, ctrlKey: false });

  const notes = t.query.mode === "notes";
  const pages = t.search.state === "ok" ? t.search.pages : null;
  const total = t.search.state === "ok" ? t.search.total : 0;
  const selectedCount = current ? (picked.held?.length ?? selection.size) : 0;
  // Latest state for code that runs after an await.
  const latest = useRef({ picked, pages, cursor, anchor, active });
  useEffect(() => {
    latest.current = { picked, pages, cursor, anchor, active };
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
      const r = await p.resolve(indicesOf(sel));
      if (r.status !== "ok") return r;
      ids = r.data;
    }
    if (!fresh()) return { status: "stale" };
    const converted = await selectionIds(api, mode, ids, want);
    return fresh() ? converted : { status: "stale" };
  };

  /**
   * What an unfinished carry is carrying (the new generation, the selected ids, the cursor's id).
   * A second sort or refresh can start before the first has looked up its new indices; it takes
   * these over, so nothing is lost when carries overlap. Once a carry ends it holds the outcome.
   */
  const carrying = useRef<{
    generation: number;
    ids: Promise<number[]>;
    cursorId: number | null;
    /** Its outcome is in: what isn't in the new generation by now is not coming. */
    done?: boolean;
  } | null>(null);

  /** Whether the card or note is gone from the collection (not when that can't be read). */
  const isGone = async (id: number, inMode: BrowserMode): Promise<boolean> => {
    const row = await api.browserRows([id], inMode, t.columns.slice(0, 1)).catch(() => null);
    return row?.status === "ok" && row.data.length === 0;
  };

  /**
   * After a sort, an op or an undo (`next` is the new generation, the same set of results): the
   * selection and the cursor stay on the same cards, by id. The inspector keeps its card while
   * the new indices are looked up (one unpaged search, as for select-all); a card that is gone,
   * or an order that cannot be trusted, drops the cursor and the inspector shows nothing. When
   * the order cannot be trusted the selection stays as held ids (by id, so still the user's
   * cards), just without rows to show it on. `sameCards`: nothing changed the cards themselves (a
   * sort), so the open one is missing only because an edit took it out of its search: it stays open.
   */
  const carryOver = (next: ResultPages, sameCards = false) => {
    const { picked: sel, pages: old, cursor: cur } = latest.current;
    const before = next.generation - 1;
    const oldPages = old?.generation === before ? old : null;
    const pending = carrying.current?.generation === before ? carrying.current : null;
    // What the user did in `before` wins; else what an unfinished carry into `before` was carrying.
    const cursorId =
      cur.generation === before && cur.index >= 0
        ? (cur.id ?? oldPages?.idAt(cur.index) ?? null)
        : (pending?.cursorId ?? null);
    // Without a cursor a note that left the results is still open (`refreshOnce`): it stays.
    // Unless what the user just did deleted it.
    const openId = latest.current.active.id;
    if (cursorId === null && cur !== NO_CURSOR) setActive(NO_ACTIVE);
    else if (cursorId === null && openId !== null)
      void isGone(openId, next.query.mode).then((gone) => {
        if (gone) setActive((a) => (a.id === openId ? NO_ACTIVE : a));
      });
    let ids: Promise<number[]> | null = null;
    if (sel.generation === before) {
      if (sel.held) {
        if (sel.held.length > 0) ids = Promise.resolve([...sel.held]);
      } else if (sel.keys.size > 0) {
        ids = oldPages
          ? oldPages.resolve(indicesOf(sel)).then((r) => (r.status === "ok" ? r.data : []))
          : Promise.resolve([]);
      }
    } else if (pending) ids = pending.ids;
    if (ids === null && cursorId === null) {
      carrying.current = null;
      return;
    }
    const carry = { generation: next.generation, ids: ids ?? Promise.resolve([]), cursorId };
    carrying.current = carry;
    const settle = (kept: number[], cursorKept: number | null) => {
      if (carrying.current === carry)
        carrying.current = {
          ...carry,
          ids: Promise.resolve(kept),
          cursorId: cursorKept,
          done: true,
        };
    };
    void carry.ids.then(async (kept) => {
      const alive = () => t.generationRef.current === next.generation;
      // Superseded: the next carry has taken `carry` over.
      if (!alive()) return;
      if (kept.length === 0 && cursorId === null) {
        settle([], null);
        return;
      }
      // The user may have selected in the new results meanwhile: theirs wins.
      if (kept.length > 0)
        setPicked((p) =>
          p.generation === next.generation
            ? p
            : { ...NO_PICKED, generation: next.generation, held: kept },
        );
      const q = next.query;
      const [all] = await Promise.all([
        api.browserSearch(q.text, q.mode, q.column, q.reverse),
        next.loadPage(0),
      ]);
      if (!alive()) return;
      // Only trust the order if it is the one the pages have (the collection did not move).
      const place = all.status === "ok" && cursorId !== null ? all.data.indexOf(cursorId) : -1;
      // The cursor's row shows first: its page is asked for anyway, so it can contradict too.
      if (place >= 0 && place < (next.total ?? 0))
        await next.loadRows({ start: place, end: place + 1 });
      if (!alive()) return;
      const trusted = all.status === "ok" && next.adopt(all.data);
      const order = trusted ? all.data : [];
      if (trusted && kept.length > 0) {
        const want = new Set(kept);
        const keys = new Set<number>();
        for (const [i, id] of order.entries()) if (want.has(id)) keys.add(i);
        setPicked((p) =>
          p.generation === next.generation && p.held === kept
            ? { generation: next.generation, keys, held: null }
            : p,
        );
      }
      const index = cursorId === null ? -1 : order.indexOf(cursorId);
      const stays =
        sameCards && cursorId !== null && index < 0 && !(await isGone(cursorId, q.mode));
      if (!alive()) return;
      // The user may have moved the cursor in the new results meanwhile: theirs wins.
      if (cursorId === null || latest.current.cursor.generation === next.generation) {
        settle(kept, null);
        return;
      }
      if (index >= 0) setCursor({ generation: next.generation, index, id: cursorId });
      else {
        setCursor(NO_CURSOR);
        // One whose cells could not be read has no row to try again.
        if (!stays || latest.current.active.failed) setActive(NO_ACTIVE);
      }
      settle(kept, index >= 0 ? cursorId : null);
    });
  };
  const refreshKeepingSelection = (sameCards = false) => {
    setNoteRevision((n) => n + 1);
    carryOver(t.refresh(), sameCards);
  };
  useSearchConfigRefresh(() => {
    refreshKeepingSelection(true);
  });

  /**
   * The search run again behind the table after a change made elsewhere, and its results swapped in
   * one commit: no "Loading", no empty table, and the row at the top of the view stays there.
   * `browserIndexOf` says where the rows are now, but from another moment than the pages. So the
   * selection stays only if every card of it is seen on a loaded page at its new place, and the
   * rows a Shift range hangs on (cursor and anchor) are too; else it is dropped. An action on a
   * card the user didn't pick is worse than a lost selection. True: the answers didn't fit together
   * (or the user moved on meanwhile), so try again, unless this was the `last` try.
   */
  const rowsShown = useRef({ start: 0, end: 40 });
  const view = useRef<TableView>(null);
  const refreshOnce = async (last: boolean): Promise<boolean> => {
    const next = await t.prepare(rowsShown.current);
    if (!next) return false;
    const at = latest.current;
    const now = next.generation - 1;
    const old = at.pages?.generation === now ? at.pages : null;
    const idAt = (row: { generation: number; index: number | null }): number | "none" | null =>
      row.generation !== now || row.index === null || row.index < 0
        ? "none"
        : (old?.idAt(row.index) ?? null);
    const idsOf = ({ picked: p, cursor: c, anchor: a }: typeof at) => ({
      // Null: it reaches past the loaded pages (Select All), or a sort is still looking it up.
      kept: p.generation !== now ? null : (p.held ?? old?.knownIds(indicesOf(p)) ?? null),
      cursorId: idAt(c),
      anchorId: idAt(a),
    });
    const asked = idsOf(at);
    // The first rows in view, in case the very first is one that went. At the top it stays there.
    const top = Math.floor(view.current?.topRow() ?? 0);
    const inView = Array.from({ length: top > 0 ? ANCHOR_ROWS : 0 }, (_, i) => ({
      index: top + i,
      id: old?.idAt(top + i),
    })).filter((a): a is { index: number; id: number } => a.id !== undefined);
    const ends = [asked.cursorId, asked.anchorId].filter((id) => typeof id === "number");
    const wanted = [...(asked.kept ?? []), ...ends, ...inView.map((a) => a.id)];
    const q = next.query;
    const found =
      wanted.length === 0
        ? null
        : await api.browserIndexOf(q.text, q.mode, q.column, q.reverse, wanted).catch(() => null);
    const places = new Map<number, number | null>();
    if (found?.status === "ok")
      wanted.forEach((id, i) => places.set(id, found.data.positions[i] ?? null));
    // The first that is still there and went with the others: one that was sorted elsewhere alone
    // (its text was edited) must not take the view with it.
    const shifts = inView.flatMap((a) => {
      const index = places.get(a.id) ?? null;
      return index === null ? [] : [index - a.index];
    });
    const usual = [...shifts].sort((a, b) => a - b)[Math.floor(shifts.length / 2)] ?? 0;
    const rows = shifts.find((shift) => Math.abs(shift - usual) <= ANCHOR_ROWS) ?? 0;
    if (rows !== 0 || last) {
      const { start, end } = rowsShown.current;
      // The last try takes the cursor where the user has it by then: a page more on either side.
      const more = last ? PAGE_SIZE : 0;
      await next.loadRows({
        start: Math.max(0, start + rows - more),
        end: Math.max(0, end + rows + more),
      });
    }
    // The cursor may be far from the view: its page is read too, or it could never be seen there.
    const cursorAt =
      typeof asked.cursorId === "number" ? (places.get(asked.cursorId) ?? null) : null;
    if (cursorAt !== null) await next.loadRows({ start: cursorAt, end: cursorAt + 1 });
    // An edit can take the open note out of its own search. It is still the one being edited, so it
    // stays open until the user picks another row or it is really gone.
    const openId = at.active.id;
    const gone =
      openId !== null && (places.get(openId) ?? null) === null && (await isGone(openId, q.mode));
    const trusted =
      wanted.length === 0 ||
      (found?.status === "ok" &&
        found.data.total === next.total &&
        wanted.every((id) => next.fits(id, places.get(id) ?? null)));
    const is = latest.current;
    const moved = is.picked !== at.picked || is.cursor !== at.cursor || is.anchor !== at.anchor;
    if ((!trusted || moved) && !last) return true;
    const { kept, cursorId, anchorId } = idsOf(is);
    /** Where a loaded page shows `id`, if the answers fit together. */
    const seenAt = (id: number | "none" | null): number | null =>
      trusted && typeof id === "number" ? next.indexOf(id) : null;
    // The view as it is now, not as it was when the rows were asked for.
    next.movedBy = rows;
    next.top = (view.current?.topRow() ?? 0) + rows;
    if (!t.commit(next)) return false;
    carrying.current = null;
    const index = seenAt(cursorId);
    const start = seenAt(anchorId);
    const whole =
      trusted &&
      kept !== null &&
      (index !== null || cursorId === "none") &&
      (start !== null || anchorId === "none") &&
      // A deleted card (no place) only leaves the selection.
      kept.every((id) => places.get(id) === null || seenAt(id) !== null);
    const keys = whole ? kept.map(seenAt).filter((i) => i !== null) : [];
    setPicked({ generation: next.generation, keys: new Set(keys), held: null });
    setAnchor(start === null ? NO_ANCHOR : { generation: next.generation, index: start });
    if (index !== null && typeof cursorId === "number")
      setCursor({ generation: next.generation, index, id: cursorId });
    else {
      setCursor(NO_CURSOR);
      // One whose cells could not be read has no row to try again.
      if ((gone || is.active.failed) && is.active.id === openId) setActive(NO_ACTIVE);
    }
    return false;
  };

  /**
   * One refresh at a time: a change that comes during one is read by another right after it, and
   * many changes by one. While the window is hidden they only mark the results (and the sidebar)
   * stale; it catches up when it is seen again.
   */
  const stale = useRef({ running: false, results: false, sidebar: false, preview: false });
  const catchUp = async () => {
    const s = stale.current;
    if (s.sidebar && !hidden()) {
      s.sidebar = false;
      void refreshSidebar();
    }
    if (s.preview && !hidden()) {
      s.preview = false;
      setForeign((n) => n + 1);
    }
    if (s.running) return;
    s.running = true;
    let tries = 0;
    try {
      while (s.results && !hidden()) {
        s.results = false;
        const again = await refresh.current(tries >= 2);
        tries = again ? tries + 1 : 0;
        if (again) s.results = true;
      }
    } catch (error) {
      // The backend went away mid-call: the rows on show stay, the next change asks again.
      console.warn("Browse could not refresh", error);
    } finally {
      s.running = false;
    }
  };
  const refresh = useRef(refreshOnce);
  const seen = useRef(catchUp);
  useEffect(() => {
    refresh.current = refreshOnce;
    seen.current = catchUp;
  });
  useEffect(() => {
    const onSeen = () => void seen.current();
    document.addEventListener("visibilitychange", onSeen);
    return () => {
      document.removeEventListener("visibilitychange", onSeen);
    };
  }, []);

  // A change made elsewhere: another window, or this one outside the Browser (Edit > Undo, an
  // import, maintenance). An answer or an edit in another window only re-reads the rows on screen,
  // as an inspector save does; the rest runs the search again. Another window's edit of the open
  // note reaches the editor by itself (`useNoteWatch`), which leaves out this window's own.
  useOpApplied((changes, op, own) => {
    // An answer changes its deck's counters, which the sidebar doesn't show; a new leech its tags.
    if (changes.tags || changes.notetypes || (changes.decks && op !== "answerCard")) {
      stale.current.sidebar = true;
      void catchUp();
    }
    if (!touchesRows(changes)) return;
    const searchAgain = () => {
      stale.current.results = true;
      void catchUp();
    };
    if (!own) {
      if (changes.notes || changes.notetypes) {
        stale.current.preview = true;
        void catchUp();
      }
      if (movesRows(changes, op) || hidden()) searchAgain();
      else setSaves((n) => n + 1);
      return;
    }
    ownOps.heard(changes, op, () => {
      if (changes.notes || changes.notetypes) setElsewhere((n) => n + 1);
      searchAgain();
    });
  });
  // Edit > Find and the toolbar's Search are this screen's own search here (the frame's opens the
  // palette). Card Info is about the row under the cursor; a note shows its first card.
  /**
   * The note whose masks are being edited. Kept here and not in the inspector: the row can go (a
   * search from another window, a refresh), and what was drawn must not go with it.
   */
  const [masks, setMasks] = useState<{ noteId: NoteId; open: boolean; n: number } | null>(null);
  const [info, setInfo] = useState<{ cardId: CardId | null; open: boolean } | null>(null);
  const openCardInfo = async () => {
    // Its Edit reads the note from core: what is typed here goes there first.
    await saveOpenEditors();
    let cardId = active.id;
    if (notes && cardId !== null) {
      const cards = await api.browserCardIdsOfNotes([cardId]).catch(() => null);
      cardId = cards?.status === "ok" ? (cards.data[0] ?? null) : null;
    }
    setInfo({ cardId, open: true });
  };
  /** The next key replaces the search, however the user got here. */
  const focusSearch = () => {
    searchInput.current?.focus();
    searchInput.current?.select();
  };
  useActionHandlers({
    find: focusSearch,
    openCardInfo: () => openCardInfo(),
  });
  /** A different set of results (new search, mode, retry): nothing carries over. */
  const resetSelectionAndCursor = () => {
    carrying.current = null;
    setSelection(NO_SELECTION);
    setCursor(NO_CURSOR);
    setActive(NO_ACTIVE);
  };

  const bulk = useBulkActions({
    api: bulkApi,
    mode: t.query.mode,
    selectedCount,
    generation: t.generation,
    resolve: resolveSelection,
    // Only a row's: an open note that left the results has no say in what happens to the selection.
    // (Not `cursorLive`: a sort still carrying the cursor keeps its card.)
    activeId: cursor === NO_CURSOR ? null : active.id,
    // The active card's cells failed to load: its state is unknown, so Toggle Suspend is off.
    activeUnknown: cursor !== NO_CURSOR && active.failed,
    onChanged: () => {
      editedSinceOp.clear();
      refreshKeepingSelection();
    },
    onSearch: (next) => {
      runText(next);
    },
    onExport,
  });

  const runText = (next: string) => {
    setText(next);
    resetSelectionAndCursor();
    if (next.trim() !== "") setRecents((r) => [next, ...r.filter((x) => x !== next)].slice(0, 10));
    t.apply({ ...t.query, text: next });
  };
  /** Show All goes with the empty or refused results: the search field takes the focus it had. */
  const showAll = () => {
    flushSync(() => {
      runText("");
    });
    if (focusIsLost()) searchInput.current?.focus();
  };
  /** Asked for by another window: unsaved masks ask first; the inspector keeps its own edit. */
  const runAsked = (search: string) => {
    if (!masks?.open) {
      runText(search);
      return;
    }
    leaving(() => {
      setMasks({ ...masks, open: false });
      runText(search);
    });
  };
  const latestRun = useRef(runAsked);
  useEffect(() => {
    latestRun.current = runAsked;
  });
  useEffect(
    () =>
      searches?.((search) => {
        latestRun.current(search);
      }),
    [searches],
  );

  /** The sidebar row searched for on its own and that search; the row is selected while that is the text. */
  const [sidebarPick, setSidebarPick] = useState<{ id: string; text: string } | null>(null);
  const onSidebarSelect = async (id: string) => {
    const term = termOf(id);
    if (!term) return;
    const combine = combineFor(modifiers.current);
    const terms = combine === "replace" || text.trim() === "" ? [term] : [{ text }, term];
    const r = await buildSearch(api, terms, combine === "or" ? "or" : "and");
    if (r.status !== "ok") return;
    setSidebarPick(terms.length === 1 ? { id, text: r.data } : null);
    runText(r.data);
  };

  const setMode = (mode: BrowserMode) => {
    resetSelectionAndCursor();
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
    // Not behind a dialog: its keys bubble here through React's tree (KEYS-GUARD).
    const covered = modalOpen();
    const mod = (e.metaKey || e.ctrlKey) && !covered;
    const find = actionShortcut("find", resolved.platform);
    if (find && matchesShortcut(find, e, resolved.platform)) {
      // Taken behind a dialog too, or WebView2 opens its own Find bar.
      e.preventDefault();
      if (!covered) focusSearch();
    } else if (mod && e.altKey && (e.key.toLowerCase() === "t" || e.code === "KeyT")) {
      e.preventDefault();
      setMode(notes ? "cards" : "notes");
    } else if (e.key === "Escape" && !e.nativeEvent.isComposing) {
      // Out of the inspector, back to the row it shows (leaving a field saves it). An open list
      // in the inspector (tag suggestions) closes first. A rich field prevents every Escape's
      // default whether it used it or not, so there that says nothing.
      const from = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented && !from?.closest(".ProseMirror")) return;
      // WebKit on macOS sends the key that ends a composition after compositionend: isComposing is
      // false by then, and only the key code (229, "the input method has it") tells.
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing else marks this key
      if (e.keyCode === 229) return;
      if (from?.closest("aside") && from.getAttribute("aria-expanded") !== "true")
        e.currentTarget.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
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
                if (t.search.state === "error" && t.search.invalid) showAll();
                else {
                  resetSelectionAndCursor();
                  t.retry();
                }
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
        activeIndex={cursorLive ? cursor.index : -1}
        activeId={cursorLive ? cursor.id : null}
        anchorIndex={
          anchor.generation === t.generation ? anchor.index : cursorLive ? cursor.index : null
        }
        onAnchorChange={(index) => {
          setAnchor((a) => (a.generation > t.generation ? a : { ...drawn, index }));
        }}
        onActiveIndexChange={(index, id) => {
          setCursor((c) => (c.generation > t.generation ? c : { ...drawn, index, id }));
        }}
        onActiveChange={(id, row, failed) => {
          // The same card whose cells are still being refetched (after a sort or an op) keeps
          // the ones it had, so the inspector does not blank. A fetch that failed drops them:
          // stale cells (and a stale state for Toggle Suspend) never stand in for the card. A
          // failure is never kept either: a card loading again shows that it is loading.
          setActive((prev) =>
            row === null && !failed && !prev.failed && id !== null && id === prev.id
              ? prev
              : { id, row, failed },
          );
        }}
        onActiveGone={() => {
          // The card was deleted since the search ran: the cursor and the inspector reset, and
          // a later carry does not bring the cursor back from what a carry remembered.
          if (carrying.current) carrying.current = { ...carrying.current, cursorId: null };
          setCursor(NO_CURSOR);
          setActive(NO_ACTIVE);
        }}
        retry={rowRetry}
        refetch={saves}
        rowsShownRef={rowsShown}
        viewRef={view}
        sort={sort}
        onSortChange={(next) => {
          // The same results in another order: the selection and the cursor follow their cards.
          carryOver(
            t.apply({
              ...t.query,
              column: next.columnId as BrowserColumn,
              reverse: next.direction === "descending",
            }),
            true,
          );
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
                  <Button onClick={showAll}>{STRINGS.table.clearSearch}</Button>
                ) : undefined
              }
            />
          )
        }
      />
    );
  }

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
        <p role="alert" className="border-b border-separator px-3 py-1.5 text-ui text-danger-text">
          {STRINGS.search.invalid}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">{tableBody}</div>
      <div
        role="status"
        className="flex min-h-7 items-center gap-3 border-t border-separator px-3 text-fine text-label-2 tabular-nums"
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
        selectedId={sidebarPick?.text === text ? sidebarPick.id : null}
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
      <p className="px-3 py-2 text-fine text-label-2">{STRINGS.sidebar.hint(resolved.platform)}</p>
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
                api={claimed}
                mode={t.query.mode}
                selectedCount={selectedCount}
                activeId={selectedCount <= 1 ? active.id : null}
                failed={active.failed}
                onRetry={() => {
                  setRowRetry((n) => n + 1);
                }}
                revision={noteRevision}
                elsewhere={elsewhere}
                foreign={foreign}
                onSaved={() => {
                  editedSinceOp.mark();
                  setSaves((n) => n + 1);
                }}
                onFind={focusSearch}
                onEditMasks={(noteId) => {
                  setMasks((m) => ({ noteId, open: true, n: (m?.n ?? 0) + 1 }));
                }}
              />
            }
            className="h-full min-h-0 w-full flex-1"
          />
        }
        className="h-full min-h-0 w-full flex-1"
      />
      {bulk.dialogs}
      {masks && (
        <MasksSheet
          key={masks.n}
          api={api}
          noteId={masks.noteId}
          open={masks.open}
          onClose={() => {
            // Kept while it closes, so its exit plays and focus goes back.
            setMasks({ ...masks, open: false });
          }}
          onSaved={() => {
            // The rows on screen; the inspector saves what waits, locks and reads its note again.
            // Cards a new mask made come with the save's own event.
            editedSinceOp.mark();
            setSaves((n) => n + 1);
            setNoteRevision((n) => n + 1);
          }}
        />
      )}
      {info && (
        <Suspense fallback={null}>
          <CardInfoSheet
            open={info.open}
            cardId={info.cardId}
            onOpenChange={(open) => {
              // Kept while it closes, so its exit plays and focus goes back.
              if (!open) setInfo({ ...info, open: false });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
