/**
 * IPC surface and state for the deck options screen. Edits are local drafts until Save (⌘S);
 * the backend owns every value, default and validation rule.
 */
import { useRef, useState } from "react";
import {
  type AppError,
  commands,
  type Deck,
  type DeckConfig,
  type DeckConfigId,
  type DeckConfigInner,
  type DeckConfigWithUse,
  type DeckId,
  events,
  type Progress,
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
  | "jobsNewId"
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

export type Busy = null | "saving" | "adding" | "removing" | "rescheduling" | "reloading";

/** Drafts still identical (same object) to the ones a write sent; later edits are new objects. */
function withoutWritten<K, V>(now: ReadonlyMap<K, V>, written: ReadonlyMap<K, V>) {
  const next = new Map(now);
  for (const [k, v] of written) if (next.get(k) === v) next.delete(k);
  return next;
}

/** `data` with presets and decks replaced by the versions a Save wrote. */
function withWrites(data: Loaded, presets: readonly DeckConfig[], decks: readonly Deck[]): Loaded {
  const deckById = new Map(decks.map((d) => [d.id, d]));
  const presetById = new Map(presets.map((p) => [p.id, p]));
  return {
    ...data,
    deck: deckById.get(data.deck.id) ?? data.deck,
    decks: data.decks.map((d) => deckById.get(d.id) ?? d),
    presets: data.presets.map((p) => {
      const config = presetById.get(p.config.id);
      return config ? { ...p, config } : p;
    }),
  };
}

/** Calls `fn`; a throw becomes an Internal error. */
const attempt = (fn: () => Promise<AppError | null>) =>
  fn().catch((x: unknown): AppError => ({ kind: "Internal", message: String(x) }));

/**
 * One action at a time, with its busy state and error. Deck Options and the deck description run
 * every write through `run`.
 */
export function useAction<K extends string>() {
  const [busy, setBusyState] = useState<K | null>(null);
  // Read by `run` before any render, so two calls in the same tick cannot both start.
  const busyRef = useRef<K | null>(null);
  const [error, setError] = useState<AppError | null>(null);

  const setBusy = (kind: K | null) => {
    busyRef.current = kind;
    setBusyState(kind);
  };

  /** Shows an error without hiding an earlier one from the same action. */
  const report = (e: AppError) => {
    setError((prev) => prev ?? e);
  };

  /**
   * Runs `fn` with `kind` busy; refused (false, nothing done) while another action runs. Returns
   * true when `fn` succeeded, which is when its writes landed. Only then does `after` run (busy
   * stays on until it finishes); it reports its own errors, and a throw from it is reported too,
   * so a failed follow-up (the reload) never turns a landed write into a failed action.
   * A new action clears the error on screen; with `keepError` (a plain re-read, which fixes
   * nothing an earlier action failed to do) it stays.
   */
  const run = async (
    kind: K,
    fn: () => Promise<AppError | null>,
    after?: () => Promise<void>,
    { keepError = false }: { keepError?: boolean } = {},
  ) => {
    if (busyRef.current !== null) return false;
    setBusy(kind);
    if (!keepError) setError(null);
    try {
      const e = await attempt(fn);
      if (e) {
        setError(e);
        return false;
      }
      if (after) await after();
      return true;
    } catch (x) {
      report({ kind: "Internal", message: String(x) });
      return true;
    } finally {
      setBusy(null);
    }
  };

  return { busy, setBusy, error, report, run };
}

export function useDeckOptions(api: OptionsApi, deckId: DeckId, today: TodaySource) {
  const [state, reload, setState, refresh] = useAsync(() => load(api, deckId, today), true);
  /** Edited presets by id (only those the user touched). */
  const [drafts, setDrafts] = useState<ReadonlyMap<DeckConfigId, DeckConfig>>(new Map());
  const [deckDraft, setDeckDraft] = useState<Deck | null>(null);
  const { busy, setBusy, error, report, run } = useAction<NonNullable<Busy>>();
  /**
   * A write landed but the re-read after it failed: the screen shows what was written, not what
   * the collection now holds. Until a re-read succeeds the preset list may be out of date, so
   * the actions that change it (Add, Clone, Delete, Save to All Subdecks) wait.
   */
  const [stale, setStale] = useState(false);
  /** After Save, re-derive due dates of the preset's cards when FSRS inputs changed. */
  const [rescheduleOnSave, setRescheduleOnSave] = useState(false);
  /** The running reschedule's latest progress from the core (FSRS-JOBBAR-SIM-RESCHED). */
  const [rescheduleProgress, setRescheduleProgress] = useState<Progress | null>(null);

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
    // What this Save sends. Edits made while it runs are new objects and survive it.
    const sentDrafts = drafts;
    const sentDeckDraft = deckDraft;
    const writtenDecks: Deck[] = [];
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
          writtenDecks.push(deck);
        }
        if (subdecks) {
          for (const d of subdecksOf(deck, loaded.decks)) {
            if (normalOf(d)?.configId === selectedId) continue;
            const linked = withNormal(d, { configId: selectedId });
            const r = await api.decksUpdate(linked);
            if (r.status === "error") return r.error;
            writtenDecks.push(linked);
          }
        }
        return null;
      },
      async () => {
        if (rescheduleOnSave && fsrsChanged) {
          // Already saved; a failed reschedule is reported but keeps the saved options.
          setBusy("rescheduling");
          const e = await attempt(async () => {
            const id = await newJobId(api);
            if (id.status === "error") return id.error;
            // Listen before the command starts, so no early progress is lost (as useJob does).
            let stop: (() => unknown) | null = null;
            try {
              stop = await events.progress.listen((ev) => {
                if (ev.payload.jobId === id.data) setRescheduleProgress(ev.payload.progress);
              });
            } catch {
              // No event bridge (tests, gallery): the bar stays indeterminate.
            }
            try {
              const r = await api.schedulerFsrsReschedule(selectedId, id.data);
              return r.status === "error" ? r.error : null;
            } finally {
              try {
                const done = stop?.();
                if (done instanceof Promise) done.catch(() => undefined);
              } catch {
                // The listener registry may already be gone.
              }
              setRescheduleProgress(null);
            }
          });
          if (e) report(e);
          setBusy("saving");
        }
        // The edits stay (and the form stays mounted) until the saved options have landed; then
        // only what was sent is cleared, in the same commit as the new data.
        await refresh((r) => {
          setDrafts((m) => withoutWritten(m, sentDrafts));
          setDeckDraft((d) => (d === sentDeckDraft ? null : d));
          if (r.status === "ok") {
            setStale(false);
            return;
          }
          // Written but not re-read: show what was written as saved, so nothing reads as
          // unsaved, a second Save has nothing to resend, and later edits build on it.
          setState((s) =>
            s.state === "ok"
              ? { state: "ok", data: withWrites(s.data, dirtyPresets, writtenDecks) }
              : s,
          );
          setStale(true);
        });
      },
    );
  };

  /**
   * Re-reads after a failed one (the Reload action next to the "couldn't be reloaded" note). An
   * error from the action before it stays: a re-read does not redo a failed reschedule.
   */
  const retryRefresh = () =>
    run(
      "reloading",
      async () => {
        await refresh((r) => {
          if (r.status === "ok") setStale(false);
        });
        return null;
      },
      undefined,
      { keepError: true },
    );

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
        await refresh((r) => {
          if (r.status === "error") {
            // Added, but the list without it is on screen: no second Add until a re-read.
            setStale(true);
            return;
          }
          setStale(false);
          // The new preset can only be selected once the list that contains it has landed.
          // Functional, so deck edits made while the Add ran are kept.
          const id = created.id;
          if (id !== null) setDeckDraft((d) => withNormal(d ?? r.data.deck, { configId: id }));
        });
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
        // The preset is gone either way, so its edits and the selection of it go too (in the
        // same commit as the new list, so nothing flashes as unsaved).
        const drop = () => {
          setDrafts((m) => {
            const n = new Map(m);
            n.delete(id);
            return n;
          });
          setDeckDraft(null);
        };
        const r = await refresh((landed) => {
          drop();
          // The list on screen still has the removed preset: switch to the loading view in this
          // same commit, so it never shows, then re-read in full (the form, or the error view
          // with Try Again) rather than leave it editable.
          if (landed.status === "error") setState({ state: "loading" });
          setStale(false);
        });
        if (r.status === "superseded") drop();
        if (r.status === "error") await reload();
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
    rescheduleProgress,
    busy,
    error,
    stale,
    retryRefresh,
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
