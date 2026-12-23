/**
 * Edit › Undo / Redo on every screen (UNDO-MENU-GLOBAL). Only Study registered `undo`, so on
 * Today, Decks or Browse the menu item (and ⌘Z there) did nothing. The main frame and the
 * secondary windows that may undo (`UNDO_WINDOWS`) register this fallback under every other
 * handler, so a screen with its own Undo (Study's, which also rewinds the session) still wins,
 * whichever mounted first.
 *
 * It declines, leaving the key alone, when the press isn't the collection's to take:
 * - a focused text field keeps its own undo (the bus tries the field's undo first; when that
 *   does nothing this still doesn't undo the collection under the typing);
 * - a focused frame (a card, a preview) has the key;
 * - a dialog, alert or sheet is open (the same test as Study's: the palette doesn't count).
 *
 * The work (strings, IPC, toast) loads on first use, so it adds nothing to the startup chunk.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useRef } from "react";
import type { WindowKind } from "../ipc/bindings";
import { DECLINED, isEditableTarget } from "../platform/bus";
import { useCommandBus } from "./useActionHandlers";

/**
 * The windows whose capability grants `cmds-undo` (capabilities/default.json, commands-add,
 * commands-browse; `undo-windows.test.ts` keeps the two in step). The others can't undo.
 */
export const UNDO_WINDOWS = ["main", "add", "browse"] as const satisfies readonly WindowKind[];

/** Dialogs, alerts and sheets, without the command palette. */
const MODAL = '[role="dialog"]:not([data-command-palette]), [role="alertdialog"]';
/** A dialog, alert or sheet is open (Study's `modalOpen`, Reviewer.tsx). */
export const modalOpen = (): boolean => document.querySelector(MODAL) !== null;

/** The title of the dialog in front ("" for none). */
export function dialogName(): string {
  const dialog = [...document.querySelectorAll(MODAL)].at(-1);
  const title = document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "");
  return title?.textContent ?? dialog?.getAttribute("aria-label") ?? "";
}

/** The press belongs to something else: a text field, a frame, an open dialog. */
function notOurs(): boolean {
  const focused = document.activeElement;
  return isEditableTarget(focused) || focused instanceof HTMLIFrameElement || modalOpen();
}

/** Registers the fallback in `window` (off for a window outside `UNDO_WINDOWS`). */
export function useCollectionUndoFallback(window: WindowKind = "main"): void {
  const bus = useCommandBus();
  // Optional: frame tests and the gallery render without a query client.
  const client = useContext(QueryClientContext);
  const latest = useRef(client);
  useEffect(() => {
    latest.current = client;
  });
  const enabled = (UNDO_WINDOWS as readonly WindowKind[]).includes(window);
  const secondary = window !== "main";
  useEffect(() => {
    if (!enabled) return;
    const handler = (which: "undo" | "redo") => () => {
      if (notOurs()) return DECLINED;
      return import("./collection-undo").then((m) =>
        m.runCollectionUndo(which, latest.current, { secondary }),
      );
    };
    const offs = [
      bus.register("undo", handler("undo"), { fallback: true }),
      bus.register("redo", handler("redo"), { fallback: true }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [bus, enabled, secondary]);
}
