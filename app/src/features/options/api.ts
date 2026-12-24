/**
 * IPC surface and state for the deck options screen. Edits are local drafts until Save (⌘S);
 * the backend owns every value, default and validation rule.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AppError,
  commands,
  type Deck,
  type DeckConfig,
  type DeckConfigId,
  type DeckConfigInner,
  type DeckConfigWithUse,
  type DeckFsrsInputs,
  type DeckId,
  events,
  type Progress,
} from "../../ipc/bindings";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { collectionEpoch } from "../../ipc/collection-epoch";
import { useOpApplied } from "../../ipc/queries";
import { newJobId, type Result, useAsync } from "../maintenance/api";
import { useFsrsRecompute } from "./useFsrsRecompute";
import {
  limitedOn,
  moveDayLimits,
  normalOf,
  sameInner,
  scriptUsage,
  subdecksOf,
  withNormal,
} from "./logic";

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
  | "schedulerFsrsInputs"
  | "schedulerFsrsReschedule"
  | "schedulerFsrsSimulate"
  | "schedulerCustomScriptGet"
  | "schedulerCustomScriptSet"
>;

export const defaultApi: OptionsApi = commands;

/**
 * Today's day number, needed to write today-only limit overrides (`DayLimit.today`). The Deck
 * Options window asks the scheduler; the default reports "unknown", which makes the Today-only
 * tab read-only.
 */
export type TodaySource = () => Promise<number | null>;
export const UNKNOWN_TODAY: TodaySource = () => Promise.resolve(null);

type DeckPatch = Parameters<typeof withNormal>[1];
/** The edited settings of a preset, as `DeckPatch` for the deck. */
type PresetPatch = Partial<DeckConfigInner> & { name?: string };

function withPatch(preset: DeckConfig, patch: PresetPatch | undefined): DeckConfig {
  if (!patch) return preset;
  const { name = preset.name, ...inner } = patch;
  return { ...preset, name, inner: { ...preset.inner, ...inner } };
}

/**
 * `patch` without the settings that have the same value in `other`; null when none are left. A
 * setting put back to its stored value is no edit: kept, it would lie over a newer stored value.
 */
function without<T extends object>(patch: T | null | undefined, other: Partial<T>): T | null {
  const left = Object.entries(patch ?? {}).filter(
    ([k, v]) => JSON.stringify(v) !== JSON.stringify(other[k as keyof T]),
  );
  return left.length > 0 ? (Object.fromEntries(left) as T) : null;
}

export interface Loaded {
  deck: Deck;
  decks: Deck[];
  presets: DeckConfigWithUse[];
  today: number | null;
  /** The collection-wide FSRS switch; on when it can't be read. */
  fsrs: boolean;
}

async function load(api: OptionsApi, deckId: DeckId, today: TodaySource): Promise<Result<Loaded>> {
  const [deck, decks, presets, day, fsrs] = await Promise.all([
    api.decksGet(deckId),
    api.decksGetAll(),
    api.decksConfigAll(),
    today().catch(() => null),
    api.configGetBool("fsrs").catch(() => null),
  ]);
  if (deck.status === "error") return deck;
  if (decks.status === "error") return decks;
  if (presets.status === "error") return presets;
  if (deck.data === null || normalOf(deck.data) === null) {
    return { status: "error", error: { kind: "NotFound", message: `deck ${String(deckId)}` } };
  }
  return {
    status: "ok",
    data: {
      deck: deck.data,
      decks: decks.data,
      presets: presets.data,
      today: day,
      fsrs: fsrs?.status === "ok" ? fsrs.data : true,
    },
  };
}

/** The collection-wide custom scheduling script: loaded on its own so a failure stays local. */
export type ScriptLoad =
  { state: "loading" } | { state: "ok"; saved: string } | { state: "error"; error: AppError };

/** Which sentence the save bar uses when a save did not write everything, and what it did not. */
export type SaveNote =
  "partial" | "tooLong" | "skipped" | "failed" | "changed" | "unreadable" | "gone";

