/**
 * Platform shell for the frontend (P09.05): the command bus, the shortcut table and windows.
 * `installCommandBus()` runs once per window at startup (main.tsx).
 */
import { detectPlatform, isTauriRuntime, type Platform } from "../design/theme";
import { events, type MenuAction } from "../ipc/bindings";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "./bus";
import { WINDOW_ACTIONS, openWindow } from "./windows";
import { registerZoomHandlers } from "./zoom";

export * from "./browse-search";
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
  ).map(([action, kind]) =>
    // Deck Options shows the current deck, which an open sheet covers.
    bus.register(action, () => openWindow(kind), { underSheet: action !== "openDeckOptions" }),
  );
  // View › Zoom in every window, under any screen's own handler.
  cleanups.push(registerZoomHandlers(bus, { platform }));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/**
 * Forwards this window's `menu_action` events to the bus. It must listen on the current window:
 * a global (`Any`-target) listener would also receive actions sent to other windows.
 * `onUnavailable` hears of an action nothing here handles; one that was refused stays silent.
 */
export async function connectMenuEvents(
  bus: CommandBus,
  onUnavailable?: (action: MenuAction) => void,
): Promise<() => void> {
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  return events.menuAction(getCurrentWebviewWindow()).listen(({ payload }) => {
    if (!bus.dispatch(payload.action, "menu") && !bus.handles(payload.action))
      onUnavailable?.(payload.action);
  });
}

export interface InstallOptions {
  platform?: Platform;
  /** True inside Tauri (default: detected). The browser mock has no native menu. */
  tauri?: boolean;
  /** Told of a native menu item that nothing in this window handles (`connectMenuEvents`). */
  onUnavailable?: (action: MenuAction) => void;
}

/** Wires the bus to defaults, the keyboard and (in Tauri) the native menu. Returns the cleanup. */
export function installCommandBus(
  bus: CommandBus = commandBus,
  { platform = detectPlatform(), tauri = isTauriRuntime(), onUnavailable }: InstallOptions = {},
): () => void {
  const nativeMenu = tauri && platform !== "win";
  const cleanups = [
    registerDefaultHandlers(bus, platform),
    installKeyboardShortcuts(bus, window, { platform, nativeMenu }),
  ];
  let disposed = false;
  if (tauri) {
    connectMenuEvents(bus, onUnavailable).then(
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
