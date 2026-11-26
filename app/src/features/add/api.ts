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
/** Sticky pins and their values per note type, so they survive a restart (A-Q25). */
export const STICKY_KEY = "athenaAddSticky";

/** What is remembered for one note type: which fields are pinned and what they held. */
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
  sticky: Record<string, StickyMemory>;
}

const num = (v: Value | null): number | null => (typeof v === "number" ? v : null);

function record(v: Value | null): Record<string, number> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === "number") out[k] = x;
  return out;
}

/** Parses the stored sticky memory, dropping anything malformed. */
export function stickyMemory(v: Value | null): Record<string, StickyMemory> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: Record<string, StickyMemory> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) continue;
    const { sticky, values } = x as { sticky?: unknown; values?: unknown };
    if (
      Array.isArray(sticky) &&
      Array.isArray(values) &&
      sticky.every((b) => typeof b === "boolean") &&
      values.every((s) => typeof s === "string")
    ) {
      out[k] = { sticky, values };
    }
  }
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
      sticky: stickyCfg.status === "ok" ? stickyMemory(stickyCfg.data) : {},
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
  /** Sticky memory as last saved (on top of the loaded config). */
  const stickyMem = useRef<Record<string, StickyMemory>>({});

  const saveSticky = (notetypeId: NotetypeId, memory: StickyMemory) => {
    // Only pinned values are stored; the rest of the note is never written to config.
    const kept: StickyMemory = {
      sticky: memory.sticky,
      values: memory.values.map((v, i) => (memory.sticky[i] ? v : "")),
    };
    stickyMem.current = { ...stickyMem.current, [String(notetypeId)]: kept };
    const all: Record<string, Value> = {};
    for (const [k, m] of Object.entries({
      ...(base.state === "ok" ? base.data.sticky : {}),
      ...stickyMem.current,
    })) {
      all[k] = { sticky: m.sticky, values: m.values };
    }
    void api.configSetJson(STICKY_KEY, all);
  };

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
    // A fresh start (window opened, note type switched) restores what was pinned last time.
    const saved = {
      ...base.data.sticky,
      ...stickyMem.current,
    }[String(notetypeId)];
    const restored =
      !same &&
      saved?.sticky.length === nt.data.fields.length &&
      saved.values.length === saved.sticky.length
        ? saved
        : undefined;
    const sticky = same
      ? same.sticky
      : (restored?.sticky ?? nt.data.fields.map((f) => f.config.sticky));
    const fields = note.data.fields.map((f, i) =>
      same && sticky[i]
        ? (same.note.fields[i] ?? f)
        : restored?.sticky[i]
          ? (restored.values[i] ?? f)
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
  const setSticky = (i: number, v: boolean) => {
    if (!draft) return;
    const sticky = draft.sticky.map((x, j) => (j === i ? v : x));
    setDraft({ ...draft, sticky });
    saveSticky(draft.notetype.id, { sticky, values: draft.note.fields });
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
    saveSticky(draft.notetype.id, { sticky: draft.sticky, values: draft.note.fields });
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
