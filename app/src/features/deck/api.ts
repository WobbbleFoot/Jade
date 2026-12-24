/** The IPC surface the deck overview uses (injectable for tests and the gallery). */
import { commands } from "../../ipc/bindings";

export type DeckApi = Pick<
  typeof commands,
  | "studyDeckTree"
  | "studyCongratsInfo"
  | "decksGet"
  | "decksSetCurrent"
  | "statsGraphs"
  | "schedulerUnburyDeck"
  | "collectionUndo"
  | "decksRename"
  | "searchBuild"
>;

export const defaultApi: DeckApi = commands;
