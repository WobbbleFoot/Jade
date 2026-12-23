/**
 * The action catalogue: `actions.json` is the ONE shortcut table (DESIGN_SYSTEM §6), read by the
 * Rust native menus at compile time and by the command bus here. `satisfies` makes a missing
 * `MenuAction` a compile error; the Rust tests reject unknown ones.
 */
import { APP_NAME } from "../config/brand";
import type { Platform } from "../design/theme";
import type { MenuAction, WindowKind } from "../ipc/bindings";
import table from "./actions.json";
import { type Shortcut, formatShortcut, parseShortcut } from "./shortcuts";

export interface ActionSpec {
  readonly title: string;
  readonly shortcut?: string;
  /** Non-mac override. */
  readonly shortcutOther?: string;
  /** A screen uses this key too, so the page gets it first (`isPageKey`). */
  readonly pageKey?: boolean;
}

const ACTIONS: Readonly<Record<MenuAction, ActionSpec>> = table.actions satisfies Record<
  MenuAction,
  ActionSpec
>;
const WINDOWS: Readonly<Record<WindowKind, string>> = table.windows satisfies Record<
  WindowKind,
  string
>;

/** Every action, in table order. */
export const MENU_ACTIONS: readonly MenuAction[] = Object.keys(ACTIONS) as MenuAction[];

const expand = (title: string) => title.replaceAll("{app}", APP_NAME);

/** English title of an action (`{app}` expanded). Full i18n arrives with P15.05. */
export function actionTitle(action: MenuAction): string {
  return expand(ACTIONS[action].title);
}

/** English title of a window. */
export function windowTitle(kind: WindowKind): string {
  return expand(WINDOWS[kind]);
}

/** The parsed shortcut of an action on `platform`, or `null`. */
export function actionShortcut(action: MenuAction, platform: Platform): Shortcut | null {
  const spec = ACTIONS[action];
  const text = platform === "mac" ? spec.shortcut : (spec.shortcutOther ?? spec.shortcut);
  return text ? parseShortcut(text) : null;
}

/**
 * The key also means something on a screen (Mod+B is Bold in an editor, Mod+1 a flag in Browse), so
 * its native menu item has no accelerator, which would take it before the page sees it. The
 * keyboard layer handles it on every platform, after the screen (KEYS-GUARD).
 */
export function isPageKey(action: MenuAction): boolean {
  return ACTIONS[action].pageKey === true;
}

/** The shortcut rendered for menus, tooltips and the palette (`⌘⇧N` / `Ctrl+Shift+N`), or `""`. */
export function actionShortcutLabel(action: MenuAction, platform: Platform): string {
  const shortcut = actionShortcut(action, platform);
  return shortcut ? formatShortcut(shortcut, platform) : "";
}
