/**
 * Every label the maintenance tools show (P12.07b). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable. Core reports problems and
 * progress phases as i18n keys (`dbcheck.*`); `message()` resolves them here.
 */

import { t } from "../../i18n/ns/maintenance";

/** `dbcheck.*` problem keys from core (P12.07a) → "count" sentence. */
const PROBLEMS: Readonly<Record<string, (n: number) => string>> = {
  "dbcheck.fileRebuilt": () => t("maintenance.PROBLEMS.dbcheck.fileRebuilt"),
  "dbcheck.configFixed": (n) => t("maintenance.PROBLEMS.dbcheck.configFixed", { n }),
  "dbcheck.presetsFixed": (n) => t("maintenance.PROBLEMS.dbcheck.presetsFixed", { n }),
  "dbcheck.decksFixed": (n) => t("maintenance.PROBLEMS.dbcheck.decksFixed", { n }),
  "dbcheck.deckPresetsFixed": (n) => t("maintenance.PROBLEMS.dbcheck.deckPresetsFixed", { n }),
  "dbcheck.missingDecks": (n) => t("maintenance.PROBLEMS.dbcheck.missingDecks", { n }),
  "dbcheck.notetypeOrdsFixed": (n) => t("maintenance.PROBLEMS.dbcheck.notetypeOrdsFixed", { n }),
  "dbcheck.missingNotetypes": (n) => t("maintenance.PROBLEMS.dbcheck.missingNotetypes", { n }),
  "dbcheck.fieldCountFixed": (n) => t("maintenance.PROBLEMS.dbcheck.fieldCountFixed", { n }),
  "dbcheck.lastReviewTimeFixed": (n) =>
    t("maintenance.PROBLEMS.dbcheck.lastReviewTimeFixed", { n }),
  "dbcheck.cardsWithoutNotes": (n) => t("maintenance.PROBLEMS.dbcheck.cardsWithoutNotes", { n }),
  "dbcheck.invalidCardType": (n) => t("maintenance.PROBLEMS.dbcheck.invalidCardType", { n }),
  "dbcheck.invalidDue": (n) => t("maintenance.PROBLEMS.dbcheck.invalidDue", { n }),
  "dbcheck.invalidInterval": (n) => t("maintenance.PROBLEMS.dbcheck.invalidInterval", { n }),
  "dbcheck.invalidOriginalDeck": (n) =>
    t("maintenance.PROBLEMS.dbcheck.invalidOriginalDeck", { n }),
  "dbcheck.duplicateOrds": (n) => t("maintenance.PROBLEMS.dbcheck.duplicateOrds", { n }),
  "dbcheck.cardsWithMissingTemplate": (n) =>
    t("maintenance.PROBLEMS.dbcheck.cardsWithMissingTemplate", { n }),
  "dbcheck.notesWithoutCards": (n) => t("maintenance.PROBLEMS.dbcheck.notesWithoutCards", { n }),
  "dbcheck.notetypesSkipped": (n) => t("maintenance.PROBLEMS.dbcheck.notetypesSkipped", { n }),
  "dbcheck.revlogPropertiesFixed": (n) =>
    t("maintenance.PROBLEMS.dbcheck.revlogPropertiesFixed", { n }),
  "dbcheck.tagsAdded": (n) => t("maintenance.PROBLEMS.dbcheck.tagsAdded", { n }),
  "dbcheck.tagsRemoved": (n) => t("maintenance.PROBLEMS.dbcheck.tagsRemoved", { n }),
};

/** `dbcheck.progress.*` phase keys → label. */
const PHASES: Readonly<Record<string, string>> = {
  // Reported by the command before core's own phases (`BACKUP_LABEL`, commands/import.rs).
  "progress.backup": t("maintenance.PHASES.progress.backup"),
  "dbcheck.progress.integrity": t("maintenance.PHASES.dbcheck.progress.integrity"),
  "dbcheck.progress.optimize": t("maintenance.PHASES.dbcheck.progress.optimize"),
  "dbcheck.progress.config": t("maintenance.PHASES.dbcheck.progress.config"),
  "dbcheck.progress.notetypes": t("maintenance.PHASES.dbcheck.progress.notetypes"),
  "dbcheck.progress.notes": t("maintenance.PHASES.dbcheck.progress.notes"),
  "dbcheck.progress.cards": t("maintenance.PHASES.dbcheck.progress.cards"),
  "dbcheck.progress.history": t("maintenance.PHASES.dbcheck.progress.history"),
  "dbcheck.progress.tags": t("maintenance.PHASES.dbcheck.progress.tags"),
  "media.check.files": t("maintenance.PHASES.media.check.files"),
  "media.check.notes": t("maintenance.PHASES.media.check.notes"),
};

