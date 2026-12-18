/**
 * The Undo / Redo menu texts for this window's in-window menu (Windows ••• menu), written by
 * `UndoMenuLabels` and read by the frame's menu entries (UNDO-MENU-LABEL). Null is the plain
 * catalogue title. Kept free of message files: the frame imports it at startup.
 */
import { useSyncExternalStore } from "react";
import type { UndoStatus } from "../ipc/bindings";

export interface UndoMenuLabelsState {
  readonly undo: string | null;
  readonly redo: string | null;
}

const PLAIN: UndoMenuLabelsState = { undo: null, redo: null };
let state: UndoMenuLabelsState = PLAIN;
const listeners = new Set<() => void>();

export function setUndoMenuLabels(next: UndoMenuLabelsState): void {
  if (next.undo === state.undo && next.redo === state.redo) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

export function useUndoMenuLabels(): UndoMenuLabelsState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/** What `UndoMenuLabels` talks to (tests inject their own). */
export interface UndoLabelsApi {
  /** The collection's undo status; null when it can't be read (no collection open). */
  undoStatus: () => Promise<UndoStatus | null>;
  /** Shows the texts in the native menu bar; absent where there is none (Windows, browser). */
  setNativeLabels?: ((undo: string, redo: string) => Promise<void>) | undefined;
  /**
   * Calls `stale` whenever the status may have changed: any window's op (own echo included), a
   * profile switch, or a background job that went quiet. Returns the unsubscribe function.
   */
  listen: (stale: () => void) => Promise<() => void>;
}
