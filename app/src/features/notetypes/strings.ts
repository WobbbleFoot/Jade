/**
 * User-facing strings for the note types manager (P11.13). Moves to `app/src/i18n/` in P15.05.
 */
import { t } from "../../i18n/ns/notetypes";
import type { NameProblem, StockNotetypeKind, TemplateIssue } from "../../ipc/bindings";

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
    notes: (n: number) => t("notetypes.list.notes", { n }),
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
    body: (notes: number) => t("notetypes.remove.body", { notes }),
    /** In a window that has no Undo of its own. */
    bodyOwnWindow: (notes: number) => t("notetypes.remove.bodyOwnWindow", { notes }),
    confirm: t("notetypes.remove.confirm"),
    done: t("notetypes.remove.done"),
    lastOne: t("notetypes.remove.lastOne"),
  },
  detail: {
    tabs: t("notetypes.detail.tabs"),
    fields: t("notetypes.detail.fields"),
    cards: t("notetypes.detail.cards"),
    changed: t("notetypes.detail.changed"),
    options: t("notetypes.detail.options"),
    save: t("notetypes.detail.save"),
    discard: t("notetypes.detail.discard"),
    saved: t("notetypes.detail.saved"),
    unsaved: t("notetypes.detail.unsaved"),
    loading: t("notetypes.detail.loading"),
  },
  leave: {
    title: t("notetypes.leave.title"),
    body: t("notetypes.leave.body"),
    discard: t("notetypes.leave.discard"),
    keep: t("notetypes.leave.keep"),
  },
  schema: {
    title: t("notetypes.schema.title"),
    body: t("notetypes.schema.body"),
    removals: (n: number) => t("notetypes.schema.removals", { n }),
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
  },
  name: {
    empty: t("notetypes.name.empty"),
    duplicate: t("notetypes.name.duplicate"),
    reserved: t("notetypes.name.reserved"),
    characters: t("notetypes.name.characters"),
  } satisfies Record<NameProblem, string>,
} as const;

export const STOCK_NAMES: Record<StockNotetypeKind, string> = {
  basic: t("notetypes.STOCK_NAMES.basic"),
  basicAndReversed: t("notetypes.STOCK_NAMES.basicAndReversed"),
  basicOptionalReversed: t("notetypes.STOCK_NAMES.basicOptionalReversed"),
  basicTyping: t("notetypes.STOCK_NAMES.basicTyping"),
  cloze: t("notetypes.STOCK_NAMES.cloze"),
  imageOcclusion: t("notetypes.STOCK_NAMES.imageOcclusion"),
};

/** First-strong isolate around a name, so a right-to-left name can't reorder the sentence. */
export const isolate = (s: string) => `\u2068${s}\u2069`;

/**
 * A whole template token (`{{#X}}`, `{{/X}}`) isolated as one piece, so the token a user copies
 * from the message has no isolate inside the braces.
 */
const token = (inner: string) => isolate(`{{${inner}}}`);

/**
 * The sentence for one of core's template issues, with every name and template token isolated.
 * `cardNames` are the draft's card type names, for `duplicateFront.other`; `null` for a twin they
 * don't have (only defensive: the banner shows only answers given for the current draft).
 */
export function lintMessage(
  issue: TemplateIssue,
  cardNames: readonly string[] = [],
): string | null {
  switch (issue.kind) {
    case "unknownField":
      return t("notetypes.lint.unknownField", { name: isolate(issue.name) });
    case "unclosedSection":
      return t("notetypes.lint.unclosedSection", {
        open: token(`${issue.sigil}${issue.name}`),
        close: token(`/${issue.name}`),
      });
    case "unexpectedClose":
      return issue.expected === null
        ? t("notetypes.lint.unexpectedClose", { close: token(`/${issue.name}`) })
        : SAVE_ERROR.wrongClose(token(`/${issue.name}`), token(`/${issue.expected}`));
    case "sectionsTooDeep":
      return t("notetypes.lint.sectionsTooDeep", { limit: issue.limit });
    case "unclosedTag":
      return t("notetypes.lint.unclosedTag");
    case "noFrontField":
      return t("notetypes.lint.noFrontField");
    case "noCloze":
      return t("notetypes.lint.noCloze");
    case "duplicateFront": {
      const name = cardNames[issue.other];
      return name === undefined
        ? null
        : t("notetypes.lint.duplicateFront", { name: isolate(name) });
    }
  }
}

/** Sentences for a save the core refused (NOTETYPE-SAVE-ERROR-UI); built by `saveError.ts`. */
export const SAVE_ERROR = {
  cardName: (name: string) => t("notetypes.saveError.cardName", { name }),
  cardNumber: (n: number) => t("notetypes.saveError.cardNumber", { n }),
  duplicate: (card: string, other: string) => t("notetypes.saveError.duplicate", { card, other }),
  noFrontField: (card: string) => t("notetypes.saveError.noFrontField", { card }),
  noSuchField: (card: string, field: string) =>
    t("notetypes.saveError.noSuchField", { card, field }),
  noSuchFieldNumbered: (n: number, field: string) =>
    t("notetypes.saveError.noSuchFieldNumbered", { n, field }),
  missingCloze: (card: string) => t("notetypes.saveError.missingCloze", { card }),
  templateParse: (card: string, problem: string) =>
    t("notetypes.saveError.templateParse", { card, problem }),
  templateParseNumbered: (n: number, problem: string) =>
    t("notetypes.saveError.templateParseNumbered", { n, problem }),
  templateParseGeneric: (card: string) => t("notetypes.saveError.templateParseGeneric", { card }),
  /** `found` and `expected` are whole, isolated tokens (`{{/X}}`); see `lintMessage`. */
  wrongClose: (found: string, expected: string) =>
    t("notetypes.saveError.wrongClose", { found, expected }),
  emptyName: () => t("notetypes.saveError.emptyName"),
  generic: () => t("notetypes.saveError.generic"),
} as const;
