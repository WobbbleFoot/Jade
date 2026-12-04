/**
 * Build-time feature switches (V1-HIDE-a, A-V1-NO-SYNC-PLUGINS). `features.json` is the one flag
 * file: the Rust shell reads it at compile time (`src-tauri/src/features.rs`) to refuse the
 * commands, drop the grants, the Sync menu item and the plugin protocol of a switched-off
 * feature; the frontend reads it here to hide every way in. It is never a setting or a
 * collection key, so nothing a user, a sync or an import changes can turn a feature back on.
 * v1 ships with sync and plugins off.
 */
import table from "./features.json";

/** A feature v1 can ship without. */
export type Feature = "sync" | "plugins";

/** What this build ships. Frozen: read-only at run time. */
export const FEATURES: Readonly<Record<Feature, boolean>> = Object.freeze({
  ...(table satisfies Record<Feature, boolean>),
});

/** Whether this build ships `feature`. */
export function featureEnabled(feature: Feature): boolean {
  return FEATURES[feature];
}