/**
 * What the save bar says beside the error: a note when only part of a save went through, and
 * whether the reschedule after a landed save failed. Cleared when the next action starts.
 */
export interface BarNote {
  save: SaveNote | null;
  reschedule: boolean;
}

const NO_NOTE: BarNote = { save: null, reschedule: false };

export type Busy = null | "saving" | "adding" | "removing" | "rescheduling" | "reloading";

/** The drafts without what a write sent: only edits made since are left. */
function withoutWritten<K, V extends object>(now: ReadonlyMap<K, V>, written: ReadonlyMap<K, V>) {
  const next = new Map(now);
  for (const [k, sent] of written) {
    const left = without(next.get(k), sent);
    if (left) next.set(k, left);
    else next.delete(k);
  }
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
/** Another profile (or a restore) opened mid-save: what is left belongs to the closed collection. */
const CLOSED: AppError = { kind: "NotFound", message: "the collection was closed" };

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

/** `reopened` counts how often the window was opened again for this deck: each reads it anew. */
export function useDeckOptions(api: OptionsApi, deckId: DeckId, today: TodaySource, reopened = 0) {
  const [state, reload, setState, refresh] = useAsync(() => load(api, deckId, today), true);
  /** Edited settings of presets by id (only what the user touched). */
  const [drafts, setDrafts] = useState<ReadonlyMap<DeckConfigId, PresetPatch>>(new Map());
  /** The edited deck settings only, so a re-read never leaves an older copy of the rest here. */
  const [deckDraft, setDeckDraft] = useState<DeckPatch | null>(null);
  const { busy, setBusy, error, report, run } = useAction<NonNullable<Busy>>();
  /** Each write of a preset or a deck also runs an update of the cards that is waiting. */
  const recompute = useFsrsRecompute(api);
  /**
   * A write landed but the re-read after it failed: the screen shows what was written, not what
   * the collection now holds. Until a re-read succeeds the preset list may be out of date, so
   * the actions that change it (Add, Clone, Delete, Save to All Subdecks) wait.
   */
  const [stale, setStale] = useState(false);
  /** After Save, re-derive the due dates of the decks whose FSRS inputs changed. */
  const [rescheduleOnSave, setRescheduleOnSave] = useState(false);
  /** The running reschedule's latest progress from the core (FSRS-JOBBAR-SIM-RESCHED). */
  const [rescheduleProgress, setRescheduleProgress] = useState<Progress | null>(null);
  /**
   * What FSRS read before a save whose reschedule failed: the next Save tries again from there,
   * together with its own changes. Forgotten once the user turns rescheduling off.
   */
  const [owed, setOwed] = useState<DeckFsrsInputs[] | null>(null);
  const [note, setNote] = useState<BarNote>(NO_NOTE);
  /** The text fields whose text can't be read, so isn't among the edits (`UnreadableContext`). */
  const [unreadable, setUnreadable] = useState<ReadonlySet<string>>(new Set());
  const markUnreadable = useCallback((field: string, bad: boolean) => {
    setUnreadable((s) => {
      if (s.has(field) === bad) return s;
      const next = new Set(s);
      if (bad) next.add(field);
      else next.delete(field);
      return next;
    });
  }, []);
  /** Bumped when the edits are dropped: the fields start again from what is stored. */
  const [generation, setGeneration] = useState(0);

  const [scriptAsync, loadScript, setScriptAsync, refreshScriptAsync] = useAsync(
    () => api.schedulerCustomScriptGet(),
    true,
  );
  const script: ScriptLoad =
    scriptAsync.state === "ok"
      ? { state: "ok", saved: scriptAsync.data }
      : scriptAsync.state === "error"
        ? scriptAsync
        : { state: "loading" };
  /**
   * The edited script and the stored text it was edited from, or null while untouched. Lives
   * here so switching presets keeps it. `base` is what the user saw, so Save can tell when the
   * stored script changed elsewhere in the meantime.
   */
  const [scriptDraft, setScriptDraft] = useState<{ text: string; base: string } | null>(null);
  /** Set when core rejected the script itself (too long), so its field can say so. */
  const [scriptRejected, setScriptRejected] = useState(false);

  const loaded = state.state === "ok" ? state.data : null;
  const deck =
    loaded === null ? null : deckDraft ? withNormal(loaded.deck, deckDraft) : loaded.deck;
  const selectedId = deck ? (normalOf(deck)?.configId ?? 1) : 1;
  const server = loaded?.presets.find((p) => p.config.id === selectedId) ?? loaded?.presets[0];
  const preset = server ? withPatch(server.config, drafts.get(server.config.id)) : null;

  /** The presets to save, each with the version it was read as: core saves what differs. */
  const dirtyPresets = (loaded?.presets ?? []).flatMap(({ config: base }) => {
    const config = withPatch(base, drafts.get(base.id));
    return config.name === base.name && sameInner(config.inner, base.inner)
      ? []
      : [{ config, base }];
  });
  const deckDirty =
    loaded !== null && deckDraft !== null && JSON.stringify(deck) !== JSON.stringify(loaded.deck);
  const savedScript = script.state === "ok" ? script.saved : "";
  const scriptText = scriptDraft?.text ?? savedScript;
  // Only a script that loaded can be dirty, so one that failed to load is never written. A draft
  // equal to the stored text is no change, judged against the stored text as it is now.
  const scriptDirty =
    script.state === "ok" && scriptDraft !== null && scriptDraft.text !== savedScript;
  /** The stored script is not the one the draft was started from: it changed under the user. */
  const changedElsewhere = scriptDirty && scriptDraft.base !== savedScript;
  const scriptOver = scriptDirty && scriptUsage(scriptText).over;
  const otherDirty = dirtyPresets.length > 0 || deckDirty;
  const dirty = otherDirty || scriptDirty;
  const owing = rescheduleOnSave ? owed : null;
  /** Save has something to do: edits, or the due dates a failed reschedule left behind. */
  const savable = dirty || owing !== null;
  /**
   * Something would be lost: also text that can't be read (Save can't write it), and edits kept
   * while the options are read again, or can't be.
   */
  const unsaved =
    savable ||
    unreadable.size > 0 ||
    (loaded === null && (drafts.size > 0 || deckDraft !== null || scriptDraft !== null));
  /**
   * The Save button has nothing it may write: the only unsaved change is a script over the cap
   * (core would refuse it). With any other change, Save writes that and leaves the script.
   */
  const saveBlocked = scriptOver && !otherDirty && owing === null;

  // Something changed elsewhere (an undo, another window), or the window was opened again: read
  // the options again, without the loading view, as soon as nothing here is unsaved or running.
  // An answered card changes only the deck's counts, which this screen neither shows nor saves.
  const [elsewhere, setElsewhere] = useState(0);
  useOpApplied((changes, op, own) => {
    if (own || op === "answerCard") return;
    if (changes.decks || changes.deckConfig || changes.config) setElsewhere((n) => n + 1);
  });
  const wanted = elsewhere + reopened;
  const readAt = useRef(wanted);
  useEffect(() => {
    if (readAt.current === wanted || unsaved || busy !== null) return;
    readAt.current = wanted;
    // Nothing in them is unsaved now, and the values they match may be about to change. An edit
    // made while the read runs starts anew.
    /* eslint-disable react-hooks/set-state-in-effect -- once per read, and only if there are any */
    if (drafts.size > 0) setDrafts((m) => (m === drafts ? new Map() : m));
    if (deckDraft) setDeckDraft((d) => (d === deckDraft ? null : d));
    /* eslint-enable react-hooks/set-state-in-effect */
    void refreshScriptAsync();
    void refresh((r) => {
      if (r.status === "ok") setStale(false);
    });
  }, [wanted, unsaved, busy, drafts, deckDraft, refresh, refreshScriptAsync]);

  const editScript = (text: string) => {
    // The stored text as it is now is no change at all. Anything else is a draft, which keeps
    // the text it was first started from so a change made elsewhere can be told apart.
    setScriptDraft((d) => (text === savedScript ? null : { text, base: d?.base ?? savedScript }));
    setScriptRejected(false);
  };

  /**
   * Re-reads the stored script with no loading state. A failed read keeps what is shown, and a
   * read that a newer one (Try Again, a save) overtook is dropped (useAsync's run guard).
   */
  const refreshScript = () => {
    void refreshScriptAsync();
  };

  const reset = () => {
    setDrafts(new Map());
    setDeckDraft(null);
    setScriptDraft(null);
    setScriptRejected(false);
    setOwed(null);
    setGeneration((n) => n + 1);
  };

  /** `fn` for `run` that first clears the bar's note, once the action is accepted. */
  const clearingNote =
    (fn: () => Promise<AppError | null>) => async (): Promise<AppError | null> => {
      setNote(NO_NOTE);
      return fn();
    };

  /**
   * Re-derives the due dates of the decks whose FSRS inputs are no longer `before` (core
   * compares), with progress. Returns its error. Nothing once another collection is open
   * (`closed`): its decks have the same ids.
   */
  const rescheduleChanged = (before: DeckFsrsInputs[], closed: () => boolean) =>
    attempt(async () => {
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
        if (closed()) return CLOSED;
        const r = await api.schedulerFsrsReschedule(before, id.data);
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

  // A sync sends no `op_changes`, only its state.
  useEffect(() => {
    const listening = events.syncState.listen(({ payload }) => {
      if (payload.status !== "syncing") setElsewhere((n) => n + 1);
    });
    listening.catch(() => undefined);
    return () => {
      listening.then((off: () => unknown) => off()).catch(() => undefined);
    };
  }, []);

  // The study day rolled over while the options are open. Limits saved for yesterday are over; one
  // set here and not saved yet is for "today", so it moves along.
  const rollOver = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    rollOver.current = async () => {
      const day = await today().catch(() => null);
      if (day === null || !loaded) return;
      const { deck: saved, today: before } = loaded;
      setState((s) => (s.state === "ok" ? { state: "ok", data: { ...s.data, today: day } } : s));
      if (before !== null) {
        setDeckDraft((d) => d && { ...d, ...moveDayLimits(d, before, day, normalOf(saved)) });
      }
    };
  });
  useEffect(() => {
    const listening = events.dayRolledOver.listen(() => void rollOver.current());
    // No event bridge (tests, gallery): Save reads the day anyway.
    listening.catch(() => undefined);
    return () => {
      listening.then((off: () => unknown) => off()).catch(() => undefined);
    };
  }, []);

  // While a save runs, the stored values are about to change: a setting put back then is an edit.
  const landing = busy === "saving" || busy === "rescheduling";
  const editPreset = (patch: PresetPatch) => {
    if (!server) return;
    const { id, name, inner } = server.config;
    setDrafts((m) => {
      const draft = { ...m.get(id), ...patch };
      const left = landing ? draft : without(draft, { ...inner, name });
      const next = new Map(m);
      if (left) next.set(id, left);
      else next.delete(id);
      return next;
    });
  };

  const editInner = (patch: Partial<DeckConfigInner>) => {
    editPreset(patch);
  };

  const rename = (name: string) => {
    editPreset({ name });
  };

  const editDeck = (patch: DeckPatch) => {
    const saved = loaded && !landing ? normalOf(loaded.deck) : null;
    setDeckDraft((d) => {
      const draft = { ...d, ...patch };
      return saved ? without(draft, saved) : draft;
    });
  };

  /** The FSRS switch was set (it is saved at once, outside Save). */
  const setFsrs = (fsrs: boolean) => {
    setState((s) => (s.state === "ok" ? { state: "ok", data: { ...s.data, fsrs } } : s));
  };

  const select = (id: DeckConfigId) => {
    editDeck({ configId: id });
  };

  /**
   * Saves dirty presets and the deck; with `subdecks`, also links every subdeck to the preset.
   * The collection-wide script goes last. Returns true when everything landed, the reschedule
   * after it included; the bar says what did not.
   */
  const save = async (subdecks = false) => {
    if (!loaded || !deck) return false;
    // What this Save sends. Edits made while it runs are new objects and survive it.
    const sentDrafts = drafts;
    const sentDeckDraft = deckDraft;
    const sentPresets = dirtyPresets;
    const draft = scriptDirty ? scriptDraft : null;
    // The stored script as the user last saw it. Once a re-read has shown a newer one (and the
    // field said "Saving replaces the newer script"), that is what this Save may replace.
    const shownScript = savedScript;
    // A script over the cap is never sent; the rest still saves and the bar says so.
    const skipScript = draft !== null && scriptOver;
    const collection = collectionEpoch();
    const closed = () => collectionEpoch() !== collection;
    const writtenPresets: DeckConfig[] = [];
    const writtenDecks: Deck[] = [];
    let sentDeck = deck;
    /** Presets that were removed elsewhere: what was edited in them can't be saved any more. */
    const gone = new Set<DeckConfigId>();
    /** Whether `e` says that the selected preset was removed elsewhere. */
    const selectedGone = async (e: AppError) => {
      if (e.kind !== "NotFound") return false;
      const now = await api.decksConfigAll();
      if (now.status === "error" || now.data.some((p) => p.config.id === selectedId)) return false;
      gone.add(selectedId);
      return true;
    };
    const out = {
      /** What FSRS read for each deck before the first write; null when due dates stay. */
      before: null as DeckFsrsInputs[] | null,
      writeError: null as AppError | null,
      scriptError: null as AppError | null,
      /** The stored script, when it was no longer the one the draft started from. */
      newer: null as string | null,
      scriptWritten: false,
      rescheduleFailed: false,
      problem: null as { error: AppError; note: SaveNote | null } | null,
    };
    const landed = await run(
      "saving",
      clearingNote(async () => {
        setScriptRejected(false);
        // Every write's outcome is kept here and handled after: a write that landed before a
        // later one failed is saved, so its draft goes and it is not sent twice.
        out.writeError = await attempt(async () => {
          // Today-only limits are for the day they are saved on, as in the reference (update.rs
          // `update_day_limit`), and it may be another day by now.
          if (deckDirty && loaded.today !== null && limitedOn(deck, loaded.today)) {
            const day = await today();
            if (day === null) return { kind: "Internal", message: "today is unknown" };
            sentDeck = withNormal(deck, moveDayLimits(normalOf(deck), loaded.today, day));
          }
          if (owing) out.before = owing;
          else if (rescheduleOnSave && (sentPresets.length > 0 || deckDirty || subdecks)) {
            const r = await api.schedulerFsrsInputs();
            if (r.status === "error") return r.error;
            out.before = r.data;
          }
          for (const { config, base } of sentPresets) {
            if (closed()) return CLOSED;
            const r = await recompute.during(() => api.decksConfigUpdate(config, base));
            if (r.status === "ok") writtenPresets.push(config);
            else if (r.error.kind === "NotFound") gone.add(config.id);
            else return r.error;
          }
          if (closed()) return CLOSED;
          if (deckDirty) {
            // The rest of the deck's settings don't need the preset that is gone.
            const keepPreset = () => {
              const configId = normalOf(loaded.deck)?.configId ?? 1;
              sentDeck = withNormal(sentDeck, { configId });
            };
            if (gone.has(selectedId)) keepPreset();
            let r = await recompute.during(() => api.decksUpdate(sentDeck, loaded.deck));
            if (r.status === "error" && !gone.has(selectedId) && (await selectedGone(r.error))) {
              if (closed()) return CLOSED;
              keepPreset();
              r = await recompute.during(() => api.decksUpdate(sentDeck, loaded.deck));
            }
            if (r.status === "error") return r.error;
            writtenDecks.push(sentDeck);
          }
          if (subdecks && !gone.has(selectedId)) {
            // As they are now: a subdeck may have been added, renamed or linked elsewhere.
            const now = await api.decksGetAll();
            if (now.status === "error") return now.error;
            const parent = now.data.find((d) => d.id === deck.id) ?? deck;
            for (const d of subdecksOf(parent, now.data)) {
              if (normalOf(d)?.configId === selectedId) continue;
              if (closed()) return CLOSED;
              const linked = withNormal(d, { configId: selectedId });
              const r = await recompute.during(() => api.decksUpdate(linked, d));
              if (r.status === "error") {
                if (await selectedGone(r.error)) break;
                return r.error;
              }
              writtenDecks.push(linked);
            }
          }
          return null;
        });
        // Last, and only a script that loaded and that the user saw: it is collection-wide, so
        // first check it is still the one on screen (an undo or a sync can change it). A check
        // that cannot be made is a failed script save: nothing is written blind.
        if (out.writeError === null && draft !== null && !skipScript) {
          out.scriptError = await attempt(async () => {
            const now = await api.schedulerCustomScriptGet();
            if (closed()) return CLOSED;
            if (now.status === "error") return now.error;
            if (now.data !== shownScript) {
              out.newer = now.data;
              return null;
            }
            const r = await api.schedulerCustomScriptSet(draft.text);
            if (r.status === "error") return r.error;
            out.scriptWritten = true;
            return null;
          });
        }
        return null;
      }),
      async () => {
        const wroteOther = writtenPresets.length > 0 || writtenDecks.length > 0;
        // The shell refuses a write before this window hears of the other collection.
        const refused = [out.writeError, out.scriptError].some(
          (e) => e !== null && isForAnotherCollection(e),
        );
        // Core picks the decks by what changed, also when a later write failed: the next Save no
        // longer sees the ones that landed as changed.
        if (out.before !== null && (wroteOther || owing !== null) && !refused && !closed()) {
          // Already saved; a failed reschedule is reported but keeps the saved options.
          setBusy("rescheduling");
          const e = await rescheduleChanged(out.before, closed);
          if (e) {
            report(e);
            out.rescheduleFailed = true;
          }
          setOwed(e ? out.before : null);
          setBusy("saving");
        }
        // What was written and what was not, decided once; the bar words it from the note.
        const { writeError, scriptError, newer } = out;
        out.problem =
          gone.size > 0
            ? { error: { kind: "NotFound", message: "a preset was removed" }, note: "gone" }
            : writeError !== null
              ? { error: writeError, note: wroteOther ? "partial" : null }
              : skipScript
                ? {
                    error: { kind: "InvalidInput", message: "script over the limit" },
                    note: wroteOther ? "skipped" : "tooLong",
                  }
                : newer !== null
                  ? {
                      error: { kind: "Conflict", message: "script changed elsewhere" },
                      note: "changed",
                    }
                  : scriptError
                    ? { error: scriptError, note: wroteOther ? "failed" : null }
                    : unreadable.size > 0
                      ? {
                          error: { kind: "InvalidInput", message: "a field can't be read" },
                          note: "unreadable",
                        }
                      : null;
        if (out.problem) report(out.problem.error);
        setNote({ save: out.problem?.note ?? null, reschedule: out.rescheduleFailed });
        if (scriptError) setScriptRejected(scriptError.kind === "InvalidInput");
        if (newer !== null) {
          // Shown through a re-read, never a raw set: that also drops an older quiet read still on
          // its way, which would bring the old text back. The draft is rebased onto what landed.
          const rebase = (stored: string) => {
            setScriptDraft((d) => (d && d.text !== stored ? { text: d.text, base: stored } : null));
          };
          await refreshScriptAsync((got) => {
            if (got.status === "ok") rebase(got.data);
            else {
              setScriptAsync({ state: "ok", data: newer });
              rebase(newer);
            }
          });
        }
        if (out.scriptWritten && draft !== null) {
          // The stored text is now the draft: read it back, which also drops an older read.
          // An edit made after the text was sent is the user's own: rebase it onto what was
          // written, so it is not taken for a change made elsewhere.
          const clear = () => {
            setScriptDraft((d) =>
              d === null || d.text === draft.text ? null : { text: d.text, base: draft.text },
            );
          };
          const r = await refreshScriptAsync((got) => {
            if (got.status === "error") setScriptAsync({ state: "ok", data: draft.text });
            clear();
          });
          if (r.status === "superseded") clear();
        }
        // Only when presets or decks reached the collection, or a preset turned out to be gone; a
        // script-only or refused save changes nothing else on screen, so nothing else is re-read.
        if (!wroteOther && gone.size === 0) return;
        refreshScript();
        const written = new Set(writtenPresets.map((p) => p.id));
        const unsent = new Set(
          sentPresets.map((p) => p.config.id).filter((id) => !written.has(id)),
        );
        const cleared = new Map([...sentDrafts].filter(([id]) => !unsent.has(id)));
        const deckWritten = !deckDirty || writtenDecks.includes(sentDeck);
        // The edits stay (and the form stays mounted) until the saved options have landed; then
        // only what was written is cleared, in the same commit as the new data.
        await refresh((r) => {
          setDrafts((m) => {
            const left = withoutWritten(m, cleared);
            for (const id of gone) left.delete(id);
            return left;
          });
          if (gone.has(selectedId)) setDeckDraft((d) => without(d, { configId: selectedId }));
          if (deckWritten && sentDeckDraft) setDeckDraft((d) => without(d, sentDeckDraft));
          if (r.status === "ok") {
            setStale(false);
            return;
          }
          // Written but not re-read: show what was written as saved, so nothing reads as
          // unsaved, a second Save has nothing to resend, and later edits build on it.
          setState((s) =>
            s.state === "ok"
              ? { state: "ok", data: withWrites(s.data, writtenPresets, writtenDecks) }
              : s,
          );
          setStale(true);
        });
      },
    );
    return landed && out.problem === null && !out.rescheduleFailed;
  };

  /**
   * Re-reads after a failed one (the Reload action next to the "couldn't be reloaded" note). An
   * error from the action before it stays: a re-read does not redo a failed reschedule.
   */
  const retryRefresh = () =>
    run(
      "reloading",
      async () => {
        refreshScript();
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
      clearingNote(async () => {
        const r = await api.decksConfigAdd(name);
        if (r.status === "error") return r.error;
        created.id = r.data.output;
        if (cloneFrom) {
          const fresh = await api.decksConfigAll();
          if (fresh.status === "error") return fresh.error;
          const base = fresh.data.find((p) => p.config.id === created.id)?.config;
          if (base) {
            const u = await recompute.during(() =>
              api.decksConfigUpdate({ ...base, inner: cloneFrom.inner }, base),
            );
            if (u.status === "error") return u.error;
          }
        }
        return null;
      }),
      async () => {
        refreshScript();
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
          if (id !== null) setDeckDraft((d) => ({ ...d, configId: id }));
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
      clearingNote(async () => {
        const r = await recompute.during(() => api.decksConfigRemove(id));
        return r.status === "error" ? r.error : null;
      }),
      async () => {
        refreshScript();
        // The preset is gone either way, so its edits and the selection of it go too (in the
        // same commit as the new list, so nothing flashes as unsaved). The deck's own unsaved
        // limits are not the preset's: they stay.
        const drop = () => {
          setDrafts((m) => {
            const n = new Map(m);
            n.delete(id);
            return n;
          });
          setDeckDraft((d) => without(d, { configId: id }));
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

  /** Try Again on the error screen: the presets and the script are both read again. */
  const reloadAll = async () => {
    await Promise.all([reload(), refreshScriptAsync()]);
  };

  return {
    state,
    reload: reloadAll,
    loaded,
    deck,
    preset,
    useCount: server?.useCount ?? 0,
    dirty,
    savable,
    unsaved,
    setFsrs,
    recompute,
    markUnreadable,
    generation,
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
    script: {
      load: script,
      text: scriptText,
      dirty: scriptDirty,
      over: scriptOver,
      rejected: scriptRejected,
      changedElsewhere,
      edit: editScript,
      retry: loadScript,
    },
    saveBlocked,
    saveNote: note.save,
    rescheduleFailed: note.reschedule,
    select,
    save,
    add,
    remove,
    discard: reset,
  };
}

export type DeckOptionsController = ReturnType<typeof useDeckOptions>;
