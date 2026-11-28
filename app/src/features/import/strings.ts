/**
 * Every label the import and export sheets show (P11.16). English only until i18n lands
 * (P15.05), which replaces this module with message lookups; keep the keys stable. Core reports
 * progress phases as i18n keys (`progress.*`); `progressLabel()` resolves them here.
 */
import type { CsvDelimiter, CsvDupeResolution, UpdateCondition } from "../../ipc/bindings";
import type { CsvRole, ExportFormat, ImportKind } from "./logic";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);
const notes = (n: number) => `${n.toLocaleString()} ${plural(n, "note", "notes")}`;

const PROGRESS: Readonly<Record<string, string>> = {
  "progress.importingNotes": "Importing notes…",
  "progress.importingCards": "Importing cards…",
  "progress.importingMedia": "Importing media…",
  "progress.exportingNotes": "Exporting notes…",
  "progress.exportingMedia": "Exporting media…",
  "progress.gatheringMedia": "Gathering media…",
  "progress.writingFile": "Writing file…",
  "progress.backup": "Backing up your collection…",
};

/** Resolves a core progress key; unknown keys fall back to a generic sentence, never the key. */
export function progressLabel(key: string | null, fallback: string): string {
  return (key !== null ? PROGRESS[key] : undefined) ?? fallback;
}

