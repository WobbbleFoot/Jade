/**
 * User-facing strings for the note types manager (P11.13). Moves to `app/src/i18n/` in P15.05.
 */
import type { StockNotetypeKind } from "../../ipc/bindings";
import type { LintIssue, NameProblem } from "./logic";

export const STRINGS = {
  common: {
    cancel: "Cancel",
    errorTitle: "Something went wrong",
    errorBody: "The note types couldn’t be loaded. Try again.",
    retry: "Try Again",
    saveFailed: "Couldn’t save the note type",
  },
  list: {
    label: "Note types",
    loading: "Loading note types…",
    add: "Add Note Type",
    emptyTitle: "No note types",
    emptyBody: "Add a note type to start creating notes.",
    notes: (n: number) => (n === 1 ? "1 note" : `${n.toLocaleString()} notes`),
    actionsFor: (name: string) => `Actions for ${name}`,
    rename: "Rename…",
    clone: "Duplicate…",
    delete: "Delete…",
    selectTitle: "Select a note type",
    selectBody: "Choose a note type on the left to edit its fields, cards and options.",
  },
  add: {
    title: "Add Note Type",
    from: "Start from",
    name: "Name",
    stockGroup: "Standard",
    cloneOf: (name: string) => `Duplicate: ${name}`,
    confirm: "Add",
    added: "Note type added",
    copyName: (name: string) => `${name} copy`,
  },
  rename: {
    title: (name: string) => `Rename ${name}`,
    field: "Note type name",
    save: "Rename",
    done: "Note type renamed",
    invalid: "Enter a name.",
  },
  remove: {
    title: (name: string) => `Delete ${name}?`,
    body: (notes: number) =>
      notes === 0
        ? "No notes use this note type."
        : `This deletes ${notes === 1 ? "1 note" : `${notes.toLocaleString()} notes`} and all their cards. You can undo this from the Edit menu.`,
    confirm: "Delete",
    done: "Note type deleted",
    lastOne: "You can’t delete the last note type.",
  },
  detail: {
    tabs: "Note type sections",
    fields: "Fields",
    cards: "Cards",
    options: "Options",
    save: "Save",
    discard: "Discard Changes",
    saved: "Note type saved",
    unsaved: "Unsaved changes",
    loading: "Loading note type…",
  },
  schema: {
    title: "Save changes?",
    body: "Adding, removing or reordering fields or card types requires a full sync. The next sync will upload this whole collection.",
    removals: (n: number) =>
      n === 1 ? "1 card will be deleted." : `${n.toLocaleString()} cards will be deleted.`,
    confirm: "Save and Require Full Sync",
    badge: "Requires a full sync",
  },
  fields: {
    list: "Fields",
    add: "Add Field",
    newName: "Field",
    rename: "Field name",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    remove: (name: string) => `Delete field ${name}`,
    lastField: "A note type needs at least one field.",
    sortField: "Sort by this field in the Browser",
    sortBadge: "Sort field",
    description: "Placeholder",
    descriptionHint: "Shown in the empty field in the editor.",
    font: "Editor font",
    fontSize: "Font size",
    sizeDown: "Smaller",
    sizeUp: "Larger",
    sticky: "Remember last input when adding",
    rtl: "Right-to-left text",
    plainText: "Edit as plain text by default",
    collapsed: "Collapse by default",
    excludeFromSearch: "Exclude from unqualified searches",
    optionsFor: (name: string) => `Options for ${name}`,
  },
  cards: {
    list: "Card types",
    add: "Add Card Type",
    newName: "Card",
    rename: "Card type name",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    remove: (name: string) => `Delete card type ${name}`,
    lastTemplate: "A note type needs at least one card type.",
    clozeFixed: "Cloze note types have a single card type.",
    front: "Front Template",
    back: "Back Template",
    styling: "Styling",
    frontTab: "Front",
    backTab: "Back",
    editorTabs: "Template sections",
    editorLabel: (part: string, card: string) => `${part} of ${card}`,
    insertField: "Insert field",
    completions: "Field suggestions",
    loadingEditor: "Loading editor…",
    deckOverride: "Deck override",
    deckOverrideNone: "None (use the deck chosen when adding)",
    browserAppearance: "Browser appearance",
    browserFront: "Browser question",
    browserBack: "Browser answer",
    browserHint: "Leave empty to show the normal templates in the Browser.",
    preview: "Preview",
    previewSide: "Preview side",
    previewFront: "Front",
    previewBack: "Back",
    previewTheme: "Preview theme",
    light: "Light",
    dark: "Dark",
    previewNote: "Preview note",
    sample: "Sample",
    real: "Real note",
    previewError: "This card can’t be rendered. Check the template.",
    previewSaved: "Preview uses the last saved templates.",
    lintTitle: "Template problems",
  },
  options: {
    sortField: "Sort field",
    sortHint: "The Browser’s Sort Field column shows this field.",
    latex: "LaTeX",
    latexPre: "Header",
    latexPost: "Footer",
    latexSvg: "Create scalable images (dvisvgm)",
  },
  name: {
    empty: "Enter a name.",
    duplicate: "That name is already used.",
    reserved: "That name is reserved for templates.",
    characters: "Names can’t contain : { } \" or start with # / ^.",
  } satisfies Record<Exclude<NameProblem, null>, string>,
} as const;

export const STOCK_NAMES: Record<StockNotetypeKind, string> = {
  basic: "Basic",
  basicAndReversed: "Basic (and reversed card)",
  basicOptionalReversed: "Basic (optional reversed card)",
  basicTyping: "Basic (type in the answer)",
  cloze: "Cloze",
  imageOcclusion: "Image Occlusion",
};

export function lintMessage(issue: LintIssue): string {
  switch (issue.kind) {
    case "unknownField":
      return `There’s no field called “${issue.name}”.`;
    case "unclosedSection":
      return `{{#${issue.name}}} is missing its {{/${issue.name}}}.`;
    case "unexpectedClose":
      return `{{/${issue.name}}} doesn’t close an open section.`;
    case "unclosedTag":
      return "A {{ isn’t closed with }}.";
    case "noFrontField":
      return "The front template doesn’t show any field, so no cards would be created.";
    case "noCloze":
      return "A cloze front template needs a {{cloze:Field}} replacement.";
  }
}
