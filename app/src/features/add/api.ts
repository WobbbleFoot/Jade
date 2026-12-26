/**
 * Add window state (P11.07, DESIGN_SYSTEM §5.4). Everything is saved and checked by core:
 * `notes_new` gives the empty note, `notes_fields_check` the warnings, `notes_add` adds it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type AddDraft,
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
  type OpOutput,
  type Value,
} from "../../ipc/bindings";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { toast } from "../../design/primitives/toast-store";
import { onWindowTarget } from "../../platform/windows";
import { isOcclusionNotetype } from "../editor/occlusion/host";
import { withTypedTags } from "../editor/tags";
import { type Result, useAsync } from "../maintenance/api";
import { STRINGS } from "./strings";

export type AddApi = Pick<
  typeof commands,
  | "notetypesNames"
  | "notetypesGet"
  | "decksGetAll"
  | "notesNew"
  | "notesGet"
  | "notesUpdate"
  | "notesDefaultsForAdding"
  | "notesAdd"
  | "notesFieldsCheck"
  | "renderNotePreview"
  | "tagsAll"
  | "configGetJson"
  | "configSetJson"
  | "configGetPreferences"
  | "collectionUndo"
  | "mediaAddFile"
  | "windowsTarget"
  | "notesDraftLoad"
  | "notesDraftSave"
  | "notesDraftClear"
>;

export const defaultApi: AddApi = commands;

/** Config keys: the reference collection's current deck / note type. */
export const CUR_DECK_KEY = "curDeck";
export const CUR_NOTETYPE_KEY = "curModel";
/** How long after a composition ends its text is surely in the draft. */
const COMPOSED_MS = 50;
/** The Default deck: where notes go when the current deck is filtered or gone (core's rule too). */
const DEFAULT_DECK: DeckId = 1;
/** Per note type: the deck its notes were last added to (core writes it on every add). */
export const lastDeckKey = (notetypeId: NotetypeId) => `_nt_${notetypeId}_lastDeck`;
/** Per deck: the note type last added to it (core writes it on every add). */
export const lastNotetypeKey = (deckId: DeckId) => `_deck_${deckId}_lastNotetype`;
/** Jade's older per-type deck map; read as a fallback for types core has no key for, never written. */
export const LAST_DECKS_KEY = "athenaAddDecks";
/** Per note type: which fields are pinned and their values, kept across restarts (A-Q25). */
export const STICKY_KEY = "athenaAddSticky";

/**
 * One note type's pins, matched to its fields by `ids` or `names`: names and order can change
 * (sync, editing). Entries saved before `names` existed go by position (see `start`).
 */
export interface StickyMemory {
  ids?: (string | null)[];
  names?: string[];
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
  /**
   * The deck for new notes: the current one, or the one suggested for this window; core's choice
   * while that one is filtered.
   */
  curDeck: DeckId | null;
  /** The deck the window was opened for ("Add Cards" on a deck), if it is one notes can go to. */
  target: DeckId | null;
  /** The note type the window opens with (the opening deck's last one, see `loadBase`). */
  curNotetype: NotetypeId | null;
  /** The older `athenaAddDecks` map (read-only fallback). */
  lastDecks: Record<string, number>;
  stickyMemory: Record<string, StickyMemory>;
}

const strings = (v: Value | undefined): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

function stickyRecord(v: Value | null): Record<string, StickyMemory> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, StickyMemory> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { ids, names, sticky, values } = x as Record<string, Value>;
    if (strings(values) && Array.isArray(sticky) && sticky.every((b) => typeof b === "boolean")) {
      out[k] = { sticky, values };
      if (strings(names)) out[k].names = names;
      if (Array.isArray(ids)) out[k].ids = ids.map((id) => (typeof id === "string" ? id : null));
    }
  }
  return out;
}

/**
 * What is saved for `field`, one of `fields`: by its id, else by its name unless the pin of that
 * name belongs to another field by id (one that was renamed). Undefined when nothing is saved.
 */
