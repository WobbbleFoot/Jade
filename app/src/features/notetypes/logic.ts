/**
 * Pure helpers for the note types manager (P11.13, DESIGN_SYSTEM §5.7). Core owns validation,
 * name checks, template lint and rendering; these only shape the draft the user edits.
 */
import type { CardTemplate, Note, NoteField, Notetype } from "../../ipc/bindings";

/** Moves `from` to `to` in a copy of `items`. Out-of-range indexes return a plain copy. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/** True when the draft differs from the saved note type. */
export function isDirty(original: Notetype, edited: Notetype): boolean {
  return JSON.stringify(original) !== JSON.stringify(edited);
}

// Name problems and the full-sync flag come from core (`notetypesCheckDraft`, SCHEMA-CHECK-CORE);
// see `useDraftCheck.ts`.

/** First of `base`, `base 2`, `base 3`… not in `taken`. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const set = new Set(taken.map((t) => t.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!set.has(candidate.toLowerCase())) return candidate;
  }
}

export function newField(name: string, template?: NoteField): NoteField {
  const base = template?.config ?? {
    sticky: false,
    rtl: false,
    fontName: "Arial",
    fontSize: 20,
    description: "",
    plainText: false,
    collapsed: false,
    excludeFromSearch: false,
    preventDeletion: false,
    tag: null,
    id: null,
  };
  // A new field never carries an id: the core gives it one (CCR-FIELD-ID), so a copied sibling's
  // id is dropped here.
  return {
    ord: null,
    name,
    config: { ...base, sticky: false, description: "", tag: null, id: null },
  };
}

export function newTemplate(name: string, firstField: string): CardTemplate {
  return {
    ord: null,
    name,
    mtime: 0,
    usn: 0,
    config: {
      qFormat: `{{${firstField}}}`,
      aFormat: `{{FrontSide}}\n\n<hr id=answer>\n\n`,
      qFormatBrowser: "",
      aFormatBrowser: "",
      targetDeckId: null,
      browserFontName: "",
      browserFontSize: 0,
      id: null,
    },
  };
}

/**
 * The field a new card type's front shows: the first whose plain `{{Field}}` isn't already a
 * front, so the new front doesn't duplicate one (the core refuses that on save). Falls back to the
 * first field.
 */
export function freshFrontField(
  fieldNames: readonly string[],
  existingFronts: readonly string[],
): string {
  return fieldNames.find((f) => !existingFronts.includes(`{{${f}}}`)) ?? fieldNames[0] ?? "";
}

/** Removes field `idx`, keeping the sort field pointing at the same field (or the first one). */
export function removeField(nt: Notetype, idx: number): Notetype {
  const sort = nt.config.sortFieldIdx;
  const sortFieldIdx = sort === idx ? 0 : sort > idx ? sort - 1 : sort;
  return {
    ...nt,
    fields: nt.fields.filter((_, i) => i !== idx),
    config: { ...nt.config, sortFieldIdx },
  };
}

/** Reorders fields, keeping the sort field attached to the same field. */
export function reorderFields(nt: Notetype, from: number, to: number): Notetype {
  const order = moveItem(
    nt.fields.map((_, i) => i),
    from,
    to,
  );
  return {
    ...nt,
    fields: order.flatMap((i) => nt.fields[i] ?? []),
    config: { ...nt.config, sortFieldIdx: Math.max(0, order.indexOf(nt.config.sortFieldIdx)) },
  };
}

// ---- Template helpers ---------------------------------------------------------------------
// The template lint lives in core (`NotetypeDraftCheck.templateIssues`, NOTETYPE-LINT-CORE);
// these only help the editor.

/**
 * Field-name completion after an unclosed `{{` (also after a filter prefix or `#`/`^`/`/`).
 * Returns the partial word typed so far and matching names, or null when not inside `{{`.
 */
export function fieldCompletions(
  textBeforeCursor: string,
  names: readonly string[],
): { from: number; prefix: string; options: string[] } | null {
  const open = textBeforeCursor.lastIndexOf("{{");
  if (open < 0 || textBeforeCursor.includes("}}", open)) return null;
  const inner = textBeforeCursor.slice(open + 2);
  const lead = /^[#^/]?(?:[\w-]+:)*/.exec(inner)?.[0] ?? "";
  const prefix = inner.slice(lead.length);
  if (prefix.includes("}") || prefix.includes("{")) return null;
  const lower = prefix.toLowerCase();
  const options = names.filter((n) => n.toLowerCase().startsWith(lower) && n !== prefix);
  return { from: open + 2 + lead.length, prefix, options };
}

/** A sample note whose fields show their own names, used when the note type has no notes. */
export function sampleNote(nt: Notetype): Note {
  const cloze = nt.config.kind === "cloze";
  return {
    id: 0,
    guid: "",
    notetypeId: nt.id,
    mtime: 0,
    usn: 0,
    tags: [],
    fields: nt.fields.map((f, i) => (cloze && i === 0 ? `{{c1::${f.name}}}` : `(${f.name})`)),
    sortField: null,
    checksum: null,
  };
}
