/**
 * Add window state (P11.07, DESIGN_SYSTEM §5.4). Everything is saved and checked by core:
 * `notes_new` gives the empty note, `notes_fields_check` the warnings, `notes_add` adds it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type AppError,
  commands,
  type Deck,
  type DeckId,
  type Note,
  type NoteFieldsState,
  type NoteId,
  type Notetype,
  type NotetypeId,
  type NotetypeNameIdUse,
  type Value,
} from "../../ipc/bindings";
import { type Result, useAsync } from "../maintenance/api";

export type AddApi = Pick<
  typeof commands,
  | "notetypesNames"
  | "notetypesGet"
  | "decksGetAll"
  | "notesNew"
  | "notesAdd"
  | "notesFieldsCheck"
  | "renderNotePreview"
  | "tagsAll"
  | "configGetJson"
  | "configSetJson"
  | "configGetPreferences"
  | "collectionUndo"
  | "mediaAddFile"
>;

export const defaultApi: AddApi = commands;

/** Config keys: the reference collection's current deck / note type. */
export const CUR_DECK_KEY = "curDeck";
export const CUR_NOTETYPE_KEY = "curModel";
/** Per note type: the deck its notes were last added to (core writes it on every add). */
export const lastDeckKey = (notetypeId: NotetypeId) => `_nt_${notetypeId}_lastDeck`;
/** Per deck: the note type last added to it (core writes it on every add). */
export const lastNotetypeKey = (deckId: DeckId) => `_deck_${deckId}_lastNotetype`;
/** Jade's older per-type deck map; read as a fallback for types core has no key for, never written. */
export const LAST_DECKS_KEY = "athenaAddDecks";
/** Per note type: which fields are pinned and their values, kept across restarts (A-Q25). */
export const STICKY_KEY = "athenaAddSticky";

/** One note type's pins, matched to its fields by `names`: the order can change (sync, editing). */
export interface StickyMemory {
  names: string[];
  sticky: boolean[];
  values: string[];
}

/** Most recent notes added in this window (newest first). */
export const HISTORY_LIMIT = 30;

export interface HistoryEntry {
  id: NoteId;
  /** First field, HTML stripped, for the menu. */
  label: string;
}

interface Base {
  notetypes: NotetypeNameIdUse[];
  decks: Deck[];
  tags: string[];
  addToCurrent: boolean;
  curDeck: DeckId | null;
  /** The note type the window opens with (with add-to-current on, the deck's last one). */
  curNotetype: NotetypeId | null;
  /** The older `athenaAddDecks` map (read-only fallback). */
  lastDecks: Record<string, number>;
  stickyMemory: Record<string, StickyMemory>;
}

const strings = (v: Value | undefined): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Entries saved before `names` existed are ignored: their pins could belong to another field. */
function stickyRecord(v: Value | null): Record<string, StickyMemory> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, StickyMemory> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { names, sticky, values } = x as Record<string, Value>;
    if (
      strings(names) &&
      strings(values) &&
      Array.isArray(sticky) &&
      sticky.every((b) => typeof b === "boolean")
    ) {
      out[k] = { names, sticky, values };
    }
  }
  return out;
}

/** What is saved for the field called `name`; undefined when nothing is saved under that name. */
function savedPin(saved: StickyMemory | undefined, name: string) {
  const i = saved?.names.indexOf(name) ?? -1;
  return saved && i >= 0 ? { sticky: saved.sticky[i], value: saved.values[i] } : undefined;
}

const num = (v: Value | null): number | null => (typeof v === "number" ? v : null);

function record(v: Value | null): Record<string, number> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === "number") out[k] = x;
  return out;
}

