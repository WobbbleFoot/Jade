/**
 * Pure multi-selection rules for list views (the Table), matching Finder:
 *   click            → only that row; it becomes the anchor
 *   Mod+click        → toggle that row; it becomes the anchor
 *   Shift+click      → the range anchor…row (replaces the selection)
 *   Mod+Shift+click  → adds the range anchor…row to the selection
 * Keyboard ↑/↓ behave like a click, Shift+↑/↓ like Shift+click. Keys are stable row ids; indices
 * are positions in the current (sorted) list.
 */
export type RowKey = string | number;

export interface SelectionResult {
  selected: Set<RowKey>;
  anchor: number;
}

export interface SelectModifiers {
  /** ⌘ on macOS, Ctrl elsewhere. */
  toggle?: boolean | undefined;
  /** Shift. */
  range?: boolean | undefined;
}

export function rangeKeys(
  from: number,
  to: number,
  getKey: (index: number) => RowKey,
): Set<RowKey> {
  const keys = new Set<RowKey>();
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  for (let index = lo; index <= hi; index += 1) keys.add(getKey(index));
  return keys;
}

export function selectAt(
  previous: ReadonlySet<RowKey>,
  anchor: number | null,
  index: number,
  modifiers: SelectModifiers,
  getKey: (index: number) => RowKey,
): SelectionResult {
  if (modifiers.range) {
    const start = anchor ?? index;
    const range = rangeKeys(start, index, getKey);
    if (modifiers.toggle) for (const key of previous) range.add(key);
    return { selected: range, anchor: start };
  }
  if (modifiers.toggle) {
    const next = new Set(previous);
    const key = getKey(index);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return { selected: next, anchor: index };
  }
  return { selected: new Set([getKey(index)]), anchor: index };
}

/** Moves `index` by `delta` rows (±Infinity = to an edge), clamped to `[0, count)`; -1 if empty. */
export function stepIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (delta === Number.NEGATIVE_INFINITY) return 0;
  if (delta === Number.POSITIVE_INFINITY) return count - 1;
  return Math.min(count - 1, Math.max(0, index + delta));
}

/** Moves the item at `from` so it ends up at index `to` (column reordering). */
export function moveItem<T>(order: readonly T[], from: number, to: number): T[] {
  const next = [...order];
  const [item] = next.splice(from, 1);
  if (item === undefined) return next;
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}
