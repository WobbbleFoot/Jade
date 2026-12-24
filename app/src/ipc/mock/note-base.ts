import type { Note, NoteContent } from "../bindings";

/**
 * Test fixture: core's merge of a save (`put_edits_on_stored`, notes/base.rs). A field equal to its
 * base takes the stored value; of the tags only what was added or removed since the base counts.
 * Tags are compared without case only; core also compares normal forms and shortened names.
 */
export function putEditsOnStored(stored: Note, note: Note, base: NoteContent | null): Note {
  if (!base) return note;
  const has = (tags: readonly string[], tag: string) =>
    tags.some((t) => t.toLowerCase() === tag.toLowerCase());
  return {
    ...note,
    fields: note.fields.map((f, i) => (f === base.fields[i] ? (stored.fields[i] ?? f) : f)),
    tags: [
      ...stored.tags.filter((t) => !has(base.tags, t) || has(note.tags, t)),
      ...note.tags.filter((t) => !has(base.tags, t) && !has(stored.tags, t)),
    ],
  };
}
