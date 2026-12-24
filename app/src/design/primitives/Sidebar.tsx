/**
 * Sidebar (DESIGN_SYSTEM §3 "Sidebar list", §4, §5.5): a source-list tree with section headers,
 * disclosure, badges, icons, inline rename and drag & drop reparenting. `size="chrome"` (default)
 * for app navigation, `size="list"` for a content list such as the deck list.
 *
 *   <Sidebar
 *     label={t("sidebar.label")}
 *     nodes={[{ id: "decks", label: t("sidebar.decks"), section: true, children: deckNodes }]}
 *     selectedId={route} onSelect={navigate}
 *     defaultExpanded={["decks"]}
 *     onRename={(id, name) => renameDeck(id, name)} renameLabel={t("deck.rename")}
 *     onMove={({ id, targetId, position }) => reparent(id, targetId, position)}
 *     contextMenu={(node) => node && <DeckMenu id={node.id} />}
 *   />
 *
 * Keyboard (WAI-ARIA tree, one tab stop): ↑/↓ move (selection follows focus), → expands or moves
 * to the first child, ← collapses or moves to the parent (mirrored in RTL), Home/End, Enter/Space
 * select (sections toggle), F2 renames, typing jumps to the next matching label. Drag & drop is
 * pointer-based (works in every webview); the keyboard path for moving is a "Move to…" command in
 * the caller's context menu. Rows are a flat list (`flattenVisible`); of a long `size="list"` tree
 * only those in view are drawn (`tree-window.ts`).
 */
import { ChevronRight } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cx } from "./cx";
import { ContextMenu } from "./Menu";
import {
  dropPosition,
  type FlatTreeNode,
  flattenVisible,
  isValidMove,
  type TreeMove,
  type TreeNode,
} from "./tree";
import { useRowWindow, WINDOW_FROM } from "./tree-window";
import { useControllableState } from "./useControllableState";

export type { DropPosition, TreeMove, TreeNode } from "./tree";

export interface SidebarProps {
  /** Accessible name of the tree (already translated). */
  label: string;
  nodes: readonly TreeNode[];
  selectedId?: string | null | undefined;
  defaultSelectedId?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  /** Ids of expanded nodes (controlled). */
  expanded?: readonly string[] | undefined;
  defaultExpanded?: readonly string[] | undefined;
  onExpandedChange?: ((expanded: string[]) => void) | undefined;
  /** Arrow keys select as they move focus. Default true (navigation sidebars). */
  selectionFollowsFocus?: boolean | undefined;
  /** The row being renamed (controlled), e.g. after a "Rename" menu command. */
  renamingId?: string | null | undefined;
  onRenamingIdChange?: ((id: string | null) => void) | undefined;
  /** Commit of an inline rename: trimmed, non-empty and changed. */
  onRename?: ((id: string, label: string) => void) | undefined;
  /** Accessible name of the rename field (already translated). Default: the row's label. */
  renameLabel?: string | undefined;
  /** A drop of a dragged row. Only valid moves are reported (see `isValidMove`, `canDrop`). */
  onMove?: ((move: TreeMove) => void) | undefined;
  /** Extra veto on drops (e.g. filtered decks can't have children). */
  canDrop?: ((move: TreeMove) => boolean) | undefined;
  /** Context menu items for a row (`null` = the empty area below the rows). */
  contextMenu?: ((node: TreeNode | null) => ReactNode) | undefined;
  /** Accessible name of the context menu. */
  contextMenuLabel?: string | undefined;
  /** `chrome` (default): 32 px rows in `ui`. `list`: 44 px rows in `reading` (a content list). */
  size?: SidebarSize | undefined;
  className?: string | undefined;
}

export type SidebarSize = "chrome" | "list";

/** Pointer travel (CSS px) before a press becomes a drag. */
export const DRAG_THRESHOLD = 4;
/** Typeahead buffer reset delay (ms). */
export const TYPEAHEAD_RESET_MS = 600;

export const SIDEBAR = "group/tree flex min-h-0 flex-col p-2 text-label select-none";

/** The tree's text size; rows, sections and the rename field inherit it. */
export const SIDEBAR_SIZES: Readonly<Record<SidebarSize, string>> = {
  chrome: "text-ui",
  list: "text-reading",
};

export const SIDEBAR_ROW_SIZES: Readonly<Record<SidebarSize, string>> = {
  chrome: "min-h-(--row-chrome)",
  list: "min-h-(--row-list)",
};

/**
 * A row: rounded, indented by level, its height from `SIDEBAR_ROW_SIZES`. Selection is a neutral
 * fill (stronger while the tree has focus) so badges and icons keep their contrast. The focus ring
 * sits inside the row.
 */
