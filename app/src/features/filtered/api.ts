/** The IPC surface the filtered-deck and Custom Study UI uses (injectable for tests and the gallery). */
import { commands } from "../../ipc/bindings";

export type FilteredApi = Pick<
  typeof commands,
  | "schedulerFilteredGet"
  | "schedulerFilteredSave"
  | "schedulerFilteredRebuild"
  | "schedulerFilteredEmpty"
  | "schedulerCustomStudyDefaults"
  | "schedulerCustomStudy"
  | "searchCards"
  | "tagsAll"
  | "collectionUndo"
>;

export const defaultApi: FilteredApi = commands;
