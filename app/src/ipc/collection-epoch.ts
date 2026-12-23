/**
 * Which collection this window is on, as a number that goes up each time another one opens under
 * it: a profile switch or a restore (`profile_switched`, FRESH-SCREENS b). Whatever was read or
 * typed before belongs to the closed collection: screens are keyed on the epoch, so they start
 * again, and a write that could outlive its screen checks it before it reaches the backend.
 */
import { useSyncExternalStore } from "react";

let epoch = 0;
const listeners = new Set<() => void>();

export const collectionEpoch = (): number => epoch;

/** Another collection is open (called by `applyProfileSwitch` only). */
export function nextCollection(): void {
  epoch += 1;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCollectionEpoch(): number {
  return useSyncExternalStore(subscribe, collectionEpoch);
}
