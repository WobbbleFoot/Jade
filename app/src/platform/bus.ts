/**
 * The frontend command bus (P09.05). Every app action — native menu click (`menu_action` event),
 * keyboard shortcut, command palette or button — goes through `dispatch`, so a feature registers
 * one handler and gets all entry points.
 *
 * Handlers stack: the most recently registered one for an action wins, so a focused screen (the
 * reviewer, the browser) overrides the app-wide default and restores it when it unmounts.
 */
import type { Platform } from "../design/theme";
import type { MenuAction } from "../ipc/bindings";
import { MENU_ACTIONS, actionShortcut } from "./catalogue";
import { hasCommandModifier, matchesShortcut } from "./shortcuts";

export type ActionSource = "menu" | "keyboard" | "palette" | "program";

export interface ActionContext {
  readonly action: MenuAction;
  readonly source: ActionSource;
}

/**
 * What a handler returns to say "not mine for this source": `dispatch` then reports the action as
 * unhandled, so the keyboard layer leaves the key alone (no `preventDefault`). Used where a screen
 * serves the menu and palette but keeps its keys on its own guarded path.
 */
export const DECLINED = Symbol("declined");

// A handler that does its work and returns nothing must stay assignable, so `void` is kept.
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- void return of a callback type
export type ActionHandler = (context: ActionContext) => void | Promise<void> | typeof DECLINED;

export interface RegisterOptions {
  /**
   * A fallback sits under every other handler of the action, whenever either registered: the
   * frame's collection Undo stays under Study's own, even when Study mounted first.
   */
  fallback?: boolean;
}

export interface CommandBus {
  /** Registers a handler; returns its unregister function. */
  register(action: MenuAction, handler: ActionHandler, options?: RegisterOptions): () => void;
  /** Runs the active handler. Returns false when nothing handled (or the handler DECLINED) it. */
  dispatch(action: MenuAction, source?: ActionSource): boolean;
  /** Whether a handler is registered (menus/palette can grey out the rest). */
  handles(action: MenuAction): boolean;
  /** Observes every dispatched action (palette recents, tests). */
  subscribe(listener: (context: ActionContext) => void): () => void;
  /**
   * Observes registrations: `listener` runs after a handler is registered or unregistered, so an
   * open palette lists an action whose code loaded after it opened (the sync button's).
   */
  onHandlersChange(listener: () => void): () => void;
}

/** Text-editing targets: bare-key shortcuts never fire there and Undo/Redo stay native. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "submit", "reset", "color"].includes(
      target.type,
    );
  }
  return false;
}

export interface CommandBusOptions {
  /**
   * Text undo/redo for a focused field. Native menus own ⌘Z, so without this a menu Undo inside a
   * text field would undo the collection instead of the typing. Defaults to `execCommand`.
   */
  editUndo?: (action: "undo" | "redo") => boolean;
  /** The focused element (injectable for tests). */
  activeElement?: () => Element | null;
  /** Reports handler failures (defaults to `console.error`). */
  onError?: (action: MenuAction, error: unknown) => void;
}

/**
 * The webview's own text undo. `execCommand` is deprecated but is still the only way to drive the
 * field's native undo stack from a menu item (no replacement API exists).
 */
function nativeEditUndo(action: "undo" | "redo"): boolean {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- no non-deprecated equivalent
  return typeof document.execCommand === "function" && document.execCommand(action);
}

export function createCommandBus(options: CommandBusOptions = {}): CommandBus {
  const handlers = new Map<MenuAction, ActionHandler[]>();
  const listeners = new Set<(context: ActionContext) => void>();
  const watchers = new Set<() => void>();
  const editUndo = options.editUndo ?? nativeEditUndo;
  const activeElement = options.activeElement ?? (() => document.activeElement);
  const onError =
    options.onError ??
    ((action: MenuAction, error: unknown) => {
      console.error(`action ${action} failed`, error);
    });
  // A watcher that throws is reported (as `action`'s failure) and the rest still run, so the
  // register or unregister that changed the handlers completes.
  const changed = (action: MenuAction) => {
    for (const watcher of [...watchers]) {
      try {
        watcher();
      } catch (error) {
        onError(action, error);
      }
    }
  };

  return {
    register(action, handler, { fallback = false } = {}) {
      const stack = handlers.get(action) ?? [];
      if (fallback) stack.unshift(handler);
      else stack.push(handler);
      handlers.set(action, stack);
      changed(action);
      return () => {
        const current = handlers.get(action);
        const index = current ? current.lastIndexOf(handler) : -1;
        if (current && index >= 0) {
          current.splice(index, 1);
          changed(action);
        }
      };
    },
    dispatch(action, source = "program") {
      const context: ActionContext = { action, source };
      for (const listener of listeners) listener(context);
      if ((action === "undo" || action === "redo") && isEditableTarget(activeElement())) {
        if (editUndo(action)) return true;
      }
      const handler = handlers.get(action)?.at(-1);
      if (!handler) return false;
      try {
        const result = handler(context);
        if (result === DECLINED) return false;
        if (result instanceof Promise) {
          result.catch((error: unknown) => {
            onError(action, error);
          });
        }
      } catch (error) {
        onError(action, error);
      }
      return true;
    },
    handles(action) {
      return (handlers.get(action)?.length ?? 0) > 0;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onHandlersChange(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  };
}

export interface KeyboardOptions {
  platform: Platform;
  /**
   * The native menu bar exists (Tauri on macOS/Linux): it delivers ⌘/Ctrl/⌥ shortcuts as
   * `menu_action` events, so the keyboard layer only handles bare keys. On Windows and in the
   * browser mock it handles everything.
   */
  nativeMenu: boolean;
}

/** Turns keydown events on `target` into bus dispatches. Returns the uninstall function. */
export function installKeyboardShortcuts(
  bus: CommandBus,
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  { platform, nativeMenu }: KeyboardOptions,
): () => void {
  const bindings = MENU_ACTIONS.flatMap((action) => {
    const shortcut = actionShortcut(action, platform);
    return shortcut ? [{ action, shortcut }] : [];
  });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    for (const { action, shortcut } of bindings) {
      if (!matchesShortcut(shortcut, event, platform)) continue;
      const commandKey = hasCommandModifier(shortcut);
      if (commandKey && nativeMenu) return;
      if (!commandKey && isEditableTarget(event.target)) return;
      if (!bus.handles(action) && action !== "undo" && action !== "redo") return;
      if (bus.dispatch(action, "keyboard")) event.preventDefault();
      return;
    }
  };
  const listener = onKeyDown as EventListener;
  target.addEventListener("keydown", listener);
  return () => {
    target.removeEventListener("keydown", listener);
  };
}
