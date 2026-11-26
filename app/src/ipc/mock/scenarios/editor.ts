/**
 * Mock overrides for the `editor` feature. Owner: ui-authoring.
 * Typical commands: notes*, renderNotePreview, mediaAddFile. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

/** First-field comparison text, like core's `sfld` (HTML stripped, trimmed). */
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim()
    .toLowerCase();

const CLOZE = /\{\{c\d+::/;

export const editorScenario: Scenario = (store) => ({
  // The Add window's warnings (P11.07): empty, duplicate, cloze problems.
  notesFieldsCheck: ({ note }) => {
    const first = plain(note.fields[0] ?? "");
    if (first === "") return "empty";
    const nt = store.notetypes.find((n) => n.id === note.notetypeId);
    const isCloze = nt?.config.kind === "cloze";
    const hasCloze = note.fields.some((f) => CLOZE.test(f));
    if (isCloze && !hasCloze) return "missingCloze";
    if (!isCloze && hasCloze) return "notetypeNotCloze";
    const dupe = store.notes.some(
      (n) =>
        n.id !== note.id && n.notetypeId === note.notetypeId && plain(n.fields[0] ?? "") === first,
    );
    return dupe ? "duplicate" : "normal";
  },
});
