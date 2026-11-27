/**
 * What the main window's frame hosts beyond its screens (SHELL-WIRE-1): the welcome flow, the
 * plugin runtime, the Profiles/Backups sheet and the toolbar's sync button. The frame mounts them
 * through `FrameMounts` so frame tests (which pass their own `screens`) stay free of IPC; the
 * default is the real modules.
 *
 * Shortcuts (A-Q18): window-local shortcuts never reuse a menu accelerator, so the sync button
 * shows and uses the `sync` action's own accelerator (⌘⇧Y / Ctrl+Shift+Y), not ⌘Y / Ctrl+Y,
 * which is Redo on Windows and Linux.
 */
import { useState } from "react";
import { Sheet } from "../design/primitives/Dialog";
import { events } from "../ipc/bindings";
import { defaultApi as defaultProfilesApi, type ProfilesApi } from "../features/profiles/api";
import { ProfilesWindow, type ProfilesTab } from "../features/profiles/ProfilesWindow";
import { AccountSheet } from "../features/sync/AccountSheet";
import { FullSyncDialog } from "../features/sync/FullSyncDialog";
import type { SyncApi } from "../features/sync/api";
import { SyncButton, type SyncButtonState } from "../features/sync/SyncButton";
import { useSync } from "../features/sync/useSync";
import { OnboardingHost } from "../features/onboarding/OnboardingHost";
import type { OnboardingApi } from "../features/onboarding/api";
import { PluginRuntime } from "../features/plugins/PluginRuntime";
import type { PluginsApi } from "../features/plugins/api";
import { useActionHandlers } from "./useActionHandlers";
import { STRINGS } from "./strings";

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
  const resolved = api ?? defaultProfilesApi;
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
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) setTab(null);
      }}
      title={STRINGS.profiles.title}
      size="lg"
      dismissible
    >
      <div className="flex h-[70dvh] min-h-0 flex-col">
        <ProfilesWindow
          api={resolved}
          initialTab={tab}
          onRestored={() => {
            void announceRestore(resolved);
          }}
        />
      </div>
    </Sheet>
  );
}

/**
 * A restore replaced the collection: tell every window to drop its caches, exactly as a profile
 * switch does (`profile_switched`, CCR-15). The restore command itself is the core's (P08.05).
 */
export async function announceRestore(api: ProfilesApi): Promise<void> {
  const current = await api.profilesCurrent();
  if (current.status === "ok" && current.data) {
    await events.profileSwitched.emit({ profile: current.data });
  }
}

/** The toolbar's sync button, its ⌘⇧Y action, the sign-in sheet and the full-sync choice. */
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
      <AccountSheet
        open={signIn}
        onOpenChange={setSignIn}
        onSignIn={sync.signIn}
        onRegister={sync.register}
      />
      {state.fullReason && (
        <FullSyncDialog
          open={state.fullOpen}
          reason={state.fullReason}
          onOpenChange={(open) => {
            if (!open) sync.dismissFull();
          }}
          onChoose={sync.chooseFull}
          loadSummary={sync.loadSummary}
        />
      )}
    </>
  );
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
        <OnboardingHost
          {...(mounts.onboarding.api ? { api: mounts.onboarding.api } : {})}
          onSampleCreated={mounts.onboarding.onSampleCreated ?? onSampleCreated}
        />
      )}
      {mounts.plugins && (
        <PluginRuntime {...(mounts.plugins.api ? { api: mounts.plugins.api } : {})} />
      )}
      {mounts.profiles && <ProfilesSheetMount api={mounts.profiles.api} />}
    </>
  );
}
