/**
 * Labels for Browser bulk actions (P11.10). English only until i18n lands (P15.05); keep keys
 * stable. Every action label is also the accessible name of its button/menu item.
 */

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);
const fmt = (n: number) => n.toLocaleString("en");
const cards = (n: number) => `${fmt(n)} ${plural(n, "card", "cards")}`;
const notes = (n: number) => `${fmt(n)} ${plural(n, "note", "notes")}`;

export const ACTIONS = {
  menu: "Actions",
  contextMenu: "Selection actions",
  toolbar: "Selection",
  undo: "Undo",
  cancel: "Cancel",
  failed: "That change couldn’t be made. Nothing was changed.",
  noSelection: "Select cards or notes first.",

  changeDeck: "Change Deck…",
  changeNotetype: "Change Note Type…",
  addTags: "Add Tags…",
  removeTags: "Remove Tags…",
  clearTags: "Clear Tags",
  flag: "Flag",
  flagNone: "No Flag",
  toggleMark: "Toggle Mark",
  suspend: "Toggle Suspend",
  bury: "Bury",
  forget: "Reset to New…",
  setDueDate: "Set Due Date…",
  reposition: "Reposition…",
  findReplace: "Find and Replace…",
  findDuplicates: "Find Duplicates…",
  exportSelection: "Export Selection…",
  remove: "Delete",

  done: {
    deck: (n: number) => `Moved ${cards(n)}`,
    tagsAdded: (n: number) => `Added tags to ${notes(n)}`,
    tagsRemoved: (n: number) => `Removed tags from ${notes(n)}`,
    tagsCleared: (n: number) => `Cleared tags on ${notes(n)}`,
    flag: (n: number) => `Flagged ${cards(n)}`,
    unflag: (n: number) => `Removed the flag from ${cards(n)}`,
    mark: (n: number) => `Toggled mark on ${notes(n)}`,
    suspend: (n: number) => `Suspended ${cards(n)}`,
    unsuspend: (n: number) => `Unsuspended ${cards(n)}`,
    bury: (n: number) => `Buried ${cards(n)}`,
    forget: (n: number) => `Reset ${cards(n)} to new`,
    due: (n: number) => `Rescheduled ${cards(n)}`,
    reposition: (n: number) => `Repositioned ${cards(n)}`,
    replace: (n: number) => `Updated ${notes(n)}`,
    notetype: (n: number) => `Changed the note type of ${notes(n)}`,
    remove: (n: number) => `Deleted ${notes(n)}`,
    duplicates: (n: number) => `Tagged ${notes(n)} “duplicate”`,
  },

  deckDialog: { title: "Change Deck", label: "Move to deck", confirm: "Move Cards" },
  tagsDialog: {
    addTitle: "Add Tags",
    removeTitle: "Remove Tags",
    label: "Tags",
    help: "Separate tags with spaces. Use :: for hierarchy, e.g. lang::spanish.",
    add: "Add Tags",
    remove: "Remove Tags",
  },
  forgetDialog: {
    title: "Reset to New",
    restore: "Restore original position where possible",
    reset: "Reset repetition and lapse counts",
    confirm: "Reset Cards",
  },
  dueDialog: {
    title: "Set Due Date",
    label: "Due in (days)",
    help: "0 = today, 1! = tomorrow and reset the interval, 3-7 = random between 3 and 7 days.",
    confirm: "Set Due Date",
    invalid: "Use a number, a range like 3-7, and an optional ! (e.g. 1!).",
  },
  repositionDialog: {
    title: "Reposition New Cards",
    start: "Start position",
    step: "Step",
    randomize: "Randomize order",
    shift: "Shift position of existing cards",
    confirm: "Reposition",
  },
  replaceDialog: {
    title: "Find and Replace",
    find: "Find",
    replace: "Replace with",
    in: "In",
    allFields: "All fields",
    tags: "Tags",
    regex: "Treat input as regular expression",
    matchCase: "Match case",
    confirm: "Replace",
    selectedOnly: (n: number) => `In ${notes(n)} selected`,
  },
  notetypeDialog: {
    title: "Change Note Type",
    to: "New note type",
    fields: "Fields",
    templates: "Card types",
    nothing: "(Nothing)",
    from: (name: string) => `From “${name}”`,
    willDelete: (names: readonly string[]) =>
      names.length === 0
        ? "No cards will be deleted."
        : `Cards of ${names.map((n) => `“${n}”`).join(", ")} will be deleted.`,
    fieldLost: (names: readonly string[]) =>
      names.length === 0 ? "" : `Content of ${names.map((n) => `“${n}”`).join(", ")} will be lost.`,
    fullSync: "This change requires a full sync.",
    mixed: "The selected notes use different note types. Select notes of one type.",
    confirm: "Change Note Type",
  },
  duplicatesDialog: {
    title: "Find Duplicates",
    notetype: "Note type",
    field: "Field",
    search: "Optional search",
    run: "Search",
    none: "No duplicates found.",
    group: (text: string, n: number) => `${text} (${notes(n)})`,
    show: (n: number) => `Show ${notes(n)}`,
    tag: "Tag Duplicates",
    results: "Duplicate groups",
  },
  removeDialog: {
    title: (n: number) => `Delete ${notes(n)}?`,
    body: "Their cards will be deleted too. You can undo this right after.",
    confirm: "Delete Notes",
  },
} as const;
