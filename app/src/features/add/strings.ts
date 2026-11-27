/** Every label the Add window shows (P11.07). English only until i18n lands (P15.05). */

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  title: "Add",
  notetype: "Note type",
  deck: "Deck",
  noMatch: "No matches",
  history: "History",
  historyEmpty: "Nothing added yet",
  preview: "Preview",
  hidePreview: "Hide Preview",
  previewTitle: (n: number) => `This note will create ${n} ${plural(n, "card", "cards")}`,
  previewNone: "This note won’t create any cards yet.",
  previewFailed: "The preview couldn’t be rendered.",
  previewCards: "Card",
  previewFrame: (name: string) => `Preview of ${name}`,
  add: "Add",
  added: "Added",
  undo: "Undo",
  edit: "Edit",
  addFailed: "The note couldn’t be added. Your fields are unchanged.",
  loading: "Loading…",
  loadFailed: "The Add window couldn’t load your note types and decks.",
  retry: "Try Again",
  warnings: {
    empty: "The first field is empty.",
    duplicate: "A note with this first field already exists.",
    showDuplicates: "Show Duplicates",
    missingCloze: "This note type needs at least one cloze deletion, e.g. {{c1::answer}}.",
    notetypeNotCloze: "Cloze deletions only work with a Cloze note type.",
    fieldNotCloze: "This field isn’t used for cloze deletions on the card.",
  },
} as const;
