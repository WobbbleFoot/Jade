/**
 * Keeps Edit › Undo / Redo naming the change they would undo (UNDO-MENU-LABEL), as the reference
 * redraws its undo actions after every op (qt/aqt/main.py:1277-1289 `update_undo_actions`).
 * Headless, main window only: it re-reads the collection's undo status whenever it may have
 * changed and hands the texts to the native menu bar (macOS, Linux; `menu_set_undo_labels`) and to the
 * in-window ••• menu (Windows; `undo-menu-store`).
 *
 * It reads the status itself, not through the query cache: `profile_switched` clears the cache,
 * which would leave a cached reader without its query until it mounted again.
 */
import { useEffect } from "react";
import { detectPlatform, isTauriRuntime } from "../design/theme";
import { commands, events } from "../ipc/bindings";
import { onNextCollection } from "../ipc/collection-epoch";
import { invoke } from "../ipc/invoke";
import { undoMenuText } from "./undo-label";
import { type UndoLabelsApi, setUndoMenuLabels } from "./undo-menu-store";

/** How long a background job's progress must be quiet before the status is read again. */
export const JOB_QUIET_MS = 400;

/** Calls `stale` after `ms` without another call (a job's last progress event). */
function trailing(stale: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const call = () => {
    clearTimeout(timer);
    timer = setTimeout(stale, ms);
  };
  return Object.assign(call, {
    cancel: () => {
      clearTimeout(timer);
    },
  });
}

const defaultApi: UndoLabelsApi = {
  undoStatus: async () => {
    const result = await commands.collectionUndoStatus();
    return result.status === "ok" ? result.data : null;
  },
  // UNDO-MENU-LABEL CCR: called by name until the master regenerates the bindings; then use
  // `commands.menuSetUndoLabels(undo, redo)`.
  setNativeLabels:
    isTauriRuntime() && detectPlatform() !== "win"
      ? async (undo, redo) => {
          await invoke("menu_set_undo_labels", { undo, redo });
        }
      : undefined,
  listen: async (stale) => {
    const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    let win: ReturnType<typeof getCurrentWebviewWindow>;
    try {
      win = getCurrentWebviewWindow();
    } catch {
      return () => undefined; // not inside Tauri (tests, plain browser)
    }
    // Check Media can clear the undo stack (`Op::SkipUndo`) without an `op_changes` broadcast:
    // read again once a job's progress goes quiet.
    const quiet = trailing(stale, JOB_QUIET_MS);
    // Not `profile_switched` itself: until the window is on the new collection, no read goes out.
    const stopCounting = onNextCollection(stale);
    const offs = await Promise.all([
      // Every window's ops, this window's own included (no origin filter).
      events.opChanges(win).listen(stale),
      events.progress(win).listen(quiet),
    ]);
    return () => {
      quiet.cancel();
      stopCounting();
      for (const off of offs) off();
    };
  },
};

export function UndoMenuLabels({ api = defaultApi }: { api?: UndoLabelsApi | undefined }) {
  useEffect(() => {
    let live = true;
    let reads = 0;
    let sent: string | null = null;
    const refresh = async () => {
      const read = ++reads;
      const status = await api.undoStatus().catch(() => null);
      // A later read started meanwhile: its answer is the newer one.
      if (!live || read !== reads) return;
      const text = undoMenuText(status);
      setUndoMenuLabels(text);
      const key = `${text.undo}\n${text.redo}`;
      if (!api.setNativeLabels || key === sent) return;
      sent = key;
      await api.setNativeLabels(text.undo, text.redo).catch((error: unknown) => {
        sent = null;
        console.error("could not relabel Undo", error);
      });
    };
    void refresh();
    const unlisten = api.listen(() => void refresh());
    return () => {
      live = false;
      void unlisten.then((off) => {
        off();
      });
    };
  }, [api]);
  return null;
}