/** Resolves a core problem key; unknown keys fall back to a generic sentence (never the raw key). */
export function problemMessage(key: string, count: number): string {
  const fn = PROBLEMS[key];
  return fn ? fn(count) : t("maintenance.problemOther", { n: count });
}

/** Resolves a core progress-phase key. */
export function phaseMessage(key: string): string {
  return PHASES[key] ?? STRINGS.common.working;
}

export const STRINGS = {
  common: {
    working: t("maintenance.common.working"),
    retry: t("maintenance.common.retry"),
    runAgain: t("maintenance.common.runAgain"),
    cancel: t("maintenance.common.cancel"),
    close: t("maintenance.common.close"),
    errorTitle: t("maintenance.common.errorTitle"),
    errorBody: t("maintenance.common.errorBody"),
  },
  window: {
    title: t("maintenance.window.title"),
    tabs: t("maintenance.window.tabs"),
  },
  checkDatabase: {
    tab: t("maintenance.checkDatabase.tab"),
    intro: t("maintenance.checkDatabase.intro"),
    start: t("maintenance.checkDatabase.start"),
    again: t("maintenance.checkDatabase.again"),
    progressLabel: t("maintenance.checkDatabase.progressLabel"),
    okTitle: t("maintenance.checkDatabase.okTitle"),
    okBody: t("maintenance.checkDatabase.okBody"),
    fixedTitle: (n: number) => t("maintenance.checkDatabase.fixedTitle", { n }),
    integrityFailed: t("maintenance.checkDatabase.integrityFailed"),
    rawCopy: t("maintenance.checkDatabase.rawCopy"),
    rawCopyDamaged: t("maintenance.checkDatabase.rawCopyDamaged"),
    showCopy: t("maintenance.checkDatabase.showCopy"),
    noCopy: {
      diskFull: t("maintenance.checkDatabase.noCopy.diskFull"),
      notWritable: t("maintenance.checkDatabase.noCopy.notWritable"),
      other: t("maintenance.checkDatabase.noCopy.other"),
    },
    leftAlone: {
      diskFull: t("maintenance.checkDatabase.leftAlone.diskFull"),
      notWritable: t("maintenance.checkDatabase.leftAlone.notWritable"),
      other: t("maintenance.checkDatabase.leftAlone.other"),
    },
    cancelledTitle: t("maintenance.checkDatabase.cancelledTitle"),
    cancelledBody: t("maintenance.checkDatabase.cancelledBody"),
  },
  emptyCards: {
    tab: t("maintenance.emptyCards.tab"),
    intro: t("maintenance.emptyCards.intro"),
    loading: t("maintenance.emptyCards.loading"),
    noneTitle: t("maintenance.emptyCards.noneTitle"),
    noneBody: t("maintenance.emptyCards.noneBody"),
    summary: (cards: number, notes: number) =>
      t("maintenance.emptyCards.summary", { cards, notes }),
    note: (id: number) => t("maintenance.emptyCards.note", { id }),
    cards: (n: number) => t("maintenance.emptyCards.cards", { n }),
    deletesNote: t("maintenance.emptyCards.deletesNote"),
    keepNotes: t("maintenance.emptyCards.keepNotes"),
    delete: (n: number) => t("maintenance.emptyCards.delete", { n }),
    confirmTitle: (n: number) => t("maintenance.emptyCards.confirmTitle", { n }),
    confirmBody: t("maintenance.emptyCards.confirmBody"),
    confirm: t("maintenance.emptyCards.confirm"),
    done: (n: number) => t("maintenance.emptyCards.done", { n }),
  },
  checkMedia: {
    tab: t("maintenance.checkMedia.tab"),
    intro: t("maintenance.checkMedia.intro"),
    loading: t("maintenance.checkMedia.loading"),
    progressLabel: t("maintenance.checkMedia.progressLabel"),
    cancelledTitle: t("maintenance.checkMedia.cancelledTitle"),
    cancelledBody: t("maintenance.checkMedia.cancelledBody"),
    okTitle: t("maintenance.checkMedia.okTitle"),
    okBody: t("maintenance.checkMedia.okBody"),
    missing: (n: number) => t("maintenance.checkMedia.missing", { n }),
    unused: (n: number) => t("maintenance.checkMedia.unused", { n }),
    renamed: (n: number) => t("maintenance.checkMedia.renamed", { n }),
    renamedRow: (from: string, to: string) => t("maintenance.checkMedia.renamedRow", { from, to }),
    trash: (n: number) => t("maintenance.checkMedia.trash", { n }),
    tagMissing: t("maintenance.checkMedia.tagMissing"),
    trashUnused: t("maintenance.checkMedia.trashUnused"),
    restoreTrash: t("maintenance.checkMedia.restoreTrash"),
    emptyTrash: t("maintenance.checkMedia.emptyTrash"),
    emptyTrashConfirm: t("maintenance.checkMedia.emptyTrashConfirm"),
    emptyTrashTitle: t("maintenance.checkMedia.emptyTrashTitle"),
    emptyTrashBody: t("maintenance.checkMedia.emptyTrashBody"),
    tagged: (n: number) => t("maintenance.checkMedia.tagged", { n }),
    trashed: (n: number) => t("maintenance.checkMedia.trashed", { n }),
    restored: (n: number) => t("maintenance.checkMedia.restored", { n }),
    emptied: (n: number) => t("maintenance.checkMedia.emptied", { n }),
    more: (n: number) => t("maintenance.checkMedia.more", { n }),
  },
  duplicates: {
    tab: t("maintenance.duplicates.tab"),
    intro: t("maintenance.duplicates.intro"),
    notetype: t("maintenance.duplicates.notetype"),
    field: t("maintenance.duplicates.field"),
    search: t("maintenance.duplicates.search"),
    searchPlaceholder: t("maintenance.duplicates.searchPlaceholder"),
    find: t("maintenance.duplicates.find"),
    loading: t("maintenance.duplicates.loading"),
    noneTitle: t("maintenance.duplicates.noneTitle"),
    noneBody: t("maintenance.duplicates.noneBody"),
    idleTitle: t("maintenance.duplicates.idleTitle"),
    idleBody: t("maintenance.duplicates.idleBody"),
    noNotetypes: t("maintenance.duplicates.noNotetypes"),
    summary: (groups: number, notes: number) =>
      t("maintenance.duplicates.summary", { groups, notes }),
    group: (n: number) => t("maintenance.duplicates.group", { n }),
    empty: t("maintenance.duplicates.empty"),
    tagDuplicates: t("maintenance.duplicates.tagDuplicates"),
    tagged: (n: number) => t("maintenance.duplicates.tagged", { n }),
  },
  tags: {
    tab: t("maintenance.tags.tab"),
    intro: t("maintenance.tags.intro"),
    loading: t("maintenance.tags.loading"),
    noneTitle: t("maintenance.tags.noneTitle"),
    noneBody: t("maintenance.tags.noneBody"),
    treeLabel: t("maintenance.tags.treeLabel"),
    rename: t("maintenance.tags.rename"),
    renameTitle: (name: string) => t("maintenance.tags.renameTitle", { name }),
    renameField: t("maintenance.tags.renameField"),
    renameSave: t("maintenance.tags.renameSave"),
    renameInvalid: t("maintenance.tags.renameInvalid"),
    moveToItem: (target: string) => t("maintenance.tags.moveToItem", { target }),
    moveTop: t("maintenance.tags.moveTop"),
    delete: t("maintenance.tags.delete"),
    deleteConfirm: t("maintenance.tags.deleteConfirm"),
    deleteTitle: (name: string) => t("maintenance.tags.deleteTitle", { name }),
    deleteBody: t("maintenance.tags.deleteBody"),
    clearUnused: t("maintenance.tags.clearUnused"),
    cleared: (n: number) => t("maintenance.tags.cleared", { n }),
    renamed: t("maintenance.tags.renamed"),
    moved: t("maintenance.tags.moved"),
    deleted: t("maintenance.tags.deleted"),
    actionsFor: (name: string) => t("maintenance.tags.actionsFor", { name }),
  },
} as const;
