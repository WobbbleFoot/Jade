/** IPC surface for the Profiles and Backups window; injectable for tests and the gallery. */
import { commands } from "../../ipc/bindings";
export { newJobId, type Result, useAsync } from "../maintenance/api";

export type ProfilesApi = Pick<
  typeof commands,
  | "profilesList"
  | "profilesCurrent"
  | "profilesHealth"
  | "profilesOpen"
  | "profilesCreate"
  | "profilesRename"
  | "profilesRemove"
  | "exportListBackups"
  | "exportBackupNow"
  | "importColpkg"
  | "jobsNewId"
>;

export const defaultApi: ProfilesApi = commands;

/** Reveals a file in the system file manager (opener plugin; injected in tests). */
export type Reveal = (path: string) => Promise<void>;

export const defaultReveal: Reveal = async (path) => {
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
};
