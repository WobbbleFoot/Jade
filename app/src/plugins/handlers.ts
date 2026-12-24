/**
 * Real implementations of the plugin API methods (P14.01b, docs/PLUGINS.md §4) over the
 * existing Tauri commands. `PluginSession` has already checked the permission before a handler
 * runs; handlers additionally treat every parameter as hostile (types, sizes, id range per
 * A-Q6). Mutations call the normal op commands, so they are undoable and emit OpChanges.
 *
 * There is deliberately no method that answers, grades, buries or suspends a card (A-P11.04):
 * the reviewer hooks are observe-only.
 */
import type { commands as Commands } from "../ipc/bindings";
import type { MethodName } from "./capabilities";
import type { MethodHandlers } from "./session";

/** The slice of the generated commands the handlers use (tests inject fakes). */
export type HandlerApi = Pick<
  typeof Commands,
  | "searchNotes"
  | "searchCards"
  | "statsCard"
  | "notesGet"
  | "notetypesGet"
  | "notesUpdate"
  | "browserAddTags"
  | "browserRemoveTags"
>;

/** Where UI contributions and card-frame injections go (the host stores them as data). */
export interface ContributionSink {
  setToolbarButtons: (items: readonly UiItem[]) => void;
  setDeckMenuItems: (items: readonly UiItem[]) => void;
  setCardCss: (css: string) => void;
  setCardJs: (js: string) => void;
}

/** A host-rendered button or menu item: data only, never markup. */
export interface UiItem {
  id: string;
  label: string;
}

export const LIMITS = {
  maxQueryChars: 1000,
  maxResults: 10_000,
  maxNoteIds: 1000,
  maxTags: 50,
  maxTagChars: 100,
  maxFieldChars: 1_000_000,
  maxUiItems: 8,
  maxLabelChars: 40,
  maxInjectedChars: 64 * 1024,
} as const;

const ID_RE = /^[a-z0-9_-]{1,32}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

class ParamError extends Error {}
const bad = (what: string): never => {
  throw new ParamError(`invalid parameter: ${what}`);
};

function obj(params: unknown): Record<string, unknown> {
  if (typeof params !== "object" || params === null || Array.isArray(params)) bad("params");
  return params as Record<string, unknown>;
}

/** A positive integer inside ±(2^53-1) (A-Q6). */
export function asId(v: unknown, name: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) bad(name);
  return v as number;
}

function asString(v: unknown, name: string, max: number, nonEmpty = false): string {
  if (typeof v !== "string" || v.length > max || (nonEmpty && v.length === 0)) bad(name);
  return v as string;
}

function asIdList(v: unknown, name: string): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > LIMITS.maxNoteIds) bad(name);
  return (v as unknown[]).map((x) => asId(x, name));
}

function asTags(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0 || v.length > LIMITS.maxTags) bad("tags");
  const tags = (v as unknown[]).map((t) => {
    const s = asString(t, "tag", LIMITS.maxTagChars, true);
    if (/\s/.test(s) || CONTROL_RE.test(s)) bad("tag");
    return s;
  });
  return tags.join(" ");
}

function asUiItems(v: unknown): UiItem[] {
  if (!Array.isArray(v) || v.length > LIMITS.maxUiItems) bad("items");
  return (v as unknown[]).map((raw) => {
    const o = obj(raw);
    const id = asString(o["id"], "id", 32, true);
    const label = asString(o["label"], "label", LIMITS.maxLabelChars, true);
    if (!ID_RE.test(id) || CONTROL_RE.test(label) || label.trim() === "") bad("item");
    return { id, label };
  });
}

type Result<T> = { status: "ok"; data: T } | { status: "error"; error: { message: string } };
function unwrap<T>(r: Result<T>): T {
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
}

/** Builds the handlers for one plugin. */
export function createHandlers(api: HandlerApi, sink: ContributionSink): MethodHandlers {
  const table: Record<MethodName, (params: unknown) => Promise<unknown>> = {
    "search.notes": async (p) => {
      const query = asString(obj(p)["query"], "query", LIMITS.maxQueryChars);
      return unwrap(await api.searchNotes(query, "none")).slice(0, LIMITS.maxResults);
    },
    "search.cards": async (p) => {
      const query = asString(obj(p)["query"], "query", LIMITS.maxQueryChars);
      return unwrap(await api.searchCards(query, "none")).slice(0, LIMITS.maxResults);
    },
    "card.get": async (p) => {
      const s = unwrap(await api.statsCard(asId(obj(p)["cardId"], "cardId")));
      // A deliberate subset: scheduling facts, no review log, no memory-state internals.
      return {
        id: s.cardId,
        noteId: s.noteId,
        deck: s.deck,
        notetype: s.notetype,
        template: s.template,
        intervalDays: s.intervalDays,
        ease: s.ease,
        reviews: s.reviews,
        lapses: s.lapses,
      };
    },
    "note.get": async (p) => {
      const note = unwrap(await api.notesGet(asId(obj(p)["noteId"], "noteId")));
      if (!note) throw new Error("note not found");
      return {
        id: note.id,
        notetypeId: note.notetypeId,
        tags: note.tags,
        fields: note.fields,
      };
    },
    "note.addTags": async (p) => {
      const o = obj(p);
      const out = unwrap(
        await api.browserAddTags(asIdList(o["noteIds"], "noteIds"), asTags(o["tags"])),
      );
      return { changed: out.output };
    },
    "note.removeTags": async (p) => {
      const o = obj(p);
      const out = unwrap(
        await api.browserRemoveTags(asIdList(o["noteIds"], "noteIds"), asTags(o["tags"])),
      );
      return { changed: out.output };
    },
    "note.setField": async (p) => {
      const o = obj(p);
      const noteId = asId(o["noteId"], "noteId");
      const index = o["field"];
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0) bad("field");
      const value = asString(o["value"], "value", LIMITS.maxFieldChars);
      // The note type is read before the fields that get saved: a field reorder after it makes
      // the names stale, and core refuses the save (Conflict) instead of writing values into the
      // wrong fields (NOTE-UPDATE-LAYOUT-GUARD). The first read only finds the note type.
      const first = unwrap(await api.notesGet(noteId));
      if (!first) throw new Error("note not found");
      const notetype = unwrap(await api.notetypesGet(first.notetypeId));
      if (!notetype) throw new Error("note type not found");
      const names = notetype.fields.map((f) => f.name);
      const note = unwrap(await api.notesGet(noteId));
      if (!note) throw new Error("note not found");
      if (note.notetypeId !== first.notetypeId) throw new Error("note type changed");
      if ((index as number) >= note.fields.length) bad("field");
      const fields = [...note.fields];
      fields[index as number] = value;
      unwrap(
        await api.notesUpdate({ ...note, fields }, names, { fields: note.fields, tags: note.tags }),
      );
      return null;
    },
    "ui.setToolbarButtons": (p) => {
      sink.setToolbarButtons(asUiItems(obj(p)["buttons"]));
      return Promise.resolve(null);
    },
    "ui.setDeckMenuItems": (p) => {
      sink.setDeckMenuItems(asUiItems(obj(p)["items"]));
      return Promise.resolve(null);
    },
    "cardFrame.injectCss": (p) => {
      sink.setCardCss(asString(obj(p)["css"], "css", LIMITS.maxInjectedChars));
      return Promise.resolve(null);
    },
    "cardFrame.injectJs": (p) => {
      sink.setCardJs(asString(obj(p)["js"], "js", LIMITS.maxInjectedChars));
      return Promise.resolve(null);
    },
  };
  // Parameter errors reach the plugin as ordinary failures with a short message.
  return table;
}
