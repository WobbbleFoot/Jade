/**
 * The plugin capability table (P14.01, docs/PLUGINS.md). The single source of truth for which
 * API method / hook needs which permission. Mirrors `Permission` in
 * app-src-tauri `protocols/plugin_manifest.rs`; anything not listed here is denied.
 */

export const PERMISSIONS = [
  "search:read",
  "cards:read",
  "notes:read",
  "tags:write",
  "notes:write",
  "reviewer:hooks",
  "editor:toolbar",
  "decklist:menu",
  "cardframe:css",
  "cardframe:js",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const HIGH_RISK: ReadonlySet<Permission> = new Set(["notes:write", "cardframe:js"]);

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

/** API methods a plugin may call (`athena.call(method, params)`), with the permission each needs. */
export const METHOD_PERMISSIONS = {
  "search.notes": "search:read",
  "search.cards": "search:read",
  "card.get": "cards:read",
  "note.get": "notes:read",
  "note.addTags": "tags:write",
  "note.removeTags": "tags:write",
  "note.setField": "notes:write",
  "ui.setToolbarButtons": "editor:toolbar",
  "ui.setDeckMenuItems": "decklist:menu",
  "cardFrame.injectCss": "cardframe:css",
  "cardFrame.injectJs": "cardframe:js",
} as const satisfies Record<string, Permission>;
export type MethodName = keyof typeof METHOD_PERMISSIONS;

/** Hooks a plugin may register for, with the permission each needs. */
export const HOOK_PERMISSIONS = {
  "reviewer.didShowQuestion": "reviewer:hooks",
  "reviewer.didShowAnswer": "reviewer:hooks",
  "reviewer.willAnswer": "reviewer:hooks",
  "editor.toolbarClick": "editor:toolbar",
  "deckList.menuClick": "decklist:menu",
} as const satisfies Record<string, Permission>;
export type HookName = keyof typeof HOOK_PERMISSIONS;

export function isMethod(name: string): name is MethodName {
  return Object.hasOwn(METHOD_PERMISSIONS, name);
}
export function isHook(name: string): name is HookName {
  return Object.hasOwn(HOOK_PERMISSIONS, name);
}
