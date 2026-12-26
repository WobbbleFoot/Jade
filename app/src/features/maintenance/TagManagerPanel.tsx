import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog, DialogClose } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { TextField } from "../../design/primitives/TextField";
import { TILE } from "../../design/primitives/Tile";
import { observeResize } from "../../design/primitives/resize";
import { toast } from "../../design/primitives/toast-store";
import { useVirtualRows } from "../../design/primitives/virtual";
import type { TagTreeNode } from "../../ipc/bindings";
import { defaultApi, type MaintenanceApi, useAsync } from "./api";
import {
  allTagNames,
  canReparent,
  flattenTags,
  isValidTagName,
  reparentedName,
  type TagRow,
  visiblePlace,
} from "./logic";
import { ErrorView, Loading, Panel } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.tags;
/** Keeps the menu short on huge tag lists; drag-and-drop covers the rest. */
const MAX_MOVE_TARGETS = 50;
const DRAG_TYPE = "application/x-jade-tag";

/**
 * The row to land on after a change. It takes over `row`, the React key of the row that was changed,
 * so it is the same element: a dialog or menu still closing gives the focus back to it.
 */
interface Landing {
  tag: string;
  row: string;
  /** The focus was in the list when the change landed. */
  focus: boolean;
}

type Pending = { kind: "rename" | "delete"; tag: string } | null;

