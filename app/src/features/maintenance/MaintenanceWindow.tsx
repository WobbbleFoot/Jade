/**
 * Maintenance tools window (P12.07b): Check Database, Empty Cards, Check Media, Find Duplicates
 * and the Tag Manager as tabs. Menu actions (`checkDatabase`, `checkMedia`, `emptyCards`) open it
 * on the matching tab via `initialTool`.
 */
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives";
import { defaultApi, type MaintenanceApi } from "./api";
import { CheckDatabasePanel } from "./CheckDatabasePanel";
import { CheckMediaPanel } from "./CheckMediaPanel";
import { EmptyCardsPanel } from "./EmptyCardsPanel";
import { FindDuplicatesPanel } from "./FindDuplicatesPanel";
import { STRINGS } from "./strings";
import { TagManagerPanel } from "./TagManagerPanel";

export type MaintenanceTool = "checkDatabase" | "emptyCards" | "checkMedia" | "duplicates" | "tags";

export function MaintenanceWindow({
  api = defaultApi,
  initialTool = "checkDatabase",
}: {
  api?: MaintenanceApi;
  initialTool?: MaintenanceTool;
}) {
  return (
    <Tabs defaultValue={initialTool} className="flex h-full min-h-0 flex-col bg-window">
      <div className="border-b border-separator px-5 pt-3">
        <TabList label={STRINGS.window.tabs}>
          <Tab value="checkDatabase">{STRINGS.checkDatabase.tab}</Tab>
          <Tab value="emptyCards">{STRINGS.emptyCards.tab}</Tab>
          <Tab value="checkMedia">{STRINGS.checkMedia.tab}</Tab>
          <Tab value="duplicates">{STRINGS.duplicates.tab}</Tab>
          <Tab value="tags">{STRINGS.tags.tab}</Tab>
        </TabList>
      </div>
      <TabPanel value="checkDatabase" className="flex min-h-0 flex-1 flex-col">
        <CheckDatabasePanel api={api} />
      </TabPanel>
      <TabPanel value="emptyCards" className="flex min-h-0 flex-1 flex-col">
        <EmptyCardsPanel api={api} />
      </TabPanel>
      <TabPanel value="checkMedia" className="flex min-h-0 flex-1 flex-col">
        <CheckMediaPanel api={api} />
      </TabPanel>
      <TabPanel value="duplicates" className="flex min-h-0 flex-1 flex-col">
        <FindDuplicatesPanel api={api} />
      </TabPanel>
      <TabPanel value="tags" className="flex min-h-0 flex-1 flex-col">
        <TagManagerPanel api={api} />
      </TabPanel>
    </Tabs>
  );
}
