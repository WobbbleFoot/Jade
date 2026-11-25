/**
 * Shortcut display (DESIGN_SYSTEM §6): shortcuts are written once with a `Mod` key abstraction
 * ("Mod+Shift+K") and rendered with the platform's glyphs: ⌃⌥⇧⌘ on macOS (Apple's order),
 * Ctrl Alt Shift elsewhere. Key names are overridable for localisation (`names`).
 */
import type { Platform } from "../theme/system";

const MAC: Readonly<Record<string, string>> = {
  Mod: "⌘",
  Meta: "⌘",
  Cmd: "⌘",
  Ctrl: "⌃",
  Control: "⌃",
  Alt: "⌥",
  Option: "⌥",
  Shift: "⇧",
  Enter: "↩",
  Return: "↩",
  Backspace: "⌫",
  Delete: "⌦",
  Escape: "⎋",
  Esc: "⎋",
  Tab: "⇥",
  Space: "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PageUp: "⇞",
  PageDown: "⇟",
  Home: "↖",
  End: "↘",
};

const OTHER: Readonly<Record<string, string>> = {
  Mod: "Ctrl",
  Meta: "Win",
  Cmd: "Ctrl",
  Ctrl: "Ctrl",
  Control: "Ctrl",
  Alt: "Alt",
  Option: "Alt",
  Shift: "Shift",
  Enter: "Enter",
  Return: "Enter",
  Backspace: "Backspace",
  Delete: "Del",
  Escape: "Esc",
  Esc: "Esc",
  Tab: "Tab",
  Space: "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Home: "Home",
  End: "End",
};

/** Modifier display order: Apple's ⌃⌥⇧⌘ on macOS, Ctrl+Alt+Shift(+Win) elsewhere. */
const MAC_ORDER = ["Ctrl", "Alt", "Shift", "Mod"];
const OTHER_ORDER = ["Mod", "Ctrl", "Alt", "Shift", "Meta"];

const CANONICAL: Readonly<Record<string, string>> = {
  Cmd: "Mod",
  Control: "Ctrl",
  Option: "Alt",
};

/** Splits "Mod+Shift+K" into keys; a trailing "+" is the plus key ("Mod++"). */
export function parseShortcut(shortcut: string): string[] {
  const keys = shortcut.split("+");
  const out: string[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i] ?? "";
    if (key === "") {
      if (i === keys.length - 1 && !out.includes("+")) out.push("+");
      continue;
    }
    out.push(key);
  }
  return out;
}

/**
 * Display labels for a shortcut on a platform: modifiers first in platform order, then the key.
 * Single letters are upper-cased. `names` overrides any label (for translated key names).
 */
export function formatShortcut(
  shortcut: string,
  platform: Platform,
  names: Readonly<Record<string, string>> = {},
): string[] {
  const mac = platform === "mac";
  const table = mac ? MAC : OTHER;
  const order = mac ? MAC_ORDER : OTHER_ORDER;
  const keys = parseShortcut(shortcut);
  const rank = (key: string) => {
    const canonical = mac && key === "Meta" ? "Mod" : (CANONICAL[key] ?? key);
    const index = order.indexOf(canonical);
    return index === -1 ? order.length : index;
  };
  return keys
    .map((key, position) => ({ key, position, rank: rank(key) }))
    .sort((a, b) => a.rank - b.rank || a.position - b.position)
    .map(({ key }) => names[key] ?? table[key] ?? (key.length === 1 ? key.toUpperCase() : key));
}

/**
 * A shortcut as one string for menus, tooltips and the palette: glyphs run together on macOS
 * ("⇧⌘K"), names are joined with "+" elsewhere ("Ctrl+Shift+K"). This is the app's one
 * formatter: `platform/shortcuts` renders its parsed shortcuts through it (P10.08).
 */
export function shortcutText(
  shortcut: string,
  platform: Platform,
  names: Readonly<Record<string, string>> = {},
): string {
  return formatShortcut(shortcut, platform, names).join(platform === "mac" ? "" : "+");
}
