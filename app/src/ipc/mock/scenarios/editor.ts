/**
 * Mock overrides for the `editor` feature. Owner: ui-authoring.
 * Typical commands: notes*, renderNotePreview, mediaAddFile. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { MockStore } from "../base";
import type { Scenario } from "./types";

/** First-field comparison text, like core's `sfld` (HTML stripped, trimmed). */
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim()
    .toLowerCase();

const CLOZE = /\{\{c\d+::/;

export const editorScenario: Scenario = (store) => {
  // The carrier ledger (SEC-UNSAFE-ATTR-b1): one per mock backend, as Rust keeps one per process.
  const carriers = new Set<string>();
  return {
    editorCarriersRemember: ({ carriers: copied }) => {
      for (const c of copied) carriers.add(c);
      return null;
    },
    editorCarriersKnown: ({ carriers: pasted }) => pasted.map((c) => carriers.has(c)),
    ...fieldsCheck(store),
    ...previewFill(store),
  };
};

/**
 * The base preview, plus `fillEmpty` (CARDSTAB-PREVIEW-FILL): blank fields show `(Name)`, as
 * core's `render_uncommitted_card(fill_empty)` does (rslib notetype/render.rs:73-80).
 */
const previewFill = (store: MockStore): ReturnType<Scenario> => ({
  renderNotePreview: ({ note, templateIdx, options }) => {
    const nt = store.notetypes.find((n) => n.id === note.notetypeId);
    const field = (i: number) => {
      const v = note.fields[i] ?? "";
      return options.fillEmpty && plain(v) === "" ? `(${nt?.fields[i]?.name ?? ""})` : v;
    };
    const front = field(0);
    return {
      questionHtml: `<div class="front">${front}</div>`,
      answerHtml: `<div class="front">${front}</div><hr id="answer"><div class="back">${field(1)}</div>`,
      css: nt?.config.css ?? "",
      questionAvTags: [],
      answerAvTags: [],
      notetypeKind: nt?.config.kind ?? "normal",
      ord: templateIdx,
      templateName: nt?.templates[templateIdx]?.name ?? "Card 1",
      latexMissing: false,
    };
  },
});

const fieldsCheck = (store: MockStore): ReturnType<Scenario> => ({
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
