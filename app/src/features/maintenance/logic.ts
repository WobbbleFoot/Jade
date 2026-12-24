/** Pure helpers for the maintenance tools (P12.07b). No IPC, no React. */
import type { CardId, EmptyCardsNote, TagTreeNode } from "../../ipc/bindings";

const SEP = "::";

/** Mirrors core's tag rules for instant feedback: non-empty, no whitespace, no empty component. */
export function isValidTagName(name: string): boolean {
  if (name.trim() === "" || /\s/.test(name)) return false;
  return name.split(SEP).every((part) => part !== "");
}

/** The full name `tag` gets when moved under `parent` (`null` = top level). */
export function reparentedName(tag: string, parent: string | null): string {
  const leaf = tag.split(SEP).pop() ?? tag;
  return parent === null ? leaf : `${parent}${SEP}${leaf}`;
}

function parentOf(tag: string): string | null {
  const i = tag.lastIndexOf(SEP);
  return i < 0 ? null : tag.slice(0, i);
}

/** Tags compare case-insensitively (ANALYSIS: tags are case-insensitive). */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A drop is allowed unless it targets the tag itself, one of its descendants, or a no-op. */
export function canReparent(tag: string, parent: string | null): boolean {
  const current = parentOf(tag);
  if (parent === null) return current !== null;
  if (same(tag, parent) || parent.toLowerCase().startsWith(`${tag.toLowerCase()}${SEP}`)) {
    return false;
  }
  return current === null || !same(current, parent);
}

export interface TagRow {
  fullName: string;
  name: string;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
  /** 1-based place among its siblings, and how many there are: not every row is drawn. */
  posinset: number;
  setsize: number;
}

/**
 * Visible rows of the tag tree. `toggled` holds the tags whose stored `collapsed` state the user
 * flipped in this window (so the stored state is the default).
 */
export function flattenTags(tree: readonly TagTreeNode[], toggled: ReadonlySet<string>): TagRow[] {
  const rows: TagRow[] = [];
  const walk = (nodes: readonly TagTreeNode[], depth: number) => {
    nodes.forEach((n, i) => {
      const collapsed = n.collapsed !== toggled.has(n.fullName);
      rows.push({
        fullName: n.fullName,
        name: n.name,
        depth,
        hasChildren: n.children.length > 0,
        collapsed,
        posinset: i + 1,
        setsize: nodes.length,
      });
      if (!collapsed) walk(n.children, depth + 1);
    });
  };
  walk(tree, 0);
  return rows;
}

/** Where `tag` stands in `rows`, or the nearest tag above it when it is folded away; -1 for neither. */
export function visiblePlace(rows: readonly TagRow[], tag: string): number {
  for (let at: string | null = tag; at !== null; at = parentOf(at)) {
    const name = at;
    const index = rows.findIndex((r) => same(r.fullName, name));
    if (index >= 0) return index;
  }
  return -1;
}

/** Every full tag name in the tree (for the "Move to" list). */
export function allTagNames(tree: readonly TagTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly TagTreeNode[]) => {
    for (const n of nodes) {
      out.push(n.fullName);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/**
 * Card ids to delete. With `keepNotes`, notes that would lose every card keep their first one
 * (the reference app's "Keep notes with no valid cards").
 */
export function emptyCardsSelection(
  report: readonly EmptyCardsNote[],
  keepNotes: boolean,
): CardId[] {
  return report.flatMap((n) => (keepNotes && n.willDeleteNote ? n.cardIds.slice(1) : n.cardIds));
}
