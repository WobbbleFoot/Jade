/**
 * The IPC surface Settings uses, and `useSettings`: loads Preferences + UI prefs, applies each
 * change immediately (no Save button, as in system settings) and rolls it back if the save fails.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useRef, useState } from "react";
import { type BackupLimits, commands, type Preferences } from "../../ipc/bindings";
import { queryKey } from "../../ipc/queries";
import { type Result, useAsync } from "../maintenance/api";
import { patchPreferences, sanitizeUiPrefs, UI_PREFS_KEY, type UiPrefs } from "./model";

export type SettingsApi = Pick<
  typeof commands,
  | "configGetPreferences"
  | "configSetPreferences"
  | "configGetJson"
  | "configSetJson"
  | "configGetBool"
  | "configSetBool"
  | "exportListBackups"
  | "exportBackupNow"
>;

export const defaultApi: SettingsApi = commands;

export interface SettingsData {
  prefs: Preferences;
  ui: UiPrefs;
}

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export type PreferencesPatch = Partial<Omit<Preferences, "backups">> & {
  backups?: Partial<BackupLimits>;
};

async function load(api: SettingsApi): Promise<Result<SettingsData>> {
  const [prefs, ui] = await Promise.all([
    api.configGetPreferences(),
    api.configGetJson(UI_PREFS_KEY),
  ]);
  if (prefs.status === "error") return prefs;
  // Unreadable UI prefs fall back to defaults rather than blocking Settings.
  return {
    status: "ok",
    data: { prefs: prefs.data, ui: sanitizeUiPrefs(ui.status === "ok" ? ui.data : null) },
  };
}

export function useSettings(api: SettingsApi) {
  const [state, reload, setState] = useAsync(() => load(api), true);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const seq = useRef(0);
  // The rest of the app reads settings through the query cache (`useAppSettings`): a saved change
  // is put there at once, so it applies in this window without a restart. Other windows hear of
  // it through the collection's change events. No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  const publish = (saved: SettingsData) => {
    client?.setQueryData(queryKey("configGetJson", [UI_PREFS_KEY]), { ...saved.ui });
    client?.setQueryData(queryKey("configGetPreferences", []), saved.prefs);
  };
  const data = state.state === "ok" ? state.data : null;

  const commit = (
    previous: SettingsData,
    next: SettingsData,
    save: () => Promise<Result<unknown>>,
  ) => {
    const id = ++seq.current;
    setState({ state: "ok", data: next });
    setStatus("saving");
    void save().then(
      (r) => {
        // Published even when a newer change is already on its way: this one is saved.
        if (r.status === "ok") publish(next);
        if (id !== seq.current) return;
        if (r.status === "ok") {
          setStatus("saved");
        } else {
          setState({ state: "ok", data: previous });
          setStatus("error");
        }
      },
      () => {
        if (id !== seq.current) return;
        setState({ state: "ok", data: previous });
        setStatus("error");
      },
    );
  };

  const setPrefs = (patch: PreferencesPatch) => {
    if (!data) return;
    const prefs = patchPreferences(data.prefs, patch);
    // Core saves what differs from the values on screen, so another window's change stays.
    commit(data, { ...data, prefs }, () => api.configSetPreferences(prefs, data.prefs));
  };

  const setUi = (patch: Partial<UiPrefs>) => {
    if (!data) return;
    const ui = sanitizeUiPrefs({ ...data.ui, ...patch });
    commit(data, { ...data, ui }, () => api.configSetJson(UI_PREFS_KEY, { ...ui }, true));
  };

  return { state, reload, status, setPrefs, setUi };
}

export type SettingsController = ReturnType<typeof useSettings>;
