/**
 * Shortcut grammar shared with the Rust menus (`app/src-tauri/src/shell/actions.rs`), DESIGN_SYSTEM §6.
 * A shortcut is `Mod+Ctrl+Alt+Shift+<key>`: `Mod` is ⌘ on macOS and Ctrl elsewhere; `Ctrl` is
 * the literal Control key (⌃, mac only). Keys are `A`–`Z`, `0`–`9`, punctuation, `F1`–`F12` or a
 * named key (`Space`, `Enter`, `Backspace`…).
 */
import { shortcutText } from "../design/primitives/shortcut";
import type { Platform } from "../design/theme";

export interface Shortcut {
  /** ⌘ on macOS, Ctrl elsewhere. */
  readonly primary: boolean;
  /** The literal Control key (⌃). */
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
}

const NAMED_KEYS = new Set([
  "Space",
  "Enter",
  "Backspace",
  "Delete",
  "Escape",
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

const isFunctionKey = (key: string) => /^F([1-9]|1[0-2])$/.test(key);
const isAlphanumeric = (key: string) => /^[A-Z0-9]$/.test(key);
const isPunctuation = (key: string) => key.length === 1 && /^[!-/:-@[-`{-~]$/.test(key);

/** Parses a table shortcut; throws on anything the Rust side would reject. */
export function parseShortcut(text: string): Shortcut {
  const parts = text.split("+");
  const key = parts.pop() ?? "";
  const mods = { primary: false, ctrl: false, alt: false, shift: false };
  const names = { Mod: "primary", Ctrl: "ctrl", Alt: "alt", Shift: "shift" } as const;
  for (const part of parts) {
    const flag = (names as Record<string, keyof typeof mods | undefined>)[part];
    if (!flag) throw new Error(`bad shortcut ${text}: unknown modifier ${part}`);
    if (mods[flag]) throw new Error(`bad shortcut ${text}: repeated modifier ${part}`);
    mods[flag] = true;
  }
  const valid =
    isAlphanumeric(key) || isPunctuation(key) || NAMED_KEYS.has(key) || isFunctionKey(key);
  if (!valid) throw new Error(`bad shortcut ${text}: unknown key ${key}`);
  return { ...mods, key };
}

/** Holds ⌘/Ctrl/⌥/⌃ (not just Shift): such shortcuts are native menu accelerators. */
export function hasCommandModifier(shortcut: Shortcut): boolean {
  return shortcut.primary || shortcut.ctrl || shortcut.alt;
}

/**
 * The table text of a parsed shortcut ("Ctrl+Alt+Shift+Mod+K"). Off macOS `Mod` and `Ctrl` are
 * the same key, so they merge into one `Mod`.
 */
export function shortcutToString(shortcut: Shortcut, platform: Platform): string {
  const mods: string[] = [];
  if (shortcut.ctrl && (platform === "mac" || !shortcut.primary)) mods.push("Ctrl");
  if (shortcut.alt) mods.push("Alt");
  if (shortcut.shift) mods.push("Shift");
  if (shortcut.primary) mods.push("Mod");
  return [...mods, shortcut.key].join("+");
}

/**
 * Renders a shortcut for menus, tooltips and `<Kbd>`: glyphs in Apple order on macOS
 * (`⌃⌥⇧⌘K`), `Ctrl+Alt+Shift+K` elsewhere. Delegates to the design system's `shortcutText`, the
 * app's one formatter (P10.08).
 */
export function formatShortcut(shortcut: Shortcut, platform: Platform): string {
  return shortcutText(shortcutToString(shortcut, platform), platform);
}

/** The subset of `KeyboardEvent` the matcher reads (easy to fake in tests). */
export type KeyLike = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

/**
 * The table key an event produced. A letter is the one typed (Dvorak's Ctrl+X is not Ctrl+B,
 * KEYS-GUARD); the physical key decides under Alt (⌥ changes `key`), where the layout types no
 * Latin letter, and for digits.
 */
function eventKey(event: KeyLike): string {
  if (!event.altKey && /^[a-z]$/i.test(event.key)) return event.key.toUpperCase();
  const letter = /^Key([A-Z])$/.exec(event.code);
  if (letter?.[1]) return letter[1];
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code);
  if (digit?.[1] && !event.shiftKey) return digit[1];
  if (event.key === " ") return "Space";
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

/** Whether `event` is `shortcut` on `platform`. Punctuation ignores Shift (`*`, `@`, `!`). */
export function matchesShortcut(shortcut: Shortcut, event: KeyLike, platform: Platform): boolean {
  const primary = platform === "mac" ? event.metaKey : event.ctrlKey;
  const ctrl = platform === "mac" ? event.ctrlKey : false;
  if (platform !== "mac" && event.metaKey) return false;
  const wantsControl = platform === "mac" ? shortcut.ctrl : false;
  if (primary !== shortcut.primary || ctrl !== wantsControl || event.altKey !== shortcut.alt) {
    return false;
  }
  if (isPunctuation(shortcut.key)) {
    return event.key === shortcut.key;
  }
  return event.shiftKey === shortcut.shift && eventKey(event) === shortcut.key;
}
