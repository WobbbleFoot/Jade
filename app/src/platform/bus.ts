/**
 * The frontend command bus (P09.05). Every app action — native menu click (`menu_action` event),
 * keyboard shortcut, command palette or button — goes through `dispatch`, so a feature registers
 * one handler and gets all entry points.
 *
 * Handlers stack: the most recently registered one for an action wins, so a focused screen (the
 * reviewer, the browser) overrides the app-wide default and restores it when it unmounts.
 */
import { detectPlatform, type Platform } from "../design/theme";
import type { MenuAction } from "../ipc/bindings";
import { MENU_ACTIONS, actionShortcut, isPageKey } from "./catalogue";
import { actionShipped } from "./features";
import { type KeyLike, hasCommandModifier, matchesShortcut } from "./shortcuts";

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
  /**
   * The handler acts on nothing an open sheet covers (it opens another window), so it runs under one
   * even for an action that isn't in `UNDER_A_SHEET`: the same action may be a screen's elsewhere.
   */
  underSheet?: boolean;
}

export interface CommandBus {
  /** Registers a handler; returns its unregister function. */
  register(action: MenuAction, handler: ActionHandler, options?: RegisterOptions): () => void;
  /**
   * Runs the active handler. Returns false when nothing handled (or the handler DECLINED) it, and
   * when an open sheet covers what it would act on (`UNDER_A_SHEET`; never for "program").
   */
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

/**
 * Open dialogs, alerts and sheets, without the command palette and without popovers, which cover
 * nothing (`data-popover`: Popover and InfoHover; Base UI gives them the same role). One that is
 * closing (Base UI marks it `data-closed` until its exit animation ends) no longer counts.
 */
const MODAL =
  '[role="dialog"]:not([data-command-palette], [data-popover], [data-closed]), [role="alertdialog"]:not([data-closed])';

/** A dialog, alert or sheet is open in this window (`MODAL`). */
export const modalOpen = (): boolean => document.querySelector(MODAL) !== null;

/** The dialog, alert or sheet in front (`MODAL`). */
export const frontModal = (): Element | undefined => [...document.querySelectorAll(MODAL)].at(-1);

/** The title of the dialog in front ("" for none). */
export function dialogName(): string {
  const dialog = frontModal();
  const title = document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "");
  return title?.textContent ?? dialog?.getAttribute("aria-label") ?? "";
}

/**
 * What a key, menu item or palette entry may still do under an open sheet (KEYS-GUARD): zoom, open
 * another window, and Custom Study, whose handler says which sheet to close first. Everything else
 * would act on what the sheet covers, so a new action is refused until it is listed here.
 */
const UNDER_A_SHEET: ReadonlySet<MenuAction> = new Set<MenuAction>([
  "about",
  "openAdd",
  "openMain",
  "openBrowseWindow",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "customStudy",
]);

/** Card actions whose key has Mod: in a text field that key edits the text (Mod+Backspace). */
const CARD_CHORDS: ReadonlySet<MenuAction> = new Set<MenuAction>([
  "deleteNote",
  "flagRed",
  "flagOrange",
  "flagGreen",
  "flagBlue",
  "flagPink",
  "flagTurquoise",
  "flagPurple",
]);

