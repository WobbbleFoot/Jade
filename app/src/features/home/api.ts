/**
 * The IPC surface the Today screen uses. Components take it as a prop (defaulting to the
 * generated `commands`) so tests and the gallery can inject error/slow/worst-case backends.
 */
import { commands } from "../../ipc/bindings";

export type HomeApi = Pick<
  typeof commands,
  | "studyDeckTree"
  | "statsGraphs"
  | "statsStudyStreak"
  | "decksAdd"
  | "decksGet"
  | "decksRename"
  | "decksReparent"
  | "decksRemove"
  | "decksSetCurrent"
  | "decksSetCollapsed"
  | "collectionUndo"
  | "configGetJson"
>;

export const defaultApi: HomeApi = commands;
