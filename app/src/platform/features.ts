/**
 * Build-time feature switches (V1-HIDE-a, A-V1-NO-SYNC-PLUGINS). `features.json` is the one flag
 * file: the Rust shell reads it at compile time (`src-tauri/src/features.rs`) to refuse the
 * commands, drop the grants, the Sync menu item and the plugin protocol of a switched-off
 * feature; the frontend reads it here to hide every way in. It is never a setting or a
 * collection key, so nothing a user, a sync or an import changes can turn a feature back on.
 * v1 ships with sync and plugins off, and with Help and Keyboard Shortcuts hidden (A-V1-GAPS:
 * they have no screen in v1).
 */
import type { MenuAction } from "../ipc/bindings";
import table from "./features.json";

/** A feature v1 can ship without (`help` and `shortcuts` are the Help menu's two dead items). */
export type Feature = "sync" | "plugins" | "help" | "shortcuts";

/** What this build ships. Frozen: read-only at run time. */
export const FEATURES: Readonly<Record<Feature, boolean>> = Object.freeze({
  ...(table satisfies Record<Feature, boolean>),
});

/** Whether this build ships `feature`. */
export function featureEnabled(feature: Feature): boolean {
  return FEATURES[feature];
}

/**
 * The menu actions a build can ship without, and the flag each follows. The bus refuses them while
 * the flag is off, so no menu event, key or palette row can reach them (A-V1-GAPS). Sync is not
 * here: its gate is the mount that registers its handler (V1-HIDE-b).
 */
export const ACTION_FEATURE: Readonly<Partial<Record<MenuAction, Feature>>> = {
  openHelp: "help",
  showShortcuts: "shortcuts",
};

/** False for an action whose feature this build switched off. */
export function actionShipped(
  action: MenuAction,
  enabled: (feature: Feature) => boolean = featureEnabled,
): boolean {
  const feature = ACTION_FEATURE[action];
  return feature === undefined || enabled(feature);
}
