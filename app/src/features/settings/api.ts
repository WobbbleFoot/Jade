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

/** One change on its way to the collection. */
interface Save {
  apply: (data: SettingsData) => SettingsData;
  result: "pending" | "ok" | "error";
}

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
  // The saves since everything on screen was last saved, in the order they were made.
  const batch = useRef<{ start: SettingsData; saves: Save[] } | null>(null);
  // The rest of the app reads settings through the query cache (`useAppSettings`): a saved change
  // is put there at once, so it applies in this window without a restart. Other windows hear of
  // it through the collection's change events. No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  const publish = (saved: SettingsData) => {
    client?.setQueryData(queryKey("configGetJson", [UI_PREFS_KEY]), { ...saved.ui });
    client?.setQueryData(queryKey("configGetPreferences", []), saved.prefs);
  };
  const data = state.state === "ok" ? state.data : null;

  /**
   * Shows `apply` at once and saves it with `send`. A save carries only its own change, so a later
   * one doesn't repair one that failed: when all have answered, the screen shows what was saved.
   */
  const commit = (apply: Save["apply"], send: () => Promise<Result<unknown>>) => {
    if (!data) return;
    const current = (batch.current ??= { start: data, saves: [] });
    const save: Save = { apply, result: "pending" };
    current.saves.push(save);
    setState({ state: "ok", data: apply(data) });
    setStatus("saving");
    const settle = (result: "ok" | "error") => {
      save.result = result;
      const after = (saves: Save[]) => saves.reduce((d, s) => s.apply(d), current.start);
      const saved = after(current.saves.filter((s) => s.result === "ok"));
      // Published even when another change is still on its way: this one is saved.
      if (result === "ok") publish(saved);
      if (current.saves.some((s) => s.result === "pending")) return;
      batch.current = null;
      setState({ state: "ok", data: saved });
      const lost = JSON.stringify(saved) !== JSON.stringify(after(current.saves));
      setStatus(lost ? "error" : "saved");
    };
    void send().then(
      (r) => {
        settle(r.status);
      },
      () => {
        settle("error");
      },
    );
  };

  const setPrefs = (patch: PreferencesPatch) => {
    if (!data) return;
    const { prefs } = data;
    // Core saves what differs from the values on screen, so another window's change stays.
    commit(
      (d) => ({ ...d, prefs: patchPreferences(d.prefs, patch) }),
      () => api.configSetPreferences(patchPreferences(prefs, patch), prefs),
    );
  };

  const setUi = (patch: Partial<UiPrefs>) => {
    if (!data) return;
    // Saved as one value, so this also carries the UI changes made before it.
    const ui = sanitizeUiPrefs({ ...data.ui, ...patch });
    commit(
      (d) => ({ ...d, ui }),
      () => api.configSetJson(UI_PREFS_KEY, { ...ui }, true),
    );
  };

  return { state, reload, status, setPrefs, setUi };
}

export type SettingsController = ReturnType<typeof useSettings>;
