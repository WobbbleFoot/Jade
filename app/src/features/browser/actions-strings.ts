/**
 * Labels for Browser bulk actions (P11.10), resolved through the message catalogue (P15.05a).
 * Every action label is also the accessible name of its button/menu item.
 */
import { t } from "../../i18n/ns/browser";

/** `“a”, “b”` for a list of names (the messages that use it supply the surrounding words). */
const quoted = (names: readonly string[]) => names.map((n) => `“${n}”`).join(", ");

export const ACTIONS = {
  menu: t("browser.actions.menu"),
  contextMenu: t("browser.actions.contextMenu"),
  toolbar: t("browser.actions.toolbar"),
  undo: t("browser.actions.undo"),
  cancel: t("browser.actions.cancel"),
  failed: t("browser.actions.failed"),
  outOfDate: t("browser.actions.outOfDate"),
  stale: t("browser.actions.stale"),
  noSelection: t("browser.actions.noSelection"),

  changeDeck: t("browser.actions.changeDeck"),
  changeNotetype: t("browser.actions.changeNotetype"),
  addTags: t("browser.actions.addTags"),
  removeTags: t("browser.actions.removeTags"),
  clearTags: t("browser.actions.clearTags"),
  flag: t("browser.actions.flag"),
  flagNone: t("browser.actions.flagNone"),
  toggleMark: t("browser.actions.toggleMark"),
  suspend: t("browser.actions.suspend"),
  bury: t("browser.actions.bury"),
  forget: t("browser.actions.forget"),
  setDueDate: t("browser.actions.setDueDate"),
  reposition: t("browser.actions.reposition"),
  findReplace: t("browser.actions.findReplace"),
  findDuplicates: t("browser.actions.findDuplicates"),
  exportSelection: t("browser.actions.exportSelection"),
  remove: t("browser.actions.remove"),

  done: {
    deck: (n: number) => t("browser.actions.done.deck", { n }),
    tagsAdded: (n: number) => t("browser.actions.done.tagsAdded", { n }),
    tagsRemoved: (n: number) => t("browser.actions.done.tagsRemoved", { n }),
    tagsCleared: (n: number) => t("browser.actions.done.tagsCleared", { n }),
    flag: (n: number) => t("browser.actions.done.flag", { n }),
    unflag: (n: number) => t("browser.actions.done.unflag", { n }),
    mark: (n: number) => t("browser.actions.done.mark", { n }),
    suspend: (n: number) => t("browser.actions.done.suspend", { n }),
    unsuspend: (n: number) => t("browser.actions.done.unsuspend", { n }),
    bury: (n: number) => t("browser.actions.done.bury", { n }),
    forget: (n: number) => t("browser.actions.done.forget", { n }),
    due: (n: number) => t("browser.actions.done.due", { n }),
    reposition: (n: number) => t("browser.actions.done.reposition", { n }),
    replace: (n: number) => t("browser.actions.done.replace", { n }),
    notetype: (n: number) => t("browser.actions.done.notetype", { n }),
    remove: (n: number) => t("browser.actions.done.remove", { n }),
    duplicates: (n: number) => t("browser.actions.done.duplicates", { n }),
  },

  deckDialog: {
    title: t("browser.actions.deckDialog.title"),
    label: t("browser.actions.deckDialog.label"),
    confirm: t("browser.actions.deckDialog.confirm"),
  },
  tagsDialog: {
    addTitle: t("browser.actions.tagsDialog.addTitle"),
    removeTitle: t("browser.actions.tagsDialog.removeTitle"),
    label: t("browser.actions.tagsDialog.label"),
    help: t("browser.actions.tagsDialog.help"),
    add: t("browser.actions.tagsDialog.add"),
    remove: t("browser.actions.tagsDialog.remove"),
  },
  forgetDialog: {
    title: t("browser.actions.forgetDialog.title"),
    restore: t("browser.actions.forgetDialog.restore"),
    reset: t("browser.actions.forgetDialog.reset"),
    confirm: t("browser.actions.forgetDialog.confirm"),
  },
  dueDialog: {
    title: t("browser.actions.dueDialog.title"),
    label: t("browser.actions.dueDialog.label"),
    help: t("browser.actions.dueDialog.help"),
    confirm: t("browser.actions.dueDialog.confirm"),
    invalid: t("browser.actions.dueDialog.invalid"),
  },
  repositionDialog: {
    title: t("browser.actions.repositionDialog.title"),
    start: t("browser.actions.repositionDialog.start"),
    step: t("browser.actions.repositionDialog.step"),
    randomize: t("browser.actions.repositionDialog.randomize"),
    shift: t("browser.actions.repositionDialog.shift"),
    confirm: t("browser.actions.repositionDialog.confirm"),
    decrement: (label: string) => t("browser.actions.repositionDialog.decrement", { label }),
    increment: (label: string) => t("browser.actions.repositionDialog.increment", { label }),
  },
  replaceDialog: {
    title: t("browser.actions.replaceDialog.title"),
    find: t("browser.actions.replaceDialog.find"),
    replace: t("browser.actions.replaceDialog.replace"),
    in: t("browser.actions.replaceDialog.in"),
    allFields: t("browser.actions.replaceDialog.allFields"),
    tags: t("browser.actions.replaceDialog.tags"),
    regex: t("browser.actions.replaceDialog.regex"),
    matchCase: t("browser.actions.replaceDialog.matchCase"),
    confirm: t("browser.actions.replaceDialog.confirm"),
    selectedOnly: (n: number) => t("browser.actions.replaceDialog.selectedOnly", { n }),
  },
  notetypeDialog: {
    title: t("browser.actions.notetypeDialog.title"),
    to: t("browser.actions.notetypeDialog.to"),
    fields: t("browser.actions.notetypeDialog.fields"),
    templates: t("browser.actions.notetypeDialog.templates"),
    nothing: t("browser.actions.notetypeDialog.nothing"),
    from: (name: string) => t("browser.actions.notetypeDialog.from", { name }),
    willDelete: (names: readonly string[]) =>
      names.length === 0
        ? t("browser.actions.notetypeDialog.willDeleteNone")
        : t("browser.actions.notetypeDialog.willDelete", { names: quoted(names) }),
    clozeAbove: (n: number) => t("browser.actions.notetypeDialog.clozeAbove", { n }),
    fieldLost: (names: readonly string[]) =>
      names.length === 0
        ? ""
        : t("browser.actions.notetypeDialog.fieldLost", { names: quoted(names) }),
    fullSync: t("browser.actions.notetypeDialog.fullSync"),
    mixed: t("browser.actions.notetypeDialog.mixed"),
    confirm: t("browser.actions.notetypeDialog.confirm"),
  },
  duplicatesDialog: {
    title: t("browser.actions.duplicatesDialog.title"),
    notetype: t("browser.actions.duplicatesDialog.notetype"),
    field: t("browser.actions.duplicatesDialog.field"),
    search: t("browser.actions.duplicatesDialog.search"),
    run: t("browser.actions.duplicatesDialog.run"),
    none: t("browser.actions.duplicatesDialog.none"),
    group: (text: string, n: number) => t("browser.actions.duplicatesDialog.group", { text, n }),
    show: (n: number) => t("browser.actions.duplicatesDialog.show", { n }),
    tag: t("browser.actions.duplicatesDialog.tag"),
    results: t("browser.actions.duplicatesDialog.results"),
  },
  removeDialog: {
    title: (n: number) => t("browser.actions.removeDialog.title", { n }),
    body: t("browser.actions.removeDialog.body"),
    confirm: t("browser.actions.removeDialog.confirm"),
  },
} as const;
