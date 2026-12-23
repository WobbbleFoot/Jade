/**
 * Opening the Browse window on a search from another window (HOST-WIRE). A window is opened by kind
 * only (`windows_open`), so the search waits in this device's storage, which the app's windows
 * share, until Browse takes it: as it opens, or at once when it is open already.
 */
import { openWindow } from "./windows";

const KEY = "jade.browse.search";

/** Opens (or focuses) the Browse window on `search`. Rejects when it can't open. */
export async function openBrowseOn(search: string): Promise<void> {
  localStorage.setItem(KEY, search);
  try {
    await openWindow("browse");
  } catch (error) {
    localStorage.removeItem(KEY);
    throw error;
  }
}

/** The search Browse was asked for, left in place; null for none. */
export function askedSearch(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Runs `onSearch` for the search waiting now and each later one, once each. Returns the cleanup. */
export function onAskedSearch(onSearch: (search: string) => void): () => void {
  const take = () => {
    const search = askedSearch();
    if (search === null) return;
    localStorage.removeItem(KEY);
    onSearch(search);
  };
  take();
  // `storage` fires when another window asks; focus covers an engine that delivers it late.
  window.addEventListener("storage", take);
  window.addEventListener("focus", take);
  return () => {
    window.removeEventListener("storage", take);
    window.removeEventListener("focus", take);
  };
}
