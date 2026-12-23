/**
 * What the main window's frame hosts beyond its screens (SHELL-WIRE-1): the welcome flow, the
 * plugin runtime, the Profiles/Backups sheet and the toolbar's sync button. The frame mounts them
 * through `FrameMounts` so frame tests (which pass their own `screens`) stay free of IPC; the
 * default is the real modules.
 *
 * Startup size: only the sync button, the action handlers and the first-launch check are in the
 * startup chunk. Every sheet, dialog and runtime loads on first need (`React.lazy` / `import()`).
 *
 * Shortcuts (A-Q18): window-local shortcuts never reuse a menu accelerator, so the sync button
 * shows and uses the `sync` action's own accelerator (⌘⇧Y / Ctrl+Shift+Y), not ⌘Y / Ctrl+Y,
 * which is Redo on Windows and Linux.
 */
import { lazy, Suspense } from "react";
import type { MaintenanceApi } from "../features/maintenance/api";
import type { ProfilesApi } from "../features/profiles/api";
import type { OnboardingApi } from "../features/onboarding/api";
import type { PluginsApi } from "../features/plugins/api";
import type { SyncApi } from "../features/sync/api";
import type { UndoLabelsApi } from "./undo-menu-store";
import type { ImportLink } from "../platform/deeplinks";
import { featureEnabled } from "../platform/features";

export { announceRestore } from "./restore";

const HeadlessLoaded = lazy(() => import("./HeadlessMounts"));
/** Where a link from outside goes (`DeepLinkMount`). */
export interface DeepLinkRoutes {
  /** What a link has to wait for: the name of the sheet or dialog, null for nothing. */
  inTheWay: () => string | null;
  /** Opens the Import sheet at a file, or saying that one can't be imported; false: not now. */
  onImport: (link: ImportLink) => boolean;
  /** Opens Study on the deck just made current. */
  onStudy: (deckId: number | null) => void;
}

/** One entry per hosted feature; `{}` mounts it on its real API, absent leaves it out. */
export interface FrameMounts {
  onboarding?: { api?: OnboardingApi; onSampleCreated?: (deckId: number) => void } | undefined;
  plugins?: { api?: PluginsApi } | undefined;
  maintenance?: { api?: MaintenanceApi } | undefined;
  profiles?: { api?: ProfilesApi } | undefined;
  sync?: { api?: SyncApi } | undefined;
  /** Files opened or dropped from outside and `jade://study` links (DEEPLINK-WIRE). */
  deepLinks?: boolean | undefined;
  /** Edit › Undo / Redo naming the last change (UNDO-MENU-LABEL). */
  undoLabels?: { api?: UndoLabelsApi } | undefined;
}

/**
 * The mock backend (browser dev server, Playwright) never finished onboarding, so the welcome
 * flow would cover every e2e page: it stays out of mock mode (the real app and its tests mount it).
 */
const MOCK_BACKEND = import.meta.env.VITE_IPC === "mock";

/**
 * Sync and the plugin runtime mount only in a build that ships them (V1-HIDE-b,
 * A-V1-NO-SYNC-PLUGINS: v1 doesn't). Without the sync mount nothing registers the `sync`
 * action, so ⌘⇧Y and the palette have no Sync either, and nothing syncs at launch or on close.
 */
export const DEFAULT_MOUNTS: FrameMounts = {
  ...(MOCK_BACKEND ? {} : { onboarding: {} }),
  ...(featureEnabled("plugins") ? { plugins: {} } : {}),
  maintenance: {},
  profiles: {},
  undoLabels: {},
  deepLinks: true,
  ...(featureEnabled("sync") ? { sync: {} } : {}),
};

const SyncMountLoaded = lazy(() => import("./SyncMount"));

/** The toolbar's sync button (its code loads right after first paint). */
export function SyncMount({
  api,
  shortcut,
}: {
  api: SyncApi | undefined;
  shortcut?: string | undefined;
}) {
  return (
    <Suspense fallback={null}>
      <SyncMountLoaded api={api} shortcut={shortcut} />
    </Suspense>
  );
}

/** Everything that mounts without UI of its own (welcome flow, plugin runtime, profiles sheet). */
export function HeadlessMounts(props: {
  mounts: FrameMounts;
  onSampleCreated: (deckId: number) => void;
  links: DeepLinkRoutes;
}) {
  return (
    <Suspense fallback={null}>
      <HeadlessLoaded {...props} />
    </Suspense>
  );
}
