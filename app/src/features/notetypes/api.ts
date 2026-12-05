/** IPC surface of the note types manager; injectable for tests and the gallery. */
import { commands } from "../../ipc/bindings";

export type NotetypesApi = Pick<
  typeof commands,
  | "notetypesNames"
  | "notetypesGet"
  | "notetypesStock"
  | "notetypesAdd"
  | "notetypesUpdate"
  | "notetypesCardRemovals"
  | "notetypesCheckDraft"
  | "notetypesClone"
  | "notetypesRemove"
  | "renderNotePreview"
  | "browserSearch"
  | "notesGet"
  | "decksGetAll"
>;

export const defaultApi: NotetypesApi = commands;
