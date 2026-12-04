/**
 * The IPC surface and OS bridges the import/export sheets use. Components take them as props
 * (defaulting to the generated `commands` and the Tauri dialog/opener plugins) so tests and the
 * gallery can inject failing, slow or worst-case backends.
 */
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { commands } from "../../ipc/bindings";
import { newJobId } from "../maintenance/api";
import { IMPORT_EXTENSIONS, type ImportKind } from "./logic";

export type TransferApi = Pick<
  typeof commands,
  | "importInspectPackage"
  | "importApkg"
  | "importCsvMetadata"
  | "importCsv"
  | "importColpkg"
  | "exportApkg"
  | "exportColpkg"
  | "exportNoteCsv"
  | "exportListBackups"
  | "decksGet"
  | "decksGetAll"
  | "notetypesNames"
  | "notetypesGet"
  | "jobsCancel"
  | "jobsNewId"
>;

export const defaultApi: TransferApi = commands;

/** Native file dialogs and Finder/Explorer reveal. */
export interface FileBridge {
  /** Asks for a file to import; `null` when the user cancels. */
  pickImport: (filterName: string) => Promise<string | null>;
  /** Asks where to save an export; `null` when the user cancels. */
  pickSave: (title: string, defaultName: string, extension: string) => Promise<string | null>;
  reveal: (path: string) => Promise<void>;
}

const ALL_EXTENSIONS = (Object.keys(IMPORT_EXTENSIONS) as ImportKind[]).flatMap((k) => [
  ...IMPORT_EXTENSIONS[k],
]);

export const tauriFiles: FileBridge = {
  pickImport: async (filterName) => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: filterName, extensions: ALL_EXTENSIONS }],
    });
    return typeof path === "string" ? path : null;
  },
  pickSave: (title, defaultPath, extension) =>
    save({ title, defaultPath, filters: [{ name: extension, extensions: [extension] }] }),
  reveal: (path) => revealItemInDir(path),
};

/** Job ids come from the core (see `maintenance/api.ts`). */
export { newJobId };

export type { Result } from "../maintenance/api";