export function TagManagerPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const [tree, reload, , refresh] = useAsync(() => api.tagsTree(), true);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<Pending>(null);
  const [newName, setNewName] = useState("");
  const [landing, setLanding] = useState<Landing | null>(null);

  const after = async (
    p: Promise<{ status: "ok" } | { status: "error" }>,
    done: string,
    /** The tag that changed, and its name now (null: deleted). */
    from: string,
    to: string | null,
  ): Promise<void> => {
    const r = await p;
    toast.show(
      r.status === "ok"
        ? { title: done, kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    await readAgain((now) => {
      if (r.status === "error") return;
      const place = Math.max(0, visiblePlace(rows, from));
      const next = flattenTags(now, toggled);
      const at = to === null ? Math.min(place, next.length - 1) : visiblePlace(next, to);
      const tag = next[at]?.fullName;
      // The old rows are still on the page here: this runs just before the new ones are drawn.
      const focus = document.activeElement?.closest('[role="tree"]') != null;
      if (tag !== undefined) setLanding({ tag, row: rowKey(from, landing), focus });
    });
  };

  /** Reads the tags again with the list still on screen, so it keeps its place. */
  const readAgain = async (landed?: (now: readonly TagTreeNode[]) => void) => {
    const r = await refresh((got) => {
      if (got.status === "ok") landed?.(got.data);
    });
    if (r.status === "error") await reload();
  };

  const reparent = (tag: string, parent: string | null) => {
    if (!canReparent(tag, parent)) return;
    void after(api.tagsReparent([tag], parent), S.moved, tag, reparentedName(tag, parent));
  };

  const clearUnused = async () => {
    const r = await api.tagsClearUnused();
    toast.show(
      r.status === "ok"
        ? { title: S.cleared(r.data.output), kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    await readAgain();
  };

  const nodes: readonly TagTreeNode[] = tree.state === "ok" ? tree.data : [];
  const rows = flattenTags(nodes, toggled);
  const renameValid = isValidTagName(newName);

  return (
    <Panel
      intro={S.intro}
      footer={
        tree.state === "ok" && <Button onClick={() => void clearUnused()}>{S.clearUnused}</Button>
      }
    >
      {tree.state === "loading" && <Loading label={S.loading} />}
      {tree.state === "error" && <ErrorView error={tree.error} onRetry={() => void reload()} />}
      {tree.state === "ok" && rows.length === 0 && (
        <EmptyState size="inline" title={S.noneTitle} description={S.noneBody} />
      )}
      {rows.length > 0 && (
        <TagTree
          rows={rows}
          nodes={nodes}
          landing={landing}
          onToggle={(tag) => {
            setToggled((prev) => {
              const next = new Set(prev);
              if (!next.delete(tag)) next.add(tag);
              return next;
            });
          }}
          onReparent={reparent}
          onRename={(tag) => {
            setNewName(tag);
            setPending({ kind: "rename", tag });
          }}
          onDelete={(tag) => {
            setPending({ kind: "delete", tag });
          }}
        />
      )}
      <Dialog
        open={pending?.kind === "rename"}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={S.renameTitle(pending?.tag ?? "")}
        size="sm"
        footer={
          <>
            <DialogClose>
              <Button>{STRINGS.common.cancel}</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!renameValid || newName === pending?.tag}
              onClick={() => {
                if (pending)
                  void after(api.tagsRename(pending.tag, newName), S.renamed, pending.tag, newName);
                setPending(null);
              }}
            >
              {S.renameSave}
            </Button>
          </>
        }
      >
        <TextField
          aria-label={S.renameField}
          value={newName}
          onValueChange={setNewName}
          invalid={!renameValid}
          spellCheck={false}
        />
        {!renameValid && <p className="pt-1 text-ui text-danger-text">{S.renameInvalid}</p>}
      </Dialog>
      <Alert
        open={pending?.kind === "delete"}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={S.deleteTitle(pending?.tag ?? "")}
        message={S.deleteBody}
        confirmLabel={S.deleteConfirm}
        cancelLabel={STRINGS.common.cancel}
        destructive
        onConfirm={() => {
          if (pending) void after(api.tagsRemove([pending.tag]), S.deleted, pending.tag, null);
          setPending(null);
        }}
      />
    </Panel>
  );
}

/** A row's React key: its tag, unless `landing` gave it another row's (which then takes this one). */
function rowKey(tag: string, landing: Landing | null): string {
  if (tag === landing?.tag) return landing.row;
  return tag === landing?.row ? landing.tag : tag;
}

interface TagActions {
  onToggle: (tag: string) => void;
  onReparent: (tag: string, parent: string | null) => void;
  onRename: (tag: string) => void;
  onDelete: (tag: string) => void;
}

/** Row height before the first measurement: one `reading` line (25 px) and its padding. */
const ROW_HEIGHT_FALLBACK = 37;
/** The list's own padding above and below the rows (`py-1`), kept clear when a row scrolls in. */
const LIST_PADDING = 8;
/** Rows a Page key moves while the list has no layout yet. */
const PAGE_FALLBACK = 10;

/**
 * The tags as a tree of which only the rows on screen are drawn, plus the one with the focus and
 * the one being dragged: taken away while scrolling, they would end the keyboard's place or the drag.
 */
function TagTree({
  rows,
  nodes,
  landing,
  ...actions
}: {
  rows: readonly TagRow[];
  nodes: readonly TagTreeNode[];
  landing: Landing | null;
} & TagActions) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT_FALLBACK);
  const [measured, setMeasured] = useState<HTMLElement | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [landed, setLanded] = useState(landing);
  if (landed !== landing) {
    setLanded(landing);
    setActiveTag(landing?.tag ?? null);
  }
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    if (!measured) return;
    const stop = observeResize([measured], () => {
      const height = measured.getBoundingClientRect().height;
      if (height > 0) setRowHeight(height);
    });
    return () => {
      stop?.();
    };
  }, [measured]);

  const virtual = useVirtualRows({
    count: rows.length,
    rowHeight,
    scrollRef,
    inset: LIST_PADDING,
  });
  const indexOf = (tag: string | null) =>
    tag === null ? -1 : rows.findIndex((r) => r.fullName === tag);
  const active = Math.max(0, indexOf(activeTag));
  const { start, end } = virtual.range;
  const drawn = Array.from({ length: end - start }, (_, i) => start + i);
  for (const index of new Set([active, indexOf(dragged)]))
    if (index >= 0 && (index < start || index >= end)) drawn.push(index);
  drawn.sort((a, b) => a - b);

  // The row to go to may only be drawn by the render that made it the active one.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    scrollRef.current
      ?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
      ?.focus({ preventScroll: true });
  }, [active]);

  // After a change: shows the row it left, with the focus when that was in the list. Focus in a
  // dialog that is still closing comes back by itself, to the same element.
  useEffect(() => {
    if (landing === null) return;
    virtual.scrollToIndex(active);
    const row = scrollRef.current?.querySelector('[role="treeitem"][tabindex="0"]');
    if (landing.focus && row instanceof HTMLElement && !row.contains(document.activeElement))
      row.focus({ preventScroll: true });
    // Once per landing, with the rows it came with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landing]);

  const go = (to: number) => {
    const index = Math.max(0, Math.min(rows.length - 1, to));
    virtual.scrollToIndex(index);
    if (index === active) return;
    moveFocus.current = true;
    setActiveTag(rows[index]?.fullName ?? null);
  };

  const onKeyDown = (e: KeyboardEvent, row: TagRow) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const height = scrollRef.current?.clientHeight ?? 0;
    const page = height > 0 ? Math.max(1, Math.floor(height / rowHeight)) : PAGE_FALLBACK;
    const targets: Readonly<Record<string, number>> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      PageDown: active + page,
      PageUp: active - page,
      Home: 0,
      End: rows.length - 1,
    };
    const to = targets[e.key];
    if (to !== undefined) go(to);
    // ←/→ collapse/expand (WAI-ARIA tree pattern), or go to the parent / the first child.
    else if (row.hasChildren && e.key === (row.collapsed ? "ArrowRight" : "ArrowLeft"))
      actions.onToggle(row.fullName);
    else if (row.hasChildren && e.key === "ArrowRight") go(active + 1);
    else if (row.depth > 0 && e.key === "ArrowLeft")
      go(rows.slice(0, active).findLastIndex((r) => row.depth > r.depth));
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={scrollRef}
      role="tree"
      tabIndex={-1}
      aria-label={S.treeLabel}
      data-tile=""
      className={`min-h-0 flex-1 overflow-y-auto py-1 ${TILE}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
      }}
      onDrop={(e) => {
        // Dropped on empty space: move to the top level.
        const tag = e.dataTransfer.getData(DRAG_TYPE);
        setDropTarget(null);
        if (tag) actions.onReparent(tag, null);
      }}
      onDragEnd={() => {
        setDragged(null);
      }}
    >
      <div role="presentation" className="relative" style={{ height: virtual.totalHeight }}>
        {drawn.map((index) => {
          const row = rows[index];
          return (
            row && (
              <TagItem
                key={rowKey(row.fullName, landing)}
                row={row}
                nodes={nodes}
                top={index * rowHeight}
                rowRef={index === start ? setMeasured : undefined}
                isActive={index === active}
                isDropTarget={dropTarget === row.fullName}
                onFocus={() => {
                  setActiveTag(row.fullName);
                }}
                onKeyDown={(e) => {
                  onKeyDown(e, row);
                }}
                onDragged={setDragged}
                onDragTarget={setDropTarget}
                {...actions}
              />
            )
          );
        })}
      </div>
    </div>
  );
}

function TagItem({
  row,
  nodes,
  top,
  rowRef,
  isActive,
  isDropTarget,
  onFocus,
  onKeyDown,
  onDragged,
  onToggle,
  onDragTarget,
  onReparent,
  onRename,
  onDelete,
}: {
  row: TagRow;
  nodes: readonly TagTreeNode[];
  /** Distance from the top of the list, in px. */
  top: number;
  rowRef: ((element: HTMLElement | null) => void) | undefined;
  /** The rows' one Tab stop; its actions are the next one. */
  isActive: boolean;
  isDropTarget: boolean;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onDragged: (tag: string) => void;
  onDragTarget: (tag: string | null) => void;
} & TagActions) {
  return (
    <div
      role="treeitem"
      ref={rowRef}
      tabIndex={isActive ? 0 : -1}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      aria-level={row.depth + 1}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={row.hasChildren ? !row.collapsed : undefined}
      aria-selected={false}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, row.fullName);
        e.dataTransfer.effectAllowed = "move";
        onDragged(row.fullName);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        onDragTarget(row.fullName);
      }}
      onDragLeave={() => {
        onDragTarget(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onDragTarget(null);
        const tag = e.dataTransfer.getData(DRAG_TYPE);
        if (tag) onReparent(tag, row.fullName);
      }}
      className={`group absolute inset-x-0 flex items-center gap-1 pe-2 text-reading ${
        isDropTarget ? "bg-accent text-accent-fg" : "text-label hover:bg-fill-3"
      }`}
      style={{ top, paddingInlineStart: `calc(var(--spacing) * ${2 + row.depth * 5})` }}
    >
      <span className="flex size-6 items-center justify-center">
        {row.hasChildren && (
          <button
            type="button"
            aria-label={row.name}
            tabIndex={-1}
            onClick={() => {
              onToggle(row.fullName);
            }}
            className="text-label-2 motion-safe:transition-transform"
            style={{ transform: row.collapsed ? "rotate(0deg)" : "rotate(90deg)" }}
          >
            ›
          </button>
        )}
      </span>
      <span className="flex-1 truncate py-1.5">
        <bdi>{row.name}</bdi>
      </span>
      <Menu
        trigger={
          <IconButton
            label={S.actionsFor(row.fullName)}
            size="sm"
            variant="plain"
            tabIndex={isActive ? 0 : -1}
            className="text-label-2"
          >
            <MoreIcon />
          </IconButton>
        }
      >
        <MenuItem
          onSelect={() => {
            onRename(row.fullName);
          }}
        >
          {S.rename}
        </MenuItem>
        <MenuSeparator />
        <MoveItems tag={row.fullName} nodes={nodes} onReparent={onReparent} />
        <MenuSeparator />
        <MenuItem
          destructive
          onSelect={() => {
            onDelete(row.fullName);
          }}
        >
          {S.delete}
        </MenuItem>
      </Menu>
    </div>
  );
}

/** Where a tag can go. Its own component, so the places are looked up only while the menu is open. */
function MoveItems({
  tag,
  nodes,
  onReparent,
}: { tag: string; nodes: readonly TagTreeNode[] } & Pick<TagActions, "onReparent">) {
  const places = allTagNames(nodes).filter((n) => canReparent(tag, n));
  return (
    <>
      {canReparent(tag, null) && (
        <MenuItem
          onSelect={() => {
            onReparent(tag, null);
          }}
        >
          {S.moveToItem(S.moveTop)}
        </MenuItem>
      )}
      {places.slice(0, MAX_MOVE_TARGETS).map((t) => (
        <MenuItem
          key={t}
          onSelect={() => {
            onReparent(tag, t);
          }}
        >
          {S.moveToItem(t)}
        </MenuItem>
      ))}
    </>
  );
}

/** Horizontal ellipsis; inherits the secondary-label colour (a text "…" glyph was too faint). */
function MoreIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="3" cy="8" r="1.5" />
      <circle cx="8" cy="8" r="1.5" />
      <circle cx="13" cy="8" r="1.5" />
    </svg>
  );
}
