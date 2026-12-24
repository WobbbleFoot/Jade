/**
 * The IPC surface Settings uses, and `useSettings`: loads Preferences + UI prefs, applies each
 * change immediately (no Save button, as in system settings) and rolls it back if the save fails.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useRef, useState } from "react";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { type AppError, type BackupLimits, commands, type Preferences } from "../../ipc/bindings";
import { collectionEpoch } from "../../ipc/collection-epoch";
import { queryKey, useOpApplied } from "../../ipc/queries";
import { type Result, useAsync } from "../maintenance/api";
import { useFsrsRecompute } from "../options/useFsrsRecompute";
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
  | "jobsCancel"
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

/**
 * Keeps a control that holds its own copy of a setting on what is stored: after an undo, or a change
 * in another window, the setting is read again and shown, once no save is on its way (`saving` before
 * each save, `saved` once it has answered). A read that a save overtook is dropped and made again.
 */
export function useFollowStored<T>(read: () => Promise<Result<T>>, show: (stored: T) => void) {
  const now = useRef({ saves: 0, run: 0, reading: false, due: false });
  const again = () => {
    const s = now.current;
    if (s.saves > 0) {
      s.due = true;
      return;
    }
    s.due = false;
    s.reading = true;
    const id = ++s.run;
    const land = (r: Result<T> | null) => {
      if (id !== s.run) return;
      s.reading = false;
      // A failed read leaves what is shown.
      if (r?.status === "ok") show(r.data);
    };
    read().then(land, () => {
      land(null);
    });
  };
  useOpApplied((changes) => {
    if (changes.config) again();
  });
  return {
    saving: () => {
      const s = now.current;
      s.saves += 1;
      if (s.reading) s.due = true;
      s.reading = false;
      s.run += 1;
    },
    saved: () => {
      const s = now.current;
      s.saves -= 1;
      if (s.saves === 0 && s.due) again();
    },
  };
}

const CLOSED = {
  status: "error" as const,
  error: { kind: "NotFound", message: "the collection was closed" } satisfies AppError,
};

export function useSettings(api: SettingsApi) {
  const [state, reload, setState] = useAsync(() => load(api), true);
  const [status, setStatus] = useState<SaveStatus>("idle");
  // The saves since everything on screen was last saved, in the order they were made.
  const batch = useRef<{ start: SettingsData; saves: Save[] } | null>(null);
  // The rest of the app reads settings through the query cache (`useAppSettings`): a saved change
  // is put there at once, so it applies in this window without a restart. Other windows hear of
  // it through the collection's change events. No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  const follow = useFollowStored(
    () => load(api),
    (stored) => {
      setState({ state: "ok", data: stored });
    },
  );
  /** The UI saves, one after the other: each reads the stored value before it writes. */
  const uiSaves = useRef<Promise<unknown>>(Promise.resolve());
  /** The refusal of a UI save because another collection is open: those behind it would land there. */
  const refused = useRef<{ status: "error"; error: AppError } | null>(null);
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
    follow.saving();
    const settle = (result: "ok" | "error") => {
      save.result = result;
      const after = (saves: Save[]) => saves.reduce((d, s) => s.apply(d), current.start);
      const saved = after(current.saves.filter((s) => s.result === "ok"));
      // Published even when another change is still on its way: this one is saved.
      if (result === "ok") publish(saved);
      if (!current.saves.some((s) => s.result === "pending")) {
        batch.current = null;
        setState({ state: "ok", data: saved });
        const lost = JSON.stringify(saved) !== JSON.stringify(after(current.saves));
        setStatus(lost ? "error" : "saved");
      }
      follow.saved();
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

  const { during, ...recompute } = useFsrsRecompute(api);
  const setPrefs = (patch: PreferencesPatch) => {
    if (!data) return;
    const { prefs } = data;
    // Core saves what differs from the values on screen, so another window's change stays. The save
    // also runs the update of the cards that is waiting: FSRS turned on or off, or one cancelled.
    commit(
      (d) => ({ ...d, prefs: patchPreferences(d.prefs, patch) }),
      () => during(() => api.configSetPreferences(patchPreferences(prefs, patch), prefs)),
    );
  };

  const setUi = (patch: Partial<UiPrefs>) => {
    if (!data) return;
    const patched = (ui: UiPrefs) => sanitizeUiPrefs({ ...ui, ...patch });
    const collection = collectionEpoch();
    const closed = () => {
      if (collectionEpoch() !== collection) refused.current ??= CLOSED;
      return refused.current;
    };
    const heed = <T>(r: Result<T>) => {
      if (r.status === "error" && isForAnotherCollection(r.error)) refused.current = r;
      return r;
    };
    // Core keeps these as one value: the change goes on top of what is stored now, not of what is
    // on screen, which may have been undone since.
    const write = async () => {
      const before = closed();
      if (before) return before;
      const stored = heed(await api.configGetJson(UI_PREFS_KEY));
      const after = closed();
      if (after) return after;
      // What is on screen is no stand-in: all of it would be written, also over newer values.
      if (stored.status === "error") return stored;
      const now = sanitizeUiPrefs(stored.data);
      return heed(await api.configSetJson(UI_PREFS_KEY, { ...patched(now) }, true));
    };
    commit(
      (d) => ({ ...d, ui: patched(d.ui) }),
      () => {
        const sent = uiSaves.current.then(write);
        uiSaves.current = sent.catch(() => undefined);
        return sent;
      },
    );
  };

  return { state, reload, status, setPrefs, setUi, recompute };
}

export type SettingsController = ReturnType<typeof useSettings>;
