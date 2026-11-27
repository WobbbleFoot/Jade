/**
 * Every label the Today screen shows (P11.01). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable.
 */
import type { TimeOfDay } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  greeting: {
    morning: "Good morning",
    afternoon: "Good afternoon",
    evening: "Good evening",
  } satisfies Record<TimeOfDay, string>,
  summary: {
    label: "Today’s summary",
    toReview: "to review",
    learning: "learning",
    new: "new",
    /** A-P05.05: nothing when core has no estimate; "< 1 min" below a minute. */
    aboutMinutes: (n: number | null) =>
      n === null ? null : n < 1 ? "< 1 min" : `about ${String(Math.round(n))} min`,
    /** A-P11.01: names the deck it really studies until the collection-wide queue (P06.xx). */
    studyDeck: (name: string) => `Study ${name}`,
    studyCurrent: "Study",
    allDone: "You’re done for today!",
    allDoneBody: "Nothing else is due. Come back tomorrow, or add new cards.",
  },
  progress: {
    label: "Today’s progress",
    value: (done: number, total: number) => `${String(done)} of ${String(total)} done`,
    caption: (done: number) => `${String(done)} ${plural(done, "card", "cards")} studied today`,
  },
  heatmap: {
    title: "Last 12 weeks",
    unit: "reviews",
  },
  decks: {
    heading: "Decks",
    treeLabel: "Decks",
    menuLabel: "Deck actions",
    newDeck: "New Deck",
    study: (name: string) => `Study ${name}`,
    more: (name: string) => `More actions for ${name}`,
    counts: (n: number, l: number, r: number) =>
      `${String(n)} new, ${String(l)} learning, ${String(r)} to review`,
    filtered: "Filtered deck",
  },
  menu: {
    study: "Study",
    options: "Options…",
    rename: "Rename",
    export: "Export…",
    delete: "Delete",
    renameLabel: "Deck name",
  },
  newDeck: {
    title: "New Deck",
    description: "Use “::” to put it inside another deck, e.g. “Japanese::Kanji”.",
    nameLabel: "Name",
    placeholder: "Deck name",
    create: "Create",
    cancel: "Cancel",
  },
  deleteConfirm: {
    title: (name: string) => `Delete “${name}”?`,
    message:
      "This also permanently deletes the deck’s statistics, review history and per-card statistics. Undo can bring them back right after.",
    confirm: "Delete deck",
    cancel: "Cancel",
  },
  toast: {
    deleted: (name: string, cards: number) =>
      cards > 0
        ? `Deleted “${name}” and ${String(cards)} ${plural(cards, "card", "cards")}`
        : `Deleted “${name}”`,
    undo: "Undo",
    restored: (name: string) => `Restored “${name}”`,
    created: (name: string) => `Created “${name}”`,
    moved: (name: string) => `Moved “${name}”`,
    renameFailed: "Couldn’t rename the deck. Check the name and try again.",
    moveFailed: "Couldn’t move the deck. Try again.",
    deleteFailed: "Couldn’t delete the deck. Try again.",
    createFailed: "Couldn’t create the deck. Check the name and try again.",
    undoFailed: "Couldn’t undo. The change is still in place.",
    studyFailed: "Couldn’t open the deck. Try again.",
    defaultDeck: "The Default deck can’t be deleted.",
  },
  empty: {
    title: "Start by importing a deck or creating your first one",
    import: "Import…",
    newDeck: "New Deck",
    sample: "Try a Sample Deck",
  },
  error: {
    title: "Couldn’t load your decks",
    body: "Your collection is safe. Try again, and restart the app if this keeps happening.",
    retry: "Try again",
  },
  loading: "Loading your decks…",
} as const;