async function loadBase(api: AddApi): Promise<Result<Base>> {
  const [nts, decks, tags, prefs, cur, curNt, last, stickyCfg] = await Promise.all([
    api.notetypesNames(),
    api.decksGetAll(),
    api.tagsAll(),
    api.configGetPreferences(),
    api.configGetJson(CUR_DECK_KEY),
    api.configGetJson(CUR_NOTETYPE_KEY),
    api.configGetJson(LAST_DECKS_KEY),
    api.configGetJson(STICKY_KEY),
  ]);
  if (nts.status === "error") return nts;
  if (decks.status === "error") return decks;
  const data: Base = {
    notetypes: nts.data,
    decks: decks.data.filter((d) => "normal" in d.kind),
    tags: tags.status === "ok" ? tags.data.map((t) => t.name) : [],
    addToCurrent: prefs.status === "ok" ? prefs.data.addToCurrentDeck : true,
    curDeck: cur.status === "ok" ? num(cur.data) : null,
    curNotetype: curNt.status === "ok" ? num(curNt.data) : null,
    lastDecks: last.status === "ok" ? record(last.data) : {},
    stickyMemory: stickyCfg.status === "ok" ? stickyRecord(stickyCfg.data) : {},
  };
  // With add-to-current on, the note type is the one last added to the opening deck, else the
  // current one (reference: rslib/src/adding.rs defaults_for_adding, default_notetype_for_deck).
  const deck = data.addToCurrent ? pickDeck(data, data.curNotetype ?? 0) : null;
  if (deck !== null) {
    const r = await api.configGetJson(lastNotetypeKey(deck));
    const ntid = r.status === "ok" ? num(r.data) : null;
    if (ntid !== null && data.notetypes.some((n) => n.id === ntid)) data.curNotetype = ntid;
  }
  return { status: "ok", data };
}

/** A note type's remembered deck if it still exists as a normal deck: core's key, else the older map. */
export function rememberedDeck(
  base: Base,
  notetypeId: NotetypeId,
  lastDeck: number | null = null,
): DeckId | null {
  const exists = (id: number | null | undefined): id is number =>
    id !== null && id !== undefined && base.decks.some((d) => d.id === id);
  if (exists(lastDeck)) return lastDeck;
  const legacy = base.lastDecks[String(notetypeId)];
  return exists(legacy) ? legacy : null;
}

/**
 * The deck a new note goes to (reference behaviour of `addToCur`). `lastDeck` is the type's
 * `_nt_<id>_lastDeck` value when known.
 */
export function pickDeck(
  base: Base,
  notetypeId: NotetypeId,
  lastDeck: number | null = null,
): DeckId | null {
  const remembered = base.addToCurrent ? null : rememberedDeck(base, notetypeId, lastDeck);
  if (remembered !== null) return remembered;
  if (base.curDeck !== null && base.decks.some((d) => d.id === base.curDeck)) return base.curDeck;
  return base.decks[0]?.id ?? null;
}

