/**
 * Platform shell for the frontend (P09.05): the command bus, the shortcut table and windows.
 * `installCommandBus()` runs once per window at startup (main.tsx).
 */
import { detectPlatform, isTauriRuntime, type Platform } from "../design/theme";
import { events, type MenuAction } from "../ipc/bindings";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "./bus";
import { WINDOW_ACTIONS, openWindow } from "./windows";
import { registerZoomHandlers } from "./zoom";

export * from "./bus";
export * from "./catalogue";
export * from "./features";
export * from "./shortcuts";
export * from "./windows";
export * from "./zoom";

/** The bus of this window. */
export const commandBus: CommandBus = createCommandBus();

/** Registers the app-wide default handlers (opening windows, View › Zoom). Returns the cleanup. */
export function registerDefaultHandlers(
  bus: CommandBus,
  platform: Platform = detectPlatform(),
): () => void {
  const cleanups = (
    Object.entries(WINDOW_ACTIONS) as [
      MenuAction,
      NonNullable<(typeof WINDOW_ACTIONS)[MenuAction]>,
    ][]
  ).map(([action, kind]) => bus.register(action, () => openWindow(kind)));
  // View › Zoom in every window, under any screen's own handler.
  cleanups.push(registerZoomHandlers(bus, { platform }));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/**
 * Forwards this window's `menu_action` events to the bus. It must listen on the current window:
 * a global (`Any`-target) listener would also receive actions sent to other windows.
 */
export async function connectMenuEvents(bus: CommandBus): Promise<() => void> {
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  return events.menuAction(getCurrentWebviewWindow()).listen(({ payload }) => {
    bus.dispatch(payload.action, "menu");
  });
}

export interface InstallOptions {
  platform?: Platform;
  /** True inside Tauri (default: detected). The browser mock has no native menu. */
  tauri?: boolean;
}

/** Wires the bus to defaults, the keyboard and (in Tauri) the native menu. Returns the cleanup. */
export function installCommandBus(
  bus: CommandBus = commandBus,
  { platform = detectPlatform(), tauri = isTauriRuntime() }: InstallOptions = {},
): () => void {
  const nativeMenu = tauri && platform !== "win";
  const cleanups = [
    registerDefaultHandlers(bus, platform),
    installKeyboardShortcuts(bus, window, { platform, nativeMenu }),
  ];
  let disposed = false;
  if (tauri) {
    connectMenuEvents(bus).then(
      (unlisten) => {
        if (disposed) unlisten();
        else cleanups.push(unlisten);
      },
      (error: unknown) => {
        console.error("could not listen for menu actions", error);
      },
    );
  }
  return () => {
    disposed = true;
    for (const cleanup of cleanups) cleanup();
  };
}
