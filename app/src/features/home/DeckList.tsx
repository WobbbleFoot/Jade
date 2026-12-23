/**
 * The Decks page's deck list (DESIGN_SYSTEM §5.1a): the shared `Sidebar` tree as a content list
 * (`size="list"`, 44 px rows; keyboard model, disclosure, inline rename, drag into another deck)
 * with labelled count columns, and a Study pill and ••• that show on hover or focus.
 *
 * Keyboard (one tab stop): ↑/↓/←/→/Home/End and typeahead from the tree; Space or a click opens
 * the deck; Return renames inline (macOS Finder); ⌘⌫ / Delete deletes (undoable via the toast);
 * the context-menu key opens Statistics · Options · Rename · Export · Delete.
 */
import { BarChart3, Filter, MoreHorizontal, Play, Plus } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { CountPill } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { withSharedTitle } from "../../app-frame/screen-transition";
import { Sidebar, type TreeMove, type TreeNode } from "../../design/primitives/Sidebar";
import type { DeckId, DeckTreeNodeWithCounts } from "../../ipc/bindings";
import { DEFAULT_DECK_ID, type DeckIndexEntry, expandedIds, indexDecks } from "./model";
import { STRINGS } from "./strings";

export interface DeckActions {
  onOpen: (id: DeckId) => void;
  onStudy: (id: DeckId) => void;
  /** Open the Add window with this deck as the target. */
  onAddCards: (id: DeckId) => void;
  onOptions: (id: DeckId) => void;
  onExport: (id: DeckId) => void;
  /** Statistics pinned to this deck (AW-REF-b, as on the deck page's •••). */
  onStats: (id: DeckId) => void;
  onDelete: (id: DeckId) => void;
  /** Inline rename commit: the new leaf name (trimmed, changed). */
  onRename: (id: DeckId, leaf: string) => void;
  onMove: (move: TreeMove, index: ReadonlyMap<DeckId, DeckIndexEntry>) => void;
  onCollapsedChange: (id: DeckId, collapsed: boolean) => void;
}

export interface DeckListProps extends DeckActions {
  root: DeckTreeNodeWithCounts;
}

/**
 * The count columns' width: each sits under its labelled header on the Decks page (§5.1a), so
 * a number never appears unlabelled. Shared with the header row. In `em`, so the columns grow
 * with the text size ("To review" at Extra Large needs about 5.3em); a longer translated header
 * wraps inside its column instead of running into the next.
 */
export const COUNT_COLUMN = "w-[6em] shrink-0 justify-end text-end";

/**
 * The three counts, whole as on Today (the column has room for eight digits); zero values are
 * dimmed by `CountPill`. One spoken summary for the row.
 */
function Counts({ node }: { node: DeckTreeNodeWithCounts }) {
  return (
    <span className="flex items-center tabular-nums">
      <span className="sr-only">
        {STRINGS.decks.counts(node.newCount, node.learnCount, node.reviewCount)}
      </span>
      <span aria-hidden className="flex items-center">
        <CountPill kind="new" count={node.newCount} max={Infinity} className={COUNT_COLUMN} />
        <CountPill kind="learn" count={node.learnCount} max={Infinity} className={COUNT_COLUMN} />
        <CountPill kind="review" count={node.reviewCount} max={Infinity} className={COUNT_COLUMN} />
      </span>
    </span>
  );
}

