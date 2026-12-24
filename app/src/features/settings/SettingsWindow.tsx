/**
 * Settings (⌘, or the sidebar) — P11.15, DESIGN_SYSTEM §5.9: a tabbed screen in the main window,
 * or a window of its own when opened from another window. Tabs General / Study / Editing /
 * Appearance / Sync / Backups / Plugins / Advanced; Sync and Plugins only when the build ships them
 * (V1-HIDE-c). Collection settings are bound to config through IPC; Appearance is per-device and
 * applies live through ThemeProvider.
 */
import { useId } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { InfoBeside } from "../../design/primitives/InfoHover";
import { Spinner } from "../../design/primitives/Spinner";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import { featureEnabled } from "../../platform/features";
import type { PluginsApi } from "../plugins/api";
import { Loading } from "../maintenance/shared";
import { JobBar } from "../options/JobBar";
import { PluginsSettings } from "../plugins/PluginsSettings";
import { STRINGS as PLUGINS } from "../plugins/strings";
import { defaultApi, type SaveStatus, type SettingsApi, useSettings } from "./api";
import { AppearancePanel } from "./AppearancePanel";
import { BackupsPanel } from "./BackupsPanel";
import {
  AdvancedPanel,
  EditingPanel,
  GeneralPanel,
  PanelBody,
  SETTINGS_COLUMN,
  StudyPanel,
  about,
  SyncPanel,
} from "./panels";
import { STRINGS } from "./strings";
import type { ThemeAdapter } from "./themes";

/** Every tab panel fills the window (see MaintenanceWindow). */
export const PANEL = "flex min-h-0 w-full min-w-0 flex-1 flex-col";

export type SettingsTab =
  "general" | "study" | "editing" | "appearance" | "sync" | "backups" | "plugins" | "advanced";

const TABS: readonly SettingsTab[] = [
  "general",
  "study",
  "editing",
  "appearance",
  "sync",
  "backups",
  "plugins",
  "advanced",
];

/**
 * The tabs this build shows (A-V1-NO-SYNC-PLUGINS): a switched-off feature has no tab and no
 * panel, so its panel never mounts or calls a command. Read per render so tests can flip a flag.
 */
function visibleTabs(): readonly SettingsTab[] {
  return TABS.filter(
    (tab) =>
      (tab !== "sync" || featureEnabled("sync")) &&
      (tab !== "plugins" || featureEnabled("plugins")),
  );
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const s = STRINGS.common;
  return (
    <div className="flex min-h-6 items-center gap-2 text-fine" aria-live="polite">
      {status === "saving" && (
        <>
          <Spinner className="text-label-2" />
          <span className="text-label-2">{s.saving}</span>
        </>
      )}
      {status === "saved" && <span className="text-label-2">{s.saved}</span>}
      {status === "error" && (
        <span role="alert" className="text-danger-text">
          {s.saveFailed}
        </span>
      )}
    </div>
  );
}

export function SettingsWindow({
  api = defaultApi,
  initialTab = "general",
  themeAdapter,
  pluginsApi,
}: {
  api?: SettingsApi;
  initialTab?: SettingsTab;
  /** Custom-theme backend; defaults to `useThemeAdapter()` (P14.03 integration point). */
  themeAdapter?: ThemeAdapter;
  /** Plugin commands (tests, gallery); defaults to the real ones. */
  pluginsApi?: PluginsApi;
}) {
  const { state, reload, status, setPrefs, setUi, recompute } = useSettings(api);
  const updating = recompute.job.state === "running";
  /** The Plugins tab's introduction (behind the title's ⓘ) also describes the whole panel. */
  const pluginsIntroId = useId();

  const body = (tab: SettingsTab) => {
    // Appearance is device-local: it works even when the collection can't be read.
    if (tab === "appearance") return <AppearancePanel adapter={themeAdapter} api={api} />;
    // Plugins load through their own commands (P14.01b), not the collection config.
    if (tab === "plugins")
      return (
        // The same column as the tab's title (review round 1).
        <PanelBody name="plugins">
          <PluginsSettings {...(pluginsApi ? { api: pluginsApi } : {})} />
        </PanelBody>
      );
    if (state.state === "error") {
      return (
        <div
          role="alert"
          data-error-kind={state.error.kind}
          className="flex flex-1 flex-col justify-center"
        >
          <EmptyState
            size="inline"
            title={STRINGS.common.errorTitle}
            description={STRINGS.common.errorBody}
            action={
              <Button
                onClick={() => {
                  void reload();
                }}
              >
                {STRINGS.common.retry}
              </Button>
            }
          />
        </div>
      );
    }
    if (state.state !== "ok") return <Loading label={STRINGS.common.loading} textClass="text-ui" />;
    const props = { data: state.data, setPrefs, setUi, updating };
    switch (tab) {
      case "general":
        return <GeneralPanel {...props} />;
      case "study":
        return <StudyPanel {...props} />;
      case "editing":
        return <EditingPanel {...props} api={api} />;
      case "sync":
        return <SyncPanel {...props} />;
      case "backups":
        return <BackupsPanel {...props} api={api} />;
      case "advanced":
        return <AdvancedPanel {...props} update={recompute.job} />;
    }
  };

  const tabs = visibleTabs();
  return (
    <Tabs
      // A tab the build doesn't ship opens General instead.
      defaultValue={tabs.includes(initialTab) ? initialTab : "general"}
      className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-window"
    >
      {/* One hairline under the whole band, save indicator included: the band draws it, so the
          tab list's own line is switched off (`!`, since cx joins classes without merging). */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 border-b border-separator px-5 pt-3">
        <TabList label={STRINGS.window.tabs} className="flex-wrap gap-y-0 border-b-0!">
          {tabs.map((tab) => (
            <Tab key={tab} value={tab}>
              {STRINGS.tabs[tab]}
            </Tab>
          ))}
        </TabList>
        <SaveIndicator status={status} />
      </div>
      {/* On every tab: any preference's save runs an update of the cards that is waiting. */}
      {updating && (
        <div className="border-b border-separator">
          <div className={SETTINGS_COLUMN}>
            <JobBar job={recompute.job} onCancel={() => void recompute.cancel()} />
          </div>
        </div>
      )}
      {tabs.map((tab) => (
        <TabPanel
          key={tab}
          value={tab}
          className={PANEL}
          aria-describedby={tab === "plugins" ? pluginsIntroId : undefined}
        >
          {/* Each tab opens with its name, the size of "Decks" on Today (owner, AW-SETTINGS:
              "Like Today's 'Decks' (Recommended)"); it stays put while the settings scroll. */}
          <div className={`${SETTINGS_COLUMN} flex items-center gap-1 pt-6`}>
            <h1 className="text-section-title text-label">{STRINGS.tabs[tab]}</h1>
            {tab === "plugins" && (
              <InfoBeside
                info={about(STRINGS.tabs.plugins, PLUGINS.intro)}
                descriptionId={pluginsIntroId}
              />
            )}
          </div>
          {body(tab)}
        </TabPanel>
      ))}
    </Tabs>
  );
}
