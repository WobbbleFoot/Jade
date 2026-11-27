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
import { lazy, Suspense, useEffect, useState } from "react";
import type { ProfilesTab } from "../features/profiles/ProfilesWindow";
import type { ProfilesApi } from "../features/profiles/api";
import {
  defaultApi as defaultOnboardingApi,
  ONBOARDING_DONE_KEY,
  type OnboardingApi,
} from "../features/onboarding/api";
import type { PluginsApi } from "../features/plugins/api";
import type { SyncApi } from "../features/sync/api";
import { SyncButton, type SyncButtonState } from "../features/sync/SyncButton";
import { useSync } from "../features/sync/useSync";
import { useActionHandlers, useCommandBus } from "./useActionHandlers";

export { announceRestore } from "./restore";

const ProfilesSheet = lazy(() => import("./ProfilesSheet"));
const SyncDialogs = lazy(() => import("./SyncDialogs"));
const OnboardingHost = lazy(async () => ({
  default: (await import("../features/onboarding/OnboardingHost")).OnboardingHost,
}));
const PluginRuntime = lazy(async () => ({
  default: (await import("../features/plugins/PluginRuntime")).PluginRuntime,
}));

/** One entry per hosted feature; `{}` mounts it on its real API, absent leaves it out. */
export interface FrameMounts {
  onboarding?: { api?: OnboardingApi; onSampleCreated?: (deckId: number) => void } | undefined;
  plugins?: { api?: PluginsApi } | undefined;
  profiles?: { api?: ProfilesApi } | undefined;
  sync?: { api?: SyncApi } | undefined;
}

/**
 * The mock backend (browser dev server, Playwright) never finished onboarding, so the welcome
 * flow would cover every e2e page: it stays out of mock mode (the real app and its tests mount it).
 */
const MOCK_BACKEND = import.meta.env.VITE_IPC === "mock";

export const DEFAULT_MOUNTS: FrameMounts = {
  ...(MOCK_BACKEND ? {} : { onboarding: {} }),
  plugins: {},
  profiles: {},
  sync: {},
};

/**
 * Profiles and Backups in a sheet over the main window, opened by the Switch Profile… and
 * Create Backup menu actions (a separate window kind would change the IPC contract).
 */
export function ProfilesSheetMount({ api }: { api: ProfilesApi | undefined }) {
  const [tab, setTab] = useState<ProfilesTab | null>(null);
  useActionHandlers({
    switchProfile: () => {
      setTab("profiles");
    },
    createBackup: () => {
      setTab("backups");
    },
  });
  if (tab === null) return null;
  return (
    <Suspense fallback={null}>
      <ProfilesSheet
        api={api}
        tab={tab}
        onClose={() => {
          setTab(null);
        }}
      />
    </Suspense>
  );
}

/** The toolbar's sync button and its ⌘⇧Y action; sign-in and full-sync dialogs load on need. */
export function SyncMount({
  api,
  shortcut,
}: {
  api: SyncApi | undefined;
  shortcut?: string | undefined;
}) {
  const sync = useSync(...(api ? [api] : []));
  const [signIn, setSignIn] = useState(false);
  const { state } = sync;

  const run = () => {
    if (state.account === "signedOut") setSignIn(true);
    else if (state.status === "needsFullSync" && state.fullReason) sync.reopenFull();
    else if (state.status !== "syncing") void sync.syncNow();
  };
  useActionHandlers({ sync: run });

  const buttonState: SyncButtonState = state.account === "signedOut" ? "signedOut" : state.status;
  return (
    <>
      <SyncButton state={buttonState} onClick={run} {...(shortcut ? { shortcut } : {})} />
      {(signIn || state.fullReason) && (
        <Suspense fallback={null}>
          <SyncDialogs sync={sync} signIn={signIn} onSignInChange={setSignIn} />
        </Suspense>
      )}
    </>
  );
}

/**
 * Loads the welcome flow only when it is needed: on first launch (no `onboardingDone` flag) or
 * when Help → "Show welcome again" is chosen. Once loaded, the host owns the action.
 */
function OnboardingMount({
  api,
  onSampleCreated,
}: {
  api: OnboardingApi | undefined;
  onSampleCreated: (deckId: number) => void;
}) {
  const bus = useCommandBus();
  const [loaded, setLoaded] = useState(false);
  const [replay, setReplay] = useState(false);
  const resolved = api ?? defaultOnboardingApi;

  useEffect(() => {
    let live = true;
    void resolved
      .configGetJson(ONBOARDING_DONE_KEY)
      .then((r) => {
        if (live && r.status === "ok" && r.data !== true) setLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [resolved]);

  useActionHandlers({
    showOnboarding: () => {
      setReplay(true);
      setLoaded(true);
    },
  });

  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <OnboardingHost api={resolved} onSampleCreated={onSampleCreated} />
      {replay && (
        <Replay
          run={() => {
            bus.dispatch("showOnboarding", "program");
          }}
        />
      )}
    </Suspense>
  );
}

/** Fires once after its siblings (the freshly loaded host) have registered their handlers. */
function Replay({ run }: { run: () => void }) {
  useEffect(() => {
    run();
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/** Everything that mounts without UI of its own (welcome flow, plugin runtime, profiles sheet). */
export function HeadlessMounts({
  mounts,
  onSampleCreated,
}: {
  mounts: FrameMounts;
  onSampleCreated: (deckId: number) => void;
}) {
  return (
    <>
      {mounts.onboarding && (
        <OnboardingMount
          api={mounts.onboarding.api}
          onSampleCreated={mounts.onboarding.onSampleCreated ?? onSampleCreated}
        />
      )}
      {mounts.plugins && (
        <Suspense fallback={null}>
          <PluginRuntime {...(mounts.plugins.api ? { api: mounts.plugins.api } : {})} />
        </Suspense>
      )}
      {mounts.profiles && <ProfilesSheetMount api={mounts.profiles.api} />}
    </>
  );
}
