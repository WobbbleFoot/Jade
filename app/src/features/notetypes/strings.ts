/**
 * User-facing strings for the note types manager (P11.13). Moves to `app/src/i18n/` in P15.05.
 */
import { t } from "../../i18n";
import type { StockNotetypeKind } from "../../ipc/bindings";
import type { LintIssue, NameProblem } from "./logic";

export const STRINGS = {
  common: {
    cancel: t("notetypes.common.cancel"),
    errorTitle: t("notetypes.common.errorTitle"),
    errorBody: t("notetypes.common.errorBody"),
    retry: t("notetypes.common.retry"),
    saveFailed: t("notetypes.common.saveFailed"),
  },
  list: {
    label: t("notetypes.list.label"),
    loading: t("notetypes.list.loading"),
    add: t("notetypes.list.add"),
    emptyTitle: t("notetypes.list.emptyTitle"),
    emptyBody: t("notetypes.list.emptyBody"),
    notes: (n: number) => (n === 1 ? "1 note" : `${n.toLocaleString()} notes`),
    actionsFor: (name: string) => t("notetypes.list.actionsFor", { name }),
    rename: t("notetypes.list.rename"),
    clone: t("notetypes.list.clone"),
    delete: t("notetypes.list.delete"),
    selectTitle: t("notetypes.list.selectTitle"),
    selectBody: t("notetypes.list.selectBody"),
  },
  add: {
    title: t("notetypes.add.title"),
    from: t("notetypes.add.from"),
    name: t("notetypes.add.name"),
    stockGroup: t("notetypes.add.stockGroup"),
    cloneOf: (name: string) => t("notetypes.add.cloneOf", { name }),
    confirm: t("notetypes.add.confirm"),
    added: t("notetypes.add.added"),
    copyName: (name: string) => t("notetypes.add.copyName", { name }),
  },
  rename: {
    title: (name: string) => t("notetypes.rename.title", { name }),
    field: t("notetypes.rename.field"),
    save: t("notetypes.rename.save"),
    done: t("notetypes.rename.done"),
    invalid: t("notetypes.rename.invalid"),
  },
  remove: {
    title: (name: string) => t("notetypes.remove.title", { name }),
    body: (notes: number) =>
      notes === 0
        ? "No notes use this note type."
        : `This deletes ${notes === 1 ? "1 note" : `${notes.toLocaleString()} notes`} and all their cards. You can undo this from the Edit menu.`,
    confirm: t("notetypes.remove.confirm"),
    done: t("notetypes.remove.done"),
    lastOne: t("notetypes.remove.lastOne"),
  },
  detail: {
    tabs: t("notetypes.detail.tabs"),
    fields: t("notetypes.detail.fields"),
    cards: t("notetypes.detail.cards"),
    options: t("notetypes.detail.options"),
    save: t("notetypes.detail.save"),
    discard: t("notetypes.detail.discard"),
    saved: t("notetypes.detail.saved"),
    unsaved: t("notetypes.detail.unsaved"),
    loading: t("notetypes.detail.loading"),
  },
  schema: {
    title: t("notetypes.schema.title"),
    body: t("notetypes.schema.body"),
    removals: (n: number) =>
      n === 1 ? "1 card will be deleted." : `${n.toLocaleString()} cards will be deleted.`,
    confirm: t("notetypes.schema.confirm"),
    badge: t("notetypes.schema.badge"),
  },
  fields: {
    list: t("notetypes.fields.list"),
    add: t("notetypes.fields.add"),
    newName: t("notetypes.fields.newName"),
    rename: t("notetypes.fields.rename"),
    moveUp: (name: string) => t("notetypes.fields.moveUp", { name }),
    moveDown: (name: string) => t("notetypes.fields.moveDown", { name }),
    remove: (name: string) => t("notetypes.fields.remove", { name }),
    lastField: t("notetypes.fields.lastField"),
    sortField: t("notetypes.fields.sortField"),
    sortBadge: t("notetypes.fields.sortBadge"),
    description: t("notetypes.fields.description"),
    descriptionHint: t("notetypes.fields.descriptionHint"),
    font: t("notetypes.fields.font"),
    fontSize: t("notetypes.fields.fontSize"),
    sizeDown: t("notetypes.fields.sizeDown"),
    sizeUp: t("notetypes.fields.sizeUp"),
    sticky: t("notetypes.fields.sticky"),
    rtl: t("notetypes.fields.rtl"),
    plainText: t("notetypes.fields.plainText"),
    collapsed: t("notetypes.fields.collapsed"),
    excludeFromSearch: t("notetypes.fields.excludeFromSearch"),
    optionsFor: (name: string) => t("notetypes.fields.optionsFor", { name }),
  },
  cards: {
    list: t("notetypes.cards.list"),
    add: t("notetypes.cards.add"),
    newName: t("notetypes.cards.newName"),
    rename: t("notetypes.cards.rename"),
    moveUp: (name: string) => t("notetypes.cards.moveUp", { name }),
    moveDown: (name: string) => t("notetypes.cards.moveDown", { name }),
    remove: (name: string) => t("notetypes.cards.remove", { name }),
    lastTemplate: t("notetypes.cards.lastTemplate"),
    clozeFixed: t("notetypes.cards.clozeFixed"),
    front: t("notetypes.cards.front"),
    back: t("notetypes.cards.back"),
    styling: t("notetypes.cards.styling"),
    frontTab: t("notetypes.cards.frontTab"),
    backTab: t("notetypes.cards.backTab"),
    editorTabs: t("notetypes.cards.editorTabs"),
    editorLabel: (part: string, card: string) => t("notetypes.cards.editorLabel", { part, card }),
    insertField: t("notetypes.cards.insertField"),
    completions: t("notetypes.cards.completions"),
    loadingEditor: t("notetypes.cards.loadingEditor"),
    deckOverride: t("notetypes.cards.deckOverride"),
    deckOverrideNone: t("notetypes.cards.deckOverrideNone"),
    browserAppearance: t("notetypes.cards.browserAppearance"),
    browserFront: t("notetypes.cards.browserFront"),
    browserBack: t("notetypes.cards.browserBack"),
    browserHint: t("notetypes.cards.browserHint"),
    preview: t("notetypes.cards.preview"),
    previewSide: t("notetypes.cards.previewSide"),
    previewFront: t("notetypes.cards.previewFront"),
    previewBack: t("notetypes.cards.previewBack"),
    previewTheme: t("notetypes.cards.previewTheme"),
    light: t("notetypes.cards.light"),
    dark: t("notetypes.cards.dark"),
    previewNote: t("notetypes.cards.previewNote"),
    sample: t("notetypes.cards.sample"),
    real: t("notetypes.cards.real"),
    previewError: t("notetypes.cards.previewError"),
    previewSaved: t("notetypes.cards.previewSaved"),
    lintTitle: t("notetypes.cards.lintTitle"),
  },
  options: {
    sortField: t("notetypes.options.sortField"),
    sortHint: t("notetypes.options.sortHint"),
    latex: t("notetypes.options.latex"),
    latexPre: t("notetypes.options.latexPre"),
    latexPost: t("notetypes.options.latexPost"),
    latexSvg: t("notetypes.options.latexSvg"),
  },
  name: {
    empty: t("notetypes.name.empty"),
    duplicate: t("notetypes.name.duplicate"),
    reserved: t("notetypes.name.reserved"),
    characters: t("notetypes.name.characters"),
  } satisfies Record<Exclude<NameProblem, null>, string>,
} as const;

export const STOCK_NAMES: Record<StockNotetypeKind, string> = {
  basic: t("notetypes.STOCK_NAMES.basic"),
  basicAndReversed: t("notetypes.STOCK_NAMES.basicAndReversed"),
  basicOptionalReversed: t("notetypes.STOCK_NAMES.basicOptionalReversed"),
  basicTyping: t("notetypes.STOCK_NAMES.basicTyping"),
  cloze: t("notetypes.STOCK_NAMES.cloze"),
  imageOcclusion: t("notetypes.STOCK_NAMES.imageOcclusion"),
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
