/**
 * The ⌘K command palette's code (a Base UI dialog and the fuzzy search), in its own chunk (SIZE-2).
 * The frame loads it after first paint; tests preload it (test/setup.ts).
 */
import { lazyModule } from "../design/primitives/lazy-popup";

export const commandPalette = lazyModule(() => import("./CommandPalette"));
