/**
 * Window helpers (P09.05). The Rust window manager owns open-or-focus and size/position
 * persistence; each window loads `index.html?window=<label>` (no parameter = main).
 */
import { isTauri } from "@tauri-apps/api/core";
import { commands, type DeckId, events, type MenuAction, type WindowKind } from "../ipc/bindings";

const LABELS: Readonly<Record<WindowKind, string>> = {
  main: "main",
  add: "add",
  browse: "browse",
  noteTypes: "note-types",
  settings: "settings",
  cardInfo: "card-info",
  deckOptions: "deck-options",
  stats: "stats",
  about: "about",
};

/** The window label (matches `shell::windows::label` in Rust). */
export function windowLabel(kind: WindowKind): string {
  return LABELS[kind];
}

/** Which window this page is, from its `?window=` parameter. */
export function currentWindowKind(search: string = window.location.search): WindowKind {
  const label = new URLSearchParams(search).get("window");
  const match = (Object.entries(LABELS) as [WindowKind, string][]).find(([, l]) => l === label);
  return match ? match[0] : "main";
}

/** Menu actions that just open (or focus) a window; the bus handles them by default. */
export const WINDOW_ACTIONS: Readonly<Partial<Record<MenuAction, WindowKind>>> = {
  openMain: "main",
  openAdd: "add",
  openBrowseWindow: "browse",
  openNoteTypes: "noteTypes",
  openSettings: "settings",
  // The window shows the current deck and takes no parameter; callers make the deck current first.
  openDeckOptions: "deckOptions",
  about: "about",
};

/**
 * Opens or focuses a window, for `deck` if one is named (its page reads it: `windowsTarget`).
 * `suggested`: the user looks at `deck` but didn't ask for it, so it only stands in for the current
 * deck. Rejects with the `AppError` message on failure.
 */
export async function openWindow(
  kind: WindowKind,
  deck: DeckId | null = null,
  suggested = false,
): Promise<void> {
  const result = await commands.windowsOpen(kind, deck, suggested);
  if (result.status === "error") throw new Error(result.error.message);
}

/**
 * Runs `handler` each time this window is opened again while it is open; the page then reads
 * `windowsTarget`. Resolves to unlisten once it listens: a page reads its target only after that,
 * so it misses none.
 */
export async function onWindowTarget(handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => undefined;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return events.windowTargetChanged(getCurrentWindow()).listen(() => {
    handler();
  });
}
