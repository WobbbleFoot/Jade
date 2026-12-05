/**
 * Test helper: a minimal `matchMedia` whose `matches` the test controls. Used by the theme tests
 * only; never imported by app code.
 */
export function fakeMatchMedia(initial: Record<string, boolean>) {
  const lists = new Map<string, { list: MediaQueryList; listeners: Set<() => void> }>();
  const matchMedia = (query: string): MediaQueryList => {
    const existing = lists.get(query);
    if (existing) return existing.list;
    const listeners = new Set<() => void>();
    const list = {
      media: query,
      matches: initial[query] ?? false,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    } as unknown as MediaQueryList;
    lists.set(query, { list, listeners });
    return list;
  };
  /** Changes a query's value; listeners run only if something is subscribed. */
  const set = (query: string, matches: boolean) => {
    const entry = lists.get(query);
    if (!entry) throw new Error(`query never requested: ${query}`);
    (entry.list as { matches: boolean }).matches = matches;
    for (const fn of entry.listeners) fn();
  };
  const listenerCount = () => [...lists.values()].reduce((n, e) => n + e.listeners.size, 0);
  return { matchMedia, set, listenerCount };
}