/** First field with HTML stripped, for the History menu. */
export function plainLabel(html: string, max = 60): string {
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * The deck for a note of `notetypeId`. The same type keeps its deck; on a note type change the
 * deck stays unless add-to-current is off and the new type remembers one (reference:
 * ts/routes/editor/NoteEditor.svelte onNotetypeChange); the first note uses `pickDeck`.
 */
function deckFor(
  base: Base,
  notetypeId: NotetypeId,
  keep: Draft | undefined,
  lastCfg: Result<Value | null> | null,
): DeckId | null {
  const lastDeck = lastCfg?.status === "ok" ? num(lastCfg.data) : null;
  if (keep?.notetype.id === notetypeId) return keep.deckId;
  if (keep) {
    const remembered = base.addToCurrent ? null : rememberedDeck(base, notetypeId, lastDeck);
    return remembered ?? keep.deckId;
  }
  return pickDeck(base, notetypeId, lastDeck);
}

export interface Draft {
  notetype: Notetype;
  note: Note;
  deckId: DeckId | null;
  sticky: boolean[];
  /** After a move to changed fields: the old index of each field (`CarriedFields.source`). */
  movedFrom?: CarriedFields["source"];
}

/** A field of a note type: its stable id (null for old note types), name and pin. */
export interface FieldSlot {
  id: string | null;
  name: string;
  sticky: boolean;
}

/** A field on screen, with its typed HTML. */
export interface FilledField extends FieldSlot {
  value: string;
}

/** What `carryOver` puts in each field of the new layout. */
export interface CarriedFields {
  values: string[];
  sticky: boolean[];
  /** The index in `from` each field was filled from; undefined for a field nothing moved into. */
  source: (number | undefined)[];
}

/**
 * Moves typed text and pins onto another field layout without losing or repeating any text.
 *
 * With `sameType` (one note type, before and after an edit) fields match by id, then by name,
 * then by position when the field count is unchanged. Between two note types ids and positions
 * mean nothing, so they match by name only. A matched field keeps its place even when empty.
 * Then unmatched text goes, with its pin, to the fields still free, in order. What is left is
 * appended to the last unpinned field, as it would repeat in every later note from a pinned one;
 * with every field pinned, to the last one, which is unpinned.
 *
 * Field values are HTML in plain-text fields too (their editor shows the stored source), so
 * appended parts join with `<br>`. A field nothing moved into keeps the pin setting of `to`.
 */
export function carryOver(
  from: readonly FilledField[],
  to: readonly FieldSlot[],
  sameType: boolean,
): CarriedFields {
  const source: (number | undefined)[] = to.map(() => undefined);
  const free = new Set(from.keys());
  const match = (test: (f: FilledField, t: FieldSlot, fi: number, ti: number) => boolean) => {
    to.forEach((t, ti) => {
      if (source[ti] !== undefined) return;
      const fi = from.findIndex((f, k) => free.has(k) && test(f, t, k, ti));
      if (fi < 0) return;
      source[ti] = fi;
      free.delete(fi);
    });
  };
  if (sameType) match((f, t) => f.id !== null && f.id === t.id);
  match((f, t) => f.name === t.name);
  if (sameType && from.length === to.length) match((_f, _t, fi, ti) => fi === ti);
  match((f) => f.value !== "");

  const filled = source.map((i) => (i === undefined ? undefined : from[i]));
  const values = filled.map((f) => f?.value ?? "");
  const sticky = to.map((t, i) => filled[i]?.sticky ?? t.sticky);
  const left = [...free].map((i) => from[i]?.value ?? "").filter((v) => v !== "");
  if (left.length > 0) {
    const unpinned = sticky.lastIndexOf(false);
    const at = unpinned < 0 ? to.length - 1 : unpinned;
    values[at] = [values[at] ?? "", ...left].filter((v) => v !== "").join("<br>");
    sticky[at] = false;
  }
  return { values, sticky, source };
}

const slot = (f: Notetype["fields"][number]): FieldSlot => ({
  id: f.config.id ?? null,
  name: f.name,
  sticky: f.config.sticky,
});

/** `draft` on its note type as it is now; deck and tags stay. */
function onLayout(draft: Draft, notetype: Notetype): Draft {
  const { values, sticky, source } = carryOver(
    draft.notetype.fields.map((f, i) => ({
      ...slot(f),
      value: draft.note.fields[i] ?? "",
      sticky: draft.sticky[i] ?? false,
    })),
    notetype.fields.map(slot),
    true,
  );
  return {
    ...draft,
    notetype,
    note: { ...draft.note, fields: values },
    sticky,
    movedFrom: source,
  };
}

export function useAddNote(api: AddApi) {
  const [base, reloadBase] = useAsync(() => loadBase(api), true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<AppError | null>(null);
  const [check, setCheck] = useState<NoteFieldsState>("empty");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [adding, setAdding] = useState(false);
  /** Counts the times the draft moved to a changed field layout. */
  const [layoutRevision, setLayoutRevision] = useState(0);
  const checkSeq = useRef(0);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stickyMemory = useRef<Record<string, StickyMemory>>({});
  /** The draft on screen, for code that runs after a wait. */
  const latestDraft = useRef(draft);
  useLayoutEffect(() => {
    latestDraft.current = draft;
  }, [draft]);

  /** Starts a blank note of `notetypeId` with its remembered pins, keeping tags and deck of `keep`. */
  const start = async (notetypeId: NotetypeId, keep?: Draft) => {
    if (base.state !== "ok") return;
    // Only a fresh note type with add-to-current off needs its remembered deck.
    const wantsLastDeck = keep?.notetype.id !== notetypeId && !base.data.addToCurrent;
    const [nt, note, lastCfg] = await Promise.all([
      api.notetypesGet(notetypeId),
      api.notesNew(notetypeId),
      wantsLastDeck ? api.configGetJson(lastDeckKey(notetypeId)) : Promise.resolve(null),
    ]);
    if (nt.status === "error" || note.status === "error" || !nt.data) {
      setDraftError(
        nt.status === "error"
          ? nt.error
          : note.status === "error"
            ? note.error
            : { kind: "NotFound", message: "note type" },
      );
      return;
    }
    const key = String(notetypeId);
    const saved = stickyMemory.current[key] ?? base.data.stickyMemory[key];
    const pins = nt.data.fields.map((f) => savedPin(saved, f.name));
    const sticky = nt.data.fields.map((f, i) => pins[i]?.sticky ?? f.config.sticky);
    const fields = note.data.fields.map((f, i) => (sticky[i] ? (pins[i]?.value ?? f) : f));
    const tags = keep ? keep.note.tags : note.data.tags;
    const next: Draft = {
      notetype: nt.data,
      note: { ...note.data, fields, tags },
      deckId: deckFor(base.data, notetypeId, keep, lastCfg),
      sticky,
    };
    setDraftError(null);
    setDraft(next);
    runCheck(next.note, 0);
  };

  /** Debounced `notes_fields_check`; stale answers are dropped. */
  const runCheck = (note: Note, delay = 300) => {
    if (checkTimer.current !== null) clearTimeout(checkTimer.current);
    const id = ++checkSeq.current;
    checkTimer.current = setTimeout(() => {
      void api.notesFieldsCheck(note).then((r) => {
        if (id === checkSeq.current && r.status === "ok") setCheck(r.data);
      });
    }, delay);
  };

  // The first field may be another one now, so the warnings are checked again.
  useEffect(() => {
    if (layoutRevision > 0 && draft) runCheck(draft.note, 0);
    // Only when the layout changed: edits run the check themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutRevision]);

  /**
   * Re-reads the draft's note type and moves the draft to its fields. The draft is taken when the
   * answer is in, so text typed meanwhile is kept. False when it can't be read or the draft is of
   * another note type by then: nothing changes.
   */
  const reloadLayout = async (id: NotetypeId): Promise<boolean> => {
    const r = await api.notetypesGet(id).catch(() => null);
    const cur = latestDraft.current;
    if (r?.status !== "ok" || !r.data || cur?.notetype.id !== id) return false;
    const moved = onLayout(cur, r.data);
    setDraft(moved);
    remember(moved);
    setLayoutRevision((n) => n + 1);
    return true;
  };

  const setFields = (fields: string[]) => {
    if (!draft) return;
    const note = { ...draft.note, fields };
    setDraft({ ...draft, note });
    runCheck(note);
  };
  const setTags = (tags: string[]) => {
    if (draft) setDraft({ ...draft, note: { ...draft.note, tags } });
  };
  const setDeck = (deckId: DeckId) => {
    if (draft) setDraft({ ...draft, deckId });
  };
  /** Pins and values survive restarts (A-Q25): written to config whenever they can change. */
  const remember = (d: Draft) => {
    if (base.state !== "ok") return;
    const all = { ...base.data.stickyMemory, ...stickyMemory.current };
    all[String(d.notetype.id)] = {
      names: d.notetype.fields.map((f) => f.name),
      sticky: d.sticky,
      values: d.note.fields.map((f, i) => (d.sticky[i] ? f : "")),
    };
    stickyMemory.current = all;
    void api.configSetJson(STICKY_KEY, all as unknown as Value);
  };
  const setSticky = (i: number, v: boolean) => {
    if (!draft) return;
    const next = { ...draft, sticky: draft.sticky.map((x, j) => (j === i ? v : x)) };
    setDraft(next);
    remember(next);
  };

  /**
   * Adds the note; on success starts the next one (sticky fields kept) and returns its id. When
   * core refuses it because the note type's fields changed (Conflict), nothing was added and the
   * draft is now on the new fields: `"layoutChanged"`, for the user to check and add again.
   */
  const add = async (): Promise<Result<NoteId> | "layoutChanged" | null> => {
    if (draft?.deckId == null || adding) return null;
    setAdding(true);
    const r = await api.notesAdd(
      draft.note,
      draft.deckId,
      draft.notetype.fields.map((f) => f.name),
    );
    const layoutChanged =
      r.status === "error" &&
      r.error.kind === "Conflict" &&
      (await reloadLayout(draft.notetype.id));
    setAdding(false);
    if (layoutChanged) return "layoutChanged";
    if (r.status === "error") return r;
    const id = r.data.output;
    setHistory((h) =>
      [{ id, label: plainLabel(draft.note.fields[0] ?? "") }, ...h].slice(0, HISTORY_LIMIT),
    );
    // Core's notes_add records the type's last deck and the deck's last note type.
    remember(draft);
    await start(draft.notetype.id, draft);
    return { status: "ok", data: id };
  };

  return {
    base,
    reloadBase,
    draft,
    draftError,
    check,
    history,
    adding,
    layoutRevision,
    start,
    setFields,
    setTags,
    setDeck,
    setSticky,
    add,
  };
}

export type AddController = ReturnType<typeof useAddNote>;
