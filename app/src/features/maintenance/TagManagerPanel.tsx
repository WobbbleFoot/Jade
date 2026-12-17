import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog, DialogClose } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { TextField } from "../../design/primitives/TextField";
import { TILE } from "../../design/primitives/Tile";
import { toast } from "../../design/primitives/toast-store";
import type { TagTreeNode } from "../../ipc/bindings";
import { defaultApi, type MaintenanceApi, useAsync } from "./api";
import { allTagNames, canReparent, flattenTags, isValidTagName, type TagRow } from "./logic";
import { ErrorView, Loading, Panel } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.tags;
/** Keeps the menu short on huge tag lists; drag-and-drop covers the rest. */
const MAX_MOVE_TARGETS = 50;
const DRAG_TYPE = "application/x-jade-tag";

type Pending = { kind: "rename" | "delete"; tag: string } | null;

export function TagManagerPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const [tree, reload] = useAsync(() => api.tagsTree(), true);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<Pending>(null);
  const [newName, setNewName] = useState("");
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const after = async (
    p: Promise<{ status: "ok" } | { status: "error" }>,
    done: string,
  ): Promise<void> => {
    const r = await p;
    toast.show(
      r.status === "ok"
        ? { title: done, kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    void reload();
  };

  const reparent = (tag: string, parent: string | null) => {
    if (!canReparent(tag, parent)) return;
    void after(api.tagsReparent([tag], parent), S.moved);
  };

  const clearUnused = async () => {
    const r = await api.tagsClearUnused();
    toast.show(
      r.status === "ok"
        ? { title: S.cleared(r.data.output), kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    void reload();
  };

  const nodes: readonly TagTreeNode[] = tree.state === "ok" ? tree.data : [];
  const rows = flattenTags(nodes, toggled);
  const names = allTagNames(nodes);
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
        <div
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
            if (tag) reparent(tag, null);
          }}
        >
          {rows.map((row) => (
            <TagItem
              key={row.fullName}
              row={row}
              isDropTarget={dropTarget === row.fullName}
              moveTargets={names.filter((n) => canReparent(row.fullName, n))}
              canMoveTop={canReparent(row.fullName, null)}
              onToggle={() => {
                setToggled((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(row.fullName)) next.add(row.fullName);
                  return next;
                });
              }}
              onDragTarget={setDropTarget}
              onReparent={reparent}
              onRename={() => {
                setNewName(row.fullName);
                setPending({ kind: "rename", tag: row.fullName });
              }}
              onDelete={() => {
                setPending({ kind: "delete", tag: row.fullName });
              }}
            />
          ))}
        </div>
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
                if (pending) void after(api.tagsRename(pending.tag, newName), S.renamed);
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
          if (pending) void after(api.tagsRemove([pending.tag]), S.deleted);
          setPending(null);
        }}
      />
    </Panel>
  );
}

function TagItem({
  row,
  isDropTarget,
  moveTargets,
  canMoveTop,
  onToggle,
  onDragTarget,
  onReparent,
  onRename,
  onDelete,
}: {
  row: TagRow;
  isDropTarget: boolean;
  moveTargets: string[];
  canMoveTop: boolean;
  onToggle: () => void;
  onDragTarget: (tag: string | null) => void;
  onReparent: (tag: string, parent: string | null) => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      role="treeitem"
      tabIndex={0}
      onKeyDown={(e) => {
        // ←/→ collapse/expand (WAI-ARIA tree pattern).
        if (!row.hasChildren || e.target !== e.currentTarget) return;
        if (
          (e.key === "ArrowRight" && row.collapsed) ||
          (e.key === "ArrowLeft" && !row.collapsed)
        ) {
          e.preventDefault();
          onToggle();
        }
      }}
      aria-level={row.depth + 1}
      aria-expanded={row.hasChildren ? !row.collapsed : undefined}
      aria-selected={false}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, row.fullName);
        e.dataTransfer.effectAllowed = "move";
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
      className={`group flex items-center gap-1 pe-2 text-reading ${
        isDropTarget ? "bg-accent text-accent-fg" : "text-label hover:bg-fill-3"
      }`}
      style={{ paddingInlineStart: `calc(var(--spacing) * ${2 + row.depth * 5})` }}
    >
      <span className="flex size-6 items-center justify-center">
        {row.hasChildren && (
          <button
            type="button"
            aria-label={row.name}
            tabIndex={-1}
            onClick={onToggle}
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
            className="text-label-2"
          >
            <MoreIcon />
          </IconButton>
        }
      >
        <MenuItem onSelect={onRename}>{S.rename}</MenuItem>
        <MenuSeparator />
        {canMoveTop && (
          <MenuItem
            onSelect={() => {
              onReparent(row.fullName, null);
            }}
          >
            {S.moveToItem(S.moveTop)}
          </MenuItem>
        )}
        {moveTargets.slice(0, MAX_MOVE_TARGETS).map((t) => (
          <MenuItem
            key={t}
            onSelect={() => {
              onReparent(row.fullName, t);
            }}
          >
            {S.moveToItem(t)}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem destructive onSelect={onDelete}>
          {S.delete}
        </MenuItem>
      </Menu>
    </div>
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
