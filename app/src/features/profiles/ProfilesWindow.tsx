/**
 * Profiles and backups window (P12.09): Profiles / Backups tabs. Also the dev profile switcher
 * (P09.01 follow-up). No account is ever required (A-P16.01).
 */
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import { defaultApi, defaultReveal, type ProfilesApi, type Reveal } from "./api";
import { BackupsPanel } from "./BackupsPanel";
import { ProfilesPanel } from "./ProfilesPanel";
import { STRINGS } from "./strings";

const PANEL = "flex min-h-0 w-full min-w-0 flex-1 flex-col";

export type ProfilesTab = "profiles" | "backups";

export function ProfilesWindow({
  api = defaultApi,
  reveal = defaultReveal,
  initialTab = "profiles",
  onSwitched,
  onRestored,
}: {
  api?: ProfilesApi;
  reveal?: Reveal;
  initialTab?: ProfilesTab;
  /** A different profile was opened: the shell must clear per-collection caches. */
  onSwitched?: (name: string) => void;
  onRestored?: () => void;
}) {
  return (
    <Tabs
      defaultValue={initialTab}
      className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-window"
    >
      {/* The band draws the one hairline, so the tab list's own is off (as in Settings). */}
      <div className="border-b border-separator px-5 pt-3">
        <TabList label={STRINGS.window.tabs} className="border-b-0!">
          <Tab value="profiles">{STRINGS.tabs.profiles}</Tab>
          <Tab value="backups">{STRINGS.tabs.backups}</Tab>
        </TabList>
      </div>
      <TabPanel value="profiles" className={PANEL}>
        <ProfilesPanel api={api} reveal={reveal} onSwitched={onSwitched} />
      </TabPanel>
      <TabPanel value="backups" className={PANEL}>
        <BackupsPanel api={api} reveal={reveal} onRestored={onRestored} />
      </TabPanel>
    </Tabs>
  );
}