export const SIDEBAR_ROW =
  "group/row relative flex cursor-default items-center gap-1.5 rounded-sm ps-(--tree-indent) pe-2 -outline-offset-2 aria-selected:bg-fill-2 group-focus-within/tree:aria-selected:bg-fill-1 aria-disabled:text-label-disabled data-dragging:opacity-50 data-[drop=inside]:bg-fill-2 data-[drop=inside]:ring-2 data-[drop=inside]:ring-accent data-[drop=inside]:ring-inset before:pointer-events-none before:absolute before:end-0 before:start-(--tree-indent) before:hidden before:h-0.5 before:rounded-full before:bg-accent data-[drop=before]:before:block data-[drop=before]:before:-top-px data-[drop=after]:before:block data-[drop=after]:before:-bottom-px";

export const SIDEBAR_SECTION =
  "group/row relative flex min-h-(--row-chrome) cursor-default items-center gap-1 rounded-sm px-2 pt-2 text-fine font-semibold text-label-2 -outline-offset-2";

/** Points to the inline end when collapsed (flipped in RTL), down when expanded. */
export const SIDEBAR_CHEVRON =
  "size-4 shrink-0 text-label-2 transition-[rotate] spring-snappy rtl:rotate-180 data-expanded:rotate-90 motion-reduce:transition-none";

/** Icons are quiet: the accent marks actions and selection only (§2.1). */
export const SIDEBAR_ICON = "flex shrink-0 text-label-2 [&_svg]:size-4";

/** Takes the row's text size; flat, with the focus ring as its edge. */
export const SIDEBAR_RENAME =
  "min-w-0 flex-1 rounded-xs bg-content px-1 text-label outline-2 outline-focus-ring";

export interface SidebarButtonProps {
  /** The visible name, also its accessible name (already translated). */
  label: string;
  icon?: ReactNode;
  /** The page it leads to is the one showing (`aria-current="page"`, the selected fill). */
  current?: boolean | undefined;
  onClick: () => void;
  /** The screen it leads to, for preload on intent (§2.5). */
  screenIntent?: string | undefined;
}

/** Holds a `SidebarButton` below the tree: the tree's padding, never shrinking or scrolling away. */
const SIDEBAR_FOOTER = "shrink-0 p-2 text-label select-none";

/** A row's inset at a depth (0 = top level), shared by tree rows and `SidebarButton`. */
function treeIndent(depth: number): CSSProperties {
  return { "--tree-indent": `calc(var(--space-unit) * ${String(2 + depth * 4)})` } as CSSProperties;
}

/**
 * One action shaped like a chrome row, pinned below a navigation `Sidebar` (DESIGN_SYSTEM §3,
 * SIDEBAR-SETTINGS): Settings at the bottom of the app sidebar. A button, not a tree item, so the
 * tree's arrow keys and positions stay its own; it is the next Tab stop after the tree.
 */
