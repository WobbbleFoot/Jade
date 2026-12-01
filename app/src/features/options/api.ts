/**
 * IPC surface and state for the deck options screen. Edits are local drafts until Save (⌘S);
 * the backend owns every value, default and validation rule.
 */
import { useState } from "react";
import {
  type AppError,
  commands,
  type Deck,
  type DeckConfig,
  type DeckConfigId,
  type DeckConfigInner,
  type DeckConfigWithUse,
  type DeckId,
} from "../../ipc/bindings";
import { newJobId, type Result, useAsync } from "../maintenance/api";
import { normalOf, sameInner, subdecksOf, withNormal } from "./logic";

export type OptionsApi = Pick<
  typeof commands,
  | "decksGet"
  | "decksGetAll"
  | "decksUpdate"
  | "decksConfigAll"
  | "decksConfigAdd"
  | "decksConfigUpdate"
  | "decksConfigRemove"
  | "configGetBool"
  | "configSetBool"
  | "jobsCancel"
  | "schedulerFsrsComputeParams"
  | "schedulerFsrsEvaluate"
  | "schedulerFsrsRecompute"
  | "schedulerFsrsReschedule"
  | "schedulerFsrsSimulate"
>;

export const defaultApi: OptionsApi = commands;

/**
 * Today's day number, needed to write today-only limit overrides (`DayLimit.today`). No command
 * returns it yet (CCR in report P11.11); until then the default reports "unknown" and the
 * Today-only tab is read-only. Tests and the gallery inject a value.
 */
export type TodaySource = () => Promise<number | null>;
export const UNKNOWN_TODAY: TodaySource = () => Promise.resolve(null);

export interface Loaded {
  deck: Deck;
  decks: Deck[];
  presets: DeckConfigWithUse[];
  today: number | null;
}

async function load(api: OptionsApi, deckId: DeckId, today: TodaySource): Promise<Result<Loaded>> {
  const [deck, decks, presets, day] = await Promise.all([
    api.decksGet(deckId),
    api.decksGetAll(),
    api.decksConfigAll(),
    today().catch(() => null),
  ]);
  if (deck.status === "error") return deck;
  if (decks.status === "error") return decks;
  if (presets.status === "error") return presets;
  if (deck.data === null || normalOf(deck.data) === null) {
    return { status: "error", error: { kind: "NotFound", message: `deck ${String(deckId)}` } };
  }
  return {
    status: "ok",
    data: { deck: deck.data, decks: decks.data, presets: presets.data, today: day },
  };
}

export type Busy = null | "saving" | "adding" | "removing" | "rescheduling";

