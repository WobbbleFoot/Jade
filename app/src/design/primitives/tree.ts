/**
 * Pure tree helpers for the Sidebar (DESIGN_SYSTEM §3 "Sidebar list"): flattening the visible
 * rows (the virtualisation seam: the sidebar renders a flat list), drop positions and move
 * validation for drag & drop reparenting.
 */
import type { ReactNode } from "react";

export interface TreeNode {
  /** Unique across the whole tree. */
  id: string;
  /** Visible label (already translated). Also used for typeahead and the rename field. */
  label: string;
  icon?: ReactNode | undefined;
  /** Trailing content, typically a `CountPill`. */
  badge?: ReactNode | undefined;
  children?: readonly TreeNode[] | undefined;
  /** Render as a section header ("Decks", "Tags"): small, secondary, never selected. */
  section?: boolean | undefined;
  /** F2 (or the `renamingId` prop) edits the label inline. */
  renamable?: boolean | undefined;
  /** The row can be dragged. */
  draggable?: boolean | undefined;
  /** Other rows can be dropped *into* this one (become its children). */
  droppable?: boolean | undefined;
  disabled?: boolean | undefined;
  /** The screen the row leads to, as `data-screen-intent` (its code preloads on hover/focus, §2.5). */
  screenIntent?: string | undefined;
}

export type DropPosition = "before" | "after" | "inside";

export interface TreeMove {
  /** The dragged node. */
  id: string;
  /** The node it was dropped on. */
  targetId: string;
  position: DropPosition;
}

export interface FlatTreeNode {
  node: TreeNode;
  /** 1-based (aria-level). */
  level: number;
  parentId: string | null;
  /** 1-based position among its siblings (aria-posinset) and the sibling count (aria-setsize). */
  posinset: number;
  setsize: number;
  hasChildren: boolean;
  expanded: boolean;
}

/** The rows a user can see: depth-first, children only under expanded parents. */
export function flattenVisible(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
): FlatTreeNode[] {
  const out: FlatTreeNode[] = [];
  const walk = (list: readonly TreeNode[], level: number, parentId: string | null) => {
    list.forEach((node, index) => {
      const hasChildren = (node.children?.length ?? 0) > 0;
      const isExpanded = hasChildren && expanded.has(node.id);
      out.push({
        node,
        level,
        parentId,
        posinset: index + 1,
        setsize: list.length,
        hasChildren,
        expanded: isExpanded,
      });
      if (isExpanded && node.children) walk(node.children, level + 1, node.id);
    });
  };
  walk(nodes, 1, null);
  return out;
}

/** A node and its ancestors (outermost first), or null. */
export function findPath(nodes: readonly TreeNode[], id: string): TreeNode[] | null {
  for (const node of nodes) {
    if (node.id === id) return [node];
    if (node.children) {
      const sub = findPath(node.children, id);
      if (sub) return [node, ...sub];
    }
  }
  return null;
}

/** True when `id` is `ancestorId` itself or lives somewhere below it. */
export function isSelfOrDescendant(
  nodes: readonly TreeNode[],
  ancestorId: string,
  id: string,
): boolean {
  return findPath(nodes, id)?.some((node) => node.id === ancestorId) ?? false;
}

/**
 * Where a drop lands, from the pointer's offset inside the target row: the top quarter means
 * "before", the bottom quarter "after", the middle "inside" (halves when the target can't take
 * children).
 */
export function dropPosition(offset: number, height: number, allowInside: boolean): DropPosition {
  if (height <= 0) return allowInside ? "inside" : "after";
  const ratio = offset / height;
  if (!allowInside) return ratio < 0.5 ? "before" : "after";
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "inside";
}

/**
 * Structural validity: never onto itself or into its own subtree; `inside` needs a `droppable`
 * target; nothing goes next to a section header.
 */
export function isValidMove(nodes: readonly TreeNode[], move: TreeMove): boolean {
  if (isSelfOrDescendant(nodes, move.id, move.targetId)) return false;
  const target = findPath(nodes, move.targetId)?.at(-1);
  if (!target) return false;
  if (move.position === "inside") return target.droppable === true;
  return target.section !== true;
}