export function SidebarButton({ label, icon, current, onClick, screenIntent }: SidebarButtonProps) {
  return (
    <div className={SIDEBAR_FOOTER}>
      <button
        type="button"
        aria-current={current ? "page" : undefined}
        data-screen-intent={screenIntent}
        onClick={onClick}
        style={treeIndent(0)}
        className={cx(
          // The hover and pressed wash every pressable control has (§3).
          "press",
          SIDEBAR_ROW,
          SIDEBAR_ROW_SIZES.chrome,
          SIDEBAR_SIZES.chrome,
          "w-full text-start aria-[current=page]:bg-fill-2",
        )}
      >
        {/* The chevron's room, so icon and name line up with the tree's rows. */}
        <span aria-hidden className="size-4 shrink-0" />
        {icon !== undefined && (
          <span aria-hidden className={SIDEBAR_ICON}>
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">
          <bdi>{label}</bdi>
        </span>
      </button>
    </div>
  );
}

interface DragState {
  id: string;
  x: number;
  y: number;
  active: boolean;
}

function isRtl(element: Element | null) {
  return element ? getComputedStyle(element).direction === "rtl" : false;
}

export function Sidebar({
  label,
  nodes,
  selectedId,
  defaultSelectedId = null,
  onSelect,
  expanded,
  defaultExpanded = [],
  onExpandedChange,
  selectionFollowsFocus = true,
  renamingId,
  onRenamingIdChange,
  onRename,
  renameLabel,
  onMove,
  canDrop,
  contextMenu,
  contextMenuLabel,
  size = "chrome",
  className,
}: SidebarProps) {
  const [selected, setSelected] = useControllableState<string | null>(
    selectedId,
    defaultSelectedId,
    onSelect as ((id: string | null) => void) | undefined,
  );
  const [expandedIds, setExpandedIds] = useControllableState<readonly string[]>(
    expanded,
    defaultExpanded,
    onExpandedChange as ((ids: readonly string[]) => void) | undefined,
  );
  const [renaming, setRenaming] = useControllableState<string | null>(
    renamingId,
    null,
    onRenamingIdChange,
  );
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [contextId, setContextId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [drop, setDrop] = useState<TreeMove | null>(null);

  const treeRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const dragRef = useRef<DragState | null>(null);
  const dropRef = useRef<TreeMove | null>(null);
  const suppressClick = useRef(false);
  const typeahead = useRef({ text: "", at: 0 });

  const rows = flattenVisible(nodes, new Set(expandedIds));
  const byId = new Map(rows.map((row) => [row.node.id, row]));
  const tabStop =
    (focusedId !== null && byId.has(focusedId) && focusedId) ||
    (selected !== null && byId.has(selected) && selected) ||
    rows[0]?.node.id;

  const range = useRowWindow(treeRef, rows.length, size === "list" && rows.length > WINDOW_FROM);

  /** A row to focus that wasn't drawn: it is once it is the tab stop. */
  const awaited = useRef<string | null>(null);
  const focusRow = (id: string) => {
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    awaited.current = row ? null : id;
    row?.focus();
  };
  useLayoutEffect(() => {
    const id = awaited.current;
    awaited.current = null;
    if (id !== null) rowRefs.current.get(id)?.focus();
  }, [focusedId]);
  const select = (row: FlatTreeNode) => {
    if (row.node.section || row.node.disabled) return;
    if (row.node.id !== selected) setSelected(row.node.id);
  };
  const setExpanded = (id: string, open: boolean) => {
    const has = expandedIds.includes(id);
    if (open && !has) setExpandedIds([...expandedIds, id]);
    if (!open && has) setExpandedIds(expandedIds.filter((x) => x !== id));
  };
  const startRename = (row: FlatTreeNode) => {
    if (row.node.renamable && !row.node.disabled) setRenaming(row.node.id);
  };

  // ── Drag & drop (pointer-based; window listeners while a press is pending) ──
  // Latest props for the drag listeners (which live across renders).
  const byIdRef = useRef(byId);
  const nodesRef = useRef(nodes);
  const canDropRef = useRef(canDrop);
  const onMoveRef = useRef(onMove);
  useEffect(() => {
    byIdRef.current = byId;
    nodesRef.current = nodes;
    canDropRef.current = canDrop;
    onMoveRef.current = onMove;
  });
  const pending = drag !== null;
  useEffect(() => {
    if (!pending) return;
    const reset = () => {
      dragRef.current = null;
      dropRef.current = null;
      setDrag(null);
      setDrop(null);
    };
    const onPointerMove = (event: globalThis.PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      if (!state.active) {
        if (Math.hypot(event.clientX - state.x, event.clientY - state.y) < DRAG_THRESHOLD) return;
        state.active = true;
        setDrag({ ...state });
      }
      const element = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-tree-id]");
      const targetId = element?.dataset["treeId"];
      const target = targetId ? byIdRef.current.get(targetId) : undefined;
      let move: TreeMove | null = null;
      if (element && target && treeRef.current?.contains(element)) {
        const rect = element.getBoundingClientRect();
        const position = dropPosition(
          event.clientY - rect.top,
          rect.height,
          target.node.droppable === true,
        );
        const candidate = { id: state.id, targetId: target.node.id, position };
        if (isValidMove(nodesRef.current, candidate) && (canDropRef.current?.(candidate) ?? true))
          move = candidate;
      }
      const previous = dropRef.current;
      if (
        previous?.targetId !== move?.targetId ||
        previous?.position !== move?.position ||
        (previous === null) !== (move === null)
      ) {
        dropRef.current = move;
        setDrop(move);
      }
    };
    const onPointerUp = () => {
      const state = dragRef.current;
      const move = dropRef.current;
      if (state?.active) {
        suppressClick.current = true;
        if (move) onMoveRef.current?.(move);
      }
      reset();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && dragRef.current?.active) {
        event.preventDefault();
        suppressClick.current = true;
        reset();
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", reset);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", reset);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [pending]);

  // React sends a portal's events up its React parents, so a row's own menu (Base UI renders it
  // in a portal) would press, click or key the row behind it: choosing "Export…" would also open
  // the row (ROW-MENU-BUBBLE). A row answers only events that happened inside its own DOM.
  const fromOutside = (event: { target: EventTarget; currentTarget: Element }) =>
    !(event.target instanceof Node) || !event.currentTarget.contains(event.target);

  const onRowPointerDown = (row: FlatTreeNode, event: PointerEvent<HTMLDivElement>) => {
    if (fromOutside(event)) return;
    if (event.button !== 0 || !onMove || !row.node.draggable || row.node.disabled) return;
    if (renaming === row.node.id) return;
    const state = { id: row.node.id, x: event.clientX, y: event.clientY, active: false };
    dragRef.current = state;
    setDrag(state);
  };

  const onRowClick = (row: FlatTreeNode, event: MouseEvent<HTMLDivElement>) => {
    if (fromOutside(event)) return;
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (renaming === row.node.id) return;
    focusRow(row.node.id);
    const onChevron = (event.target as Element).closest("[data-chevron]") !== null;
    if (row.hasChildren && (onChevron || row.node.section)) {
      setExpanded(row.node.id, !row.expanded);
      return;
    }
    select(row);
  };

  // ── Keyboard ──
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (fromOutside(event)) return;
    if ((event.target as Element).tagName === "INPUT") return;
    const id = (event.target as HTMLElement).dataset["treeId"];
    const row = id === undefined ? undefined : byId.get(id);
    if (!row) return;
    const index = rows.indexOf(row);
    const rtl = isRtl(treeRef.current);
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    const go = (target: FlatTreeNode | undefined) => {
      if (!target) return;
      focusRow(target.node.id);
      if (selectionFollowsFocus) select(target);
    };
    let handled = true;
    if (event.key === "ArrowDown") go(rows[index + 1]);
    else if (event.key === "ArrowUp") go(rows[index - 1]);
    else if (event.key === "Home") go(rows[0]);
    else if (event.key === "End") go(rows.at(-1));
    else if (event.key === forward) {
      if (row.hasChildren && !row.expanded) setExpanded(row.node.id, true);
      else if (row.expanded) go(rows[index + 1]);
    } else if (event.key === backward) {
      if (row.expanded) setExpanded(row.node.id, false);
      else if (row.parentId !== null) go(byId.get(row.parentId));
    } else if (event.key === "Enter" || event.key === " ") {
      if (row.node.section && row.hasChildren) setExpanded(row.node.id, !row.expanded);
      else select(row);
    } else if (event.key === "F2") startRename(row);
    else if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key !== " "
    ) {
      const now = event.timeStamp;
      const buffer = typeahead.current;
      buffer.text = now - buffer.at > TYPEAHEAD_RESET_MS ? event.key : buffer.text + event.key;
      buffer.at = now;
      // Lowercase with the document's language (`<html lang>`, set by the app); a malformed tag
      // falls back to the default locale instead of throwing.
      let lang: string | undefined = document.documentElement.lang || undefined;
      try {
        Intl.getCanonicalLocales(lang);
      } catch {
        lang = undefined;
      }
      const query = buffer.text.toLocaleLowerCase(lang);
      // A repeated single letter cycles; a longer prefix stays on the current row if it matches.
      const from = buffer.text.length === 1 ? index + 1 : index;
      const ordered = [...rows.slice(from), ...rows.slice(0, from)];
      go(ordered.find((r) => r.node.label.toLocaleLowerCase(lang).startsWith(query)));
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // ── Rows ──
  // Rows directly under a section header aren't indented (macOS source lists).
  const depths: number[] = [];
  let underSection = false;
  for (const row of rows) {
    if (row.level === 1) underSection = row.node.section === true;
    depths.push(row.level - 1 - (underSection && row.level > 1 ? 1 : 0));
  }
  const drawRow = (row: FlatTreeNode, rowIndex: number) => {
    const { node, level } = row;
    const depth = depths[rowIndex] ?? 0;
    const style = treeIndent(depth);
    const dropHere = drop?.targetId === node.id ? drop.position : undefined;
    const common = {
      ref: (element: HTMLDivElement | null) => {
        if (element) rowRefs.current.set(node.id, element);
        else rowRefs.current.delete(node.id);
      },
      "data-tree-id": node.id,
      "data-screen-intent": node.screenIntent,
      "aria-level": level,
      "aria-setsize": row.setsize,
      "aria-posinset": row.posinset,
      "aria-expanded": row.hasChildren ? row.expanded : undefined,
      "aria-disabled": node.disabled ? true : undefined,
      onFocus: () => {
        setFocusedId(node.id);
      },
    } as const;
    const onClick = (event: MouseEvent<HTMLDivElement>) => {
      onRowClick(row, event);
    };

    const chevron = row.hasChildren ? (
      <ChevronRight
        aria-hidden
        data-chevron=""
        data-expanded={row.expanded ? "" : undefined}
        className={SIDEBAR_CHEVRON}
      />
    ) : (
      <span aria-hidden className="size-4 shrink-0" />
    );

    if (node.section) {
      return (
        <div
          key={node.id}
          {...common}
          role="treeitem"
          tabIndex={node.id === tabStop ? 0 : -1}
          aria-selected={false}
          onClick={onClick}
          onKeyDown={onKeyDown}
          className={SIDEBAR_SECTION}
        >
          <span data-tree-label="" className="min-w-0 flex-1 truncate">
            <bdi>{node.label}</bdi>
          </span>
          {row.hasChildren && chevron}
        </div>
      );
    }

    return (
      <div
        key={node.id}
        {...common}
        role="treeitem"
        tabIndex={node.id === tabStop ? 0 : -1}
        onClick={onClick}
        onKeyDown={onKeyDown}
        aria-selected={node.id === selected}
        data-dragging={drag?.active && drag.id === node.id ? "" : undefined}
        data-drop={dropHere}
        style={style}
        onPointerDown={(event) => {
          onRowPointerDown(row, event);
        }}
        className={cx(SIDEBAR_ROW, SIDEBAR_ROW_SIZES[size])}
      >
        {chevron}
        {node.icon !== undefined && (
          <span aria-hidden className={SIDEBAR_ICON}>
            {node.icon}
          </span>
        )}
        {renaming === node.id ? (
          <RenameField
            node={node}
            label={renameLabel ?? node.label}
            onDone={(name) => {
              setRenaming(null);
              if (name !== null && name !== node.label) onRename?.(node.id, name);
              focusRow(node.id);
            }}
          />
        ) : (
          // `data-tree-label`: the row's name alone (the Decks list's shared title starts here, §2.5).
          // `title`: a long name is cut to fit; the tooltip has all of it.
          <span data-tree-label="" title={node.label} className="min-w-0 flex-1 truncate">
            <bdi>{node.label}</bdi>
          </span>
        )}
        {node.badge !== undefined && <span className="ms-auto shrink-0">{node.badge}</span>}
      </div>
    );
  };
  /** Also drawn out of view: what has the focus, a field or a menu open, or is being dragged. */
  const held = new Set([tabStop, renaming, contextId, drag?.id]);
  const rendered: ReactNode[] = [];
  let left = 0;
  const closeGap = (before: string) => {
    if (left > 0)
      rendered.push(
        <div
          key={`gap ${before}`}
          aria-hidden
          data-tree-gap=""
          className="shrink-0"
          style={{ height: `calc(var(--row-list) * ${String(left)})` }}
        />,
      );
    left = 0;
  };
  rows.forEach((row, index) => {
    const shown =
      range === null || (index >= range.start && index < range.end) || held.has(row.node.id);
    if (!shown) {
      left += 1;
      return;
    }
    closeGap(row.node.id);
    rendered.push(drawRow(row, index));
  });
  closeGap("end");

  const tree = (
    <div
      ref={treeRef}
      role="tree"
      aria-label={label}
      onPointerDownCapture={() => {
        // A drop on another row sends no click to swallow: a new press is never that click.
        suppressClick.current = false;
      }}
      onContextMenuCapture={(event) => {
        const row = (event.target as Element).closest<HTMLElement>("[data-tree-id]");
        setContextId(row?.dataset["treeId"] ?? null);
      }}
      className={cx(SIDEBAR, SIDEBAR_SIZES[size], className)}
    >
      {rendered}
    </div>
  );

  if (!contextMenu) return tree;
  const contextNode = contextId === null ? null : (byId.get(contextId)?.node ?? null);
  return (
    <ContextMenu content={contextMenu(contextNode)} label={contextMenuLabel}>
      {tree}
    </ContextMenu>
  );
}

function RenameField({
  node,
  label,
  onDone,
}: {
  node: TreeNode;
  label: string;
  /** The trimmed new name, or null when cancelled/empty. */
  onDone: (name: string | null) => void;
}) {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    const trimmed = value?.trim() ?? "";
    onDone(trimmed === "" ? null : trimmed);
  };
  return (
    <input
      ref={(element) => {
        if (element && !element.dataset["focused"]) {
          element.dataset["focused"] = "true";
          element.focus();
          element.select();
        }
      }}
      aria-label={label}
      defaultValue={node.label}
      className={SIDEBAR_RENAME}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      }}
      onBlur={(event) => {
        finish(event.currentTarget.value);
      }}
      onClick={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    />
  );
}
