/**
 * Add window state (P11.07, DESIGN_SYSTEM §5.4). Everything is saved and checked by core:
 * `notes_new` gives the empty note, `notes_fields_check` the warnings, `notes_add` adds it.
 */
import { useRef, useState } from "react";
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

/** Config keys: the reference collection's current deck / note type, and our per-type deck memory. */
export const CUR_DECK_KEY = "curDeck";
export const CUR_NOTETYPE_KEY = "curModel";
export const LAST_DECKS_KEY = "athenaAddDecks";
/** Per note type: which fields are pinned and their values, kept across restarts (A-Q25). */
export const STICKY_KEY = "athenaAddSticky";

export interface StickyMemory {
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
  curNotetype: NotetypeId | null;
  lastDecks: Record<string, number>;
  stickyMemory: Record<string, StickyMemory>;
}

function stickyRecord(v: Value | null): Record<string, StickyMemory> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, StickyMemory> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { sticky, values } = x as Record<string, Value>;
    if (
      Array.isArray(sticky) &&
      Array.isArray(values) &&
      sticky.every((b) => typeof b === "boolean") &&
      values.every((b) => typeof b === "string")
    ) {
      out[k] = { sticky, values };
    }
  }
  return out;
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
  return {
    status: "ok",
    data: {
      notetypes: nts.data,
      decks: decks.data.filter((d) => "normal" in d.kind),
      tags: tags.status === "ok" ? tags.data.map((t) => t.name) : [],
      addToCurrent: prefs.status === "ok" ? prefs.data.addToCurrentDeck : true,
      curDeck: cur.status === "ok" ? num(cur.data) : null,
      curNotetype: curNt.status === "ok" ? num(curNt.data) : null,
      lastDecks: last.status === "ok" ? record(last.data) : {},
      stickyMemory: stickyCfg.status === "ok" ? stickyRecord(stickyCfg.data) : {},
    },
  };
}

/** The deck a new note goes to (reference behaviour of `addToCur`). */
export function pickDeck(base: Base, notetypeId: NotetypeId): DeckId | null {
  const exists = (id: number | null | undefined): id is number =>
    id !== null && id !== undefined && base.decks.some((d) => d.id === id);
  const remembered = base.lastDecks[String(notetypeId)];
  if (!base.addToCurrent && exists(remembered)) return remembered;
  if (exists(base.curDeck)) return base.curDeck;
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

export interface Draft {
  notetype: Notetype;
  note: Note;
  deckId: DeckId | null;
  sticky: boolean[];
}

export function useAddNote(api: AddApi) {
  const [base, reloadBase] = useAsync(() => loadBase(api), true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<AppError | null>(null);
  const [check, setCheck] = useState<NoteFieldsState>("empty");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [adding, setAdding] = useState(false);
  const checkSeq = useRef(0);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Decks remembered during this session (on top of the loaded config). */
  const lastDecksAdded = useRef<Record<string, number>>({});
  const stickyMemory = useRef<Record<string, StickyMemory>>({});

  /** Starts a blank note of `notetypeId`, keeping sticky field values from `keep`. */
  const start = async (notetypeId: NotetypeId, keep?: Draft) => {
    if (base.state !== "ok") return;
    const [nt, note] = await Promise.all([api.notetypesGet(notetypeId), api.notesNew(notetypeId)]);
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
    const same = keep?.notetype.id === notetypeId ? keep : undefined;
    const n = nt.data.fields.length;
    const key = String(notetypeId);
    const saved = stickyMemory.current[key] ?? base.data.stickyMemory[key];
    const remembered = saved?.sticky.length === n ? saved : undefined;
    const sticky = same
      ? same.sticky
      : (remembered?.sticky ?? nt.data.fields.map((f) => f.config.sticky));
    const fields = note.data.fields.map((f, i) =>
      same
        ? sticky[i]
          ? (same.note.fields[i] ?? f)
          : f
        : sticky[i] && remembered
          ? (remembered.values[i] ?? f)
          : f,
    );
    const tags = keep ? keep.note.tags : note.data.tags;
    const next: Draft = {
      notetype: nt.data,
      note: { ...note.data, fields, tags },
      deckId: same
        ? same.deckId
        : pickDeck(
            { ...base.data, lastDecks: { ...base.data.lastDecks, ...lastDecksAdded.current } },
            notetypeId,
          ),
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

  /** Adds the note; on success starts the next one (sticky fields kept) and returns its id. */
  const add = async (): Promise<Result<NoteId> | null> => {
    if (draft?.deckId == null || adding) return null;
    setAdding(true);
    const r = await api.notesAdd(draft.note, draft.deckId);
    setAdding(false);
    if (r.status === "error") return r;
    const id = r.data.output;
    setHistory((h) =>
      [{ id, label: plainLabel(draft.note.fields[0] ?? "") }, ...h].slice(0, HISTORY_LIMIT),
    );
    // Remember the deck for this note type (used when "add to current deck" is off).
    if (base.state === "ok") {
      const lastDecks = {
        ...base.data.lastDecks,
        ...lastDecksAdded.current,
        [String(draft.notetype.id)]: draft.deckId,
      };
      lastDecksAdded.current = lastDecks;
      void api.configSetJson(LAST_DECKS_KEY, lastDecks);
    }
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
    start,
    setFields,
    setTags,
    setDeck,
    setSticky,
    add,
  };
}

export type AddController = ReturnType<typeof useAddNote>;
