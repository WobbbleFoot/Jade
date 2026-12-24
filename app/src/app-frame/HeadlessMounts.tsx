/**
 * The frame's headless mounts: welcome flow, plugin runtime, the Profiles/Backups sheet and the
 * notice that backups fail.
 * Loaded right after first paint (`FrameMounts.tsx`), so none of it is in the startup chunk.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import type { ProfilesTab } from "../features/profiles/ProfilesWindow";
import type { ProfilesApi } from "../features/profiles/api";
import {
  defaultApi as defaultOnboardingApi,
  ONBOARDING_DONE_KEY,
  type OnboardingApi,
} from "../features/onboarding/api";
import { MailLinkDialog } from "../card-frame/MailLinkDialog";
import { DeepLinkMount } from "./DeepLinkMount";
import type { DeepLinkRoutes, FrameMounts } from "./FrameMounts";
import { UndoMenuLabels } from "./UndoMenuLabels";
import { useActionHandlers, useCommandBus } from "./useActionHandlers";

const BackupNotice = lazy(() => import("./BackupNotice"));
const ProfilesSheet = lazy(() => import("./ProfilesSheet"));
const MaintenanceMount = lazy(() => import("../features/maintenance/MaintenanceMount"));
const OnboardingHost = lazy(async () => ({
  default: (await import("../features/onboarding/OnboardingHost")).OnboardingHost,
}));
const PluginRuntime = lazy(async () => ({
  default: (await import("../features/plugins/PluginRuntime")).PluginRuntime,
}));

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

/**
 * Loads the welcome flow only when it is needed: on first launch (no `onboardingDone` flag) or
 * when Help → "Show welcome again" is chosen. Once loaded, the host owns the action.
 */
function OnboardingMount({
  api,
  onSampleCreated,
  onSettled,
}: {
  api: OnboardingApi | undefined;
  onSampleCreated: (deckId: number) => void;
  /** The welcome is over, or wasn't needed. */
  onSettled: () => void;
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
        if (!live) return;
        if (r.status === "ok" && r.data !== true) setLoaded(true);
        else onSettled();
      })
      .catch(onSettled);
    return () => {
      live = false;
    };
    // `onSettled` is a state setter's wrapper: only the api decides when to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      <OnboardingHost api={resolved} onSampleCreated={onSampleCreated} onClosed={onSettled} />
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
export default function HeadlessMounts({
  mounts,
  onSampleCreated,
  links,
}: {
  mounts: FrameMounts;
  onSampleCreated: (deckId: number) => void;
  links: DeepLinkRoutes;
}) {
  // Links stay queued in the shell until the welcome is over: it would cover what they open.
  const [welcomed, setWelcomed] = useState(!mounts.onboarding);
  return (
    <>
      {mounts.onboarding && (
        <OnboardingMount
          api={mounts.onboarding.api}
          onSampleCreated={mounts.onboarding.onSampleCreated ?? onSampleCreated}
          onSettled={() => {
            setWelcomed(true);
          }}
        />
      )}
      <MailLinkDialog />
      {mounts.deepLinks && welcomed && <DeepLinkMount {...links} />}
      {mounts.plugins && (
        <Suspense fallback={null}>
          <PluginRuntime {...(mounts.plugins.api ? { api: mounts.plugins.api } : {})} />
        </Suspense>
      )}
      {mounts.profiles && <ProfilesSheetMount api={mounts.profiles.api} />}
      {mounts.profiles && (
        <Suspense fallback={null}>
          <BackupNotice />
        </Suspense>
      )}
      {mounts.undoLabels && <UndoMenuLabels api={mounts.undoLabels.api} />}
      {mounts.maintenance && (
        <Suspense fallback={null}>
          <MaintenanceMount api={mounts.maintenance.api} />
        </Suspense>
      )}
    </>
  );
}
