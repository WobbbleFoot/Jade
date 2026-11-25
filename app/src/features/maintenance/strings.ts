/**
 * Every label the maintenance tools show (P12.07b). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable. Core reports problems and
 * progress phases as i18n keys (`dbcheck.*`); `message()` resolves them here.
 */

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

/** `dbcheck.*` problem keys from core (P12.07a) → "count" sentence. */
const PROBLEMS: Readonly<Record<string, (n: number) => string>> = {
  "dbcheck.configFixed": (n) => `Fixed ${n} invalid ${plural(n, "setting", "settings")}.`,
  "dbcheck.presetsFixed": (n) => `Fixed ${n} invalid options ${plural(n, "preset", "presets")}.`,
  "dbcheck.decksFixed": (n) => `Fixed ${n} invalid ${plural(n, "deck", "decks")}.`,
  "dbcheck.deckPresetsFixed": (n) =>
    `Reset ${n} ${plural(n, "deck", "decks")} pointing at a missing options preset.`,
  "dbcheck.missingDecks": (n) => `Recreated ${n} missing ${plural(n, "deck", "decks")}.`,
  "dbcheck.notetypeOrdsFixed": (n) =>
    `Fixed field or template order in ${n} note ${plural(n, "type", "types")}.`,
  "dbcheck.missingNotetypes": (n) =>
    `Deleted ${n} ${plural(n, "note", "notes")} whose note type was missing.`,
  "dbcheck.fieldCountFixed": (n) => `Fixed the field count of ${n} ${plural(n, "note", "notes")}.`,
  "dbcheck.nextPositionFixed": (n) =>
    `Fixed the next new-card position (${n} ${plural(n, "change", "changes")}).`,
  "dbcheck.cardsWithoutNotes": (n) => `Deleted ${n} ${plural(n, "card", "cards")} with no note.`,
  "dbcheck.invalidCardType": (n) =>
    `Fixed ${n} ${plural(n, "card", "cards")} with an invalid type.`,
  "dbcheck.invalidDue": (n) => `Fixed ${n} ${plural(n, "card", "cards")} with an invalid due date.`,
  "dbcheck.invalidInterval": (n) =>
    `Fixed ${n} ${plural(n, "card", "cards")} with an invalid interval.`,
  "dbcheck.invalidOriginalDeck": (n) =>
    `Fixed ${n} ${plural(n, "card", "cards")} with an invalid home deck.`,
  "dbcheck.duplicateOrds": (n) =>
    `Fixed ${n} ${plural(n, "card", "cards")} with a duplicate template.`,
  "dbcheck.cardsWithMissingTemplate": (n) =>
    `Deleted ${n} ${plural(n, "card", "cards")} with a missing template.`,
  "dbcheck.notesWithoutCards": (n) =>
    `Regenerated cards for ${n} ${plural(n, "note", "notes")} that had none.`,
  "dbcheck.tagsAdded": (n) => `Added ${n} missing ${plural(n, "tag", "tags")} to the tag list.`,
  "dbcheck.tagsRemoved": (n) => `Removed ${n} unused ${plural(n, "tag", "tags")}.`,
};

/** `dbcheck.progress.*` phase keys → label. */
const PHASES: Readonly<Record<string, string>> = {
  "dbcheck.progress.integrity": "Checking file integrity…",
  "dbcheck.progress.optimize": "Optimising the database…",
  "dbcheck.progress.config": "Checking settings…",
  "dbcheck.progress.notetypes": "Checking note types…",
  "dbcheck.progress.notes": "Checking notes…",
  "dbcheck.progress.cards": "Checking cards…",
  "dbcheck.progress.tags": "Checking tags…",
};

/** Resolves a core problem key; unknown keys fall back to a generic sentence (never the raw key). */
export function problemMessage(key: string, count: number): string {
  const fn = PROBLEMS[key];
  return fn ? fn(count) : `Fixed ${count} other ${plural(count, "problem", "problems")}.`;
}

/** Resolves a core progress-phase key. */
export function phaseMessage(key: string): string {
  return PHASES[key] ?? STRINGS.common.working;
}

