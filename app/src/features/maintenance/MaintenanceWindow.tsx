/**
 * Maintenance tools window (P12.07b): Check Database, Empty Cards, Check Media, Find Duplicates
 * and the Tag Manager as tabs. Menu actions (`checkDatabase`, `checkMedia`, `emptyCards`) open it
 * on the matching tab via `initialTool`.
 */
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import { defaultApi, type MaintenanceApi } from "./api";
import { CheckDatabasePanel } from "./CheckDatabasePanel";
import { CheckMediaPanel } from "./CheckMediaPanel";
import { EmptyCardsPanel } from "./EmptyCardsPanel";
import { FindDuplicatesPanel } from "./FindDuplicatesPanel";
import { STRINGS } from "./strings";
import { TagManagerPanel } from "./TagManagerPanel";

/**
 * Every tab panel fills the window whatever it contains (w-full + flex-1): without it a panel
 * inside a row-flex parent shrinks to its content (P12.07b review: narrow Tag Manager).
 */
export const PANEL = "flex min-h-0 w-full min-w-0 flex-1 flex-col";

export type MaintenanceTool = "checkDatabase" | "emptyCards" | "checkMedia" | "duplicates" | "tags";

export function MaintenanceWindow({
  api = defaultApi,
  initialTool = "checkDatabase",
  autoStart = false,
}: {
  api?: MaintenanceApi;
  initialTool?: MaintenanceTool;
  /**
   * Run Check Database as soon as the window opens on that tab, as the menu action does (the
   * reference check starts at once). Opened by hand, or on another tab, it waits for Start.
   */
  autoStart?: boolean;
}) {
  return (
    <Tabs
      defaultValue={initialTool}
      className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-window"
    >
      {/* The band draws the one hairline, so the tab list's own is off (as in Settings). */}
      <div className="border-b border-separator px-5 pt-3">
        <TabList label={STRINGS.window.tabs} className="border-b-0!">
          <Tab value="checkDatabase">{STRINGS.checkDatabase.tab}</Tab>
          <Tab value="emptyCards">{STRINGS.emptyCards.tab}</Tab>
          <Tab value="checkMedia">{STRINGS.checkMedia.tab}</Tab>
          <Tab value="duplicates">{STRINGS.duplicates.tab}</Tab>
          <Tab value="tags">{STRINGS.tags.tab}</Tab>
        </TabList>
      </div>
      {/* Kept mounted: leaving the tab must not lose a check that is still running. */}
      <TabPanel value="checkDatabase" className={PANEL} keepMounted>
        <CheckDatabasePanel api={api} autoStart={autoStart && initialTool === "checkDatabase"} />
      </TabPanel>
      <TabPanel value="emptyCards" className={PANEL}>
        <EmptyCardsPanel api={api} />
      </TabPanel>
      <TabPanel value="checkMedia" className={PANEL}>
        <CheckMediaPanel api={api} />
      </TabPanel>
      <TabPanel value="duplicates" className={PANEL}>
        <FindDuplicatesPanel api={api} />
      </TabPanel>
      <TabPanel value="tags" className={PANEL}>
        <TagManagerPanel api={api} />
      </TabPanel>
    </Tabs>
  );
}