export const STRINGS = {
  common: {
    cancel: "Cancel",
    close: "Close",
    done: "Done",
    retry: "Try Again",
    back: "Back",
    errorTitle: "Something went wrong",
    cancelledTitle: "Cancelled",
    progressOf: (current: number, total: number) =>
      `${current.toLocaleString()} of ${total.toLocaleString()}`,
  },
  import: {
    title: "Import",
    pickTitle: "Import a file",
    pickBody:
      "Shared decks (.apkg), collection backups (.colpkg) and text files (.csv, .tsv, .txt).",
    choose: "Choose File…",
    chooseOther: "Choose Another File…",
    unsupported: (name: string) =>
      `“${name}” isn’t a file type that can be imported. Choose an .apkg, .colpkg, .csv, .tsv or .txt file.`,
    kind: {
      apkg: "Deck package",
      colpkg: "Collection package",
      csv: "Text file",
    } satisfies Record<ImportKind, string>,
    detected: (kind: string, name: string) => `${kind} · ${name}`,
    legacyPackage: "Created by an older app version. Some newer settings may not come across.",
    backupNotice:
      "Your collection is backed up automatically before importing, so you can restore it from Profiles → Backups if needed.",
    replaceWarningTitle: "Replace your whole collection?",
    replaceWarning:
      "Importing a collection package replaces every deck, note and review on this device with the file’s contents. A backup of your current collection is made first.",
    start: "Import",
    replace: "Replace Collection",
    running: "Importing…",
    errorBody: "The file couldn’t be imported. It may be damaged or from an unsupported version.",
    cancelledBody: "Nothing was imported.",
    resultTitle: "Import complete",
    resultFound: (n: number) => `${notes(n)} found in the file.`,
    fixedValues: (n: number) =>
      `${n.toLocaleString()} invalid ${plural(n, "value was", "values were")} corrected while reading the file.`,
    droppedExtra: (n: number) =>
      `Extra settings on ${n.toLocaleString()} ${plural(n, "item", "items")} were larger than 64 KB and weren’t kept. Add-ons that rely on them may need to be set up again.`,
    idOutOfRange: (what: string) =>
      `The file contains ${what} with an id too large to import safely. Nothing was imported.`,
    idObjects: {
      note: "a note",
      card: "a card",
      deck: "a deck",
      notetype: "a note type",
      deckConfig: "an options preset",
      revlog: "a review",
      media: "a media file",
    } as Readonly<Record<string, string>>,
    idObjectUnknown: "an item",
    replacedTitle: "Collection replaced",
    replacedBody: (cards: number) =>
      `Your collection now has ${cards.toLocaleString()} ${plural(cards, "card", "cards")}.`,
    groups: {
      added: "Added",
      updated: "Updated",
      duplicates: "Duplicates",
      skipped: "Skipped",
    },
    groupHint: {
      added: "New notes in your collection.",
      updated: "Existing notes changed to match the file.",
      duplicates: "Skipped because they already exist; left as they were.",
      skipped:
        "Skipped because the file’s copy is older than yours, its note type is missing or its first field is empty.",
    },
    browse: "Browse Imported",
    lastBackup: (when: string) => `Backup made ${when}.`,
    reveal: "Show in Folder",
    noPreview: "(empty)",
  },
  apkg: {
    section: "Options",
    mergeNotetypes: "Merge note types",
    mergeNotetypesHint:
      "Combine fields and templates with your existing note types of the same origin.",
    updateNotes: "Update notes",
    updateNotetypes: "Update note types",
    withScheduling: "Include learning progress",
    withSchedulingHint: "Review history and due dates. Turn off to start the cards as new.",
    withDeckConfigs: "Include deck options",
    condition: {
      ifNewer: "If newer",
      always: "Always",
      never: "Never",
    } satisfies Record<UpdateCondition, string>,
  },
  csv: {
    section: "Options",
    delimiter: "Separated by",
    delimiters: {
      tab: "Tab",
      comma: "Comma",
      semicolon: "Semicolon",
      pipe: "Pipe",
      colon: "Colon",
      space: "Space",
    } satisfies Record<CsvDelimiter, string>,
    isHtml: "Allow HTML in fields",
    notetype: "Note type",
    deck: "Deck",
    dupes: "Existing notes",
    dupeResolution: {
      update: "Update",
      preserve: "Keep current",
      duplicate: "Import as duplicate",
    } satisfies Record<CsvDupeResolution, string>,
    globalTags: "Tags for all notes",
    globalTagsHint: "Separate tags with spaces.",
    mapping: "Field mapping",
    mappingHint: "Choose which column fills each field.",
    target: "Field",
    source: "Column",
    nothing: "(Nothing)",
    column: (i: number, label: string) => (label ? `${i + 1}: ${label}` : `Column ${i + 1}`),
    roles: {
      tagsColumn: "Tags",
      deckColumn: "Deck",
      notetypeColumn: "Note type",
      guidColumn: "ID",
    } satisfies Record<CsvRole, string>,
    preview: "Preview",
    previewEmpty: "The file has no rows.",
    firstFieldRequired: "Map a column to the first field to import.",
    loading: "Reading file…",
  },
  export: {
    title: "Export",
    scope: "Include",
    scopeCollection: "All decks",
    scopeDeck: (name: string) => `Deck “${name}”`,
    scopeNotes: (n: number) => `Selected ${notes(n)}`,
    format: "Format",
    formats: {
      apkg: "Deck package (.apkg)",
      colpkg: "Collection package (.colpkg)",
      csv: "Notes in plain text (.txt)",
    } satisfies Record<ExportFormat, string>,
    formatHint: {
      apkg: "For sharing decks or moving them to another profile.",
      colpkg: "A full copy of your collection, for moving to another device.",
      csv: "Fields as tab-separated text, for spreadsheets and other apps.",
    } satisfies Record<ExportFormat, string>,
    withScheduling: "Include learning progress",
    withDeckConfigs: "Include deck options",
    withMedia: "Include media",
    legacy: "Support older versions",
    legacyHint: "Slower and larger, but opens in apps from before 2021.",
    withHtml: "Include HTML and media references",
    withTags: "Include tags",
    withDeck: "Include deck name",
    withNotetype: "Include note type name",
    withGuid: "Include unique identifier",
    start: "Export…",
    running: "Exporting…",
    saveTitle: "Export to",
    errorBody:
      "The file couldn’t be written. Check there’s enough space and that the folder is writable.",
    cancelledBody: "No file was written.",
    doneTitle: "Export complete",
    doneNotes: (n: number) => `Exported ${notes(n)}.`,
    doneCollection: "Exported your collection.",
    reveal: "Show in Folder",
    defaultName: "Collection",
  },
};