export interface CommandBusOptions {
  /**
   * Text undo/redo for a focused field. Native menus own ⌘Z, so without this a menu Undo inside a
   * text field would undo the collection instead of the typing. Defaults to `execCommand`. An editor
   * with a history of its own is asked first (`offerKey`): the webview's list doesn't have what such
   * an editor wrote itself, and it is shared by all fields.
   */
  editUndo?: (action: "undo" | "redo") => boolean;
  /** Whose Undo key an editor is offered (default: detected). */
  platform?: Platform;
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

/** Undo and Redo as keys: every field editor binds both, on every platform. */
const UNDO_KEYS = {
  undo: { key: "z", code: "KeyZ" },
  redo: { key: "y", code: "KeyY" },
} satisfies Record<string, KeyboardEventInit>;

export function createCommandBus(options: CommandBusOptions = {}): CommandBus {
  const handlers = new Map<MenuAction, ActionHandler[]>();
  const sheetSafe = new WeakSet<ActionHandler>();
  const listeners = new Set<(context: ActionContext) => void>();
  const watchers = new Set<() => void>();
  const editUndo = options.editUndo ?? nativeEditUndo;
  const activeElement = options.activeElement ?? (() => document.activeElement);
  const platform = options.platform ?? detectPlatform();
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
    register(action, handler, { fallback = false, underSheet = false } = {}) {
      if (underSheet) sheetSafe.add(handler);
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
      // A-V1-GAPS: an action this build does not ship reaches nothing, whoever sends it.
      if (!actionShipped(action)) return false;
      const context: ActionContext = { action, source };
      const handler = handlers.get(action)?.at(-1);
      const covered =
        source !== "program" &&
        !UNDER_A_SHEET.has(action) &&
        !(handler && sheetSafe.has(handler)) &&
        modalOpen();
      if (!covered) for (const listener of listeners) listener(context);
      // A field's own undo works in a sheet too.
      const focused = activeElement();
      if ((action === "undo" || action === "redo") && focused && isEditableTarget(focused)) {
        // The page's own key has been to the editor already (UNDO-ROUTE).
        if (source !== "keyboard" && offerKey(focused, UNDO_KEYS[action], platform)) return true;
        if (editUndo(action)) return true;
      }
      if (covered) return false;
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
      return actionShipped(action) && (handlers.get(action)?.length ?? 0) > 0;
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
   * `menu_action` events, so the keyboard layer only handles bare keys and the keys the page owns
   * (`isPageKey`). On Windows and in the browser mock it handles everything.
   */
  nativeMenu: boolean;
}

const forwardedKeys = new WeakSet<Event>();

/**
 * Offers a menu action to `element` as the key it is pressed as (Cmd on a Mac, else Ctrl): the native
 * menu takes that key before the page sees it, so an editor that binds it would never hear of it.
 * Returns true when the editor took it (it called `preventDefault`).
 */
export function offerKey(element: Element, key: KeyboardEventInit, platform: Platform): boolean {
  const mac = platform === "mac";
  const init = { ...key, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true };
  const event = new KeyboardEvent("keydown", init);
  // Marked, so the key bindings below (which see it bubble) don't act on it a second time.
  forwardedKeys.add(event);
  return !element.dispatchEvent(event);
}

/** Whether `event` is such a keydown: the keyboard layer must not act on it a second time. */
export function isForwardedKey(event: Event): boolean {
  return forwardedKeys.has(event);
}

/**
 * Keys that mean a menu action but are not its table shortcut (`Mod+=` is Zoom In): Cmd/Ctrl with
 * `+` (that is Shift+= on a US keyboard, or the numpad key), and the numpad minus. Native menus
 * only own the table accelerator, so these reach the page on every platform and are handled here
 * even where the keyboard layer otherwise leaves command shortcuts to the menu bar (MENU-ZOOM).
 */
export function aliasedAction(event: KeyLike, platform: Platform): MenuAction | null {
  const primary = platform === "mac" ? event.metaKey : event.ctrlKey;
  const otherCtrl = platform === "mac" ? event.ctrlKey : event.metaKey;
  if (!primary || otherCtrl || event.altKey) return null;
  if (event.key === "+" || event.code === "NumpadAdd") return "zoomIn";
  if (event.code === "NumpadSubtract") return "zoomOut";
  return null;
}

/** Turns keydown events on `target` into bus dispatches. Returns the uninstall function. */
export function installKeyboardShortcuts(
  bus: CommandBus,
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  { platform, nativeMenu }: KeyboardOptions,
): () => void {
  const bindings = MENU_ACTIONS.flatMap((action) => {
    if (!actionShipped(action)) return [];
    const shortcut = actionShortcut(action, platform);
    return shortcut ? [{ action, shortcut }] : [];
  });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || isForwardedKey(event)) return;
    const alias = aliasedAction(event, platform);
    if (alias) {
      if (bus.handles(alias) && bus.dispatch(alias, "keyboard")) event.preventDefault();
      return;
    }
    for (const { action, shortcut } of bindings) {
      if (!matchesShortcut(shortcut, event, platform)) continue;
      const commandKey = hasCommandModifier(shortcut);
      if (commandKey && nativeMenu && !isPageKey(action)) return;
      if ((!commandKey || CARD_CHORDS.has(action)) && isEditableTarget(event.target)) return;
      if (!bus.handles(action) && action !== "undo" && action !== "redo") return;
      // Find is taken when a sheet stops it too, or WebView2 opens its own Find bar.
      if (bus.dispatch(action, "keyboard") || (action === "find" && modalOpen()))
        event.preventDefault();
      return;
    }
  };
  const listener = onKeyDown as EventListener;
  target.addEventListener("keydown", listener);
  return () => {
    target.removeEventListener("keydown", listener);
  };
}
