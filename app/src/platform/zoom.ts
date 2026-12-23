/**
 * View › Zoom In / Zoom Out / Actual Size (MENU-ZOOM, A-V1-GAPS). The zoom is the whole
 * webview of the window it was asked in: every window zooms itself, the card iframe scales with
 * its page, and nothing is remembered (a new window or a relaunch starts at 100 %). It multiplies
 * with the remembered Text size preference, which stays the accessibility setting.
 *
 * The factor is kept in integer tenths so ten steps return exactly to 1.0 (no 0.1 + 0.2 drift).
 */
import { isTauriRuntime, type Platform } from "../design/theme";
import { type ActionHandler, type CommandBus, markForwardedKey } from "./bus";

/** One step, in tenths of a factor (10 %). */
export const ZOOM_STEP = 1;
/** Smallest factor, in tenths (50 %). */
export const ZOOM_MIN = 5;
/** Largest factor, in tenths (200 %). */
export const ZOOM_MAX = 20;
/** Actual size, in tenths. */
export const ZOOM_ACTUAL = 10;

export type ZoomAction = "zoomIn" | "zoomOut" | "zoomReset";
export const ZOOM_ACTIONS: readonly ZoomAction[] = ["zoomIn", "zoomOut", "zoomReset"];

/** The zoom (in tenths) after `action`, kept within the limits. */
export function stepZoom(tenths: number, action: ZoomAction): number {
  if (action === "zoomReset") return ZOOM_ACTUAL;
  const next = tenths + (action === "zoomIn" ? ZOOM_STEP : -ZOOM_STEP);
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}

let zoomFactor = 1;

/** The zoom factor of this window's webview (it always starts at 1). */
export function webviewZoom(): number {
  return zoomFactor;
}

/** Sets the zoom factor of this window's webview. Throws outside Tauri. */
export async function setWebviewZoom(factor: number): Promise<void> {
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  await getCurrentWebview().setZoom(factor);
  zoomFactor = factor;
}

export interface ZoomOptions {
  platform: Platform;
  /** Applies a factor (1 = 100 %). Defaults to this window's webview, and to nothing in a browser. */
  apply?: (factor: number) => Promise<void> | void;
  /** The focused element (injectable for tests). */
  activeElement?: () => Element | null;
  /** Reports an `apply` failure (defaults to `console.error`). */
  onError?: (error: unknown) => void;
}

/**
 * Offers a menu-delivered Zoom In/Out to the focused element as the key it was pressed as. On
 * macOS and Linux the native accelerator takes Ctrl/⌘ + = before the page sees it, which would
 * silently remove the editor's own use of it (Mod+= is subscript, the occlusion canvas zoom).
 * Returns true when the editor consumed the key (it called `preventDefault`).
 */
function forwardKey(element: Element, action: ZoomAction, platform: Platform): boolean {
  if (action === "zoomReset") return false;
  const event = new KeyboardEvent("keydown", {
    key: action === "zoomIn" ? "=" : "-",
    code: action === "zoomIn" ? "Equal" : "Minus",
    metaKey: platform === "mac",
    ctrlKey: platform !== "mac",
    bubbles: true,
    cancelable: true,
  });
  // Marked, so the bus's key bindings (which see it bubble) do not zoom a second time.
  markForwardedKey(event);
  return !element.dispatchEvent(event);
}

/** The three zoom handlers of one window. */
export function createZoomHandlers(options: ZoomOptions): Record<ZoomAction, ActionHandler> {
  const apply = options.apply ?? (isTauriRuntime() ? setWebviewZoom : (): undefined => undefined);
  const active = options.activeElement ?? (() => document.activeElement);
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.error("could not zoom the window", error);
    });
  let tenths = ZOOM_ACTUAL;
  const run =
    (action: ZoomAction): ActionHandler =>
    ({ source }) => {
      const focused = active();
      // Only a menu delivery can have taken a key from the page (see `forwardKey`).
      if (source === "menu" && focused && forwardKey(focused, action, options.platform)) return;
      const next = stepZoom(tenths, action);
      if (next === tenths) return;
      tenths = next;
      Promise.resolve()
        .then(() => apply(next / ZOOM_ACTUAL))
        .catch(onError);
    };
  return { zoomIn: run("zoomIn"), zoomOut: run("zoomOut"), zoomReset: run("zoomReset") };
}

/** Registers the zoom handlers at the bottom of the stack (any screen's own handler wins). */
export function registerZoomHandlers(bus: CommandBus, options: ZoomOptions): () => void {
  const handlers = createZoomHandlers(options);
  const cleanups = ZOOM_ACTIONS.map((action) =>
    bus.register(action, handlers[action], { fallback: true }),
  );
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