export const STRINGS = {
  common: {
    working: "Working…",
    retry: "Try again",
    cancel: "Cancel",
    close: "Close",
    errorTitle: "Something went wrong",
    errorBody: "The operation didn’t finish. Your collection wasn’t changed.",
  },
  window: {
    title: "Maintenance",
    tabs: "Tools",
  },
  checkDatabase: {
    tab: "Check Database",
    intro:
      "Looks for and repairs problems in your collection. A backup is made first. This can take a minute on large collections.",
    start: "Check Database",
    again: "Check Again",
    progressLabel: "Database check progress",
    okTitle: "No problems found",
    okBody: "Your collection is in good shape.",
    fixedTitle: (n: number) => `Fixed ${n} ${plural(n, "problem", "problems")}`,
    integrityFailed:
      "The database file is damaged. Restore a backup from the Profiles window, or contact support.",
  },
  emptyCards: {
    tab: "Empty Cards",
    intro: "Cards whose front would now be blank, usually after editing a template or a cloze.",
    loading: "Looking for empty cards…",
    noneTitle: "No empty cards",
    noneBody: "Every card has something on its front.",
    summary: (cards: number, notes: number) =>
      `${cards} empty ${plural(cards, "card", "cards")} in ${notes} ${plural(notes, "note", "notes")}`,
    note: (id: number) => `Note ${id}`,
    cards: (n: number) => `${n} ${plural(n, "card", "cards")}`,
    deletesNote: "Whole note will be deleted",
    keepNotes: "Keep notes that would lose all their cards",
    delete: (n: number) => `Delete ${n} ${plural(n, "Card", "Cards")}`,
    confirmTitle: (n: number) => `Delete ${n} empty ${plural(n, "card", "cards")}?`,
    confirmBody: "You can undo this from the Edit menu.",
    confirm: "Delete",
    done: (n: number) => `Deleted ${n} ${plural(n, "card", "cards")}`,
  },
  checkMedia: {
    tab: "Check Media",
    intro: "Finds media files your notes no longer use, and references to files that are missing.",
    loading: "Scanning media folder…",
    progressLabel: "Media check progress",
    okTitle: "Media is in order",
    okBody: "No missing or unused files.",
    missing: (n: number) => `${n} missing ${plural(n, "file", "files")}`,
    unused: (n: number) => `${n} unused ${plural(n, "file", "files")}`,
    renamed: (n: number) => `${n} ${plural(n, "file", "files")} renamed to valid names`,
    renamedRow: (from: string, to: string) => `${from} → ${to}`,
    trash: (n: number) => `${n} ${plural(n, "file", "files")} in the media trash`,
    tagMissing: "Tag Notes With Missing Media",
    trashUnused: "Move Unused to Trash",
    restoreTrash: "Restore Trash",
    emptyTrash: "Empty Trash",
    emptyTrashTitle: "Permanently delete trashed media?",
    emptyTrashBody: "Files in the media trash will be deleted. This can’t be undone.",
    tagged: (n: number) => `Tagged ${n} ${plural(n, "note", "notes")} “missing-media”`,
    trashed: (n: number) => `Moved ${n} ${plural(n, "file", "files")} to the trash`,
    restored: (n: number) => `Restored ${n} ${plural(n, "file", "files")}`,
    emptied: (n: number) => `Deleted ${n} ${plural(n, "file", "files")}`,
    more: (n: number) => `and ${n} more`,
  },
  duplicates: {
    tab: "Find Duplicates",
    intro: "Lists notes that share the same text in one field.",
    notetype: "Note type",
    field: "Field",
    search: "Limit to search",
    searchPlaceholder: "Optional, e.g. deck:Spanish",
    find: "Find",
    loading: "Searching…",
    noneTitle: "No duplicates",
    noneBody: "No two notes share that field’s text.",
    idleTitle: "Choose a note type and field",
    idleBody: "Then press Find.",
    noNotetypes: "There are no note types yet.",
    summary: (groups: number, notes: number) =>
      `${groups} ${plural(groups, "group", "groups")}, ${notes} ${plural(notes, "note", "notes")}`,
    group: (n: number) => `${n} notes`,
    empty: "(empty)",
    tagDuplicates: "Tag Duplicates",
    tagged: (n: number) => `Tagged ${n} ${plural(n, "note", "notes")} “duplicate”`,
  },
  tags: {
    tab: "Tags",
    intro: "Rename, reorganise and tidy your tags. Drag a tag onto another to nest it.",
    loading: "Loading tags…",
    noneTitle: "No tags yet",
    noneBody: "Tags you add to notes will appear here.",
    treeLabel: "Tags",
    rename: "Rename…",
    renameTitle: (name: string) => `Rename “${name}”`,
    renameField: "New name",
    renameSave: "Rename",
    renameInvalid: "Tag names can’t be empty or contain spaces.",
    moveToItem: (target: string) => `Move to ${target}`,
    moveTop: "Top level",
    delete: "Delete…",
    deleteConfirm: "Delete",
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteBody: "The tag and its subtags are removed from every note. You can undo this.",
    clearUnused: "Clear Unused Tags",
    cleared: (n: number) => `Removed ${n} unused ${plural(n, "tag", "tags")}`,
    renamed: "Tag renamed",
    moved: "Tag moved",
    deleted: "Tag deleted",
    actionsFor: (name: string) => `Actions for tag ${name}`,
  },
} as const;