function savedPin(
  saved: StickyMemory | undefined,
  field: FieldSlot,
  fields: readonly FieldSlot[],
): { sticky: boolean | undefined; value: string | undefined } | undefined {
  const byId = field.id === null ? -1 : (saved?.ids?.indexOf(field.id) ?? -1);
  const taken = (id: string | null | undefined) => id != null && fields.some((f) => f.id === id);
  const i =
    byId >= 0
      ? byId
      : (saved?.names?.findIndex((n, k) => n === field.name && !taken(saved.ids?.[k])) ?? -1);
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
  const [nts, decks, tags, prefs, cur, curNt, last, stickyCfg, opened] = await Promise.all([
    api.notetypesNames(),
    api.decksGetAll(),
    api.tagsAll(),
    api.configGetPreferences(),
    api.configGetJson(CUR_DECK_KEY),
    api.configGetJson(CUR_NOTETYPE_KEY),
    api.configGetJson(LAST_DECKS_KEY),
    api.configGetJson(STICKY_KEY),
    api.windowsTarget(),
  ]);
  if (nts.status === "error") return nts;
  if (decks.status === "error") return decks;
  const normal = decks.data.filter((d) => "normal" in d.kind);
  const asked = opened.status === "ok" ? opened.data : null;
  const forDeck = normal.find((d) => d.id === asked?.deck)?.id ?? null;
  const data: Base = {
    notetypes: nts.data,
    decks: normal,
    tags: tags.status === "ok" ? tags.data.map((t) => t.name) : [],
    addToCurrent: prefs.status === "ok" ? prefs.data.addToCurrentDeck : true,
    // A deck only suggested (a plain Add on its page) stands in for the current one, as in the reference,
    // where opening a deck makes it current.
    curDeck: (asked?.suggested ? forDeck : null) ?? (cur.status === "ok" ? num(cur.data) : null),
    target: asked?.suggested ? null : forDeck,
    curNotetype: curNt.status === "ok" ? num(curNt.data) : null,
    lastDecks: last.status === "ok" ? record(last.data) : {},
    stickyMemory: stickyCfg.status === "ok" ? stickyRecord(stickyCfg.data) : {},
  };
  // A filtered current deck (a Custom Study session) takes no notes: core picks the deck. No home
  // deck to pass: this window doesn't know the card being studied, so that is usually Default.
  if (!data.decks.some((d) => d.id === data.curDeck)) {
    const r = await api.notesDefaultsForAdding(null);
    if (r.status === "ok") data.curDeck = r.data.deckId;
  }
  // With a deck named, or add-to-current on, the note type is the one last added to the opening
  // deck, else the current one (reference: rslib/src/adding.rs defaults_for_adding,
  // default_notetype_for_deck).
  const deck = data.target ?? (data.addToCurrent ? pickDeck(data, data.curNotetype ?? 0) : null);
  if (deck !== null) {
    const r = await api.configGetJson(lastNotetypeKey(deck));
    const ntid = r.status === "ok" ? num(r.data) : null;
    if (ntid !== null && data.notetypes.some((n) => n.id === ntid)) data.curNotetype = ntid;
  }
  return { status: "ok", data };
}

/** A note type's remembered deck if it still exists as a normal deck: core's key, else the older map. */
export function rememberedDeck(
  base: Omit<Base, "target">,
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
 * The deck a new note goes to when none was named (reference behaviour of `addToCur`). `lastDeck`
 * is the type's `_nt_<id>_lastDeck` value when known.
 */
export function pickDeck(
  base: Omit<Base, "target">,
  notetypeId: NotetypeId,
  lastDeck: number | null = null,
): DeckId | null {
  const remembered = base.addToCurrent ? null : rememberedDeck(base, notetypeId, lastDeck);
  if (remembered !== null) return remembered;
  if (base.curDeck !== null && base.decks.some((d) => d.id === base.curDeck)) return base.curDeck;
  return base.decks.some((d) => d.id === DEFAULT_DECK) ? DEFAULT_DECK : null;
}

/** The search for notes of a type whose first field is `firstField` (core's writer: `dupe:`). */
export const duplicatesSearch = (notetypeId: NotetypeId, firstField: string): string =>
  `"dupe:${String(notetypeId)},${firstField.replace(/[\\"]/g, "\\$&")}"`;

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
 * ts/routes/editor/NoteEditor.svelte onNotetypeChange); the first note goes to the deck the
 * window was opened for, else uses `pickDeck`.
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
  return base.target ?? pickDeck(base, notetypeId, lastDeck);
}

export interface Draft {
  notetype: Notetype;
  note: Note;
  deckId: DeckId | null;
  sticky: boolean[];
  /** The text each field was pre-filled with ("" for none): what the user did not type here. */
  started: string[];
  /** After a move to changed fields: the old index of each field (`CarriedFields.source`). */
  movedFrom?: CarriedFields["source"];
}

/** The user typed something in the note: pins' own text and tags kept for the next note don't count. */
export const typed = (draft: Draft): boolean =>
  draft.note.fields.some((text, i) => text !== (draft.started[i] ?? ""));