function DeckMenuItems({
  id,
  filtered,
  actions,
  onRename,
}: {
  id: DeckId;
  /** Filtered decks hold no cards of their own, so they can't be added to. */
  filtered: boolean;
  actions: DeckActions;
  onRename: () => void;
}) {
  return (
    <>
      <MenuItem
        icon={<Play />}
        onSelect={() => {
          actions.onStudy(id);
        }}
      >
        {STRINGS.menu.study}
      </MenuItem>
      {!filtered && (
        <MenuItem
          icon={<Plus />}
          onSelect={() => {
            actions.onAddCards(id);
          }}
        >
          {STRINGS.menu.addCards}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        icon={<BarChart3 />}
        onSelect={() => {
          actions.onStats(id);
        }}
      >
        {STRINGS.menu.stats}
      </MenuItem>
      <MenuItem
        onSelect={() => {
          actions.onOptions(id);
        }}
      >
        {STRINGS.menu.options}
      </MenuItem>
      <MenuItem shortcut="Enter" onSelect={onRename}>
        {STRINGS.menu.rename}
      </MenuItem>
      <MenuItem
        onSelect={() => {
          actions.onExport(id);
        }}
      >
        {STRINGS.menu.export}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        destructive
        shortcut="Mod+Backspace"
        disabled={id === DEFAULT_DECK_ID}
        onSelect={() => {
          actions.onDelete(id);
        }}
      >
        {STRINGS.menu.delete}
      </MenuItem>
    </>
  );
}

/**
 * Hover actions: hidden (but laid out, so the menu has an anchor) until the row is hovered or
 * focused, or its menu is open.
 */
export const ROW_ACTIONS =
  "flex items-center gap-0.5 opacity-0 transition-opacity crossfade group-hover/row:opacity-100 group-focus-visible/row:opacity-100 has-[[data-popup-open]]:opacity-100";

const stop = (event: { stopPropagation: () => void }) => {
  event.stopPropagation();
};

export function DeckList({ root, ...props }: DeckListProps) {
  // Rows are memoised on the data; their buttons call the latest callbacks through this ref.
  const latest = useRef<DeckActions>(props);
  useEffect(() => {
    latest.current = props;
  });
  const actions = useMemo<DeckActions>(
    () => ({
      onOpen: (id) => {
        latest.current.onOpen(id);
      },
      onAddCards: (id) => {
        latest.current.onAddCards(id);
      },
      onStudy: (id) => {
        latest.current.onStudy(id);
      },
      onOptions: (id) => {
        latest.current.onOptions(id);
      },
      onExport: (id) => {
        latest.current.onExport(id);
      },
      onStats: (id) => {
        latest.current.onStats(id);
      },
      onDelete: (id) => {
        latest.current.onDelete(id);
      },
      onRename: (id, leaf) => {
        latest.current.onRename(id, leaf);
      },
      onMove: (move, index) => {
        latest.current.onMove(move, index);
      },
      onCollapsedChange: (id, collapsed) => {
        latest.current.onCollapsedChange(id, collapsed);
      },
    }),
    [],
  );
  const index = useMemo(() => indexDecks(root), [root]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // Optimistic: the disclosure answers at once; the backend remembers it (decks_set_collapsed).
  const [expanded, setExpanded] = useState<readonly string[]>(() => expandedIds(index));

  const nodes = useMemo(() => {
    const toNode = (deck: DeckTreeNodeWithCounts): TreeNode => {
      const id = String(deck.deckId);
      const badge: ReactNode = (
        <span className="flex items-center gap-2">
          <span className={ROW_ACTIONS}>
            <Button
              size="sm"
              tabIndex={-1}
              aria-label={STRINGS.decks.study(deck.name)}
              data-screen-intent="study"
              onPointerDown={stop}
              onClick={(event) => {
                event.stopPropagation();
                actions.onStudy(deck.deckId);
              }}
            >
              {STRINGS.menu.study}
            </Button>
            <Menu
              label={STRINGS.decks.menuLabel}
              align="end"
              trigger={
                <IconButton
                  size="sm"
                  tabIndex={-1}
                  label={STRINGS.decks.more(deck.name)}
                  onPointerDown={stop}
                  onClick={stop}
                >
                  <MoreHorizontal />
                </IconButton>
              }
            >
              <DeckMenuItems
                id={deck.deckId}
                filtered={deck.filtered}
                actions={actions}
                onRename={() => {
                  setRenamingId(id);
                }}
              />
            </Menu>
          </span>
          <Counts node={deck} />
        </span>
      );
      return {
        id,
        label: deck.name,
        icon: deck.filtered ? <Filter aria-label={STRINGS.decks.filtered} /> : undefined,
        badge,
        renamable: true,
        draggable: true,
        droppable: !deck.filtered,
        screenIntent: "deck",
        children: deck.children.map(toNode),
      };
    };
    return root.children.map(toNode);
  }, [root, actions]);

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT") return;
    const id = target.dataset["treeId"];
    if (id === undefined) return;
    const deckId = Number(id);
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === "Enter" && !mod && !event.shiftKey && !event.altKey) {
      setRenamingId(id);
    } else if ((event.key === "Backspace" && mod) || (event.key === "Delete" && !mod)) {
      if (deckId !== DEFAULT_DECK_ID) actions.onDelete(deckId);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={list} onKeyDownCapture={onKeyDownCapture} className="flex min-w-0 flex-col">
      <Sidebar
        size="list"
        label={STRINGS.decks.treeLabel}
        nodes={nodes}
        selectionFollowsFocus={false}
        selectedId={null}
        onSelect={(id) => {
          // The row's name glides into the deck page's title (§2.5 "Shared element").
          const name = list.current?.querySelector(`[data-tree-id="${id}"] [data-tree-label]`);
          withSharedTitle(name, () => {
            actions.onOpen(Number(id));
          });
        }}
        expanded={expanded}
        onExpandedChange={(next) => {
          const before = new Set(expanded);
          const after = new Set(next);
          for (const id of new Set([...before, ...after])) {
            if (before.has(id) !== after.has(id))
              actions.onCollapsedChange(Number(id), !after.has(id));
          }
          setExpanded(next);
        }}
        renamingId={renamingId}
        onRenamingIdChange={setRenamingId}
        onRename={(id, label) => {
          actions.onRename(Number(id), label);
        }}
        renameLabel={STRINGS.menu.renameLabel}
        onMove={(move) => {
          actions.onMove(move, index);
        }}
        contextMenuLabel={STRINGS.decks.menuLabel}
        contextMenu={(node) =>
          node && (
            <DeckMenuItems
              id={Number(node.id)}
              filtered={index.get(Number(node.id))?.node.filtered ?? false}
              actions={actions}
              onRename={() => {
                setRenamingId(node.id);
              }}
            />
          )
        }
        className="p-1"
      />
    </div>
  );
}