export function useDeckOptions(api: OptionsApi, deckId: DeckId, today: TodaySource) {
  const [state, reload, , refresh] = useAsync(() => load(api, deckId, today), true);
  /** Edited presets by id (only those the user touched). */
  const [drafts, setDrafts] = useState<ReadonlyMap<DeckConfigId, DeckConfig>>(new Map());
  const [deckDraft, setDeckDraft] = useState<Deck | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<AppError | null>(null);
  /** After Save, re-derive due dates of the preset's cards when FSRS inputs changed. */
  const [rescheduleOnSave, setRescheduleOnSave] = useState(false);

  const loaded = state.state === "ok" ? state.data : null;
  const deck = deckDraft ?? loaded?.deck ?? null;
  const selectedId = deck ? (normalOf(deck)?.configId ?? 1) : 1;
  const server = loaded?.presets.find((p) => p.config.id === selectedId) ?? loaded?.presets[0];
  const preset = server ? (drafts.get(server.config.id) ?? server.config) : null;

  const dirtyPresets = loaded
    ? [...drafts.values()].filter((d) => {
        const s = loaded.presets.find((p) => p.config.id === d.id)?.config;
        if (s === undefined) return true;
        return s.name !== d.name || !sameInner(s.inner, d.inner);
      })
    : [];
  const deckDirty =
    loaded !== null &&
    deckDraft !== null &&
    JSON.stringify(deckDraft) !== JSON.stringify(loaded.deck);
  const dirty = dirtyPresets.length > 0 || deckDirty;

  const reset = () => {
    setDrafts(new Map());
    setDeckDraft(null);
  };

  /** Shows an error without hiding an earlier one from the same action. */
  const report = (e: AppError) => {
    setError((prev) => prev ?? e);
  };

  const attempt = (fn: () => Promise<AppError | null>) =>
    fn().catch((x: unknown): AppError => ({ kind: "Internal", message: String(x) }));

  /**
   * Runs `fn` with `kind` busy. Returns true when `fn` succeeded, which is when its writes landed.
   * Only then does `after` run (busy stays on until it finishes); it reports its own errors, so a
   * failed follow-up (the reload) never turns a landed write into a failed action.
   */
  const run = async (
    kind: Busy,
    fn: () => Promise<AppError | null>,
    after?: () => Promise<void>,
  ) => {
    setBusy(kind);
    setError(null);
    const e = await attempt(fn);
    if (e) {
      setBusy(null);
      setError(e);
      return false;
    }
    if (after) await after();
    setBusy(null);
    return true;
  };

  const editInner = (patch: Partial<DeckConfigInner>) => {
    if (!preset) return;
    setDrafts((m) =>
      new Map(m).set(preset.id, { ...preset, inner: { ...preset.inner, ...patch } }),
    );
  };

  const rename = (name: string) => {
    if (!preset) return;
    setDrafts((m) => new Map(m).set(preset.id, { ...preset, name }));
  };

  const editDeck = (patch: Parameters<typeof withNormal>[1]) => {
    if (deck) setDeckDraft(withNormal(deck, patch));
  };

  const select = (id: DeckConfigId) => {
    editDeck({ configId: id });
  };

  /** Saves dirty presets and the deck; with `subdecks`, also links every subdeck to the preset. */
  const save = async (subdecks = false) => {
    if (!loaded || !deck) return false;
    const fsrsChanged = dirtyPresets.some((d) => {
      const old = loaded.presets.find((p) => p.config.id === d.id)?.config.inner;
      return (
        old !== undefined &&
        (old.desiredRetention !== d.inner.desiredRetention ||
          JSON.stringify(old.fsrsParams6) !== JSON.stringify(d.inner.fsrsParams6))
      );
    });
    // Returns true once the writes landed, even if the reschedule or the reload then failed.
    return run(
      "saving",
      async () => {
        for (const p of dirtyPresets) {
          const r = await api.decksConfigUpdate(p);
          if (r.status === "error") return r.error;
        }
        if (deckDirty) {
          const r = await api.decksUpdate(deck);
          if (r.status === "error") return r.error;
        }
        if (subdecks) {
          for (const d of subdecksOf(deck, loaded.decks)) {
            if (normalOf(d)?.configId === selectedId) continue;
            const r = await api.decksUpdate(withNormal(d, { configId: selectedId }));
            if (r.status === "error") return r.error;
          }
        }
        return null;
      },
      async () => {
        if (rescheduleOnSave && fsrsChanged) {
          // Already saved; a failed reschedule is reported but keeps the saved options.
          setBusy("rescheduling");
          const e = await attempt(async () => {
            const r = await api.schedulerFsrsReschedule(selectedId, newJobId());
            return r.status === "error" ? r.error : null;
          });
          if (e) report(e);
          setBusy("saving");
        }
        // The edits stay (and the form stays mounted) until the saved options have landed.
        const r = await refresh();
        if (r.status === "ok") reset();
        else if (r.status === "error") report(r.error);
      },
    );
  };

  /** Adds a preset (backend defaults, or a copy of the current one) and selects it. */
  const add = async (name: string, cloneFrom?: DeckConfig) => {
    const created: { id: DeckConfigId | null } = { id: null };
    return run(
      "adding",
      async () => {
        const r = await api.decksConfigAdd(name);
        if (r.status === "error") return r.error;
        created.id = r.data.output;
        if (cloneFrom) {
          const fresh = await api.decksConfigAll();
          if (fresh.status === "error") return fresh.error;
          const base = fresh.data.find((p) => p.config.id === created.id)?.config;
          if (base) {
            const u = await api.decksConfigUpdate({ ...base, inner: cloneFrom.inner });
            if (u.status === "error") return u.error;
          }
        }
        return null;
      },
      async () => {
        const r = await refresh();
        // The new preset can only be selected once the list that contains it has landed.
        if (r.status === "ok" && created.id !== null && deck) {
          setDeckDraft(withNormal(deck, { configId: created.id }));
        } else if (r.status === "error") report(r.error);
      },
    );
  };

  /** Removes the selected preset; decks using it fall back to Default (backend rule). */
  const remove = async () => {
    if (!preset || preset.id === 1) return false;
    const id = preset.id;
    return run(
      "removing",
      async () => {
        const r = await api.decksConfigRemove(id);
        return r.status === "error" ? r.error : null;
      },
      async () => {
        const r = await refresh();
        if (r.status === "error") report(r.error);
        // The preset is gone either way, so its edits and the selection of it go too.
        setDrafts((m) => {
          const n = new Map(m);
          n.delete(id);
          return n;
        });
        setDeckDraft(null);
      },
    );
  };

  return {
    state,
    reload,
    loaded,
    deck,
    preset,
    useCount: server?.useCount ?? 0,
    dirty,
    rescheduleOnSave,
    setRescheduleOnSave,
    busy,
    error,
    editInner,
    rename,
    editDeck,
    select,
    save,
    add,
    remove,
    discard: reset,
  };
}

export type DeckOptionsController = ReturnType<typeof useDeckOptions>;