/**
 * What was typed in a field since its note was sent: the text after the sent one, or the whole
 * field when that text itself was changed. Null when nothing was.
 */
const typedSince = (sent: string, now: string): string | null =>
  now === sent ? null : now.startsWith(sent) ? now.slice(sent.length) : now;

/** `next`, the draft after `sent`, with what was typed on screen (`now`) while `sent` was added. */
function withTypedSince(next: Draft, sent: Draft, now: Draft): Draft {
  const fields = next.notetype.fields.map((f, i) => {
    const own = next.note.fields[i] ?? "";
    const at = sent.notetype.fields.findIndex((x) => x.name === f.name);
    const text = now.note.fields[at] ?? "";
    // A pinned field starts with its text, so it goes on from there.
    if (next.sticky[i] && own === sent.note.fields[at]) return text;
    return typedSince(sent.note.fields[at] ?? "", text) ?? own;
  });
  return { ...next, note: { ...next.note, fields } };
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

const filledFields = (draft: Draft): FilledField[] =>
  draft.notetype.fields.map((f, i) => ({
    ...slot(f),
    value: draft.note.fields[i] ?? "",
    sticky: draft.sticky[i] ?? false,
  }));

/**
 * The typed text of `draft` on the fields `to` of another note type (reference: NoteEditor.svelte
 * loadNote, copyFromNote). Text the draft started with was not typed for this note, so it stays
 * behind. A field of the same name takes a text; the others go to the free unpinned fields in
 * order, and what is left is appended to the last unpinned field. `to` keeps its pins and their
 * text; only when every field is pinned does the last one take what is left, and lose its pin.
 */
function toOtherType(draft: Draft, to: readonly FilledField[]) {
  const left = filledFields(draft).filter((f, i) => f.value !== "" && f.value !== draft.started[i]);
  const moved = to.map((t) => {
    const i = left.findIndex((f) => f.name === t.name);
    return i < 0 ? undefined : left.splice(i, 1)[0]?.value;
  });
  const sticky = to.map((t) => t.sticky);
  sticky.forEach((pinned, i) => {
    if (!pinned) moved[i] ??= left.shift()?.value;
  });
  if (left.length > 0) {
    const unpinned = sticky.lastIndexOf(false);
    const at = unpinned < 0 ? to.length - 1 : unpinned;
    const parts = [moved[at], ...left.map((f) => f.value)];
    moved[at] = parts.filter((v) => v !== undefined).join("<br>");
    sticky[at] = false;
  }
  return {
    fields: to.map((t, i) => moved[i] ?? t.value),
    sticky,
    // Moved text is typed text, whatever the field would have shown.
    started: to.map((t, i) => (moved[i] === undefined ? t.value : "")),
  };
}

/**
 * `blank`, a new note, with the text of a draft kept from an earlier Add (`kept.ts`). Its note type
 * may have changed or be another one by now: the text then moves as at a change of note type.
 */
function withKept(blank: Draft, kept: AddDraft, base: Base): Draft {
  const names = blank.notetype.fields.map((f) => f.name);
  const same = kept.notetypeId === blank.notetype.id;
  const fits =
    names.length === kept.fields.length && names.every((n, i) => n === kept.fieldNames[i]);
  const from = kept.fields.map((value, i) => ({
    id: null,
    name: kept.fieldNames[i] ?? "",
    sticky: false,
    value,
  }));
  const values = fits ? kept.fields : carryOver(from, blank.notetype.fields.map(slot), same).values;
  // A field without text keeps its pinned one: that was saved at once, the draft a moment later.
  const fields = blank.note.fields.map((own, i) => (values[i] === "" ? own : (values[i] ?? own)));
  const exists = (id: DeckId | null) => base.decks.some((d) => d.id === id);
  return {
    ...blank,
    note: { ...blank.note, fields, tags: kept.tags },
    deckId: base.target ?? (exists(kept.deckId) ? kept.deckId : blank.deckId),
  };
}

/** The note types a kept draft can go on, best first: its own, one of its name, then `rest`. */
const typesFor = (
  kept: AddDraft,
  types: readonly NotetypeNameIdUse[],
  usual: NotetypeNameIdUse,
) => [
  ...new Set([
    ...types.filter((n) => n.id === kept.notetypeId && n.name === kept.notetypeName),
    ...types.filter((n) => n.name === kept.notetypeName),
    ...types.filter((n) => n.id === kept.notetypeId),
    usual,
    ...types,
  ]),
];

/** The next note on the fields of `sent`, without asking core: pinned text stays. */
function blankAfter(sent: Draft): Draft {
  const fields = sent.note.fields.map((text, i) => (sent.sticky[i] ? text : ""));
  // Core gives a note without a guid a new one as it adds it.
  return { ...sent, note: { ...sent.note, id: 0, guid: "", fields }, started: fields };
}

/** A call that threw, as the error result the callers already handle. */
const thrown = (e: unknown): { status: "error"; error: AppError } => ({
  status: "error",
  error: { kind: "Internal", message: String(e) },
});

const idsAndNames = ({ fields }: Notetype) => ({
  ids: fields.map((f) => f.config.id ?? null),
  names: fields.map((f) => f.name),
});

/** `draft` on its note type as it is now; deck and tags stay. */
function onLayout(draft: Draft, notetype: Notetype): Draft {
  const { values, sticky, source } = carryOver(
    filledFields(draft),
    notetype.fields.map(slot),
    true,
  );
  return {
    ...draft,
    notetype,
    note: { ...draft.note, fields: values },
    sticky,
    started: source.map((i) => (i === undefined ? "" : (draft.started[i] ?? ""))),
    movedFrom: source,
  };
}

export function useAddNote(api: AddApi) {
  const [base, reloadBase, , refreshBase] = useAsync(() => loadBase(api), false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<AppError | null>(null);
  const [check, setCheck] = useState<NoteFieldsState>("empty");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [adding, setAdding] = useState(false);
  /** Counts the times the draft moved to a changed field layout. */
  const [layoutRevision, setLayoutRevision] = useState(0);
  const checkSeq = useRef(0);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A closed window sends no check any more and takes no answer.
  useEffect(
    () => () => {
      if (checkTimer.current !== null) clearTimeout(checkTimer.current);
      checkSeq.current++;
    },
    [],
  );
  const stickyMemory = useRef<Record<string, StickyMemory>>({});
  /** An input method is composing text (Japanese, Chinese, dead keys). */
  const composing = useRef(false);
  useEffect(() => {
    const on = () => {
      composing.current = true;
    };
    const off = () => {
      composing.current = false;
    };
    window.addEventListener("compositionstart", on, true);
    window.addEventListener("compositionend", off, true);
    return () => {
      window.removeEventListener("compositionstart", on, true);
      window.removeEventListener("compositionend", off, true);
    };
  }, []);
  /**
   * Waits until no text is being composed: a field replaced under it would lose or split it. Then
   * a moment more, for the field editor to take the text over (ProseMirror: 20 ms after the end).
   */
  const composed = async () => {
    while (composing.current) {
      await new Promise((resolve) => {
        window.addEventListener("compositionend", resolve, { once: true });
      });
      await new Promise((resolve) => setTimeout(resolve, COMPOSED_MS));
    }
  };
  /** Counts starts, picks and adds: an answer for an older one is dropped. */
  const startRun = useRef(0);
  /** From sending a note until it is refused or the next one is on screen: no note type pick. */
  const sending = useRef(false);
  /** A draft an earlier Add left, until it is on screen (`open`). */
  const toShow = useRef<AddDraft | null>(null);
  /** The draft on screen, for code that runs after a wait. */
  const latestDraft = useRef(draft);
  useLayoutEffect(() => {
    latestDraft.current = draft;
  }, [draft]);

  // The window can be opened again, for another deck, at any time: everything is read again then,
  // as that deck may be newer than this window. It listens first, so it misses no deck.
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    const reread = async () => {
      const r = await refreshBase();
      if (r.status === "error") toast.show({ title: STRINGS.loadFailed, kind: "error" });
    };
    onWindowTarget(() => void reread())
      .then(
        (off) => {
          if (gone) off();
          else stop = off;
        },
        (error: unknown) => {
          console.error("could not listen for the deck Add is opened for", error);
        },
      )
      .then(() => (gone ? undefined : reloadBase()))
      .catch(() => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  }, [reloadBase, refreshBase]);

  /**
   * Starts a note of `notetypeId` with its remembered pins, keeping tags and deck of `keep`, and
   * its text too when it is of another note type; `typedTag` joins the tags. After an add `keep` is
   * the note that was sent: what was typed since goes along. Nothing changes if `drop` says so once
   * it has loaded, or when it can't be read: then the error is returned.
   */
  const start = async (
    notetypeId: NotetypeId,
    keep?: Draft,
    drop?: () => boolean,
    typedTag = "",
    kept?: AddDraft | null,
  ): Promise<AppError | null> => {
    if (base.state !== "ok") return null;
    const run = ++startRun.current;
    // Only a fresh note type with add-to-current off needs its remembered deck.
    const wantsLastDeck = keep?.notetype.id !== notetypeId && !base.data.addToCurrent;
    const [nt, note, lastCfg] = await Promise.all([
      api.notetypesGet(notetypeId).catch(thrown),
      api.notesNew(notetypeId).catch(thrown),
      wantsLastDeck ? api.configGetJson(lastDeckKey(notetypeId)).catch(thrown) : null,
    ]);
    // The next note after an add takes the place of fields the user may be typing in.
    if (keep?.notetype.id === notetypeId) await composed();
    // A newer start, pick or add came first.
    if (run !== startRun.current || drop?.()) return null;
    if (nt.status === "error" || note.status === "error" || !nt.data) {
      return nt.status === "error"
        ? nt.error
        : note.status === "error"
          ? note.error
          : { kind: "NotFound", message: "note type" };
    }
    // An image occlusion note shows no text of its own: a kept draft would be out of sight.
    if (kept && isOcclusionNotetype(nt.data)) return { kind: "InvalidInput", message: "occlusion" };
    const slots = nt.data.fields.map(slot);
    const key = String(notetypeId);
    let saved = stickyMemory.current[key] ?? base.data.stickyMemory[key];
    if (saved && !saved.names && saved.sticky.length === slots.length) {
      // Saved without names: restored by position this once, then by id and name (A-Q25).
      saved = { ...saved, ...idsAndNames(nt.data) };
      savePins(notetypeId, saved);
    }
    const own = slots.map((f, i) => {
      const pin = savedPin(saved, f, slots);
      const sticky = pin?.sticky ?? f.sticky;
      const blank = note.data.fields[i] ?? "";
      return { ...f, sticky, value: sticky ? (pin?.value ?? blank) : blank };
    });
    const values = own.map((f) => f.value);
    // As it is now, not when this load began: the user may have typed, or set tags or the deck.
    const from = keep && (latestDraft.current ?? keep);
    const { fields, sticky, started } =
      from && from.notetype.id !== notetypeId
        ? toOtherType(from, own)
        : { fields: values, sticky: own.map((f) => f.sticky), started: values };
    // A blank note that starts again keeps its tags too: often they are for a whole sitting.
    const tags = withTypedTags(
      (latestDraft.current ?? keep)?.note.tags ?? note.data.tags,
      typedTag,
    );
    const next: Draft = {
      notetype: nt.data,
      note: { ...note.data, fields, tags },
      // A deck chosen while this loaded wins over the one the note type remembers.
      deckId:
        from && from.deckId !== keep.deckId
          ? from.deckId
          : deckFor(base.data, notetypeId, from, lastCfg),
      sticky,
      started,
    };
    setDraftError(null);
    const shown = kept
      ? withKept(next, kept, base.data)
      : keep && from?.notetype.id === notetypeId
        ? withTypedSince(next, keep, from)
        : next;
    setDraft(shown);
    if (kept) toShow.current = null;
    runCheck(shown.note, 0);
    return null;
  };

  /**
   * No note could be started, so the window says that instead. Only for a draft with nothing to
   * lose (added, or nothing typed): it goes, so there is never typed text behind the error.
   */
  const showDraftError = (error: AppError) => {
    setDraft(null);
    setDraftError(error);
  };

  /**
   * The base data was read: the window was opened, opened again, or tried again. With nothing
   * typed, a note starts with the defaults. A typed one stays, and so does one with work that isn't
   * in the draft yet (`pending`: an occlusion image, an open formula or recording). It only moves
   * to the deck that was named, or to the default one if its own can't take notes any more.
   * `kept`, a draft an earlier Add left, is shown instead of a blank note.
   */
  const open = async (pending: () => boolean, kept?: AddDraft | null) => {
    if (kept) toShow.current = kept;
    if (base.state !== "ok") return;
    const { target, notetypes, curNotetype } = base.data;
    if (target !== null) setDraft((d) => d && { ...d, deckId: target });
    const keeps = () => {
      const cur = latestDraft.current;
      return cur !== null && (typed(cur) || pending());
    };
    if (keeps()) {
      setDraft((d) =>
        d && !base.data.decks.some((deck) => deck.id === d.deckId)
          ? { ...d, deckId: pickDeck(base.data, d.notetype.id) }
          : d,
      );
      return;
    }
    const usual = notetypes.find((n) => n.id === curNotetype) ?? notetypes[0];
    if (!usual) return;
    const shown = toShow.current;
    let error: AppError | null = null;
    for (const type of shown ? typesFor(shown, notetypes, usual) : [usual]) {
      error = await start(type.id, undefined, keeps, "", shown);
      if (!error) break;
    }
    if (error) showDraftError(error);
  };

  /**
   * The user picked a note type. The last pick wins; picking the one on screen stays on it. One
   * that can't be read changes nothing: the draft stays, and `onFailed` says so.
   */
  const pickNotetype = (id: NotetypeId, onFailed: () => void) => {
    if (!draft || sending.current) return;
    if (id === draft.notetype.id) startRun.current++;
    else
      void start(id, draft).then((error) => {
        if (error) onFailed();
      });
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
    // On the draft as it is by then: leaving the tag field can commit a tag as the next note starts.
    setDraft((d) => d && { ...d, note: { ...d.note, tags } });
  };
  const setDeck = (deckId: DeckId) => {
    if (draft) setDraft({ ...draft, deckId });
  };
  const savePins = (id: NotetypeId, pins: StickyMemory) => {
    if (base.state !== "ok") return;
    const all = { ...base.data.stickyMemory, ...stickyMemory.current, [String(id)]: pins };
    stickyMemory.current = all;
    // Not undoable: Undo after an add is for the note. A failed save is dropped: the pins stay in
    // this window, and the next save writes them all.
    void api.configSetJson(STICKY_KEY, all as unknown as Value, false).catch(() => undefined);
  };
  /** Pins and values survive restarts (A-Q25): written to config whenever they can change. */
  const remember = (d: Draft) => {
    savePins(d.notetype.id, {
      ...idsAndNames(d.notetype),
      sticky: d.sticky,
      values: d.note.fields.map((f, i) => (d.sticky[i] ? f : "")),
    });
  };
  const setSticky = (i: number, v: boolean) => {
    if (!draft) return;
    const next = { ...draft, sticky: draft.sticky.map((x, j) => (j === i ? v : x)) };
    setDraft(next);
    remember(next);
  };

  /**
   * Adds the note, `typedTag` (the tag still being typed) included; on success starts the next one
   * (sticky fields and tags kept) and returns its output. When core refuses it because the note
   * type's fields changed (Conflict), nothing was added and the draft is now on the new fields:
   * `"layoutChanged"`, for the user to check and add again. `onStored` runs as soon as core has the
   * note, whether or not the next one can be read.
   */
  const add = async (
    typedTag = "",
    onStored?: () => void,
  ): Promise<Result<OpOutput<NoteId>> | "layoutChanged" | null> => {
    if (draft?.deckId == null || adding) return null;
    setAdding(true);
    sending.current = true;
    startRun.current++;
    try {
      const names = draft.notetype.fields.map((f) => f.name);
      const tags = withTypedTags(draft.note.tags, typedTag);
      const r = await api.notesAdd({ ...draft.note, tags }, draft.deckId, names).catch(thrown);
      if (r.status === "error") {
        sending.current = false;
        const moved =
          r.error.kind === "Conflict" &&
          !isForAnotherCollection(r.error) &&
          (await reloadLayout(draft.notetype.id));
        return moved ? "layoutChanged" : r;
      }
      onStored?.();
      const id = r.data.output;
      setHistory((h) =>
        [{ id, label: plainLabel(draft.note.fields[0] ?? "") }, ...h].slice(0, HISTORY_LIMIT),
      );
      // Core's notes_add records the type's last deck and the deck's last note type.
      remember(draft);
      // Stored: when the next note can't load, the window says so and this add still succeeded.
      const error = await start(draft.notetype.id, draft, undefined, typedTag);
      if (error) {
        // Only what was typed since is still to be added: that stays, on the fields it is in.
        const now = latestDraft.current;
        const blank = blankAfter(draft);
        const next = now && withTypedSince(blank, draft, now);
        const tags = withTypedTags(now?.note.tags ?? [], typedTag);
        if (next && typed(next)) setDraft({ ...next, note: { ...next.note, tags } });
        else showDraftError(error);
      }
      return r;
    } finally {
      // Not before the next note: the added text is still on screen, and could be added twice.
      sending.current = false;
      setAdding(false);
    }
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
    open,
    pickNotetype,
    setFields,
    setTags,
    setDeck,
    setSticky,
    add,
  };
}

export type AddController = ReturnType<typeof useAddNote>;
