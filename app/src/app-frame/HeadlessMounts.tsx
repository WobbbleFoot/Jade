/**
 * The frame's headless mounts: welcome flow, plugin runtime and the Profiles/Backups sheet.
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
import type { FrameMounts } from "./FrameMounts";
import { UndoMenuLabels } from "./UndoMenuLabels";
import { useActionHandlers, useCommandBus } from "./useActionHandlers";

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
export default function HeadlessMounts({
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
      {mounts.undoLabels && <UndoMenuLabels api={mounts.undoLabels.api} />}
      {mounts.maintenance && (
        <Suspense fallback={null}>
          <MaintenanceMount api={mounts.maintenance.api} />
        </Suspense>
      )}
    </>
  );
}
