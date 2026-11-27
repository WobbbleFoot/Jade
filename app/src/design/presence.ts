/**
 * Exit animations with CSS only (SIZE-2; replaces Motion's AnimatePresence).
 *
 * `usePresenceList` keeps a removed item rendered, marked `present: false`, for `exitMs`, so its
 * CSS transition can play; then it drops the item. The component styles the two states:
 *
 *   const entries = usePresenceList(toasts, (t) => t.id, exitMs);
 *   entries.map(({ key, item, present, appear }) => <Row key={key} … />)
 *
 * `appear` is false for items that were there on the first render (they do not animate in).
 * New items are appended in their given order; an item that returns while leaving is present
 * again. Time-based on purpose: `transitionend` does not fire when a transition is interrupted,
 * removed by Reduce Motion or never starts (hidden window), and a stuck item would be worse than
 * one that leaves a few milliseconds late.
 */
import { useEffect, useRef, useState } from "react";

export interface PresenceEntry<T> {
  key: string;
  item: T;
  /** False while the item plays its exit. */
  present: boolean;
  /** Whether the item should animate in (false for the first render's items). */
  appear: boolean;
}

function reconcile<T>(
  previous: readonly PresenceEntry<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
): PresenceEntry<T>[] {
  const current = new Map(items.map((item) => [keyOf(item), item]));
  const next: PresenceEntry<T>[] = [];
  const seen = new Set<string>();
  for (const entry of previous) {
    seen.add(entry.key);
    const item = current.get(entry.key);
    next.push(
      item === undefined ? { ...entry, present: false } : { ...entry, item, present: true },
    );
  }
  for (const [key, item] of current) {
    if (!seen.has(key)) next.push({ key, item, present: true, appear: true });
  }
  return next;
}

export function usePresenceList<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  exitMs: number,
): PresenceEntry<T>[] {
  const [state, setState] = useState(() => ({
    source: items,
    entries: items.map((item): PresenceEntry<T> => ({
      key: keyOf(item),
      item,
      present: true,
      appear: false,
    })),
  }));
  let entries = state.entries;
  if (state.source !== items) {
    // Derived state: reconcile in the same render, so a removed item never unmounts for a frame.
    entries = reconcile(state.entries, items, keyOf);
    setState({ source: items, entries });
  }

  // One timer per leaving item, so each leaves on its own schedule.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const leaving = entries
    .filter((entry) => !entry.present)
    .map((entry) => entry.key)
    .join("\u0000");
  useEffect(() => {
    const pending = timers.current;
    const keys = new Set(leaving === "" ? [] : leaving.split("\u0000"));
    for (const [key, timer] of pending) {
      if (!keys.has(key)) {
        clearTimeout(timer);
        pending.delete(key);
      }
    }
    for (const key of keys) {
      if (pending.has(key)) continue;
      pending.set(
        key,
        setTimeout(() => {
          pending.delete(key);
          setState((s) => ({
            ...s,
            entries: s.entries.filter((entry) => entry.present || entry.key !== key),
          }));
        }, exitMs),
      );
    }
  }, [leaving, exitMs]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  return entries;
}
