/**
 * The IPC surface of the plugin manager (P14.01b). Mirrors `plugin_store.rs` / `plugin_commands.rs`.
 * The `plugins_*` commands are not in `bindings.ts` yet (master registers them: P14.01b CCR-1),
 * so the default implementation calls them by name; swap `defaultApi` for `commands.plugins*`
 * after `just bindings`. Components take the api as a prop so tests inject fakes.
 */
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { t } from "../../i18n/ns/plugins";
import type { AppError } from "../../ipc/bindings";
import type { Permission } from "../../plugins/capabilities";

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  permissions: Permission[];
  highRisk: Permission[];
  enabled: boolean;
  needsApproval: boolean;
  running: boolean;
}

export interface InstallPlan {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  installedVersion: string | null;
  permissions: Permission[];
  newPermissions: Permission[];
  highRisk: Permission[];
}

export type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

export interface PluginsApi {
  /** Native file picker; `null` if cancelled. */
  pickPackage: () => Promise<string | null>;
  list: () => Promise<Result<PluginInfo[]>>;
  inspect: (path: string) => Promise<Result<InstallPlan>>;
  install: (path: string, approved: Permission[]) => Promise<Result<PluginInfo>>;
  approve: (id: string, approved: Permission[]) => Promise<Result<PluginInfo>>;
  setEnabled: (id: string, enabled: boolean) => Promise<Result<PluginInfo>>;
  uninstall: (id: string) => Promise<Result<null>>;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<Result<T>> {
  try {
    return { status: "ok", data: await invoke<T>(cmd, args) };
  } catch (e) {
    const error =
      typeof e === "object" && e !== null && "kind" in e
        ? (e as AppError)
        : ({ kind: "Internal", message: String(e) } as AppError);
    return { status: "error", error };
  }
}

export const defaultApi: PluginsApi = {
  pickPackage: async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: t("plugins.packageFilter"), extensions: ["athenaplugin"] }],
    });
    return typeof picked === "string" ? picked : null;
  },
  list: () => call("plugins_list"),
  inspect: (path) => call("plugins_inspect", { path }),
  install: (path, approved) => call("plugins_install", { path, approved }),
  approve: (id, approved) => call("plugins_approve", { id, approved }),
  setEnabled: (id, enabled) => call("plugins_set_enabled", { id, enabled }),
  uninstall: (id) => call("plugins_uninstall", { id }),
};

// A tiny event so the runtime reloads after the settings tab changes something.
const target = new EventTarget();
const CHANGED = "plugins-changed";
export function notifyPluginsChanged(): void {
  target.dispatchEvent(new Event(CHANGED));
}
export function onPluginsChanged(fn: () => void): () => void {
  target.addEventListener(CHANGED, fn);
  return () => {
    target.removeEventListener(CHANGED, fn);
  };
}
