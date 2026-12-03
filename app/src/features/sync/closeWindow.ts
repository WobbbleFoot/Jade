/**
 * The window seam for sync on close (SYNC-ON-CLOSE). Tests and the gallery pass a fake; the app
 * loads the real window here, and only inside Tauri: in a browser or the mock IPC mode
 * (`VITE_IPC=mock`) there is no native close to hold, so nothing is registered.
 *
 * Destroying the window needs `core:window:allow-destroy` on the main window, which the platform
 * step SYNC-ON-CLOSE-P grants (with Quit/Cmd+Q routed through this close and a Rust backstop for
 * a frozen webview).
 */
import { isTauri } from "@tauri-apps/api/core";

/** Only the main window syncs on close (secondary windows close without it). */
export const MAIN_WINDOW = "main";

export interface CloseRequest {
  /** Keeps the window open; must be called before the handler returns. */
  preventDefault: () => void;
}

export interface CloseWindowApi {
  readonly label: string;
  /** While a handler is registered, every close request waits for it (Tauri 2). */
  onCloseRequested: (handler: (event: CloseRequest) => void) => Promise<() => void>;
  /** Closes the window without another close request. */
  destroy: () => Promise<void>;
}

/** The current Tauri window, or null outside Tauri. */
export async function loadCloseWindow(): Promise<CloseWindowApi | null> {
  if (!isTauri()) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  return {
    label: win.label,
    onCloseRequested: (handler) => win.onCloseRequested(handler),
    destroy: () => win.destroy(),
  };
}
